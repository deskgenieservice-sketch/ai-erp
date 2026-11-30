// 制造业模块:注册生产工单 / 生产领料 / 完工入库单据、权限点、工作台应用;提供缺料分析(MRP)
import './mfg.posting';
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
import type { ReviewFactsFn } from '../docengine/doc-def';
import { MFG_DEFS, MFG_REVIEW } from './mfg.defs';
import { allocationFacts, MFG_COST_DEFS } from './mfg-cost.defs';
import './mfg.hints';
import './mfg.messages';

const ALL_DEFS = [...MFG_DEFS, ...MFG_COST_DEFS];
const REVIEW: Record<string, ReviewFactsFn> = { ...MFG_REVIEW, cost_allocation: allocationFacts };

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);

export interface MrpDemand { orderId: string; docNo: string; projectId: string; warehouseId: string; planStart: Date | null; itemId: string; left: Prisma.Decimal; short: Prisma.Decimal; price: Prisma.Decimal }
/** make:物料本身有已审批的 BOM(自制件 / 半成品),缺了开下级工单,不采购 */
export interface MrpItem { itemId: string; need: Prisma.Decimal; stock: Prisma.Decimal; onOrder: Prisma.Decimal; requested: Prisma.Decimal; inProduction: Prisma.Decimal; short: Prisma.Decimal; make: boolean }

/**
 * 缺料分析(MRP 净需求):
 *   需求 = 已审批、未完工、项目在用的工单各用料行的未领用量(需用量 − 已领用)
 *   供给 = 全部仓库现存量 + 在途采购(已审批采购订单未入库量)+ 已申请未下单(采购申请制单 / 审批中 / 已审批且还没下推询价或订单)
 *        + 在制(以该物料为产品、制单 / 审批中 / 已审批的工单的未完工量)
 *   多级 BOM:用料本身有已审批 BOM 的是自制件,缺了生成下级工单;下级工单审批后,它的用料又作为需求进入下一轮分析
 *   按计划开工日先后(没填的排最后)把供给依次分给各工单,分不到的就是该工单的缺料,归到工单的项目
 * ponytail: 采购申请只要下推过询价 / 订单就整单视为已下单(部分下单的剩余量不再计入);现存量不分仓库、不扣安全库存
 */
