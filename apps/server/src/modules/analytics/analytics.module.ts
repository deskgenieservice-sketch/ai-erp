// ============================================================
// 数据分析:报销看板(后续贸易/工程看板照此模式加)
// 所有统计先套数据权限:部门经理只看到本部门及下级,财务/领导看全部
// AI 解读:把聚合后的数字(不含明细个人信息)交给大模型生成分析说明
// ============================================================
import { Body, Controller, Get, Headers, Injectable, Module, OnModuleInit, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { langFromHeader } from '../../common/i18n';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { DataScopeService } from '../../core/datascope';
import { rateOn } from '../../core/fx';
import { companyCurrency } from '../../core/books';
import { currentCompanyId } from '../../core/request-context';
import { Registry } from '../../core/registry';
import { LlmService, setAiTag } from '../ai/llm.service';
import { bizToday } from '../../core/biz-date';

const filterSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  deptId: z.string().max(40).optional(),
  projectId: z.string().max(40).optional(),
});
type Filter = z.infer<typeof filterSchema>;

const num = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService, private readonly dataScope: DataScopeService) {}

  private async claimWhere(user: AuthUser, f: Filter): Promise<Prisma.ExpenseClaimWhereInput> {
    const scope = await this.dataScope.resolve(user, 'expense_claim');
    return {
      AND: [
        this.dataScope.where(scope, user, { ownerFields: ['createdById', 'claimantId'], deptField: 'deptId' }) as Prisma.ExpenseClaimWhereInput,
        ...(f.from ? [{ docDate: { gte: new Date(f.from) } }] : []),
        ...(f.to ? [{ docDate: { lte: new Date(f.to) } }] : []),
        ...(f.deptId ? [{ deptId: { in: await this.dataScope.descendants([f.deptId]) } }] : []),
        ...(f.projectId ? [{ lines: { some: { projectId: f.projectId } } }] : []),
      ],
    };
  }

  async expense(user: AuthUser, f: Filter) {
    const base = await this.claimWhere(user, f);
    const approved: Prisma.ExpenseClaimWhereInput = { AND: [base, { status: 'approved' }] };
    const approving: Prisma.ExpenseClaimWhereInput = { AND: [base, { status: 'approving' }] };
    const lineWhere: Prisma.ExpenseClaimLineWhereInput = { claim: approved };

    const [agg, pending, monthRows, byDeptRaw, bySubjectRaw, byProjectRaw, byClaimantRaw, statusRaw, orgs, subjects, projects] = await Promise.all([
      this.prisma.expenseClaim.aggregate({ where: approved, _sum: { totalAmount: true }, _count: true, _avg: { totalAmount: true } }),
      this.prisma.expenseClaim.aggregate({ where: approving, _sum: { totalAmount: true }, _count: true }),
      // ponytail: 月度趋势在应用层分桶;数据量超过 10 万张后改成 SQL date_trunc 聚合或物化视图
      this.prisma.expenseClaim.findMany({ where: approved, select: { docDate: true, totalAmount: true } }),
      this.prisma.expenseClaim.groupBy({ by: ['deptId'], where: approved, _sum: { totalAmount: true }, _count: true }),
      this.prisma.expenseClaimLine.groupBy({ by: ['accountCode'], where: lineWhere, _sum: { baseAmount: true } }),
      this.prisma.expenseClaimLine.groupBy({ by: ['projectId'], where: lineWhere, _sum: { baseAmount: true } }),
      this.prisma.expenseClaim.groupBy({ by: ['claimantId'], where: approved, _sum: { totalAmount: true }, _count: true }),
      this.prisma.expenseClaim.groupBy({ by: ['status'], where: base, _count: true }),
      this.prisma.org.findMany({ select: { id: true, nameZh: true, nameEn: true } }),
      this.prisma.account.findMany({ where: { reimbursable: true }, select: { code: true, nameZh: true, nameEn: true } }).then((l) => l.map((a) => ({ id: a.code, nameZh: a.nameZh, nameEn: a.nameEn }))),
      this.prisma.project.findMany({ select: { id: true, nameZh: true, nameEn: true } }),
    ]);

    const months = new Map<string, { amount: number; count: number }>();
    for (const r of monthRows) {
      const m = r.docDate.toISOString().slice(0, 7);
      const cur = months.get(m) ?? { amount: 0, count: 0 };
      cur.amount += num(r.totalAmount);
      cur.count += 1;
      months.set(m, cur);
    }

    const claimantIds = byClaimantRaw.map((r) => r.claimantId);
    const users = await this.prisma.user.findMany({ where: { id: { in: claimantIds } }, select: { id: true, nameZh: true, nameEn: true } });
    const name = <T extends { id: string; nameZh: string; nameEn: string }>(list: T[], id: string | null) => {
      const x = list.find((o) => o.id === id);
      return x ? { nameZh: x.nameZh, nameEn: x.nameEn } : { nameZh: '未指定', nameEn: 'Unassigned' };
    };

    const workflow = await this.workflowStats(base);

    return {
      kpi: {
        totalAmount: num(agg._sum.totalAmount),
        count: agg._count,
        avgAmount: num(agg._avg.totalAmount),
        pendingAmount: num(pending._sum.totalAmount),
        pendingCount: pending._count,
        avgApprovalHours: workflow.avgHours,
      },
      trend: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, ...v })),
      byDept: byDeptRaw.map((r) => ({ id: r.deptId, ...name(orgs, r.deptId), amount: num(r._sum.totalAmount), count: r._count })).sort((a, b) => b.amount - a.amount),
      bySubject: bySubjectRaw.map((r) => ({ id: r.accountCode, ...name(subjects, r.accountCode), amount: num(r._sum.baseAmount) })).sort((a, b) => b.amount - a.amount),
      byProject: byProjectRaw.map((r) => ({ id: r.projectId, ...name(projects, r.projectId), amount: num(r._sum.baseAmount) })).sort((a, b) => b.amount - a.amount),
      topClaimants: byClaimantRaw.map((r) => ({ id: r.claimantId, ...name(users, r.claimantId), amount: num(r._sum.totalAmount), count: r._count })).sort((a, b) => b.amount - a.amount).slice(0, 8),
      byStatus: statusRaw.map((r) => ({ status: r.status, count: r._count })),
      workflow: workflow.steps,
    };
  }

  /**
   * 汇率风险敞口(确定性计算):已审批、未收 / 未付完的外币单据,按币种汇总应收、应付、净敞口(原币)
   * 来源:销售合同(应收)、业主计量单(应收,净额口径)、采购订单(应付)、对下结算单(应付,净额口径)
   * 每笔未实现汇兑损益 = 敞口 ×(最新汇率 − 单据汇率),应收为正向、应付取反;只是估算,不入账
   */
  async fxExposure(user: AuthUser) {
    // ponytail: 集团视图(多公司汇总)下各公司本位币可能不同,这里只按当前公司本位币口径统计,混币敞口没有折算;要做时按公司分组再按 reportCurrency 汇总
    const baseCode = await companyCurrency(this.prisma, currentCompanyId());
    const today = bizToday();
    const scoped = async (docType: string) => ({
      status: 'approved',
      currency: { not: baseCode },
      ...(this.dataScope.where(await this.dataScope.resolve(user, docType), user, { ownerFields: ['createdById', 'ownerId'], deptField: 'deptId' })),
    });
    const [sc, po, om, ss] = await Promise.all([
      this.prisma.salesContract.findMany({ where: await scoped('sales_contract'), select: { id: true, docNo: true, currency: true, rate: true, totalAmount: true, receivedAmount: true, customerId: true } }),
      this.prisma.purchaseOrder.findMany({ where: await scoped('purchase_order'), select: { id: true, docNo: true, currency: true, rate: true, totalAmount: true, paidAmount: true, supplierId: true } }),
      this.prisma.ownerMeasurement.findMany({ where: await scoped('owner_measurement'), select: { id: true, docNo: true, currency: true, rate: true, netAmount: true, receivedAmount: true } }),
      this.prisma.subSettlement.findMany({ where: await scoped('sub_settlement'), select: { id: true, docNo: true, currency: true, rate: true, netAmount: true, paidAmount: true, subcontractorId: true } }),
    ]);
    const partnerIds = [...new Set([...sc.map((r) => r.customerId), ...po.map((r) => r.supplierId), ...ss.map((r) => r.subcontractorId)])];
    const partners = await this.prisma.partner.findMany({ where: { id: { in: partnerIds } }, select: { id: true, nameZh: true, nameEn: true } });
    const pname = new Map(partners.map((p) => [p.id, p]));

    type Raw = { docType: string; docId: string; docNo: string; direction: 'receivable' | 'payable'; currency: string; docRate: number; amount: number; partnerId?: string };
    const raws: Raw[] = [
      ...sc.map((r) => ({ docType: 'sales_contract', docId: r.id, docNo: r.docNo, direction: 'receivable' as const, currency: r.currency, docRate: num(r.rate), amount: num(r.totalAmount) - num(r.receivedAmount), partnerId: r.customerId })),
      ...om.map((r) => ({ docType: 'owner_measurement', docId: r.id, docNo: r.docNo, direction: 'receivable' as const, currency: r.currency, docRate: num(r.rate), amount: num(r.netAmount) - num(r.receivedAmount) })),
      ...po.map((r) => ({ docType: 'purchase_order', docId: r.id, docNo: r.docNo, direction: 'payable' as const, currency: r.currency, docRate: num(r.rate), amount: num(r.totalAmount) - num(r.paidAmount), partnerId: r.supplierId })),
      ...ss.map((r) => ({ docType: 'sub_settlement', docId: r.id, docNo: r.docNo, direction: 'payable' as const, currency: r.currency, docRate: num(r.rate), amount: num(r.netAmount) - num(r.paidAmount), partnerId: r.subcontractorId })),
    ].filter((r) => r.amount > 0.005);

    const latest = new Map<string, number>();
    for (const c of new Set(raws.map((r) => r.currency))) {
      const fx = await rateOn(this.prisma, c, today, baseCode);
      if (fx) latest.set(c, num(fx.rate));
    }
    const r2 = (n: number) => Math.round(n * 100) / 100;
    // 币种已停用或查不到最新汇率时,按单据汇率计(差额为 0),避免整体报错
    const details = raws.map((r) => {
      const latestRate = latest.get(r.currency) ?? r.docRate;
      const baseDiff = r.amount * (latestRate - r.docRate);
      const p = r.partnerId ? pname.get(r.partnerId) : undefined;
      return {
        docType: r.docType, docId: r.docId, docNo: r.docNo, direction: r.direction, currency: r.currency,
        partnerNameZh: p?.nameZh ?? null, partnerNameEn: p?.nameEn ?? null,
        amount: r2(r.amount), docRate: r.docRate, latestRate, baseDiff: r2(baseDiff),
        unrealized: r2(r.direction === 'receivable' ? baseDiff : -baseDiff),
      };
    });

    const byCur = new Map<string, { currency: string; receivable: number; payable: number; latestRate: number; unrealized: number }>();
    for (const d of details) {
      const cur = byCur.get(d.currency) ?? { currency: d.currency, receivable: 0, payable: 0, latestRate: d.latestRate, unrealized: 0 };
      if (d.direction === 'receivable') cur.receivable += d.amount;
      else cur.payable += d.amount;
      cur.unrealized += d.unrealized;
      byCur.set(d.currency, cur);
    }
    const byCurrency = [...byCur.values()]
      .map((c) => ({ currency: c.currency, receivable: r2(c.receivable), payable: r2(c.payable), net: r2(c.receivable - c.payable), latestRate: c.latestRate, unrealized: r2(c.unrealized) }))
      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
    return {
      baseCurrency: baseCode,
      asOf: today,
      byCurrency,
      totalUnrealized: r2(byCurrency.reduce((s, c) => s + c.unrealized, 0)),
      detailCount: details.length,
      details: details.sort((a, b) => b.amount - a.amount).slice(0, 200),
    };
  }

  /** 审批效率:各环节平均耗时(小时)与整单平均审批时长 */
  private async workflowStats(claimWhere: Prisma.ExpenseClaimWhereInput) {
    const ids = (await this.prisma.expenseClaim.findMany({ where: claimWhere, select: { id: true } })).map((c) => c.id);
    if (!ids.length) return { avgHours: 0, steps: [] };
    const [tasks, insts] = await Promise.all([
      this.prisma.wfTask.findMany({
        where: { status: { in: ['approved', 'rejected'] }, instance: { docType: 'expense_claim', docId: { in: ids } } },
        select: { stepNameZh: true, stepNameEn: true, createdAt: true, actedAt: true },
      }),
      this.prisma.wfInstance.findMany({
        where: { docType: 'expense_claim', docId: { in: ids }, status: 'approved', finishedAt: { not: null } },
        select: { createdAt: true, finishedAt: true },
      }),
    ]);
    const hours = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3_600_000;
    const bySteps = new Map<string, { nameZh: string; nameEn: string; total: number; count: number }>();
    for (const t of tasks) {
      if (!t.actedAt) continue;
      const cur = bySteps.get(t.stepNameZh) ?? { nameZh: t.stepNameZh, nameEn: t.stepNameEn, total: 0, count: 0 };
      cur.total += hours(t.createdAt, t.actedAt);
      cur.count += 1;
      bySteps.set(t.stepNameZh, cur);
    }
    const avgHours = insts.length ? insts.reduce((s, i) => s + hours(i.createdAt, i.finishedAt!), 0) / insts.length : 0;
    return {
      avgHours: Number(avgHours.toFixed(1)),
      steps: [...bySteps.values()].map((s) => ({ nameZh: s.nameZh, nameEn: s.nameEn, avgHours: Number((s.total / s.count).toFixed(1)), count: s.count })),
    };
  }
}

