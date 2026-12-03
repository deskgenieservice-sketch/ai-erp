// ============================================================
// 工资计算(纯函数,不读库;参数来自 Setting payroll:params,可在工资设置里改)
// 两套个税口径,按员工档案 taxScheme 选择:
//   NG_PAYE  尼日利亚 Nigeria Tax Act 2025(2026-01-01 起):累计预测法
//            固定月应税 r = 固定月薪 − 雇员养老金 − NHF;N = 本年在职月数(按入职 / 离职日期),k = 本年已发薪月数(含本月)
//            预测年应税 P = 本年已发固定应税 + r ×(N − k + 1 中尚未发的月数)− 租金减免(年租金 × 20%,上限 ₦500,000)
//            截至本月应扣 = PIT(P) × k / N + [PIT(P + 本年累计奖金) − PIT(P)];本月 PAYE = 截至本月应扣 − 本年已扣(不为负)
//            工资不变时每月 = PIT(P) / N;年中调薪 / 补发自动在当月追补;奖金当月一次扣足
//            养老金(PRA 2014)基数 = 基本工资 + 住房 + 交通,雇员 8% / 雇主 10%;NHF = 基本工资 × 2.5%;NSITF 雇主 1% × 应发
//   CN_IIT   中国居民个人工资薪金累计预扣法:
//            累计应纳税所得额 = 累计收入 − 累计减除费用(5000 × 月数)− 累计专项扣除(个人社保公积金)− 累计专项附加扣除
//            本月预扣 = 累计应纳税所得额 × 预扣率 − 速算扣除数 − 已预扣
//   NONE     不代扣个税(如外部顾问另行处理)
// ponytail: NG 多扣不退(本月应扣为负时记 0,差额在后续月份自然冲抵);年终离职等情况的最终汇算仍需人工核对。
// ============================================================

export type TaxScheme = 'NG_PAYE' | 'CN_IIT' | 'NONE';

export interface Band { upTo: number | null; rate: number }
export interface CnBracket { upTo: number | null; rate: number; quick: number }

export interface PayrollParams {
  ng: {
    /** 累进税档,upTo 为累计应税额上限(null = 以上) */
    bands: Band[];
    rentReliefRate: number;
    rentReliefCap: number;
    pensionEERate: number;
    pensionERRate: number;
    nhfRate: number;
    nsitfRate: number;
  };
  cn: {
    monthlyThreshold: number;
    brackets: CnBracket[];
  };
  /** 考勤接工资(docs/ARCHITECTURE.md §25) */
  attendance: AttendancePayParams;
}

export interface AttendancePayParams {
  /** 计薪天数口径:should = 当月应出勤天数(考勤月结);fixed = 固定天数 */
  dayBasis: 'should' | 'fixed';
  fixedDays: number;
  /** 每天工时(算加班时薪) */
  hoursPerDay: number;
  /** 加班倍率:工作日 / 休息日 / 节假日 */
  otRates: { weekday: number; restday: number; holiday: number };
  /** 是否按不带薪天数(旷工 + 事假)扣工资 */
  deductAbsence: boolean;
}

export const DEFAULT_PAYROLL_PARAMS: PayrollParams = {
  ng: {
    bands: [
      { upTo: 800_000, rate: 0 },
      { upTo: 3_000_000, rate: 15 },
      { upTo: 12_000_000, rate: 18 },
      { upTo: 25_000_000, rate: 21 },
      { upTo: 50_000_000, rate: 23 },
      { upTo: null, rate: 25 },
    ],
    rentReliefRate: 20,
    rentReliefCap: 500_000,
    pensionEERate: 8,
    pensionERRate: 10,
    nhfRate: 2.5,
    nsitfRate: 1,
  },
  cn: {
    monthlyThreshold: 5000,
    brackets: [
      { upTo: 36_000, rate: 3, quick: 0 },
      { upTo: 144_000, rate: 10, quick: 2520 },
      { upTo: 300_000, rate: 20, quick: 16920 },
      { upTo: 420_000, rate: 25, quick: 31920 },
      { upTo: 660_000, rate: 30, quick: 52920 },
      { upTo: 960_000, rate: 35, quick: 85920 },
      { upTo: null, rate: 45, quick: 181920 },
    ],
  },
  attendance: { dayBasis: 'should', fixedDays: 21.75, hoursPerDay: 8, otRates: { weekday: 1.5, restday: 2, holiday: 3 }, deductAbsence: true },
};

