// 门店运营模块:注册销售日结单 / 会员储值单、权限点、工作台应用;提供门店日报、会员流水
import './store.posting';
import './store.entities';
import { Controller, Get, Module, OnModuleInit, Param, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { currentCompanyId } from '../../core/request-context';
import { companyOfDept } from '../../core/org';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { PaymentRow, STORE_DEFS, STORE_REVIEW } from './store.defs';
import './store.hints';
import './store.messages';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const dailyQuery = z.object({ from: isoDate, to: isoDate, storeId: z.string().max(40).optional(), all: z.enum(['0', '1']).optional() });

@Controller('store')
class StoreController {
  constructor(private readonly prisma: PrismaService) {}

  /** 当前公司的门店(管理员「全部公司」时为全部):按门店部门所属公司判断;默认只取在用门店,withInactive 时含已停用(查历史) */
  private async storesInScope(withInactive = false) {
    const stores = await this.prisma.store.findMany({ where: withInactive ? {} : { isActive: true }, orderBy: { code: 'asc' } });
    const company = currentCompanyId();
    if (!company) return stores;
    const out = [];
    for (const s of stores) if ((await companyOfDept(this.prisma as unknown as Prisma.TransactionClient, s.deptId)) === company) out.push(s);
    return out;
  }

  /**
   * 门店日报:已审批的日结单与储值单,按门店 × 营业日汇总(本位币):营业额(含税)、不含税收入、税额、销售成本、毛利、毛利率、各收款渠道金额、储值实收
   * ponytail: 直接从单据汇总,不走总账;日结单多了以后改为按月预汇总
   */
  @Get('daily')
  @RequirePerm('store:report:view')
  async daily(@CurrentUser() _u: AuthUser, @Query(new ZodPipe(dailyQuery)) q: z.infer<typeof dailyQuery>) {
    const stores = (await this.storesInScope(q.all === '1')).filter((s) => !q.storeId || s.id === q.storeId);
    const ids = stores.map((s) => s.id);
    const range = { gte: new Date(`${q.from}T00:00:00.000Z`), lte: new Date(`${q.to}T00:00:00.000Z`) };
    const [rows, topups, channels] = await Promise.all([
      this.prisma.dailySettlement.findMany({ where: { storeId: { in: ids }, status: 'approved', docDate: range } }),
      this.prisma.memberTopup.findMany({ where: { storeId: { in: ids }, status: 'approved', docDate: range } }),
      this.prisma.paymentChannel.findMany({ orderBy: [{ sort: 'asc' }, { code: 'asc' }], select: { id: true, code: true, nameZh: true, nameEn: true } }),
    ]);
    type Agg = { storeId: string; date: string; count: number; gross: Prisma.Decimal; net: Prisma.Decimal; tax: Prisma.Decimal; cost: Prisma.Decimal; topup: Prisma.Decimal; channels: Record<string, Prisma.Decimal> };
    const map = new Map<string, Agg>();
    const get = (storeId: string, date: Date) => {
      const key = `${storeId}|${date.toISOString().slice(0, 10)}`;
      const a = map.get(key) ?? { storeId, date: key.split('|')[1], count: 0, gross: D(0), net: D(0), tax: D(0), cost: D(0), topup: D(0), channels: {} };
      map.set(key, a);
      return a;
    };
    for (const r of rows) {
      const a = get(r.storeId, r.docDate);
      a.count += 1;
      a.gross = a.gross.add(r.baseAmount);
      a.net = a.net.add(r.netAmount.mul(r.rate).toDecimalPlaces(2));
      a.tax = a.tax.add(r.taxAmount.mul(r.rate).toDecimalPlaces(2));
      a.cost = a.cost.add(r.costAmount);
      for (const p of (Array.isArray(r.payments) ? r.payments : []) as PaymentRow[]) {
        a.channels[p.channelId] = (a.channels[p.channelId] ?? D(0)).add(D(p.amount).mul(r.rate).toDecimalPlaces(2));
      }
    }
    for (const t of topups) { const a = get(t.storeId, t.docDate); a.topup = a.topup.add(t.baseAmount); }
    const s = (v: Prisma.Decimal) => v.toFixed(2);
    return {
      stores: stores.map((x) => ({ id: x.id, code: x.code, nameZh: x.nameZh, nameEn: x.nameEn })),
      channels,
      rows: [...map.values()].sort((a, b) => (a.date === b.date ? a.storeId.localeCompare(b.storeId) : b.date.localeCompare(a.date))).map((a) => {
        const margin = a.net.sub(a.cost);
        return {
          storeId: a.storeId, date: a.date, count: a.count, gross: s(a.gross), net: s(a.net), tax: s(a.tax), cost: s(a.cost), margin: s(margin),
          marginRate: a.net.gt(0) ? margin.div(a.net).mul(100).toFixed(1) : null, topup: s(a.topup),
          channels: Object.fromEntries(Object.entries(a.channels).map(([k, v]) => [k, s(v)])),
        };
      }),
    };
  }

  /** 会员余额流水(最近 200 条) */
  @Get('members/:id/txns')
  @RequirePerm('store:report:view')
  async memberTxns(@Param('id') id: string) {
    const [m, txns] = await Promise.all([
      this.prisma.member.findUnique({ where: { id }, select: { id: true, code: true, nameZh: true, balance: true, currency: true } }),
      this.prisma.memberTxn.findMany({ where: { memberId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 200 }),
    ]);
    return { member: m, txns };
  }
}

@Module({ controllers: [StoreController] })
export class StoreModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    STORE_DEFS.forEach((d) => this.engine.register({ ...d, reviewFacts: d.reviewFacts ?? STORE_REVIEW[d.code] }));
    this.registry.registerModule({
      code: 'store',
      nameZh: '门店运营',
      nameEn: 'Store Operations',
      permissions: [
        ...STORE_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'store:report:view', nameZh: '门店日报与会员流水', nameEn: 'Store daily report & member ledger' },
        { code: 'store:member:manage', nameZh: '会员档案维护', nameEn: 'Maintain members' },
        { code: 'store:settings', nameZh: '门店设置(门店、收款渠道)', nameEn: 'Store settings (stores, payment channels)' },
      ],
      apps: [
        ...STORE_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'store_daily', category: 'store', nameZh: '门店日报', nameEn: 'Store Daily Report', icon: 'BarChartOutlined', color: '#13c2c2', route: '/store/daily', status: 'ready', perm: 'store:report:view', module: 'store', sort: 3 },
      ],
    });
  }
}
