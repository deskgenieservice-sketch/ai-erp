// ============================================================
// 工资计算(纯函数,不读库;参数来自 Setting payroll:params,可在工资设置里改)
// 两套个税口径,按员工档案 taxScheme 选择:
//   NG_PAYE  尼日利亚 Nigeria Tax Act 2025(2026-01-01 起):年化计算
//            应税年收入 = 12 ×(固定月薪 − 雇员养老金 − NHF)− 租金减免(年租金 × 20%,上限 ₦500,000)
//            月 PAYE = 年税额 / 12;奖金等一次性收入:PIT(应税 + 奖金)− PIT(应税),全额计入当月
//            养老金(PRA 2014)基数 = 基本工资 + 住房 + 交通,雇员 8% / 雇主 10%;NHF = 基本工资 × 2.5%;NSITF 雇主 1% × 应发
//   CN_IIT   中国居民个人工资薪金累计预扣法:
//            累计应纳税所得额 = 累计收入 − 累计减除费用(5000 × 月数)− 累计专项扣除(个人社保公积金)− 累计专项附加扣除
//            本月预扣 = 累计应纳税所得额 × 预扣率 − 速算扣除数 − 已预扣
//   NONE     不代扣个税(如外部顾问另行处理)
// ponytail: NG 用的是「年化 ÷ 12」法,年中调薪不会回溯调整前几个月已扣税额;年末汇算差额需人工处理。
//           真要逐月精确,改成「累计应税 − 已扣」的累计法(和 CN_IIT 同结构)即可。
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
}

/** CN 累计预扣需要的本年此前数据(同一员工本年已审批工资表) */
export interface CnYtd {
  /** 本年此前月份数(含任职月份;本月另计 1) */
  months: number;
  income: number;
  deductions: number;
  taxWithheld: number;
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

export function computePay(p: PayInput, params: PayrollParams, ytd?: CnYtd): PayResult {
  const fixed = p.basic + p.housing + p.transport + p.otherAllowance;
  const grossPay = r2(fixed + p.bonus);
  const pensionBase = p.basic + p.housing + p.transport;
  const ng = params.ng;
  const pensionEE = p.pensionEnabled ? r2((pensionBase * ng.pensionEERate) / 100) : 0;
  const pensionER = p.pensionEnabled ? r2((pensionBase * ng.pensionERRate) / 100) : 0;
  const nhf = p.nhfEnabled ? r2((p.basic * ng.nhfRate) / 100) : 0;
  const nsitf = p.scheme === 'NG_PAYE' ? r2((grossPay * ng.nsitfRate) / 100) : 0;

  let paye = 0;
  let taxableMonthly = 0;
  let cnDeductions = 0;
  if (p.scheme === 'NG_PAYE') {
    const rentRelief = Math.min((p.annualRent * ng.rentReliefRate) / 100, ng.rentReliefCap);
    const annualTaxable = Math.max(0, 12 * (fixed - pensionEE - nhf) - rentRelief);
    const regular = progressiveTax(annualTaxable, ng.bands) / 12;
    const extra = p.bonus > 0 ? progressiveTax(annualTaxable + p.bonus, ng.bands) - progressiveTax(annualTaxable, ng.bands) : 0;
    paye = r2(regular + extra);
    taxableMonthly = r2(annualTaxable / 12 + p.bonus);
  } else if (p.scheme === 'CN_IIT') {
    const y = ytd ?? { months: 0, income: 0, deductions: 0, taxWithheld: 0 };
    cnDeductions = r2(params.cn.monthlyThreshold + p.cnSocialEE + p.cnSpecialDeduction + pensionEE + nhf);
    const taxable = y.income + grossPay - (y.deductions + cnDeductions);
    paye = r2(Math.max(0, cnCumulativeTax(taxable, params.cn.brackets) - y.taxWithheld));
    taxableMonthly = r2(Math.max(0, grossPay - cnDeductions));
  }
  const netPay = r2(grossPay - pensionEE - nhf - paye - p.otherDeduction - (p.scheme === 'CN_IIT' ? p.cnSocialEE : 0));
  return { grossPay, pensionEE, nhf, paye, netPay, pensionER, nsitf, taxableMonthly, cnDeductions };
}
