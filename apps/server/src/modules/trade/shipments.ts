// ============================================================
// 物流节点跟踪:进口挂采购订单、出口挂发货单
//   节点:订舱 booked → 装柜 loaded → 开船 departed → 到港 arrived → 清关放行 cleared → 送达 delivered(同一节点可重复记,分批到港)
//   记「开船 / 到港」节点时回写单据的实际开船日 atd / 实际到港日 ata(取最早的一条,删除节点后重新计算)
//   在途列表:已审批、有提单号或有任一节点的单据,当前节点 = 最后记的节点
// 物流信息(提单号、船名、预计开船 / 到港、目的港)只是业务信息,单据审批后仍可在这里更正,不影响审批与过账
// ============================================================
import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { bizTodayDate } from '../../core/biz-date';
import { AuditService } from '../../core/core.module';
import { DocAccessService } from '../../core/doc-access';
import type { ReminderRule } from '../collab/reminders';
import { deliveryCustomsLocked } from './trade-hooks';

const NODES = ['booked', 'loaded', 'departed', 'arrived', 'cleared', 'delivered'] as const;
type Node = (typeof NODES)[number];
type Direction = 'in' | 'out';

interface DocCfg {
  model: 'purchaseOrder' | 'deliveryNote';
  direction: Direction;
  /** 单据权限前缀:记节点需要 `${perm}:create` 且能看到该单据,列表需要 `${perm}:view` */
  perm: string;
  /** 库管员权限(采购订单:入库单创建权限):有它即可记节点,库管员看不到采购订单也能登记到港 */
  keeperPerm?: string;
  /** 提醒文案里的单据名 */
  nameZh: string;
}

const DOCS: Record<string, DocCfg> = {
  purchase_order: { model: 'purchaseOrder', direction: 'in', perm: 'trade:po', keeperPerm: 'trade:gr:create', nameZh: '采购订单' },
  delivery_note: { model: 'deliveryNote', direction: 'out', perm: 'trade:dn', nameZh: '发货单' },
};

const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v || null);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

const eventBody = z.object({
  node: z.enum(NODES),
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  location: optStr(100),
  note: optStr(300),
});
const infoBody = z.object({
  blNo: optStr(60), vessel: optStr(100), destPort: optStr(100), etd: optDate, eta: optDate,
  // 发货单可补报关单号;不传 = 不改
  customsDeclNo: z.string().trim().max(60).nullish().transform((v) => (v === undefined ? undefined : v || null)),
});
const listQuery = z.object({
  status: z.enum(['transit', 'all']).default('transit'),
  direction: z.enum(['in', 'out']).optional(),
});

type ShipDoc = {
  id: string; docNo: string; status: string; ownerId: string; createdById: string; blNo: string | null; vessel: string | null; destPort: string | null;
  etd: Date | null; eta: Date | null; atd: Date | null; ata: Date | null;
};
type Delegate = { findUnique(a: object): Promise<ShipDoc | null>; findMany(a: object): Promise<(ShipDoc & { supplierId?: string; customerId?: string })[]>; update(a: object): Promise<unknown> };

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

@Controller('trade/shipments')
export class ShipmentController {
  constructor(private readonly prisma: PrismaService, private readonly access: DocAccessService, private readonly audit: AuditService) {}

  private cfg(docType: string): DocCfg {
    const c = DOCS[docType];
    if (!c) throw new BizException('common.notFound', 404);
    return c;
  }

  private delegate(c: DocCfg, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    return db[c.model] as unknown as Delegate;
  }

  private async load(docType: string, docId: string) {
    const c = this.cfg(docType);
    const doc = await this.delegate(c).findUnique({ where: { id: docId } });
    if (!doc) throw new BizException('common.notFound', 404);
    return { c, doc };
  }

  /** 记节点 / 改物流信息的权限:库管员权限,或单据创建权限且能看到该单据 */
  private async canRecord(u: AuthUser, docType: string, c: DocCfg, docId: string) {
    if (c.keeperPerm && hasPerm(u, c.keeperPerm)) return true;
    return hasPerm(u, `${c.perm}:create`) && (await this.access.canView(u, docType, docId));
  }

  private async assertCanRecord(u: AuthUser, docType: string, c: DocCfg, docId: string) {
    if (!(await this.canRecord(u, docType, c, docId))) throw new BizException('common.forbidden', 403);
  }

