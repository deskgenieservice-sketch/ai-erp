// ============================================================
// 预算与超支控制(P1)
//   部门费用预算单 dept_budget(YB):部门 × 费用科目 × 财年 12 个月,审批通过后成为该部门该财年的当前预算;
//     预算调整 = 新建一版再审批,通过后替换旧版(与项目成本预算同一套路)。
//   项目成本预算:沿用工程的成本预算单 cost_budget(按成本项,项目全周期累计)。
//   占用怎么算:不在各单据里写死,而是试算单据的凭证规则 —— 借记了哪些科目、哪个部门 / 项目、多少本位币,
//     所以报销、差旅、付款申请、对下结算、领料……凡是有凭证规则的单据都能统一控制,工程项目上的费用转入
//     合同履约成本后自然只占项目预算、不占部门预算。
//   口径:已发生 = 未作废凭证(含待审核);在途 = 审批中的单据 + 已审批还没生成凭证的单据(如等出纳付款);
//     部门预算按行设「年度累计到当月 / 当月」,项目预算按项目全周期累计。
//   控制方式在财务设置 budget:stop 拦截提交 / warn 提醒但允许提交 / none 不控;只在 budget.docTypes 列出的单据提交时检查。
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import type { Db } from '../../common/prisma';
import { bookFiscalStart, companyCurrency, companyOfOrg, deptCurrency, fiscalYearStart } from '../../core/books';
import type { Registry } from '../../core/registry';
import { DocDef } from '../docengine/doc-def';
import { BudgetAction, FinanceSettings, POSTING_RULES, PostingContext } from './posting';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const r2 = (v: number) => Math.round(v * 100) / 100;
const MONTHS = Array.from({ length: 12 }, (_, i) => `m${i + 1}`) as ('m1' | 'm2' | 'm3' | 'm4' | 'm5' | 'm6' | 'm7' | 'm8' | 'm9' | 'm10' | 'm11' | 'm12')[];
const money = z.coerce.number().min(0).max(1e13).default(0);
const ym = (d: Date) => d.toISOString().slice(0, 7);
const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));
/** 科目匹配:本科目或其下级 */
const under = (code: string, parent: string) => code === parent || code.startsWith(`${parent}.`);

// ---------------- 部门费用预算单 ----------------

