// 餐饮模块:注册中央厨房加工单 / 厨房领用单 / 团餐结算单、权限点、工作台应用;
// 菜品成本卡与菜单分析(/catering/dish-cost)、食材成本率与理论 / 实际用料差异(/catering/food-cost)
import './catering.posting';
import './catering.entities';
import { Controller, Get, Module, OnModuleInit, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { rateOn } from '../../core/fx';
import { companyOfDept } from '../../core/org';
import { Registry } from '../../core/registry';
import { currentCompanyId } from '../../core/request-context';
import { companyCurrency } from '../../core/books';
import { DocEngineService } from '../docengine/doc-engine.service';
import { unitQtyOf } from '../bom/bom.defs';
import { storePriceOf } from '../store/price-hooks';
import { stockBalance } from '../trade/stock-cost';
import { CATERING_DEFS, CATERING_REVIEW } from './catering.defs';
import './catering.hints';
import './catering.messages';

type Db = Prisma.TransactionClient;
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const query = z.object({ from: isoDate, to: isoDate, storeId: z.string().max(40).optional(), all: z.enum(['0', '1']).optional() });
const s2 = (v: Prisma.Decimal) => v.toFixed(2);
/** 算作餐饮的门店:类型是餐厅 / 食堂 / 酒店,或日结按配方扣原料 */
const CATERING_KINDS = ['catering', 'canteen', 'hotel'];

type Bom = Prisma.BomGetPayload<{ include: { lines: true } }>;

@Controller('catering')
class CateringController {
  constructor(private readonly prisma: PrismaService) {}

  private get db(): Db {
    return this.prisma as unknown as Db;
  }

  /** 当前公司的餐饮门店(默认只看在用门店,all=1 含已停用) */
  private async stores(all: boolean) {
    const company = currentCompanyId();
    const out = [];
    for (const s of await this.prisma.store.findMany({ where: all ? {} : { isActive: true }, orderBy: { code: 'asc' } })) {
      if (!CATERING_KINDS.includes(s.kind) && s.consume !== 'recipe') continue;
      if (company && (await companyOfDept(this.db, s.deptId)) !== company) continue;
      out.push(s);
    }
    return out;
  }

  /** 各产品的现行配方(已审批、日期最新的版本) */
  private async currentBoms() {
    const rows = await this.prisma.bom.findMany({ where: { status: 'approved' }, orderBy: [{ docDate: 'desc' }, { docNo: 'desc' }], include: { lines: { orderBy: { seq: 'asc' } } } });
    const map = new Map<string, Bom>();
    for (const b of rows) if (!map.has(b.productId)) map.set(b.productId, b);
    return map;
  }

  /**
   * 菜品成本卡与菜单分析(本位币):
   *   份成本 = Σ 配方单位用量(含损耗)× 食材单位成本;食材单位成本取门店仓库移动加权成本,没库存取全公司平均,
   *   再没有就按它自己的配方往下算(半成品),都没有记为「缺成本」
   *   售价取期末日的价格表(含促销),按商品默认销项税率换成不含税,再折本位币;食材成本率 = 份成本 ÷ 不含税售价
   *   菜单分析(销量 × 毛利,Kasavana-Smith):销量 ≥ 平均销量 70% 为「受欢迎」,单份毛利 ≥ 加权平均为「高毛利」
   */
  @Get('dish-cost')
  @RequirePerm('catering:report:view')
  async dishCost(@Query(new ZodPipe(query)) q: z.infer<typeof query>) {
    const stores = await this.stores(q.all === '1');
    // 未指定门店时默认取「按配方扣原料」的门店(食堂通常不按菜品日结)
    const store = stores.find((s) => s.id === q.storeId) ?? stores.find((s) => s.consume === 'recipe') ?? stores[0];
    if (!store) return { stores: [], storeId: null, dishes: [], items: {} };
    const at = new Date(`${q.to}T00:00:00.000Z`);
    const boms = await this.currentBoms();
    const sales = await this.prisma.dailySettlementLine.findMany({
      where: { doc: { storeId: store.id, status: 'approved', docDate: { gte: new Date(`${q.from}T00:00:00.000Z`), lte: at } } },
      select: { itemId: true, qty: true, netAmount: true, doc: { select: { rate: true } } },
    });
    const sold = new Map<string, { qty: Prisma.Decimal; net: Prisma.Decimal }>();
    for (const l of sales) {
      const x = sold.get(l.itemId) ?? { qty: ZERO, net: ZERO };
      sold.set(l.itemId, { qty: x.qty.add(l.qty), net: x.net.add(l.netAmount.mul(l.doc.rate).toDecimalPlaces(2)) });
    }
    // 单位成本(带缓存,半成品按配方递归,最多 5 层)
    const cache = new Map<string, Prisma.Decimal | null>();
    const unitCost = async (itemId: string, depth = 0): Promise<Prisma.Decimal | null> => {
      if (cache.has(itemId)) return cache.get(itemId)!;
      cache.set(itemId, null); // 防配方循环引用
      let c: Prisma.Decimal | null = null;
      const bal = store.warehouseId ? await stockBalance(this.db, itemId, store.warehouseId) : null;
      if (bal && bal.qty.gt(0)) c = bal.amount.div(bal.qty);
      if (!c) {
        const g = await this.prisma.stockMove.aggregate({ where: { itemId }, _sum: { qty: true, amount: true } });
        if (g._sum.qty && g._sum.qty.gt(0)) c = (g._sum.amount ?? ZERO).div(g._sum.qty);
      }
      if (!c && depth < 5 && boms.has(itemId)) {
        const b = boms.get(itemId)!;
        let sum: Prisma.Decimal | null = ZERO;
        for (const l of b.lines) {
          const u = await unitCost(l.itemId, depth + 1);
          if (!u) { sum = null; break; }
          sum = sum.add(unitQtyOf(l, b.baseQty).mul(u));
        }
        c = sum;
      }
      cache.set(itemId, c);
      return c;
    };
    const candidates = [...boms.keys()];
    const itemRows = await this.prisma.item.findMany({ where: { id: { in: [...candidates, ...[...boms.values()].flatMap((b) => b.lines.map((l) => l.itemId))] } }, select: { id: true, code: true, nameZh: true, nameEn: true, uom: true, salesTaxCode: true } });
    const items = new Map(itemRows.map((i) => [i.id, i]));
    const taxRates = new Map((await this.prisma.taxCode.findMany({ select: { code: true, rate: true } })).map((t) => [t.code, t.rate]));
    const baseCode = await companyCurrency(this.db, currentCompanyId());
    const dishes = [];
    for (const id of candidates) {
      const p = await storePriceOf(this.db, store.id, id, at);
      const s = sold.get(id);
      if (!p.price && !s) continue; // 没定价也没卖过的(如半成品)不列
      const b = boms.get(id)!;
      const parts = [];
      let cost: Prisma.Decimal | null = ZERO;
      for (const l of b.lines) {
        const qty = unitQtyOf(l, b.baseQty);
        const u = await unitCost(l.itemId);
        const c = u ? qty.mul(u).toDecimalPlaces(4) : null;
        if (!c) cost = null;
        else if (cost) cost = cost.add(c);
        parts.push({ itemId: l.itemId, qty: qty.toString(), unitCost: u?.toFixed(4) ?? null, cost: c?.toFixed(4) ?? null });
      }
      const cur = p.promo?.currency ?? p.list?.currency;
      const fx = cur ? await rateOn(this.db, cur, at, baseCode) : null;
      const it = items.get(id);
      const tr = it?.salesTaxCode ? taxRates.get(it.salesTaxCode) ?? ZERO : ZERO;
      const net = p.price && fx ? p.price.div(D(1).add(tr.div(100))).mul(fx.rate).toDecimalPlaces(2) : null;
      const margin = net && cost ? net.sub(cost) : null;
      dishes.push({
        itemId: id, bomNo: b.docNo, price: p.price?.toString() ?? null, currency: cur ?? null, promo: p.isPromo, netPrice: net ? s2(net) : null,
        cost: cost ? cost.toFixed(2) : null, margin: margin ? s2(margin) : null, costRate: net && cost && net.gt(0) ? cost.div(net).mul(100).toFixed(1) : null,
        soldQty: s?.qty.toString() ?? '0', revenue: s ? s2(s.net) : '0.00', parts,
      });
    }
    // 菜单分析:只对有销量且算得出毛利的菜品分类
    const rated = dishes.filter((x) => Number(x.soldQty) > 0 && x.margin !== null);
    const totalQty = rated.reduce((s, x) => s + Number(x.soldQty), 0);
    const avgQty = rated.length ? totalQty / rated.length : 0;
    const wMargin = totalQty ? rated.reduce((s, x) => s + Number(x.margin) * Number(x.soldQty), 0) / totalQty : 0;
    const out = dishes.map((x) => {
      if (!rated.includes(x)) return { ...x, klass: null };
      const popular = Number(x.soldQty) >= avgQty * 0.7;
      const profitable = Number(x.margin) >= wMargin;
      return { ...x, klass: popular ? (profitable ? 'star' : 'plowhorse') : profitable ? 'puzzle' : 'dog' };
    }).sort((a, b) => Number(b.soldQty) - Number(a.soldQty));
    return {
      stores: stores.map((s) => ({ id: s.id, code: s.code, nameZh: s.nameZh, nameEn: s.nameEn })), storeId: store.id,
      avgQty: avgQty.toFixed(1), weightedMargin: wMargin.toFixed(2), dishes: out,
      items: Object.fromEntries(itemRows.map(({ id, ...x }) => [id, x])),
    };
  }

  /**
   * 食材成本率与理论 / 实际用料差异(本位币,按门店仓库的库存流水):
   *   理论耗用 = 日结按配方扣的原料;领用 = 厨房领用单;盘点差异 = 盘点单调整(正数 = 盘亏,即实际比理论多用的)
   *   实际耗用 = 理论 + 领用 + 盘点差异;收入 = 日结不含税 + 团餐结算不含税;成本率 = 耗用 ÷ 收入
   * ponytail: 盘点差异按盘点单日期落在期间内计,期间最好以盘点日为界
   */
  @Get('food-cost')
  @RequirePerm('catering:report:view')
  async foodCost(@Query(new ZodPipe(query)) q: z.infer<typeof query>) {
    const from = new Date(`${q.from}T00:00:00.000Z`);
    const to = new Date(`${q.to}T00:00:00.000Z`);
    const stores = (await this.stores(q.all === '1')).filter((s) => !q.storeId || s.id === q.storeId);
    const range = { gte: from, lte: to };
    const summaries = [];
    const rows = [];
    const itemIds = new Set<string>();
    for (const s of stores) {
      const [ds, gm] = await Promise.all([
        this.prisma.dailySettlement.findMany({ where: { storeId: s.id, status: 'approved', docDate: range }, select: { netAmount: true, rate: true } }),
        this.prisma.groupMeal.findMany({ where: { storeId: s.id, status: 'approved', docDate: range }, select: { netAmount: true, rate: true } }),
      ]);
      const revenue = [...ds, ...gm].reduce((t, x) => t.add(x.netAmount.mul(x.rate).toDecimalPlaces(2)), ZERO);
      const groupRevenue = gm.reduce((t, x) => t.add(x.netAmount.mul(x.rate).toDecimalPlaces(2)), ZERO);
      const moves = s.warehouseId ? await this.prisma.stockMove.groupBy({
        by: ['itemId', 'docType'], where: { warehouseId: s.warehouseId, moveDate: range, docType: { in: ['daily_settlement', 'kitchen_issue', 'stock_count'] } },
        _sum: { qty: true, amount: true },
      }) : [];
      type Agg = { theoQty: Prisma.Decimal; theo: Prisma.Decimal; issueQty: Prisma.Decimal; issue: Prisma.Decimal; varQty: Prisma.Decimal; variance: Prisma.Decimal };
      const per = new Map<string, Agg>();
      for (const m of moves) {
        const a = per.get(m.itemId) ?? { theoQty: ZERO, theo: ZERO, issueQty: ZERO, issue: ZERO, varQty: ZERO, variance: ZERO };
        const qty = (m._sum.qty ?? ZERO).neg();
        const amt = (m._sum.amount ?? ZERO).neg();
        if (m.docType === 'daily_settlement') { a.theoQty = a.theoQty.add(qty); a.theo = a.theo.add(amt); }
        if (m.docType === 'kitchen_issue') { a.issueQty = a.issueQty.add(qty); a.issue = a.issue.add(amt); }
        if (m.docType === 'stock_count') { a.varQty = a.varQty.add(qty); a.variance = a.variance.add(amt); }
        per.set(m.itemId, a);
      }
      let theo = ZERO; let issue = ZERO; let variance = ZERO;
      for (const [itemId, a] of per) {
        itemIds.add(itemId);
        theo = theo.add(a.theo); issue = issue.add(a.issue); variance = variance.add(a.variance);
        const actualQty = a.theoQty.add(a.issueQty).add(a.varQty);
        rows.push({
          storeId: s.id, itemId, theoQty: a.theoQty.toString(), theo: s2(a.theo), issueQty: a.issueQty.toString(), issue: s2(a.issue),
          varQty: a.varQty.toString(), variance: s2(a.variance), actualQty: actualQty.toString(), actual: s2(a.theo.add(a.issue).add(a.variance)),
          varRate: a.theoQty.gt(0) ? a.varQty.div(a.theoQty).mul(100).toFixed(1) : null,
        });
      }
      const actual = theo.add(issue).add(variance);
      summaries.push({
        storeId: s.id, code: s.code, nameZh: s.nameZh, nameEn: s.nameEn, revenue: s2(revenue), groupRevenue: s2(groupRevenue),
        theo: s2(theo), issue: s2(issue), variance: s2(variance), actual: s2(actual),
        theoRate: revenue.gt(0) ? theo.div(revenue).mul(100).toFixed(1) : null, actualRate: revenue.gt(0) ? actual.div(revenue).mul(100).toFixed(1) : null,
      });
    }
    const items = await this.prisma.item.findMany({ where: { id: { in: [...itemIds] } }, select: { id: true, code: true, nameZh: true, nameEn: true, uom: true } });
    rows.sort((a, b) => Number(b.variance) - Number(a.variance));
    return { stores: summaries, rows, items: Object.fromEntries(items.map(({ id, ...x }) => [id, x])) };
  }
}

@Module({ controllers: [CateringController] })
export class CateringModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    CATERING_DEFS.forEach((d) => this.engine.register({ ...d, reviewFacts: d.reviewFacts ?? CATERING_REVIEW[d.code] }));
    this.registry.registerModule({
      code: 'catering',
      nameZh: '餐饮业务',
      nameEn: 'Catering',
      permissions: [
        ...CATERING_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'catering:report:view', nameZh: '菜品成本卡与食材成本率', nameEn: 'Dish costing & food cost reports' },
        { code: 'catering:master:manage', nameZh: '餐饮设置(团餐餐标)', nameEn: 'Catering settings (group meal rates)' },
      ],
      apps: [
        ...CATERING_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'catering_cost', category: 'catering', nameZh: '餐饮成本分析', nameEn: 'Food Cost Analysis', icon: 'PieChartOutlined', color: '#eb2f96', route: '/catering/cost', status: 'ready', perm: 'catering:report:view', module: 'catering', sort: 4 },
      ],
    });
  }
}
