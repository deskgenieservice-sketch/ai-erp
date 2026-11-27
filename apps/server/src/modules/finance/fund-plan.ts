// ============================================================
// 资金计划(P1)
//   ① 合同收付款计划:销售合同 / 主合同 = 收款,采购订单 / 分包合同 = 付款。计划不走审批,财务或合同经办人直接改,改动记审计日志。
//      已收付按合同实际收付(收付款单审批时回写合同 / 计量单 / 结算单)按到期先后自动冲抵,不用手工核销。
//   ② 资金预测:按币种分开,期初 = 资金账户对应科目的原币余额;
//      + 已批待收付(收付款类单据已审批、出纳还没确认,记在最前)+ 应付报销款余额(员工报销已入账未付)
//      + 合同计划未收付(逾期的单列一栏,按「马上要收付」计入第一栏余额)
//      未排计划的合同余额列「未排期」,不进滚动余额(不知道哪天发生)。
//      ponytail: 没签合同的日常收支(工资、税费、房租)不在预测里;以后可从经营计划 / 工资表 / 税务日历补。
// ============================================================
import { Body, Controller, Get, Injectable, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { companyOfOrg } from '../../core/books';
import { AuditService } from '../../core/core.module';
import { DocAccessService } from '../../core/doc-access';
import { rateOn } from '../../core/fx';
import { Registry } from '../../core/registry';
import { companyBookWhere } from '../../core/request-context';
import { checkDoc, deptExecution } from './budget';
import { VoucherService } from './voucher.service';

const r2 = (v: number) => Math.round(v * 100) / 100;
const day = (d: Date) => d.toISOString().slice(0, 10);
const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const today = () => day(new Date());

// contract_approval:合同商法里直进财务的合同(租赁 / 服务 / 用工等,ARCHITECTURE §20);经业务单进财务的不在此列,以免与主合同等重复计算
export const CONTRACT_TYPES = ['sales_contract', 'purchase_order', 'main_contract', 'sub_contract', 'contract_approval'] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

interface ContractInfo {
  type: ContractType; id: string; docNo: string; status: string; docDate: string; currency: string; totalAmount: number;
  direction: 'in' | 'out'; partnerId: string; deptId: string; ownerId: string; createdById: string; actual: number;
}

const planLine = z.object({
  term: z.string().trim().min(1).max(60),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  percent: z.coerce.number().min(0).max(100).nullish().transform((v) => (v === undefined ? null : v)),
  amount: z.coerce.number().positive().max(1e13),
  remark: z.string().trim().max(200).nullish().transform((v) => v || null),
});
export const planSchema = z.object({ lines: z.array(planLine).max(100) });
const contractType = z.enum(CONTRACT_TYPES);

@Injectable()
export class FundPlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vouchers: VoucherService,
    private readonly audit: AuditService,
    private readonly access: DocAccessService,
    private readonly registry: Registry,
  ) {}

  // ---------------- 合同 ----------------

  /** 合同基本信息 + 实际已收 / 已付(原币,含已审批待出纳确认的收付款单) */
  async contract(type: ContractType, id: string): Promise<ContractInfo> {
    const pick = <T extends { docNo: string; status: string; docDate: Date; currency: string; totalAmount: Prisma.Decimal; deptId: string; ownerId: string; createdById: string }>(c: T | null) => {
      if (!c) throw new BizException('common.notFound', 404);
      return { id, type, docNo: c.docNo, status: c.status, docDate: day(c.docDate), currency: c.currency, totalAmount: Number(c.totalAmount), deptId: c.deptId, ownerId: c.ownerId, createdById: c.createdById };
    };
    const sumOf = async (p: PromiseLike<{ _sum?: unknown }>, k: string) => Number(((await p)._sum as Record<string, Prisma.Decimal | null> | undefined)?.[k] ?? 0);
    switch (type) {
      case 'sales_contract': {
        const c = await this.prisma.salesContract.findUnique({ where: { id } });
        return { ...pick(c), direction: 'in', partnerId: c!.customerId, actual: Number(c!.receivedAmount) };
      }
      case 'purchase_order': {
        const c = await this.prisma.purchaseOrder.findUnique({ where: { id } });
        return { ...pick(c), direction: 'out', partnerId: c!.supplierId, actual: Number(c!.paidAmount) };
      }
      case 'main_contract': {
        const c = await this.prisma.mainContract.findUnique({ where: { id } });
        const base = pick(c);
        const actual = (await sumOf(this.prisma.ownerMeasurement.aggregate({ where: { contractId: id, status: 'approved' }, _sum: { receivedAmount: true } }), 'receivedAmount'))
          + (await sumOf(this.prisma.retentionRelease.aggregate({ where: { contractId: id, contractKind: 'main', status: 'approved' }, _sum: { settledAmount: true } }), 'settledAmount'));
        return { ...base, direction: 'in', partnerId: c!.clientId, actual: r2(actual) };
      }
      case 'contract_approval': {
        const c = await this.prisma.contractApproval.findUnique({ where: { id } });
        if (c && c.financeMode !== 'direct') throw new BizException('contract.notDirect');
        // 计划上限按现行合同额(含补充合同)
        const base = pick(c ? { ...c, totalAmount: c.currentAmount } : null);
        return { ...base, direction: c!.incomeExpense === 'income' ? 'in' : 'out', partnerId: c!.counterpartyId, actual: Number(c!.settledAmount) };
      }
      case 'sub_contract': {
        const c = await this.prisma.subContract.findUnique({ where: { id } });
        const base = pick(c);
        const actual = (await sumOf(this.prisma.subSettlement.aggregate({ where: { contractId: id, status: 'approved' }, _sum: { paidAmount: true } }), 'paidAmount'))
          + (await sumOf(this.prisma.retentionRelease.aggregate({ where: { contractId: id, contractKind: 'sub', status: 'approved' }, _sum: { settledAmount: true } }), 'settledAmount'));
        return { ...base, direction: 'out', partnerId: c!.subcontractorId, actual: r2(actual) };
      }
    }
  }

  /** 计划行按到期先后冲抵实际收付:已结清 / 部分 / 逾期 / 未到期 */
  allocate(lines: { dueDate: Date; amount: Prisma.Decimal }[], actual: number) {
    let left = actual;
    const t = today();
    return lines.map((l) => {
      const amount = Number(l.amount);
      const settled = r2(Math.min(amount, Math.max(0, left)));
      left = r2(left - settled);
      const remaining = r2(amount - settled);
      const status = remaining <= 0.005 ? 'settled' : day(l.dueDate) < t ? 'overdue' : settled > 0 ? 'partial' : 'open';
      return { settled, remaining, status };
    });
  }

  private canEdit(user: AuthUser, c: ContractInfo) {
    return hasPerm(user, 'finance:fundplan:edit') || c.ownerId === user.id || c.createdById === user.id;
  }

  async get(user: AuthUser, type: ContractType, id: string) {
    if (!(await this.access.canView(user, type, id))) throw new BizException('common.forbidden', 403);
    const c = await this.contract(type, id);
    const rows = await this.prisma.contractPaymentPlan.findMany({ where: { contractType: type, contractId: id }, orderBy: [{ dueDate: 'asc' }, { seq: 'asc' }] });
    const alloc = this.allocate(rows, c.actual);
    const planned = r2(rows.reduce((s, r) => s + Number(r.amount), 0));
    return {
      contract: { ...c, ownerId: undefined, createdById: undefined },
      lines: rows.map((r, i) => ({ id: r.id, seq: r.seq, term: r.term, dueDate: day(r.dueDate), percent: r.percent === null ? null : Number(r.percent), amount: Number(r.amount), remark: r.remark, ...alloc[i] })),
      planned, unplanned: r2(Math.max(0, c.totalAmount - planned)), canEdit: this.canEdit(user, c),
    };
  }

  async save(user: AuthUser, type: ContractType, id: string, input: z.infer<typeof planSchema>) {
    if (!(await this.access.canView(user, type, id))) throw new BizException('common.forbidden', 403);
    const c = await this.contract(type, id);
    if (!this.canEdit(user, c)) throw new BizException('common.forbidden', 403);
    const total = r2(input.lines.reduce((s, l) => s + l.amount, 0));
    if (total > c.totalAmount + 0.01) throw new BizException('fundplan.overTotal', 400, { total, contract: c.totalAmount });
    const before = await this.prisma.contractPaymentPlan.findMany({ where: { contractType: type, contractId: id }, orderBy: { seq: 'asc' } });
    const sorted = [...input.lines].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    await this.prisma.$transaction([
      this.prisma.contractPaymentPlan.deleteMany({ where: { contractType: type, contractId: id } }),
      this.prisma.contractPaymentPlan.createMany({
        data: sorted.map((l, i) => ({ contractType: type, contractId: id, seq: i + 1, term: l.term, dueDate: toDate(l.dueDate), percent: l.percent, amount: l.amount, remark: l.remark, updatedById: user.id })),
      }),
    ]);
    await this.audit.log(user.id, 'finance.fundplan.save', `${type}:${id}`, {
      docNo: c.docNo,
      before: before.map((r) => ({ term: r.term, dueDate: day(r.dueDate), amount: Number(r.amount) })),
      after: sorted.map((l) => ({ term: l.term, dueDate: l.dueDate, amount: l.amount })),
    });
    return this.get(user, type, id);
  }

  /** 按付款条件模板生成计划行(不保存,前端确认后再保存);金额按比例分摊,尾差落最后一行 */
  async fromTemplate(user: AuthUser, type: ContractType, id: string, code: string) {
    if (!(await this.access.canView(user, type, id))) throw new BizException('common.forbidden', 403);
    const c = await this.contract(type, id);
    const tpl = (await this.vouchers.settings()).paymentTermTemplates.find((t) => t.code === code);
    if (!tpl) throw new BizException('common.notFound', 404);
    let used = 0;
    return tpl.terms.map((t, i) => {
      const last = i === tpl.terms.length - 1;
      const amount = last ? r2(c.totalAmount * tpl.terms.reduce((s, x) => s + x.percent, 0) / 100 - used) : r2((c.totalAmount * t.percent) / 100);
      used = r2(used + amount);
      const due = new Date(toDate(c.docDate).getTime() + t.days * 86400000);
      return { term: t.term, dueDate: day(due), percent: t.percent, amount, remark: null };
    }).filter((l) => l.amount > 0);
  }

  async templates() {
    return (await this.vouchers.settings()).paymentTermTemplates;
  }

  // ---------------- 资金预测 ----------------

  /** 当前公司范围(集团视图 = null 不限) */
  private scopeCompanies(): string[] | null {
    return companyBookWhere().companyId?.in ?? null;
  }

  private buckets(granularity: 'month' | 'week', n: number) {
    const out: { key: string; from: string; to: string }[] = [];
    const now = new Date(`${today()}T00:00:00.000Z`);
    if (granularity === 'month') {
      for (let i = 0; i < n; i++) {
        const s = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
        const e = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i + 1, 0));
        out.push({ key: day(s).slice(0, 7), from: i === 0 ? day(now) : day(s), to: day(e) });
      }
    } else {
      // 周一为一周开始;第一栏从今天起
      const monday = new Date(now.getTime() - ((now.getUTCDay() + 6) % 7) * 86400000);
      for (let i = 0; i < n; i++) {
        const s = new Date(monday.getTime() + i * 7 * 86400000);
        const e = new Date(s.getTime() + 6 * 86400000);
        out.push({ key: day(s), from: i === 0 ? day(now) : day(s), to: day(e) });
      }
    }
    return out;
  }

  /** 科目原币余额(借 − 贷,按币种;未作废凭证;范围内帐套) */
  private async origBalances(accountCodes: string[], bookIds: string[] | null) {
    if (!accountCodes.length) return new Map<string, number>();
    const rows = await this.prisma.$queryRaw<{ accountCode: string; currency: string; orig: Prisma.Decimal }[]>`
      SELECT l."accountCode", l.currency, SUM(CASE WHEN l.debit <> 0 THEN l."origAmount" ELSE -l."origAmount" END) AS orig
      FROM "VoucherLine" l JOIN "Voucher" v ON v.id = l."voucherId"
      WHERE v.status <> 'void' AND l."accountCode" = ANY(${accountCodes}) ${bookIds ? Prisma.sql`AND v."bookId" = ANY(${bookIds})` : Prisma.empty}
      GROUP BY l."accountCode", l.currency`;
    return new Map(rows.map((r) => [`${r.accountCode}|${r.currency}`, Number(r.orig ?? 0)]));
  }

  async forecast(q: { granularity: 'month' | 'week'; n: number }) {
    const settings = await this.vouchers.settings();
    const scope = this.scopeCompanies();
    const inScope = async (deptId: string | null) => !scope || scope.includes((await companyOfOrg(this.prisma, deptId)) ?? '');
    const buckets = this.buckets(q.granularity, q.n);
    const first = buckets[0].from;
    const last = buckets[buckets.length - 1].to;
    const bucketOf = (d: string) => (d < first ? 'overdue' : d > last ? 'later' : buckets.find((b) => d >= b.from && d <= b.to)?.key ?? 'later');

    type Kind = 'planIn' | 'planOut' | 'pendingIn' | 'pendingOut' | 'payable';
    const items: { kind: Kind; currency: string; amount: number; bucket: string; docType: string; docId: string; docNo: string | null; term?: string; dueDate?: string; route: string | null }[] = [];
    const unscheduled: { currency: string; direction: 'in' | 'out'; amount: number; docType: string; docId: string; docNo: string; route: string | null }[] = [];

    // 期初:资金账户对应科目的原币余额
    const books = scope ? (await this.prisma.accountBook.findMany({ where: companyBookWhere(), select: { id: true } })).map((b) => b.id) : null;
    const banks = await this.prisma.bankAccount.findMany({ where: { isActive: true }, select: { glAccountCode: true, currency: true } });
    const bal = await this.origBalances([...new Set(banks.map((b) => b.glAccountCode))], books);
    const opening = new Map<string, number>();
    for (const b of banks) opening.set(b.currency, r2((opening.get(b.currency) ?? 0) + (bal.get(`${b.glAccountCode}|${b.currency}`) ?? 0)));

    // 应付报销款(员工报销已入账、未付):贷方余额作为马上要付
    const payableAcc = settings.accounts.employeePayable;
    if (payableAcc) {
      const pb = await this.origBalances([payableAcc], books);
      for (const [k, v] of pb) if (v < -0.005) items.push({ kind: 'payable', currency: k.split('|')[1], amount: r2(-v), bucket: 'overdue', docType: 'account', docId: payableAcc, docNo: payableAcc, route: null });
    }

    // 已审批、等出纳确认收付的单据(记账时点为 paid 的单据)
    const sources = this.vouchers.approvedSources();
    for (const dt of this.registry.listDocTypes().filter((d) => d.postOn === 'paid')) {
      for (const { id } of (await sources[dt.code]?.()) ?? []) {
        if (await this.vouchers.dueForPosting(dt.code, id)) continue;
        const idx = await dt.indexDoc?.(id);
        if (!idx || !idx.currency || !(await inScope(idx.deptId ?? null))) continue;
        items.push({ kind: dt.code === 'receipt' ? 'pendingIn' : 'pendingOut', currency: idx.currency, amount: r2(Number(idx.amount ?? 0)), bucket: 'overdue', docType: dt.code, docId: id, docNo: idx.docNo ?? null, route: dt.route(id) });
      }
    }

    // 合同计划(只算已审批的合同)
    const plans = await this.prisma.contractPaymentPlan.findMany({ orderBy: [{ dueDate: 'asc' }, { seq: 'asc' }] });
    const byContract = new Map<string, typeof plans>();
    for (const p of plans) {
      const k = `${p.contractType}|${p.contractId}`;
      byContract.set(k, [...(byContract.get(k) ?? []), p]);
    }
    const approvedContracts: { type: ContractType; id: string }[] = [
      ...(await this.prisma.salesContract.findMany({ where: { status: 'approved' }, select: { id: true } })).map((c) => ({ type: 'sales_contract' as const, id: c.id })),
      ...(await this.prisma.purchaseOrder.findMany({ where: { status: 'approved' }, select: { id: true } })).map((c) => ({ type: 'purchase_order' as const, id: c.id })),
      ...(await this.prisma.mainContract.findMany({ where: { status: 'approved', finalSettledAt: null }, select: { id: true } })).map((c) => ({ type: 'main_contract' as const, id: c.id })),
      ...(await this.prisma.subContract.findMany({ where: { status: 'approved', finalSettledAt: null }, select: { id: true } })).map((c) => ({ type: 'sub_contract' as const, id: c.id })),
      ...(await this.prisma.contractApproval.findMany({ where: { status: 'approved', financeMode: 'direct' }, select: { id: true } })).map((c) => ({ type: 'contract_approval' as const, id: c.id })),
    ];
    for (const ref of approvedContracts) {
      const c = await this.contract(ref.type, ref.id);
      if (!(await inScope(c.deptId))) continue;
      const lines = byContract.get(`${ref.type}|${ref.id}`) ?? [];
      const route = this.registry.docType(ref.type)?.route(ref.id) ?? null;
      const alloc = this.allocate(lines, c.actual);
      lines.forEach((l, i) => {
        if (alloc[i].remaining <= 0.005) return;
        items.push({ kind: c.direction === 'in' ? 'planIn' : 'planOut', currency: c.currency, amount: alloc[i].remaining, bucket: bucketOf(day(l.dueDate)), docType: ref.type, docId: ref.id, docNo: c.docNo, term: l.term, dueDate: day(l.dueDate), route });
      });
      const planned = lines.reduce((s, l) => s + Number(l.amount), 0);
      const rest = r2(c.totalAmount - Math.max(planned, c.actual));
      if (rest > 0.005) unscheduled.push({ currency: c.currency, direction: c.direction, amount: rest, docType: ref.type, docId: ref.id, docNo: c.docNo, route });
    }

    // 汇总:每个币种 × 栏
    const keys = ['overdue', ...buckets.map((b) => b.key)];
    const currencies = [...new Set([...opening.keys(), ...items.map((i) => i.currency), ...unscheduled.map((u) => u.currency)])].sort();
    const kinds: Kind[] = ['pendingIn', 'pendingOut', 'payable', 'planIn', 'planOut'];
    const out = [];
    for (const cur of currencies) {
      const rows = Object.fromEntries(kinds.map((k) => [k, keys.map((b) => r2(items.filter((i) => i.currency === cur && i.kind === k && i.bucket === b).reduce((s, i) => s + i.amount, 0)))])) as Record<Kind, number[]>;
      const net = keys.map((_, j) => r2(rows.pendingIn[j] + rows.planIn[j] - rows.pendingOut[j] - rows.payable[j] - rows.planOut[j]));
      let run = opening.get(cur) ?? 0;
      const closing = net.map((v) => (run = r2(run + v)));
      const later = items.filter((i) => i.currency === cur && i.bucket === 'later');
      out.push({
        currency: cur, opening: r2(opening.get(cur) ?? 0), rows, net, closing,
        firstNegative: keys[closing.findIndex((v) => v < -0.005)] ?? null,
        laterIn: r2(later.filter((i) => i.kind === 'planIn').reduce((s, i) => s + i.amount, 0)),
        laterOut: r2(later.filter((i) => i.kind === 'planOut').reduce((s, i) => s + i.amount, 0)),
        unscheduledIn: r2(unscheduled.filter((u) => u.currency === cur && u.direction === 'in').reduce((s, u) => s + u.amount, 0)),
        unscheduledOut: r2(unscheduled.filter((u) => u.currency === cur && u.direction === 'out').reduce((s, u) => s + u.amount, 0)),
      });
    }

    // 折成集团报告币种的合计(按今天汇率;缺汇率的币种列出来,不计入合计)
    const report = settings.reportCurrency;
    const missingRate: string[] = [];
    const total = { opening: 0, net: keys.map(() => 0), closing: keys.map(() => 0) };
    for (const c of out) {
      const fx = c.currency === report ? { rate: new Prisma.Decimal(1) } : await rateOn(this.prisma, c.currency, toDate(today()), report);
      if (!fx) { missingRate.push(c.currency); continue; }
      const k = Number(fx.rate);
      total.opening = r2(total.opening + c.opening * k);
      c.net.forEach((v, j) => { total.net[j] = r2(total.net[j] + v * k); });
      c.closing.forEach((v, j) => { total.closing[j] = r2(total.closing[j] + v * k); });
    }
    return {
      granularity: q.granularity, today: today(), reportCurrency: report,
      buckets: [{ key: 'overdue', from: null, to: null }, ...buckets], currencies: out, total, missingRate,
      items: items.slice(0, 3000), unscheduled: unscheduled.slice(0, 1000),
    };
  }
}