export async function computeMrp(db: Prisma.TransactionClient | PrismaService, orderIds?: Set<string>) {
  const orders = await db.productionOrder.findMany({
    where: { status: 'approved' }, include: { lines: { orderBy: { seq: 'asc' } } },
    orderBy: [{ planStart: { sort: 'asc', nulls: 'last' } }, { docDate: 'asc' }, { docNo: 'asc' }],
  });
  // 项目已关闭(停用)的工单不再驱动采购 / 生产
  const activeProjects = new Set((await db.project.findMany({ where: { id: { in: [...new Set(orders.map((o) => o.projectId))] }, status: 'active' }, select: { id: true } })).map((p) => p.id));
  const demands: MrpDemand[] = [];
  for (const o of orders) {
    if (o.completedQty.gte(o.qty) || (orderIds && !orderIds.has(o.id)) || !activeProjects.has(o.projectId)) continue;
    for (const l of o.lines) {
      const left = l.qty.sub(l.issuedQty);
      if (left.gt(0)) demands.push({ orderId: o.id, docNo: o.docNo, projectId: o.projectId, warehouseId: o.warehouseId, planStart: o.planStart, itemId: l.itemId, left, short: ZERO, price: l.price });
    }
  }
  const itemIds = [...new Set(demands.map((d) => d.itemId))];
  if (!itemIds.length) return { demands, items: [] as MrpItem[] };
  const [stockRows, poLines, prLines, making, boms] = await Promise.all([
    db.stockMove.groupBy({ by: ['itemId'], where: { itemId: { in: itemIds } }, _sum: { qty: true } }),
    db.purchaseOrderLine.findMany({ where: { itemId: { in: itemIds }, doc: { status: 'approved' } }, select: { itemId: true, qty: true, receivedQty: true } }),
    db.purchaseRequisitionLine.findMany({ where: { itemId: { in: itemIds }, doc: { status: { in: ['draft', 'approving', 'approved'] } } }, select: { itemId: true, qty: true, docId: true } }),
    db.productionOrder.findMany({ where: { productId: { in: itemIds }, status: { in: ['draft', 'approving', 'approved'] } }, select: { productId: true, qty: true, completedQty: true } }),
    db.bom.findMany({ where: { productId: { in: itemIds }, status: 'approved' }, select: { productId: true }, distinct: ['productId'] }),
  ]);
  const ordered = new Set((await db.docLink.findMany({
    where: { fromType: 'purchase_requisition', fromId: { in: [...new Set(prLines.map((l) => l.docId))] }, toType: { in: ['purchase_order', 'purchase_inquiry'] } },
    select: { fromId: true },
  })).map((x) => x.fromId));
  const makeSet = new Set(boms.map((b) => b.productId));
  const items = new Map<string, MrpItem>(itemIds.map((id) => [id, { itemId: id, need: ZERO, stock: ZERO, onOrder: ZERO, requested: ZERO, inProduction: ZERO, short: ZERO, make: makeSet.has(id) }]));
  for (const r of stockRows) items.get(r.itemId)!.stock = Prisma.Decimal.max(ZERO, D(r._sum.qty));
  for (const l of poLines) { const it = items.get(l.itemId)!; it.onOrder = it.onOrder.add(Prisma.Decimal.max(ZERO, l.qty.sub(l.receivedQty))); }
  for (const l of prLines) if (!ordered.has(l.docId)) { const it = items.get(l.itemId)!; it.requested = it.requested.add(l.qty); }
  for (const m of making) { const it = items.get(m.productId)!; it.inProduction = it.inProduction.add(Prisma.Decimal.max(ZERO, m.qty.sub(m.completedQty))); }
  const supply = new Map([...items.values()].map((it) => [it.itemId, it.stock.add(it.onOrder).add(it.requested).add(it.inProduction)]));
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
const orderQuery = reqQuery.extend({ itemId: z.string().min(1).max(40) });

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
    const makeIds = new Set(items.filter((it) => it.make).map((it) => it.itemId));
    // 名称随数据返回:物料 / 项目停用后界面仍能显示
    const [itemRows, projectRows] = await Promise.all([
      this.prisma.item.findMany({ where: { id: { in: items.map((it) => it.itemId) } }, select: { id: true, code: true, nameZh: true, nameEn: true, spec: true, uom: true } }),
      this.prisma.project.findMany({ where: { id: { in: [...projects.keys()] } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
    ]);
    return {
      itemInfo: Object.fromEntries(itemRows.map(({ id, ...x }) => [id, x])),
      projectInfo: Object.fromEntries(projectRows.map(({ id, ...x }) => [id, x])),
      orders: new Set(demands.map((d) => d.orderId)).size,
      items: items.map((it) => ({ itemId: it.itemId, need: s(it.need), stock: s(it.stock), onOrder: s(it.onOrder), requested: s(it.requested), inProduction: s(it.inProduction), short: s(it.short), make: it.make })),
      projects: [...projects.values()].map((p) => ({
        projectId: p.projectId, orders: p.orders, needDate: p.needDate,
        lines: [...p.lines.values()].map((l) => ({ itemId: l.itemId, qty: s(l.qty), price: s(l.price), orders: l.orders, make: makeIds.has(l.itemId) })),
      })),
      canRequisition: hasPerm(u, 'trade:pq:create'),
      canOrder: hasPerm(u, 'mfg:mo:create'),
    };
  }

  /** 按项目的缺料生成采购申请草稿(不入库;前端打开新建页补全后保存,与下推一致) */
  @Get('mrp/requisition')
  @RequirePerm('mfg:mo:view')
  async requisition(@CurrentUser() u: AuthUser, @Query(new ZodPipe(reqQuery)) q: z.infer<typeof reqQuery>) {
    const def = this.engine.def('purchase_requisition');
    const { demands, items } = await computeMrp(this.prisma, await this.visibleOrders(u));
    const make = new Set(items.filter((it) => it.make).map((it) => it.itemId));
    // 自制件不采购(在缺料分析里生成下级工单)
    const mine = demands.filter((d) => d.projectId === q.projectId && d.short.gt(0) && !make.has(d.itemId));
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

  /**
   * 自制件缺料生成下级生产工单草稿:产品 = 该自制件,数量 = 该项目的缺料量,入库仓库取上级工单的仓库,
   * 计划完工 = 上级工单最早计划开工日的前一天(上级没填就留空)
   */
  @Get('mrp/order')
  @RequirePerm('mfg:mo:create')
  async orderDraft(@CurrentUser() u: AuthUser, @Query(new ZodPipe(orderQuery)) q: z.infer<typeof orderQuery>) {
    const { demands, items } = await computeMrp(this.prisma, await this.visibleOrders(u));
    if (!items.find((it) => it.itemId === q.itemId)?.make) throw new BizException('mfg.notMake');
    const mine = demands.filter((d) => d.projectId === q.projectId && d.itemId === q.itemId && d.short.gt(0));
    if (!mine.length) throw new BizException('mfg.noShortage');
    const qty = mine.reduce((t, d) => t.add(d.short), ZERO);
    const first = mine.map((d) => d.planStart).filter((x): x is Date => !!x).sort((a, b) => a.getTime() - b.getTime())[0];
    const planEnd = first ? new Date(first.getTime() - 864e5).toISOString().slice(0, 10) : null;
    const orders = [...new Set(mine.map((d) => d.docNo))];
    return {
      ...(await this.engine.defaults(this.engine.def('production_order'), u)),
      projectId: q.projectId, productId: q.itemId, qty: Number(qty.toFixed(3)), warehouseId: mine[0].warehouseId, planEnd,
      remark: `缺料分析:为生产工单 ${orders.join('、')} 生产自制件`, lines: [],
    };
  }
}

@Module({ controllers: [MfgController] })
export class MfgModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    ALL_DEFS.forEach((d) => this.engine.register({ ...d, reviewFacts: d.reviewFacts ?? REVIEW[d.code] }));
    this.registry.registerModule({
      code: 'manufacturing',
      nameZh: '生产制造',
      nameEn: 'Manufacturing',
      permissions: ALL_DEFS.flatMap((d) => [
        { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
        { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
      ]),
      apps: [
        ...ALL_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'mfg_mrp', category: 'manufacturing', nameZh: '缺料分析', nameEn: 'Material Shortage', icon: 'AlertOutlined', color: '#2f54eb', route: '/mfg/mrp', status: 'ready', perm: 'mfg:mo:view', module: 'mfg', sort: 5 },
      ],
    });
  }
}