export const deptBudget: DocDef = {
  code: 'dept_budget', nameZh: '部门费用预算', nameEn: 'Department Budget', prefix: 'YB', perm: 'finance:budget',
  model: 'deptBudget', lineModel: 'deptBudgetLine', plainLines: true,
  sections: [{ key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' }],
  linesTitle: { titleZh: '预算明细(费用科目 × 财年各月,M1 = 财年第 1 个月)', titleEn: 'Budget Lines (account × fiscal month, M1 = first fiscal month)' },
  fields: [
    { key: 'fiscalYear', labelZh: '财年(起始月所在年份)', labelEn: 'Fiscal Year (year it starts)', type: 'number', precision: 0, required: true, section: 'basic', list: true },
    { key: 'version', labelZh: '预算版本', labelEn: 'Version', type: 'text', section: 'basic', list: true },
    { key: 'isActive', labelZh: '当前预算', labelEn: 'Current Budget', type: 'boolean', readonly: true, section: 'basic', list: true },
  ],
  lineColumns: [
    { key: 'accountCode', labelZh: '费用科目(含下级)', labelEn: 'Account (incl. sub-accounts)', type: 'ref', ref: 'budgetAccount', required: true, width: 240, aliases: ['科目', '科目编码'] },
    {
      key: 'control', labelZh: '控制口径', labelEn: 'Control', type: 'select', required: true, width: 130,
      options: [{ value: 'year', labelZh: '年度累计', labelEn: 'Year to date' }, { value: 'month', labelZh: '当月', labelEn: 'Monthly' }],
    },
    ...MONTHS.map((k, i) => ({ key: k, labelZh: `M${i + 1}`, labelEn: `M${i + 1}`, type: 'money' as const, width: 110 })),
    { key: 'amount', labelZh: '全年合计', labelEn: 'Year Total', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({ fiscalYear: z.coerce.number().int().min(2000).max(2100), version: z.string().trim().max(60).nullish().transform((v) => v || null) }),
  lineSchema: z.object({
    accountCode: z.string().trim().regex(/^[0-9.]{1,40}$/),
    control: z.enum(['year', 'month']).default('year'),
    ...Object.fromEntries(MONTHS.map((k) => [k, money])) as Record<(typeof MONTHS)[number], typeof money>,
    remark: z.string().trim().max(200).nullish().transform((v) => v || null),
  }),
  computeLines: async (_db, _h, lines) => lines.map((l) => ({ ...l, amount: MONTHS.reduce((s, k) => s.add(D(l[k])), D(0)) })),
  computeHeader: async (_db, _h, _t, lines) => ({ totalAmount: lines.reduce((s, l) => s.add(MONTHS.reduce((x, k) => x.add(D(l[k])), D(0))), D(0)) }),
  title: (d) => `部门费用预算 ${d.fiscalYear ?? ''} ${d.version ?? ''}`.trim(),
  defaults: () => ({ fiscalYear: new Date().getFullYear() }),
  validate: async (db, d) => {
    // 预算按部门所属公司的本位币编制(占用都是本位币)
    const cur = await deptCurrency(db, String(d.deptId));
    if (d.currency !== cur) throw new BizException('budget.currency', 400, { currency: cur });
    const codes = (d.lines ?? []).map((l) => String(l.accountCode));
    const dup = codes.find((c, i) => codes.indexOf(c) !== i);
    if (dup) throw new BizException('budget.dupAccount', 400, { code: dup });
    // 同一预算里不能既有上级科目又有其下级(占用会重复计)
    const nested = codes.find((c) => codes.some((p) => p !== c && under(c, p)));
    if (nested) throw new BizException('budget.nestedAccount', 400, { code: nested });
    const accounts = await db.account.findMany({ where: { code: { in: codes } }, select: { code: true, category: true, isActive: true } });
    for (const c of codes) {
      const a = accounts.find((x) => x.code === c);
      if (!a || !a.isActive || !['expense', 'cost'].includes(a.category)) throw new BizException('budget.account', 400, { code: c });
    }
    if (D(d.totalAmount).lte(0)) throw new BizException('budget.empty');
  },
  // 审批通过:同部门同财年其他版本失效,本版成为当前预算
  onApproved: async (db, d) => {
    await db.deptBudget.updateMany({ where: { deptId: String(d.deptId), fiscalYear: Number(d.fiscalYear), id: { not: d.id } }, data: { isActive: false } });
    await db.deptBudget.update({ where: { id: d.id }, data: { isActive: true } });
  },
  app: { category: 'finance', icon: 'FundOutlined', color: '#13c2c2', sort: 8 },
  launchGroup: { code: 'finance', nameZh: '财务部', nameEn: 'Finance', color: '#13c2c2' },
};

// ---------------- 占用试算 ----------------

export interface BudgetUse { deptId: string | null; projectId: string | null; accountCode: string; period: string; amount: number }

/** 单据按凭证规则试算出的借方净额(本位币),即这张单据对预算的占用 */
export async function usageOf(db: Db, registry: Registry, settings: FinanceSettings, docType: string, docId: string): Promise<BudgetUse[]> {
  const rule = POSTING_RULES[docType];
  if (!rule) return [];
  const companyId = (await registry.docType(docType)?.companyOf?.(db, docId)) ?? null;
  const draft = await rule(new PostingContext(db, settings, await companyCurrency(db, companyId)), docId);
  if (!draft) return [];
  const period = ym(draft.date);
  const out: BudgetUse[] = [];
  for (const g of draft.groups) {
    for (const l of g.lines) {
      const amount = Number(l.debit) - Number(l.credit);
      if (Math.abs(amount) < 0.005) continue;
      out.push({ deptId: l.deptId ?? null, projectId: l.projectId ?? g.projectId ?? null, accountCode: l.accountCode, period, amount });
    }
  }
  return out;
}

/** 在途单据来源:审批中 + 已审批未生成凭证(prisma 模型名) */
const COMMIT_MODELS: Record<string, string> = {
  expense_claim: 'expenseClaim', travel_claim: 'travelClaim', payment_request: 'paymentRequest', sub_settlement: 'subSettlement',
  material_issue: 'materialIssue', labor_timesheet: 'laborTimesheet', equipment_usage: 'equipmentUsage',
};

/** 预算控制对象:部门预算行 或 项目成本预算行 */
interface Target {
  kind: 'dept' | 'project';
  key: string; // dept:<deptId>:<account>:<from>:<to> / project:<projectId>:<costItem>
  label: string;
  accountCode: string;
  deptId?: string; projectId?: string;
  from?: string; to?: string; // 期间范围(部门);项目为全周期
  budget: number;
  bookCompanyId?: string | null;
  fiscalYear?: number;
}

export class BudgetEngine {
  private commitCache: BudgetUse[] | null = null;

  constructor(private readonly db: Db, private readonly registry: Registry, private readonly settings: FinanceSettings, private readonly excludeDoc?: { docType: string; docId: string }) {}

  /** 部门预算:找部门当前财年预算里覆盖该科目的最具体一行 */
  async deptTarget(deptId: string, accountCode: string, period: string): Promise<Target | null> {
    const companyId = await companyOfOrg(this.db, deptId);
    const book = companyId ? await this.db.accountBook.findFirst({ where: { companyId, type: 'company', isDefault: true }, select: { id: true } }) : null;
    const startMonth = book ? await bookFiscalStart(this.db, book.id) : 1;
    const fyStart = fiscalYearStart(period, startMonth);
    const fiscalYear = Number(fyStart.slice(0, 4));
    const b = await this.db.deptBudget.findFirst({ where: { deptId, fiscalYear, isActive: true, status: 'approved' }, include: { lines: true } });
    if (!b) return null;
    const line = b.lines.filter((l) => under(accountCode, l.accountCode)).sort((x, y) => y.accountCode.length - x.accountCode.length)[0];
    if (!line) return null;
    const k = monthsBetween(fyStart, period) + 1; // 财年第几个月
    const months = line.control === 'month' ? [MONTHS[k - 1]] : MONTHS.slice(0, k);
    const budget = months.reduce((s, m) => s + Number(line[m]), 0);
    const from = line.control === 'month' ? period : fyStart;
    const dept = await this.db.org.findUnique({ where: { id: deptId }, select: { nameZh: true } });
    return {
      kind: 'dept', key: `dept:${deptId}:${line.accountCode}:${from}:${period}`, label: `${dept?.nameZh ?? deptId} ${line.accountCode}(${line.control === 'month' ? period : `${fyStart}~${period}`})`,
      accountCode: line.accountCode, deptId, from, to: period, budget: r2(budget), bookCompanyId: companyId, fiscalYear,
    };
  }

  /** 项目成本预算:当前成本预算里覆盖该科目的成本项(按本位币) */
  async projectTarget(projectId: string, accountCode: string): Promise<Target | null> {
    const b = await this.db.costBudget.findFirst({ where: { projectId, isActive: true, status: 'approved' }, include: { lines: true } });
    if (!b) return null;
    const line = b.lines.find((l) => under(accountCode, l.costItem));
    if (!line) return null;
    const p = await this.db.project.findUnique({ where: { id: projectId }, select: { code: true } });
    return {
      kind: 'project', key: `project:${projectId}:${line.costItem}`, label: `${p?.code ?? projectId} ${line.costItem}`,
      accountCode: line.costItem, projectId, budget: r2(Number(line.budgetAmount) * Number(b.rate)),
    };
  }

  /** 已发生:未作废凭证上的借方净额 */
  async actual(t: Target): Promise<number> {
    const where: Prisma.VoucherLineWhereInput = {
      OR: [{ accountCode: t.accountCode }, { accountCode: { startsWith: `${t.accountCode}.` } }],
      ...(t.kind === 'dept'
        ? { deptId: t.deptId, voucher: { status: { not: 'void' }, period: { gte: t.from, lte: t.to }, ...(t.bookCompanyId ? { book: { OR: [{ companyId: t.bookCompanyId }, { parent: { companyId: t.bookCompanyId } }] } } : {}) } }
        : { projectId: t.projectId, voucher: { status: { not: 'void' } } }),
    };
    const agg = await this.db.voucherLine.aggregate({ where, _sum: { debit: true, credit: true } });
    return r2(Number(agg._sum.debit ?? 0) - Number(agg._sum.credit ?? 0));
  }

  /** 在途单据的全部占用(一次算好缓存;排除正在检查的单据) */
  private async commitments(): Promise<BudgetUse[]> {
    if (this.commitCache) return this.commitCache;
    const out: BudgetUse[] = [];
    for (const docType of this.settings.budget.docTypes) {
      const model = COMMIT_MODELS[docType];
      if (!model) continue;
      const delegate = (this.db as unknown as Record<string, { findMany: (a: unknown) => Promise<{ id: string; status: string }[]> }>)[model];
      const rows = await delegate.findMany({ where: { status: { in: ['approving', 'approved'] } }, select: { id: true, status: true } });
      const approved = rows.filter((r) => r.status === 'approved').map((r) => r.id);
      // 已审批的只有还没生成凭证的才算在途(生成了就进「已发生」);凭证规则没启用的不算(永远不会进账)
      const posted = approved.length && this.settings.enabledDocTypes.includes(docType)
        ? new Set((await this.db.voucher.findMany({ where: { sourceType: docType, sourceId: { in: approved }, status: { not: 'void' } }, select: { sourceId: true }, distinct: ['sourceId'] })).map((v) => v.sourceId))
        : new Set(approved);
      for (const r of rows) {
        if (this.excludeDoc && this.excludeDoc.docType === docType && this.excludeDoc.docId === r.id) continue;
        if (r.status === 'approved' && posted.has(r.id)) continue;
        try {
          out.push(...(await usageOf(this.db, this.registry, this.settings, docType, r.id)));
        } catch {
          // 试算失败的单据(科目没配好等)不计在途,由凭证生成失败清单暴露
        }
      }
    }
    this.commitCache = out;
    return out;
  }

  /** 在途:落在该控制对象上的在途占用 */
  async committed(t: Target): Promise<number> {
    const rows = (await this.commitments()).filter((u) => this.hits(t, u));
    return r2(rows.reduce((s, u) => s + u.amount, 0));
  }

  hits(t: Target, u: BudgetUse) {
    if (!under(u.accountCode, t.accountCode)) return false;
    if (t.kind === 'dept') return u.deptId === t.deptId && u.period >= t.from! && u.period <= t.to!;
    return u.projectId === t.projectId;
  }

  /** 一组占用涉及的控制对象(同一行可能同时受部门预算和项目预算控制) */
  async targetsFor(uses: BudgetUse[]) {
    const map = new Map<string, Target>();
    for (const u of uses) {
      if (u.amount <= 0) continue;
      if (u.deptId) { const t = await this.deptTarget(u.deptId, u.accountCode, u.period); if (t) map.set(t.key, t); }
      if (u.projectId) { const t = await this.projectTarget(u.projectId, u.accountCode); if (t) map.set(t.key, t); }
    }
    return [...map.values()];
  }
}

export interface BudgetCheckRow { kind: 'dept' | 'project'; label: string; budget: number; actual: number; committed: number; current: number; available: number; over: number; action: BudgetAction }

/** 检查一张单据的预算占用;返回每个控制对象的情况(over > 0 = 超支) */
export async function checkDoc(db: Db, registry: Registry, settings: FinanceSettings, docType: string, docId: string, preUses?: BudgetUse[]): Promise<BudgetCheckRow[]> {
  const uses = preUses ?? (await usageOf(db, registry, settings, docType, docId));
  const eng = new BudgetEngine(db, registry, settings, { docType, docId });
  const rows: BudgetCheckRow[] = [];
  for (const t of await eng.targetsFor(uses)) {
    const current = r2(uses.filter((u) => eng.hits(t, u)).reduce((s, u) => s + u.amount, 0));
    const [actual, committed] = [await eng.actual(t), await eng.committed(t)];
    const available = r2(t.budget - actual - committed);
    rows.push({
      kind: t.kind, label: t.label, budget: t.budget, actual, committed, current, available,
      over: r2(Math.max(0, current - available)), action: t.kind === 'dept' ? settings.budget.deptAction : settings.budget.projectAction,
    });
  }
  return rows;
}

/** 提交前检查:超支且方式为 stop → 拦截;warn → 返回提醒 */
export function budgetGuard(registry: Registry, loadSettings: () => Promise<FinanceSettings>) {
  return async (db: Db, docType: string, docId: string): Promise<string[]> => {
    const settings = await loadSettings();
    if (!settings.budget.docTypes.includes(docType)) return [];
    if (settings.budget.deptAction === 'none' && settings.budget.projectAction === 'none') return [];
    // 试算失败(科目没配好等)不拦提交:与在途口径一致,审批后凭证生成失败会进失败清单暴露,不让配置问题卡住业务
    let uses: BudgetUse[];
    try {
      uses = await usageOf(db, registry, settings, docType, docId);
    } catch (e) {
      return [`预算未校验:本单凭证规则试算失败(${e instanceof Error ? e.message : String(e)}),请检查财务科目设置`];
    }
    const rows = (await checkDoc(db, registry, settings, docType, docId, uses)).filter((r) => r.over > 0.005 && r.action !== 'none');
    const params = (r: BudgetCheckRow) => ({ target: r.label, budget: r.budget, actual: r.actual, committed: r.committed, current: r.current, over: r.over });
    const stop = rows.find((r) => r.action === 'stop');
    if (stop) throw new BizException('budget.exceeded', 400, params(stop));
    return rows.map((r) => `预算超支:${r.label} 预算 ${r.budget},已发生 ${r.actual},在途 ${r.committed},本单 ${r.current},超出 ${r.over}`);
  };
}

/** 预算执行表:某公司(或全部)某财年各部门预算行,截至 period 的预算、已发生、在途、可用 */
export async function deptExecution(db: Db, registry: Registry, settings: FinanceSettings, q: { fiscalYear: number; period: string; deptIds?: string[] }) {
  const budgets = await db.deptBudget.findMany({
    where: { fiscalYear: q.fiscalYear, isActive: true, status: 'approved', ...(q.deptIds ? { deptId: { in: q.deptIds } } : {}) },
    include: { lines: { orderBy: { seq: 'asc' } } }, orderBy: { docNo: 'asc' },
  });
  const eng = new BudgetEngine(db, registry, settings);
  const rows = [];
  for (const b of budgets) {
    const dept = await db.org.findUnique({ where: { id: b.deptId }, select: { nameZh: true, nameEn: true } });
    for (const l of b.lines) {
      const t = await eng.deptTarget(b.deptId, l.accountCode, q.period);
      // 截至期间不在该财年内时不计
      if (!t || t.fiscalYear !== q.fiscalYear) continue;
      const [actual, committed] = [await eng.actual(t), await eng.committed(t)];
      rows.push({
        budgetId: b.id, docNo: b.docNo, deptId: b.deptId, deptNameZh: dept?.nameZh ?? '', deptNameEn: dept?.nameEn ?? '', accountCode: l.accountCode, control: l.control,
        yearBudget: Number(l.amount), budgetToDate: t.budget, actual, committed, available: r2(t.budget - actual - committed),
        rate: t.budget > 0 ? r2(((actual + committed) / t.budget) * 100) : null, currency: b.currency,
      });
    }
  }
  return { fiscalYear: q.fiscalYear, period: q.period, rows };
}

