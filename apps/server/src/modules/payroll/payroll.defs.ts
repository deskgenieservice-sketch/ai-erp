// ============================================================
// 工资表(通用单据引擎配置)+ 工资凭证规则
// 一张工资表 = 一个期间 × 一个发薪币种;每行一名员工(档案见 EmployeeProfile)。
// 保存时服务端按档案与参数重算(payroll-calc.ts),前端只录入固定项 / 奖金 / 其他扣款。
// 审批通过生成计提凭证:
//   借 管理费用-职工薪酬(工程项目员工记 合同履约成本-人工费)= 应发 + 雇主养老金 + NSITF
//   贷 应付职工薪酬(实发)、应交税费-代扣个税、其他应付款-养老金(雇员 + 雇主)/ NHF / NSITF / 代扣社保公积金、其他应收款-员工借款(其他扣款)
// 发放(工资页「标记已发放」)生成凭证:借 应付职工薪酬  贷 银行存款(payroll_payment,手工规则)
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { DocDef } from '../docengine/doc-def';
import type { DraftLine, DraftVoucher, PostingContext } from '../finance/posting';
import { attendancePay, computePay, DEFAULT_PAYROLL_PARAMS, ngTiming, PayrollParams, r2, TaxScheme, Ytd } from './payroll-calc';

type Db = Prisma.TransactionClient;
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const num = (v: unknown) => Number(v ?? 0);
const money = z.coerce.number().min(0).max(1e10).default(0);

export const PAYROLL_PARAMS_KEY = 'payroll:params';

/** 读取工资参数(未保存过用默认值;税档整体替换,不逐项合并) */
export async function payrollParams(db: Db | Prisma.TransactionClient): Promise<PayrollParams> {
  const row = await db.setting.findUnique({ where: { key: PAYROLL_PARAMS_KEY } });
  const v = (row?.value ?? {}) as Partial<PayrollParams>;
  const att = { ...DEFAULT_PAYROLL_PARAMS.attendance, ...(v.attendance ?? {}) };
  return {
    ng: { ...DEFAULT_PAYROLL_PARAMS.ng, ...(v.ng ?? {}) }, cn: { ...DEFAULT_PAYROLL_PARAMS.cn, ...(v.cn ?? {}) },
    attendance: { ...att, otRates: { ...DEFAULT_PAYROLL_PARAMS.attendance.otRates, ...(v.attendance?.otRates ?? {}) } },
  };
}

const lineSchema = z.object({
  userId: z.string().min(1).max(40),
  basic: money, housing: money, transport: money, otherAllowance: money,
  bonus: money, otherDeduction: money,
  // 考勤接工资:应出勤、不带薪天数、三类加班小时(考勤结账后草稿带出,可改);缺勤扣款 / 加班费由服务端按参数算
  shouldDays: money, unpaidDays: money, otWeekday: money, otRestday: money, otHoliday: money,
  remark: z.string().trim().max(200).nullish().transform((v) => v || null),
});

/** 本年此前已审批工资表的累计数(CN 累计预扣、NG 累计预测都用) */
async function ytdOf(db: Db, userId: string, period: string): Promise<Ytd> {
  const rows = await db.payrollLine.findMany({
    where: { userId, payroll: { status: 'approved', period: { gte: `${period.slice(0, 4)}-01`, lt: period } } },
    select: { grossPay: true, bonus: true, overtimePay: true, pensionEE: true, nhf: true, cnDeductions: true, paye: true },
  });
  const sum = (f: (r: (typeof rows)[number]) => unknown) => rows.reduce((s, r) => s + num(f(r)), 0);
  return {
    months: rows.length,
    income: sum((r) => r.grossPay),
    deductions: sum((r) => r.cnDeductions),
    // 加班费与奖金一样按一次性收入计(与 computePay 一致)
    regular: sum((r) => num(r.grossPay) - num(r.bonus) - num(r.overtimePay) - num(r.pensionEE) - num(r.nhf)),
    bonus: sum((r) => num(r.bonus) + num(r.overtimePay)),
    taxWithheld: sum((r) => r.paye),
  };
}