export const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** 累进税额(超额累进) */
export function progressiveTax(taxable: number, bands: Band[]): number {
  let tax = 0;
  let floor = 0;
  for (const b of bands) {
    if (taxable <= floor) break;
    const top = b.upTo === null ? taxable : Math.min(taxable, b.upTo);
    tax += ((top - floor) * b.rate) / 100;
    if (b.upTo === null) break;
    floor = b.upTo;
  }
  return tax;
}

/** 累计预扣法:累计应纳税所得额对应的累计税额 */
export function cnCumulativeTax(taxable: number, brackets: CnBracket[]): number {
  if (taxable <= 0) return 0;
  const b = brackets.find((x) => x.upTo === null || taxable <= x.upTo) ?? brackets[brackets.length - 1];
  return Math.max(0, (taxable * b.rate) / 100 - b.quick);
}

export interface PayInput {
  scheme: TaxScheme;
  basic: number;
  housing: number;
  transport: number;
  otherAllowance: number;
  /** 一次性收入(奖金 / 加班等),不计养老金基数 */
  bonus: number;
  /** 其他扣款(税后,如冲借款) */
  otherDeduction: number;
  pensionEnabled: boolean;
  nhfEnabled: boolean;
  /** NG:年租金(租金减免用) */
  annualRent: number;
  /** CN:每月个人社保公积金、专项附加扣除 */
  cnSocialEE: number;
  cnSpecialDeduction: number;
  /** 缺勤扣款(按比例减少固定工资,养老金 / NHF 基数同比例减少),见 attendancePay */
  absenceDeduction?: number;
  /** 加班费:进应发与计税(按一次性收入计),不进养老金基数 */
  overtimePay?: number;
}

/** 由考勤月结数据算缺勤扣款与加班费 */
export function attendancePay(
  a: { basic: number; housing: number; transport: number; otherAllowance: number; shouldDays: number; unpaidDays: number; otWeekday: number; otRestday: number; otHoliday: number },
  ap: AttendancePayParams,
): { absenceDeduction: number; overtimePay: number } {
  const days = ap.dayBasis === 'should' && a.shouldDays > 0 ? a.shouldDays : ap.fixedDays;
  if (!(days > 0)) return { absenceDeduction: 0, overtimePay: 0 };
  const fixed = a.basic + a.housing + a.transport + a.otherAllowance;
  const absenceDeduction = ap.deductAbsence ? r2(Math.min(fixed, (fixed / days) * Math.max(0, a.unpaidDays))) : 0;
  const hourly = ap.hoursPerDay > 0 ? a.basic / days / ap.hoursPerDay : 0;
  const overtimePay = r2(hourly * (a.otWeekday * ap.otRates.weekday + a.otRestday * ap.otRates.restday + a.otHoliday * ap.otRates.holiday));
  return { absenceDeduction, overtimePay };
}

/** 累计计算需要的本年此前数据(同一员工本年已审批工资表,不含本期) */
export interface Ytd {
  /** 本年此前已发薪月数 */
  months: number;
  /** CN:累计收入 / 累计减除 */
  income: number;
  deductions: number;
  /** NG:累计固定月应税(应发 − 奖金 − 养老金 − NHF)、累计奖金 */
  regular: number;
  bonus: number;
  taxWithheld: number;
}
/** @deprecated 兼容旧名 */
export type CnYtd = Ytd;

/** NG 预测法需要的在职信息:本期月份(1-12)与本年在职月数 */
export interface NgTiming {
  month: number;
  /** 本年在职月数(入职月 / 1 月 起,到离职月 / 12 月 止) */
  employedMonths: number;
  /** 本期之后本年还会在职的月数 */
  remaining: number;
}

/** 由期间与入职 / 离职日期算在职月数 */
export function ngTiming(period: string, joinDate: Date | null, leaveDate: Date | null): NgTiming {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  const first = joinDate && joinDate.getUTCFullYear() === year ? joinDate.getUTCMonth() + 1 : 1;
  const last = leaveDate && leaveDate.getUTCFullYear() === year ? leaveDate.getUTCMonth() + 1 : 12;
  return { month, employedMonths: Math.max(1, last - first + 1), remaining: Math.max(0, last - month) };
}