@Controller('finance')
export class FundPlanController {
  constructor(private readonly svc: FundPlanService, private readonly prisma: PrismaService, private readonly registry: Registry, private readonly vouchers: VoucherService, private readonly access: DocAccessService) {}

  /** 部门预算执行表:截至 period(默认本月)的预算、已发生、在途、可用;只看当前公司范围内的部门 */
  @Get('budget/execution')
  @RequirePerm('finance:budget:view')
  async budgetExecution(@Query(new ZodPipe(z.object({ fiscalYear: z.coerce.number().int().min(2000).max(2100), period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }))) q: { fiscalYear: number; period?: string }) {
    const scope = companyBookWhere().companyId?.in ?? null;
    const budgets = await this.prisma.deptBudget.findMany({ where: { fiscalYear: q.fiscalYear, isActive: true }, select: { deptId: true } });
    const deptIds: string[] = [];
    for (const b of budgets) if (!scope || scope.includes((await companyOfOrg(this.prisma, b.deptId)) ?? '')) deptIds.push(b.deptId);
    return deptExecution(this.prisma, this.registry, await this.vouchers.settings(), { fiscalYear: q.fiscalYear, period: q.period ?? today().slice(0, 7), deptIds });
  }

  /** 某张单据的预算占用情况(审批时查看) */
  @Get('budget/check/:docType/:id')
  async budgetCheck(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string) {
    if (!(await this.access.canView(u, docType, id))) throw new BizException('common.forbidden', 403);
    return checkDoc(this.prisma, this.registry, await this.vouchers.settings(), docType, id);
  }

