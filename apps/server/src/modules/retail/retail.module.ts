// 零售模块:注册调价单 / 促销单 / 门店要货单、权限点、工作台应用;提供取价(日结单选商品时预填单价)与商品毛利报表
import './retail.entities';
import { Controller, Get, Module, OnModuleInit, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { companyOfDept } from '../../core/org';
import { Registry } from '../../core/registry';
import { currentCompanyId } from '../../core/request-context';
import { DocEngineService } from '../docengine/doc-engine.service';
import { priceOf, RETAIL_DEFS, RETAIL_REVIEW } from './retail.defs';
import './retail.hints';
import './retail.messages';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const priceQuery = z.object({ storeId: z.string().max(40).optional(), date: isoDate, itemIds: z.string().max(4000) });
const marginQuery = z.object({ from: isoDate, to: isoDate, storeId: z.string().max(40).optional(), all: z.enum(['0', '1']).optional() });

@Controller('retail')
class RetailController {
  constructor(private readonly prisma: PrismaService) {}

  /** 取价:某门店某日各商品的现行价格(含促销价)与会员价 */
  @Get('prices')
  async prices(@Query(new ZodPipe(priceQuery)) q: z.infer<typeof priceQuery>) {
    const db = this.prisma as unknown as Prisma.TransactionClient;
    const at = new Date(`${q.date}T00:00:00.000Z`);
    const out: Record<string, { price: string | null; listPrice: string | null; memberPrice: string | null; promo: boolean }> = {};
    for (const id of q.itemIds.split(',').filter(Boolean).slice(0, 200)) {
      const p = await priceOf(db, q.storeId || null, id, at);
      out[id] = { price: p.price?.toString() ?? null, listPrice: p.list?.price.toString() ?? null, memberPrice: p.list?.memberPrice?.toString() ?? null, promo: p.isPromo };
    }
    return out;
  }

  /**
   * 商品毛利:已审批日结单的明细,按门店 × 商品汇总(本位币):销量、营业额(含税)、不含税收入、成本、毛利、毛利率、让利(标价 − 实售)× 销量
   * ponytail: 直接从单据明细汇总;数据量大了以后按月预汇总
   */
  @Get('item-margin')
  @RequirePerm('retail:report:view')
  async itemMargin(@Query(new ZodPipe(marginQuery)) q: z.infer<typeof marginQuery>) {
    const db = this.prisma as unknown as Prisma.TransactionClient;
    const company = currentCompanyId();
    const stores = [];
    // 默认只看在用门店,all=1 含已停用门店(查历史)
    for (const s of await this.prisma.store.findMany({ where: q.all === '1' ? {} : { isActive: true }, orderBy: { code: 'asc' } })) {
      if ((!q.storeId || s.id === q.storeId) && (!company || (await companyOfDept(db, s.deptId)) === company)) stores.push(s);
    }
    const lines = await this.prisma.dailySettlementLine.findMany({
      where: { doc: { storeId: { in: stores.map((s) => s.id) }, status: 'approved', docDate: { gte: new Date(`${q.from}T00:00:00.000Z`), lte: new Date(`${q.to}T00:00:00.000Z`) } } },
      include: { doc: { select: { storeId: true, rate: true, taxInclusive: true } } },
    });
    type Agg = { storeId: string; itemId: string; qty: Prisma.Decimal; gross: Prisma.Decimal; net: Prisma.Decimal; cost: Prisma.Decimal; discount: Prisma.Decimal; promoQty: Prisma.Decimal };
    const map = new Map<string, Agg>();
    for (const l of lines) {
      const key = `${l.doc.storeId}|${l.itemId}`;
      const a = map.get(key) ?? { storeId: l.doc.storeId, itemId: l.itemId, qty: D(0), gross: D(0), net: D(0), cost: D(0), discount: D(0), promoQty: D(0) };
      const r = l.doc.rate;
      a.qty = a.qty.add(l.qty);
      a.gross = a.gross.add(l.netAmount.add(l.taxAmount).mul(r).toDecimalPlaces(2));
      a.net = a.net.add(l.netAmount.mul(r).toDecimalPlaces(2));
      a.cost = a.cost.add(l.costAmount);
      if (l.listPrice && l.listPrice.gt(l.price)) a.discount = a.discount.add(l.listPrice.sub(l.price).mul(l.qty).mul(r).toDecimalPlaces(2));
      if (l.promo) a.promoQty = a.promoQty.add(l.qty);
      map.set(key, a);
    }
    const items = await this.prisma.item.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.itemId))] } }, select: { id: true, code: true, nameZh: true, nameEn: true, uom: true, isService: true } });
    const s = (v: Prisma.Decimal) => v.toFixed(2);
    return {
      stores: stores.map((x) => ({ id: x.id, code: x.code, nameZh: x.nameZh, nameEn: x.nameEn })),
      items: Object.fromEntries(items.map(({ id, ...x }) => [id, x])),
      rows: [...map.values()].sort((a, b) => b.net.sub(a.net).toNumber()).map((a) => {
        const margin = a.net.sub(a.cost);
        return {
          storeId: a.storeId, itemId: a.itemId, qty: a.qty.toString(), gross: s(a.gross), net: s(a.net), cost: s(a.cost), margin: s(margin),
          marginRate: a.net.gt(0) ? margin.div(a.net).mul(100).toFixed(1) : null, discount: s(a.discount), promoQty: a.promoQty.toString(),
        };
      }),
    };
  }
}

@Module({ controllers: [RetailController] })
export class RetailModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    RETAIL_DEFS.forEach((d) => this.engine.register({ ...d, reviewFacts: d.reviewFacts ?? RETAIL_REVIEW[d.code] }));
    this.registry.registerModule({
      code: 'retail',
      nameZh: '零售业务',
      nameEn: 'Retail',
      permissions: [
        ...RETAIL_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'retail:report:view', nameZh: '商品毛利', nameEn: 'Item margin report' },
        { code: 'retail:settings', nameZh: '零售设置(门店商品上下限)', nameEn: 'Retail settings (store stock levels)' },
      ],
      apps: [
        ...RETAIL_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'retail_margin', category: 'retail', nameZh: '商品毛利', nameEn: 'Item Margin', icon: 'LineChartOutlined', color: '#fa541c', route: '/retail/margin', status: 'ready', perm: 'retail:report:view', module: 'retail', sort: 4 },
      ],
    });
  }
}