/** 按档案重算每行;qty = 1、price = 应发,单据金额 = 应发合计 */
async function computeLines(db: Db, h: Record<string, unknown>, lines: Record<string, unknown>[]) {
  const period = String(h.period);
  const params = await payrollParams(db);
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const l of lines) {
    const userId = String(l.userId);
    if (seen.has(userId)) throw new BizException('payroll.duplicateEmployee', 400, { user: userId });
    seen.add(userId);
    const p = await db.employeeProfile.findUnique({ where: { userId }, include: { user: { select: { nameZh: true, deptId: true } } } });
    if (!p || !p.isActive) throw new BizException('payroll.noProfile', 400, { user: userId });
    if (p.payCurrency !== h.currency) throw new BizException('payroll.currencyMismatch', 400, { user: p.user.nameZh, currency: p.payCurrency });
    const scheme = p.taxScheme as TaxScheme;
    // 缺勤扣款与加班费:按固定项与考勤天数 / 小时、工资参数里的考勤口径算(服务端算,不信任前端)
    const att = attendancePay({
      basic: num(l.basic), housing: num(l.housing), transport: num(l.transport), otherAllowance: num(l.otherAllowance),
      shouldDays: num(l.shouldDays), unpaidDays: num(l.unpaidDays), otWeekday: num(l.otWeekday), otRestday: num(l.otRestday), otHoliday: num(l.otHoliday),
    }, params.attendance);
    const r = computePay({
      scheme, basic: num(l.basic), housing: num(l.housing), transport: num(l.transport), otherAllowance: num(l.otherAllowance),
      bonus: num(l.bonus), otherDeduction: num(l.otherDeduction), pensionEnabled: p.pensionEnabled, nhfEnabled: p.nhfEnabled,
      annualRent: num(p.annualRent), cnSocialEE: num(p.cnSocialEE), cnSpecialDeduction: num(p.cnSpecialDeduction),
      absenceDeduction: att.absenceDeduction, overtimePay: att.overtimePay,
    }, params, scheme === 'NONE' ? undefined : await ytdOf(db, userId, period), ngTiming(period, p.joinDate, p.leaveDate));
    if (r.netPay < 0) throw new BizException('payroll.negativeNet', 400, { user: p.user.nameZh });
    out.push({
      ...l, absenceDeduction: att.absenceDeduction, overtimePay: att.overtimePay, qty: 1, price: r.grossPay, empNo: p.empNo, deptId: p.user.deptId, projectId: p.costProjectId, taxScheme: scheme,
      grossPay: r.grossPay, pensionEE: r.pensionEE, nhf: r.nhf, paye: r.paye, netPay: r.netPay, pensionER: r.pensionER, nsitf: r.nsitf,
      cnSocialEE: scheme === 'CN_IIT' ? num(p.cnSocialEE) : 0, taxableMonthly: r.taxableMonthly, cnDeductions: r.cnDeductions,
    });
  }
  return out;
}

