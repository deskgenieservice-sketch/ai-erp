// 制造业模块:注册 BOM / 生产工单 / 生产领料 / 完工入库单据、权限点、工作台应用;提供缺料分析(MRP)
import { Controller, Get, Module, OnModuleInit, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { DocAccessService } from '../../core/doc-access';
import { FieldPermsService } from '../../core/field-perms';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { MFG_DEFS, MFG_REVIEW } from './mfg.defs';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);

export interface MrpDemand { orderId: string; docNo: string; projectId: string; planStart: Date | null; itemId: string; left: Prisma.Decimal; short: Prisma.Decimal; price: Prisma.Decimal }
export interface MrpItem { itemId: string; need: Prisma.Decimal; stock: Prisma.Decimal; onOrder: Prisma.Decimal; requested: Prisma.Decimal; short: Prisma.Decimal }

/**
 * 缺料分析(MRP 净需求):
 *   需求 = 已审批、未完工工单各用料行的未领用量(需用量 − 已领用)
 *   供给 = 全部仓库现存量 + 在途采购(已审批采购订单未入库量)+ 已申请未下单(采购申请制单 / 审批中 / 已审批且还没下推询价或订单)
 *   按计划开工日先后(没填的排最后)把供给依次分给各工单,分不到的就是该工单的缺料,归到工单的项目
 * ponytail: 采购申请只要下推过询价 / 订单就整单视为已下单(部分下单的剩余量不再计入);现存量不分仓库、不扣安全库存
 */
export async function computeMrp(db: Prisma.TransactionClient | PrismaService, orderIds?: Set<string>) {
  const orders = await db.productionOrder.findMany({
    where: { status: 'approved' }, include: { lines: { orderBy: { seq: 'asc' } } },
    orderBy: [{ planStart: { sort: 'asc', nulls: 'last' } }, { docDate: 'asc' }, { docNo: 'asc' }],
  });
  const demands: MrpDemand[] = [];
  for (const o of orders) {
    if (o.completedQty.gte(o.qty) || (orderIds && !orderIds.has(o.id))) continue;
    for (const l of o.lines) {
      const left = l.qty.sub(l.issuedQty);
      if (left.gt(0)) demands.push({ orderId: o.id, docNo: o.docNo, projectId: o.projectId, planStart: o.planStart, itemId: l.itemId, left, short: ZERO, price: l.price });
    }
  }
  const itemIds = [...new Set(demands.map((d) => d.itemId))];
  if (!itemIds.length) return { demands, items: [] as MrpItem[] };
  const [stockRows, poLines, prLines] = await Promise.all([
    db.stockMove.groupBy({ by: ['itemId'], where: { itemId: { in: itemIds } }, _sum: { qty: true } }),
    db.purchaseOrderLine.findMany({ where: { itemId: { in: itemIds }, doc: { status: 'approved' } }, select: { itemId: true, qty: true, receivedQty: true } }),
    db.purchaseRequisitionLine.findMany({ where: { itemId: { in: itemIds }, doc: { status: { in: ['draft', 'approving', 'approved'] } } }, select: { itemId: true, qty: true, docId: true } }),
  ]);
  const ordered = new Set((await db.docLink.findMany({
    where: { fromType: 'purchase_requisition', fromId: { in: [...new Set(prLines.map((l) => l.docId))] }, toType: { in: ['purchase_order', 'purchase_inquiry'] } },
    select: { fromId: true },
  })).map((x) => x.fromId));
  const items = new Map<string, MrpItem>(itemIds.map((id) => [id, { itemId: id, need: ZERO, stock: ZERO, onOrder: ZERO, requested: ZERO, short: ZERO }]));
  for (const r of stockRows) items.get(r.itemId)!.stock = Prisma.Decimal.max(ZERO, D(r._sum.qty));
  for (const l of poLines) { const it = items.get(l.itemId)!; it.onOrder = it.onOrder.add(Prisma.Decimal.max(ZERO, l.qty.sub(l.receivedQty))); }
  for (const l of prLines) if (!ordered.has(l.docId)) { const it = items.get(l.itemId)!; it.requested = it.requested.add(l.qty); }
  const supply = new Map([...items.values()].map((it) => [it.itemId, it.stock.add(it.onOrder).add(it.requested)]));
  for (const d of demands) {
    const it = items.get(d.itemId)!;
    it.need = it.need.add(d.left);
    const have = supply.get(d.itemId)!;
    const covered = Prisma.Decimal.min(have, d.left);
    supply.set(d.itemId, have.sub(covered));
    d.short = d.left.sub(covered);
    it.short = it.short.add(d.short);
  }
  return { demands, items: [...items.values()] };
}

const reqQuery = z.object({ projectId: z.string().min(1).max(40) });

@Controller('mfg')
class MfgController {
  constructor(
    private readonly prisma: PrismaService, private readonly access: DocAccessService, private readonly engine: DocEngineService,
    private readonly fieldPerms: FieldPermsService,
  ) {}

  /** 当前用户能看到的未完工工单(缺料分析只统计这些工单的需求) */
  private async visibleOrders(u: AuthUser) {
    const rows = await this.prisma.productionOrder.findMany({ where: { status: 'approved' }, select: { id: true, qty: true, completedQty: true } });
    const ids = new Set<string>();
    for (const r of rows) if (r.completedQty.lt(r.qty) && (await this.access.canView(u, 'production_order', r.id))) ids.add(r.id);
    return ids;
  }