  /** 实际开船 / 到港日 = 对应节点里最早的一条;没有节点则清空 */
  private async syncActuals(db: Prisma.TransactionClient, docType: string, c: DocCfg, docId: string) {
    const first = async (node: Node) => (await db.shipmentEvent.findFirst({ where: { docType, docId, node }, orderBy: [{ at: 'asc' }, { createdAt: 'asc' }], select: { at: true } }))?.at ?? null;
    const [atd, ata] = [await first('departed'), await first('arrived')];
    await this.delegate(c, db).update({ where: { id: docId }, data: { atd, ata } });
  }

  /** 在途列表:按用户能看的单据过滤 */
  @Get()
  async list(@CurrentUser() u: AuthUser, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    const today = bizTodayDate();
    const out: Record<string, unknown>[] = [];
    for (const [docType, c] of Object.entries(DOCS)) {
      if (q.direction && q.direction !== c.direction) continue;
      if (!hasPerm(u, `${c.perm}:view`)) continue;
      const withEvents = (await this.prisma.shipmentEvent.groupBy({ by: ['docId'], where: { docType } })).map((r) => r.docId);
      const docs = await this.delegate(c).findMany({
        where: { status: 'approved', OR: [{ blNo: { not: null } }, { id: { in: withEvents } }] },
        orderBy: [{ docDate: 'desc' }, { docNo: 'desc' }], take: 500,
      });
      const events = await this.prisma.shipmentEvent.findMany({ where: { docType, docId: { in: docs.map((d) => d.id) } }, orderBy: [{ at: 'asc' }, { createdAt: 'asc' }] });
      const partnerIds = [...new Set(docs.map((d) => String(d.supplierId ?? d.customerId)))];
      const partners = await this.prisma.partner.findMany({ where: { id: { in: partnerIds } }, select: { id: true, nameZh: true, nameEn: true } });
      for (const d of docs) {
        const evs = events.filter((e) => e.docId === d.id);
        const nodes = new Set(evs.map((e) => e.node));
        // 在途:进口不含「已到港且已清关」,出口不含「已送达」
        const finished = c.direction === 'in' ? nodes.has('arrived') && nodes.has('cleared') : nodes.has('delivered');
        if (q.status === 'transit' && finished) continue;
        if (!(await this.access.canView(u, docType, d.id))) continue;
        const last = evs[evs.length - 1];
        const partner = partners.find((p) => p.id === (d.supplierId ?? d.customerId));
        out.push({
          docType, id: d.id, docNo: d.docNo, direction: c.direction, partnerId: partner?.id ?? null, partnerNameZh: partner?.nameZh ?? '', partnerNameEn: partner?.nameEn ?? '',
          blNo: d.blNo, vessel: d.vessel, destPort: d.destPort, etd: day(d.etd), eta: day(d.eta), atd: day(d.atd), ata: day(d.ata),
          node: last?.node ?? null, nodeAt: last ? day(last.at) : null,
          // 逾期:今天已过预计到港日且还没有到港节点
          overdue: !!d.eta && today.getTime() > d.eta.getTime() && !nodes.has('arrived'),
        });
      }
    }
    // 逾期的排前面,再按预计到港日
    return out.sort((a, b) => Number(b.overdue) - Number(a.overdue) || String(a.eta ?? '9999').localeCompare(String(b.eta ?? '9999')));
  }