export const payroll: DocDef = {
  code: 'payroll', nameZh: '工资表', nameEn: 'Payroll', prefix: 'GZ', perm: 'hr:payroll',
  model: 'payroll', lineModel: 'payrollLine',
  sections: [
    { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
    { key: 'sum', titleZh: '汇总', titleEn: 'Summary' },
  ],
  fields: [
    { key: 'period', labelZh: '工资期间(YYYY-MM)', labelEn: 'Period (YYYY-MM)', type: 'text', required: true, section: 'basic', list: true },
    { key: 'netTotal', labelZh: '实发合计', labelEn: 'Net Pay Total', type: 'money', readonly: true, section: 'sum', list: true },
    { key: 'payeTotal', labelZh: '代扣个税合计', labelEn: 'PAYE / IIT Total', type: 'money', readonly: true, section: 'sum' },
    { key: 'pensionTotal', labelZh: '养老金合计(雇员 + 雇主)', labelEn: 'Pension Total (EE + ER)', type: 'money', readonly: true, section: 'sum' },
    { key: 'employerCost', labelZh: '企业用工成本', labelEn: 'Employer Cost', type: 'money', readonly: true, section: 'sum' },
    { key: 'paidAt', labelZh: '发放日期', labelEn: 'Paid On', type: 'date', readonly: true, section: 'sum', list: true },
  ],
  lineColumns: [
    { key: 'userId', labelZh: '员工', labelEn: 'Employee', type: 'ref', ref: 'user', required: true, width: 140 },
    { key: 'basic', labelZh: '基本工资', labelEn: 'Basic', type: 'number', width: 110, precision: 2 },
    { key: 'housing', labelZh: '住房补贴', labelEn: 'Housing', type: 'number', width: 100, precision: 2 },
    { key: 'transport', labelZh: '交通补贴', labelEn: 'Transport', type: 'number', width: 100, precision: 2 },
    { key: 'otherAllowance', labelZh: '其他补贴', labelEn: 'Other Allow.', type: 'number', width: 100, precision: 2 },
    { key: 'bonus', labelZh: '奖金', labelEn: 'Bonus', type: 'number', width: 100, precision: 2 },
    // 考勤接工资:结账后的月份草稿自动带出;缺勤扣款 / 加班费按工资设置里的考勤口径由服务端算
    { key: 'shouldDays', labelZh: '应出勤天数', labelEn: 'Due Days', type: 'number', width: 100, precision: 1 },
    { key: 'unpaidDays', labelZh: '不带薪天数', labelEn: 'Unpaid Days', type: 'number', width: 100, precision: 1 },
    { key: 'otWeekday', labelZh: '工作日加班(h)', labelEn: 'OT Weekday (h)', type: 'number', width: 110, precision: 2 },
    { key: 'otRestday', labelZh: '休息日加班(h)', labelEn: 'OT Rest Day (h)', type: 'number', width: 110, precision: 2 },
    { key: 'otHoliday', labelZh: '节假日加班(h)', labelEn: 'OT Holiday (h)', type: 'number', width: 110, precision: 2 },
    { key: 'absenceDeduction', labelZh: '缺勤扣款', labelEn: 'Absence Ded.', type: 'money', readonly: true, width: 100 },
    { key: 'overtimePay', labelZh: '加班费', labelEn: 'Overtime Pay', type: 'money', readonly: true, width: 100 },
    { key: 'grossPay', labelZh: '应发', labelEn: 'Gross', type: 'money', readonly: true, width: 110 },
    { key: 'pensionEE', labelZh: '养老金(个人)', labelEn: 'Pension (EE)', type: 'money', readonly: true, width: 100 },
    { key: 'nhf', labelZh: 'NHF', labelEn: 'NHF', type: 'money', readonly: true, width: 90 },
    { key: 'paye', labelZh: '个税', labelEn: 'PAYE / IIT', type: 'money', readonly: true, width: 100 },
    { key: 'otherDeduction', labelZh: '其他扣款', labelEn: 'Other Ded.', type: 'number', width: 100, precision: 2 },
    { key: 'netPay', labelZh: '实发', labelEn: 'Net Pay', type: 'money', readonly: true, width: 110 },
    { key: 'pensionER', labelZh: '养老金(雇主)', labelEn: 'Pension (ER)', type: 'money', readonly: true, width: 100 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
  lineSchema,
  computeLines,
  computeHeader: async (_db, _h, total, lines) => {
    const s = (k: string) => lines.reduce((a, l) => a.add(D(l[k])), D(0));
    return {
      netTotal: s('netPay'), payeTotal: s('paye'), pensionTotal: s('pensionEE').add(s('pensionER')),
      employerCost: total.add(s('pensionER')).add(s('nsitf')),
    };
  },
  validate: async (db, d) => {
    // 同一期间同一员工只能出现在一张有效工资表里(驳回 / 作废的除外)
    const users = (d.lines ?? []).map((l) => String(l.userId));
    const dup = await db.payrollLine.findFirst({
      where: { userId: { in: users }, payroll: { period: String(d.period), id: { not: d.id }, status: { notIn: ['rejected', 'cancelled', 'draft'] } } },
      include: { payroll: { select: { docNo: true } } },
    });
    if (dup) throw new BizException('payroll.periodTaken', 400, { doc: dup.payroll.docNo });
  },
  title: (d: Record<string, unknown>) => `工资 ${d.period}`,
  defaults: () => {
    const now = new Date();
    return { currency: 'NGN', period: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}` };
  },
  app: { category: 'finance', icon: 'WalletOutlined', color: '#eb2f96', sort: 20 },
  launchGroup: { code: 'finance', nameZh: '财务部', nameEn: 'Finance', color: '#13c2c2' },
};

// ---------------- 凭证规则 ----------------

/** 科目设置新增的键(posting.ts 的 DEFAULT_ACCOUNT_KEYS 合并这里) */
export const PAYROLL_ACCOUNT_KEYS = {
  salaryExpense: { code: '6602.11', nameZh: '管理费用-职工薪酬', nameEn: 'Admin expense - staff costs' },
  contractCostLabor: { code: '5401.05', nameZh: '合同履约成本-人工费', nameEn: 'Contract cost - labour' },
  payrollPayable: { code: '2211', nameZh: '应付职工薪酬', nameEn: 'Payroll payable' },
  incomeTaxWithheld: { code: '2221.14', nameZh: '应交税费-代扣个人所得税(PAYE / IIT)', nameEn: 'PAYE / IIT withheld' },
  pensionPayable: { code: '2241.03', nameZh: '其他应付款-养老金', nameEn: 'Pension payable' },
  nhfPayable: { code: '2241.04', nameZh: '其他应付款-住房基金 NHF', nameEn: 'NHF payable' },
  nsitfPayable: { code: '2241.05', nameZh: '其他应付款-NSITF', nameEn: 'NSITF payable' },
  socialPayable: { code: '2241.06', nameZh: '其他应付款-代扣社保公积金', nameEn: 'Social insurance withheld' },
};

/** 工资计提:按(项目, 部门)分组,同组内各科目合计后折本位币一次,应付职工薪酬取差额保证平衡 */
export async function payrollRule(ctx: PostingContext, id: string): Promise<DraftVoucher | null> {
  const p = await ctx.db.payroll.findUnique({ where: { id }, include: { lines: true } });
  if (!p || !p.lines.length) return null;
  const cur = { currency: p.currency, rate: p.rate };
  const s = `工资 ${p.period}`;
  const byGroup = new Map<string, typeof p.lines>();
  for (const l of p.lines) {
    const k = `${l.projectId ?? ''}|${l.deptId ?? ''}`;
    byGroup.set(k, [...(byGroup.get(k) ?? []), l]);
  }
  // 多个分组属于同一项目时合并成一组(帐套按项目定)
  const groups = new Map<string | null, DraftLine[]>();
  for (const [k, ls] of byGroup) {
    const [projectId, deptId] = k.split('|').map((x) => x || null);
    const sum = (key: string) => ls.reduce((a, l) => a + num((l as unknown as Record<string, unknown>)[key]), 0);
    const aux = { projectId, deptId };
    // 工程项目记合同履约成本-人工费;项目类型注册了人工科目的(制造:生产工人记生产成本-直接人工,完工入库时结转)记该科目;其余记管理费用
    const expense = (await ctx.isEngProject(projectId)) ? ctx.account('contractCostLabor') : (await ctx.projectKindAccount(projectId, 'labor')) ?? ctx.account('salaryExpense');
    const credits: DraftLine[] = [];
    const add = (label: string, key: string, amount: number) => { if (r2(amount)) credits.push(ctx.cr(`${s} ${label}`, ctx.account(key), r2(amount), cur, aux)); };
    add('代扣个税', 'incomeTaxWithheld', sum('paye'));
    add('养老金', 'pensionPayable', sum('pensionEE') + sum('pensionER'));
    add('NHF', 'nhfPayable', sum('nhf'));
    add('NSITF', 'nsitfPayable', sum('nsitf'));
    add('代扣社保公积金', 'socialPayable', sum('cnSocialEE'));
    // 其他扣款冲员工借款:该科目按员工核算,逐人出分录
    for (const l of ls) {
      const amt = r2(num(l.otherDeduction));
      if (amt) credits.push(ctx.cr(`${s} 其他扣款`, ctx.account('employeeLoan'), amt, cur, { ...aux, employeeId: l.userId }));
    }
    const dr = ctx.dr(`${s} 计提`, expense, r2(sum('grossPay') + sum('pensionER') + sum('nsitf')), cur, aux);
    const payable = ctx.cr(`${s} 应付工资`, ctx.account('payrollPayable'), r2(sum('netPay')), cur, aux);
    // 本位币尾差落在应付职工薪酬上
    payable.credit = credits.reduce((a, x) => a.sub(x.credit), dr.debit);
    const g = groups.get(projectId) ?? [];
    g.push(dr, payable, ...credits);
    groups.set(projectId, g);
  }
  return {
    date: new Date(Date.UTC(Number(p.period.slice(0, 4)), Number(p.period.slice(5, 7)), 0)),
    summary: s, sourceNo: p.docNo, attachments: 0,
    groups: [...groups].map(([projectId, lines]) => ({ projectId, lines })),
  };
}

/** 工资发放:docId = 工资表id|资金账户id;借 应付职工薪酬(按部门 / 项目)  贷 银行存款 */
export async function payrollPaymentRule(ctx: PostingContext, docId: string): Promise<DraftVoucher | null> {
  const [id, bankAccountId] = docId.split('|');
  const p = await ctx.db.payroll.findUnique({ where: { id }, include: { lines: true } });
  if (!p || !p.paidAt) return null;
  const cur = { currency: p.currency, rate: p.rate };
  const s = `发放工资 ${p.period}`;
  const bank = await ctx.bank(p.currency, bankAccountId || null);
  const byKey = new Map<string, number>();
  for (const l of p.lines) {
    const k = `${l.projectId ?? ''}|${l.deptId ?? ''}`;
    byKey.set(k, (byKey.get(k) ?? 0) + num(l.netPay));
  }
  const groups = new Map<string | null, DraftLine[]>();
  for (const [k, amt] of byKey) {
    if (!r2(amt)) continue;
    const [projectId, deptId] = k.split('|').map((x) => x || null);
    const g = groups.get(projectId) ?? [];
    g.push(ctx.dr(s, ctx.account('payrollPayable'), r2(amt), cur, { projectId, deptId }), ctx.cr(s, bank, r2(amt), cur, { projectId }));
    groups.set(projectId, g);
  }
  if (!groups.size) return null;
  return { date: p.paidAt, summary: s, sourceNo: p.docNo, attachments: 0, groups: [...groups].map(([projectId, lines]) => ({ projectId, lines })) };
}

export const PAYROLL_DEFS = [payroll];