  /** 缺料分析:物料汇总 + 按项目分组的缺料明细(可据此生成采购申请) */
  @Get('mrp')
  @RequirePerm('mfg:mo:view')
  async mrp(@CurrentUser() u: AuthUser) {
    const { demands, items } = await computeMrp(this.prisma, await this.visibleOrders(u));
    const s = (v: Prisma.Decimal) => v.toString();
    const projects = new Map<string, { projectId: string; orders: string[]; needDate: string | null; lines: Map<string, { itemId: string; qty: Prisma.Decimal; price: Prisma.Decimal; orders: string[] }> }>();
    for (const d of demands) {
      if (d.short.lte(0)) continue;
      const p = projects.get(d.projectId) ?? { projectId: d.projectId, orders: [] as string[], needDate: null as string | null, lines: new Map() };
      if (!p.orders.includes(d.docNo)) p.orders.push(d.docNo);
      const day = d.planStart?.toISOString().slice(0, 10) ?? null;
      if (day && (!p.needDate || day < p.needDate)) p.needDate = day;
      const l = p.lines.get(d.itemId) ?? { itemId: d.itemId, qty: ZERO, price: d.price, orders: [] as string[] };
      l.qty = l.qty.add(d.short);
      if (!l.orders.includes(d.docNo)) l.orders.push(d.docNo);
      p.lines.set(d.itemId, l);
      projects.set(d.projectId, p);
    }
    // 名称随数据返回:物料 / 项目停用后界面仍能显示
    const [itemRows, projectRows] = await Promise.all([
      this.prisma.item.findMany({ where: { id: { in: items.map((it) => it.itemId) } }, select: { id: true, code: true, nameZh: true, nameEn: true, spec: true, uom: true } }),
      this.prisma.project.findMany({ where: { id: { in: [...projects.keys()] } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
    ]);
    return {
      itemInfo: Object.fromEntries(itemRows.map(({ id, ...x }) => [id, x])),
      projectInfo: Object.fromEntries(projectRows.map(({ id, ...x }) => [id, x])),
      orders: new Set(demands.map((d) => d.orderId)).size,
      items: items.map((it) => ({ itemId: it.itemId, need: s(it.need), stock: s(it.stock), onOrder: s(it.onOrder), requested: s(it.requested), short: s(it.short) })),
      projects: [...projects.values()].map((p) => ({
        projectId: p.projectId, orders: p.orders, needDate: p.needDate,
        lines: [...p.lines.values()].map((l) => ({ itemId: l.itemId, qty: s(l.qty), price: s(l.price), orders: l.orders })),
      })),
      canRequisition: hasPerm(u, 'trade:pq:create'),
    };
  }

  /** 按项目的缺料生成采购申请草稿(不入库;前端打开新建页补全后保存,与下推一致) */
  @Get('mrp/requisition')
  @RequirePerm('mfg:mo:view')
  async requisition(@CurrentUser() u: AuthUser, @Query(new ZodPipe(reqQuery)) q: z.infer<typeof reqQuery>) {
    const def = this.engine.def('purchase_requisition');
    const { demands } = await computeMrp(this.prisma, await this.visibleOrders(u));
    const mine = demands.filter((d) => d.projectId === q.projectId && d.short.gt(0));
    if (!mine.length) throw new BizException('mfg.noShortage');
    const byItem = new Map<string, { qty: Prisma.Decimal; price: Prisma.Decimal; orders: Set<string> }>();
    for (const d of mine) {
      const x = byItem.get(d.itemId) ?? { qty: ZERO, price: d.price, orders: new Set<string>() };
      x.qty = x.qty.add(d.short);
      x.orders.add(d.docNo);
      byItem.set(d.itemId, x);
    }
    const orders = [...new Set(mine.map((d) => d.docNo))];
    const needDate = mine.map((d) => d.planStart?.toISOString().slice(0, 10)).filter((x): x is string => !!x).sort()[0] ?? null;
    const draft = {
      ...(await this.engine.defaults(def, u)),
      projectId: q.projectId, needDate,
      reason: `缺料分析:生产工单 ${orders.join('、')} 用料不足`,
      remark: `按缺料分析生成(${new Date().toISOString().slice(0, 10)})`,
      lines: [...byItem].map(([itemId, x]) => ({ itemId, qty: Number(x.qty.toFixed(3)), price: Number(x.price), remark: [...x.orders].join('、') })),
    };
    const fp = await this.fieldPerms.forUser(u);
    return fp.mask('purchase_requisition', { ...draft, lines: draft.lines.map((l) => fp.mask('purchase_requisition', l)) });
  }
}

@Module({ controllers: [MfgController] })
export class MfgModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    MFG_DEFS.forEach((d) => this.engine.register({ ...d, reviewFacts: d.reviewFacts ?? MFG_REVIEW[d.code] }));
    this.registry.registerModule({
      code: 'manufacturing',
      nameZh: '生产制造',
      nameEn: 'Manufacturing',
      permissions: MFG_DEFS.flatMap((d) => [
        { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
        { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
      ]),
      apps: [
        ...MFG_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'mfg_mrp', category: 'manufacturing', nameZh: '缺料分析', nameEn: 'Material Shortage', icon: 'AlertOutlined', color: '#2f54eb', route: '/mfg/mrp', status: 'ready', perm: 'mfg:mo:view', sort: 5 },
      ],
    });
  }
}