export interface PayResult {
  grossPay: number;
  pensionEE: number;
  nhf: number;
  paye: number;
  netPay: number;
  pensionER: number;
  nsitf: number;
  /** 本月计税依据(NG:年化应税 / 12 + 奖金;CN:本月应纳税所得额增量),供工资条展示 */
  taxableMonthly: number;
  /** CN:本月计入累计的减除项合计(下月 YTD 用) */
  cnDeductions: number;
}

export function computePay(p: PayInput, params: PayrollParams, ytd?: Ytd, timing?: NgTiming): PayResult {
  const fullFixed = p.basic + p.housing + p.transport + p.otherAllowance;
  const absence = Math.min(Math.max(p.absenceDeduction ?? 0, 0), fullFixed);
  // 缺勤按比例减少固定工资各项,养老金 / NHF 基数同比例
  const ratio = fullFixed > 0 ? (fullFixed - absence) / fullFixed : 1;
  const fixed = fullFixed - absence;
  const ot = Math.max(p.overtimePay ?? 0, 0);
  const grossPay = r2(fixed + p.bonus + ot);
  const ng = params.ng;
  const bht = p.basic + p.housing + p.transport;
  const pensionOf = (base: number, rate: number) => (p.pensionEnabled ? r2((base * rate) / 100) : 0);
  const nhfOf = (basic: number) => (p.nhfEnabled ? r2((basic * ng.nhfRate) / 100) : 0);
  const pensionEE = pensionOf(bht * ratio, ng.pensionEERate);
  const pensionER = pensionOf(bht * ratio, ng.pensionERRate);
  const nhf = nhfOf(p.basic * ratio);
  const nsitf = p.scheme === 'NG_PAYE' ? r2((grossPay * ng.nsitfRate) / 100) : 0;

  let paye = 0;
  let taxableMonthly = 0;
  let cnDeductions = 0;
  if (p.scheme === 'NG_PAYE') {
    const y = ytd ?? { months: 0, income: 0, deductions: 0, regular: 0, bonus: 0, taxWithheld: 0 };
    const t = timing ?? { month: 1, employedMonths: 12, remaining: 11 };
    const rentRelief = Math.min((p.annualRent * ng.rentReliefRate) / 100, ng.rentReliefCap);
    const regularNow = fixed - pensionEE - nhf;
    // 以后月份按全额固定工资预测(本月缺勤不外推)
    const regularFull = fullFixed - pensionOf(bht, ng.pensionEERate) - nhfOf(p.basic);
    const k = y.months + 1;
    // 系统启用前 / 无工资表的在职月份按本月固定应税估算
    const unpaid = Math.max(0, t.employedMonths - k - t.remaining);
    const n = k + t.remaining + unpaid;
    const projected = Math.max(0, y.regular + regularNow + regularFull * (t.remaining + unpaid) - rentRelief);
    // 加班费与奖金一样按一次性收入计税
    const bonusYtd = y.bonus + p.bonus + ot;
    const due = (progressiveTax(projected, ng.bands) * k) / n
      + (bonusYtd > 0 ? progressiveTax(projected + bonusYtd, ng.bands) - progressiveTax(projected, ng.bands) : 0);
    paye = r2(Math.max(0, due - y.taxWithheld));
    taxableMonthly = r2(regularNow + p.bonus + ot);
  } else if (p.scheme === 'CN_IIT') {
    const y = ytd ?? { months: 0, income: 0, deductions: 0, regular: 0, bonus: 0, taxWithheld: 0 };
    cnDeductions = r2(params.cn.monthlyThreshold + p.cnSocialEE + p.cnSpecialDeduction + pensionEE + nhf);
    const taxable = y.income + grossPay - (y.deductions + cnDeductions);
    paye = r2(Math.max(0, cnCumulativeTax(taxable, params.cn.brackets) - y.taxWithheld));
    taxableMonthly = r2(Math.max(0, grossPay - cnDeductions));
  }
  const netPay = r2(grossPay - pensionEE - nhf - paye - p.otherDeduction - (p.scheme === 'CN_IIT' ? p.cnSocialEE : 0));
  return { grossPay, pensionEE, nhf, paye, netPay, pensionER, nsitf, taxableMonthly, cnDeductions };
}