@Controller('analytics')
class AnalyticsController {
  constructor(private readonly svc: AnalyticsService, private readonly llm: LlmService) {}

  @Get('expense')
  @RequirePerm('analytics:view')
  expense(@CurrentUser() u: AuthUser, @Query(new ZodPipe(filterSchema)) f: Filter) {
    return this.svc.expense(u, f);
  }

  /** 汇率风险敞口:外币应收 / 应付未结清部分的汇兑影响估算 */
  @Get('fx-exposure')
  @RequirePerm('analytics:view')
  fxExposure(@CurrentUser() u: AuthUser) {
    return this.svc.fxExposure(u);
  }

  /** AI 解读:只把聚合数字给模型,不传单据明细 */
  @Post('expense/insight')
  @RequirePerm('analytics:view')
  async insight(@CurrentUser() u: AuthUser, @Headers('accept-language') al: string, @Body(new ZodPipe(filterSchema)) f: Filter) {
    const lang = langFromHeader(al);
    const data = await this.svc.expense(u, f);
    const pick = (o: { nameZh: string; nameEn: string; amount: number }) => ({ name: lang === 'en-US' ? o.nameEn : o.nameZh, amount: Math.round(o.amount) });
    const summary = {
      period: { from: f.from ?? 'all', to: f.to ?? 'now' },
      currency: 'CNY',
      kpi: data.kpi,
      trend: data.trend.map((t) => ({ month: t.month, amount: Math.round(t.amount), count: t.count })),
      byDept: data.byDept.slice(0, 8).map(pick),
      bySubject: data.bySubject.slice(0, 8).map(pick),
      byProject: data.byProject.slice(0, 8).map(pick),
      workflow: data.workflow,
    };
    setAiTag({ kind: 'analytics' });
    const reply = await this.llm.chat([
      {
        role: 'system',
        content: lang === 'en-US'
          ? 'You are a financial analyst for an engineering & trading company. Based on the aggregated expense data (JSON), write a concise Markdown analysis: 1) key findings 2) trends & anomalies 3) cost-control suggestions 4) approval efficiency. Use the numbers; do not invent data.'
          : '你是工程与贸易企业的财务分析师。根据下面的费用聚合数据(JSON),用 Markdown 写一份简洁分析:1) 关键结论 2) 趋势与异常 3) 费用管控建议 4) 审批效率。必须基于数字,不得编造数据。',
      },
      { role: 'user', content: JSON.stringify(summary) },
    ], { temperature: 0.2 });
    return { reply };
  }
}

@Module({ controllers: [AnalyticsController], providers: [AnalyticsService] })
export class AnalyticsModule implements OnModuleInit {
  constructor(private readonly registry: Registry) {}
  onModuleInit() {
    this.registry.registerModule({
      code: 'analytics',
      nameZh: '数据分析',
      nameEn: 'Analytics',
      permissions: [
        { code: 'analytics:view', nameZh: '查看数据分析看板', nameEn: 'View analytics dashboards' },
        { code: 'ask:use', nameZh: '自然语言查数(按本人数据权限)', nameEn: 'Ask your data (within own data scope)' },
      ],
      apps: [
        { code: 'analytics', category: 'knowledge', nameZh: '费用分析看板', nameEn: 'Expense Analytics', icon: 'FundOutlined', color: '#fa541c', route: '/analytics/expense', status: 'ready', perm: 'analytics:view', sort: 2 },
        { code: 'ask-data', category: 'knowledge', nameZh: '自然语言查数', nameEn: 'Ask Your Data', icon: 'RobotOutlined', color: '#722ed1', route: '/ask', status: 'ready', perm: 'ask:use', sort: 4 },
      ],
    });
  }
}