  @Get(':docType/:docId/events')
  async events(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('docId') docId: string) {
    const { c } = await this.load(docType, docId);
    await this.access.assertCanView(u, docType, docId);
    const rows = await this.prisma.shipmentEvent.findMany({ where: { docType, docId }, orderBy: [{ at: 'asc' }, { createdAt: 'asc' }] });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, nameZh: true, nameEn: true } });
    return {
      canRecord: await this.canRecord(u, docType, c, docId),
      events: rows.map((r) => ({
        id: r.id, node: r.node, at: day(r.at), location: r.location, note: r.note, createdById: r.createdById, createdAt: r.createdAt,
        createdByNameZh: users.find((x) => x.id === r.createdById)?.nameZh ?? '', createdByNameEn: users.find((x) => x.id === r.createdById)?.nameEn ?? '',
        canDelete: r.createdById === u.id || hasPerm(u, 'masterdata:manage'),
      })),
    };
  }

  @Post(':docType/:docId/events')
  async record(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('docId') docId: string, @Body(new ZodPipe(eventBody)) b: z.infer<typeof eventBody>) {
    const { c, doc } = await this.load(docType, docId);
    await this.assertCanRecord(u, docType, c, docId);
    if (doc.status !== 'approved') throw new BizException('trade.shipNotApproved');
    const row = await this.prisma.$transaction(async (tx) => {
      const ev = await tx.shipmentEvent.create({ data: { docType, docId, node: b.node, at: new Date(`${b.at}T00:00:00.000Z`), location: b.location, note: b.note, createdById: u.id } });
      if (b.node === 'departed' || b.node === 'arrived') await this.syncActuals(tx, docType, c, docId);
      return ev;
    });
    await this.audit.log(u.id, 'trade.shipment.record', 'trade:shipment', { docType, docId, docNo: doc.docNo, node: b.node, at: b.at });
    return { id: row.id };
  }

  @Delete('events/:id')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const ev = await this.prisma.shipmentEvent.findUnique({ where: { id } });
    if (!ev) throw new BizException('common.notFound', 404);
    // 只能删自己记的;有基础数据维护权限的管理者可删任何一条
    if (ev.createdById !== u.id && !hasPerm(u, 'masterdata:manage')) throw new BizException('common.forbidden', 403);
    const c = this.cfg(ev.docType);
    await this.prisma.$transaction(async (tx) => {
      await tx.shipmentEvent.delete({ where: { id } });
      await this.syncActuals(tx, ev.docType, c, ev.docId);
    });
    await this.audit.log(u.id, 'trade.shipment.delete', 'trade:shipment', { docType: ev.docType, docId: ev.docId, node: ev.node });
    return true;
  }

  /** 已审批单据更正物流信息(提单号、船名、预计开船 / 到港、目的港;发货单另可补报关单号) */
  @Put(':docType/:docId/info')
  async info(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('docId') docId: string, @Body(new ZodPipe(infoBody)) b: z.infer<typeof infoBody>) {
    const { c, doc } = await this.load(docType, docId);
    await this.assertCanRecord(u, docType, c, docId);
    if (doc.status !== 'approved') throw new BizException('trade.shipNotApproved');
    const { customsDeclNo, ...ship } = b;
    const data: Record<string, unknown> = {
      ...ship, etd: ship.etd ? new Date(`${ship.etd}T00:00:00.000Z`) : null, eta: ship.eta ? new Date(`${ship.eta}T00:00:00.000Z`) : null,
    };
    if (docType === 'delivery_note') {
      // 报关单号已被有效出口退税申报单引用时不能改
      if (customsDeclNo !== undefined) {
        const used = await deliveryCustomsLocked(this.prisma as unknown as Prisma.TransactionClient, docId);
        const old = (doc as ShipDoc & { customsDeclNo?: string | null }).customsDeclNo ?? null;
        if (used && customsDeclNo !== old) throw new BizException('trade.shipCustomsLocked');
        data.customsDeclNo = customsDeclNo;
      }
    }
    await this.delegate(c).update({ where: { id: docId }, data });
    await this.audit.log(u.id, 'trade.shipment.info', 'trade:shipment', { docType, docId, docNo: doc.docNo, ...b });
    return true;
  }
}

/** 物流逾期提醒:预计到港日已过 N 天(默认 1 天)仍没有「到港」节点的已审批单据,每天提醒单据经办人一次 */
export function shipmentOverdueRule(prisma: PrismaService): ReminderRule {
  return {
    code: 'shipment_overdue', nameZh: '物流到港逾期提醒', nameEn: 'Shipment overdue',
    defaults: { enabled: true, days: 1, repeatDays: 1, maxTimes: 1 },
    collect: async (st, now) => {
      const today = bizTodayDate(now);
      const todayStr = today.toISOString().slice(0, 10);
      const items = [];
      for (const [docType, c] of Object.entries(DOCS)) {
        const docs = await (prisma[c.model] as unknown as Delegate).findMany({
          where: { status: 'approved', eta: { not: null, lte: new Date(today.getTime() - st.days * 864e5) } }, take: 2000,
        });
        const arrived = new Set((await prisma.shipmentEvent.findMany({ where: { docType, node: 'arrived', docId: { in: docs.map((d) => d.id) } }, select: { docId: true } })).map((e) => e.docId));
        for (const d of docs) {
          if (arrived.has(d.id) || !d.eta) continue;
          const late = Math.round((today.getTime() - d.eta.getTime()) / 864e5);
          items.push({
            key: `${docType}:${d.id}:${todayStr}`, userIds: [...new Set([d.ownerId, d.createdById])], docType, docId: d.id,
            title: `【物流逾期】${c.nameZh} ${d.docNo}${d.blNo ? `(提单 ${d.blNo})` : ''} 预计到港 ${day(d.eta)},已逾期 ${late} 天仍未记录到港,请跟进船期`,
          });
        }
      }
      return items;
    },
  };
}