  @Get('payment-term-templates')
  templates() {
    return this.svc.templates();
  }

  @Get('payment-plans/:type/:id')
  get(@CurrentUser() u: AuthUser, @Param('type', new ZodPipe(contractType)) type: ContractType, @Param('id') id: string) {
    return this.svc.get(u, type, id);
  }

  @Put('payment-plans/:type/:id')
  save(@CurrentUser() u: AuthUser, @Param('type', new ZodPipe(contractType)) type: ContractType, @Param('id') id: string, @Body(new ZodPipe(planSchema)) dto: z.infer<typeof planSchema>) {
    return this.svc.save(u, type, id, dto);
  }

  @Post('payment-plans/:type/:id/from-template')
  fromTemplate(@CurrentUser() u: AuthUser, @Param('type', new ZodPipe(contractType)) type: ContractType, @Param('id') id: string, @Body(new ZodPipe(z.object({ code: z.string().min(1).max(30) }))) dto: { code: string }) {
    return this.svc.fromTemplate(u, type, id, dto.code);
  }

  @Get('cash-forecast')
  @RequirePerm('finance:fundplan:view')
  forecast(@Query(new ZodPipe(z.object({ granularity: z.enum(['month', 'week']).default('month'), n: z.coerce.number().int().min(1).max(26).default(6) }))) q: { granularity: 'month' | 'week'; n: number }) {
    return this.svc.forecast(q);
  }
}
