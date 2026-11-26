// ============================================================
// 尼日利亚国家包:税率 / 申报日 / 门槛参数 + 申报截止日规则
//   出处:Nigeria Tax Act 2025 与 Nigeria Tax Administration Act 2025(NTA / NTAA),PwC Tax Summaries,各所解读。
//   所有参数默认「待确认」,须由本地会计师核对后在「国家包参数」页确认。
//   薪资个税(PAYE)的计算在 payroll 模块,这里的 pension/nhf/nsitf 只是参考参数,不被薪资计算读取。
// ponytail: 参数只覆盖申报日历与公司档案判断所需;WHT 税率仍在税码主数据里(按生效日期区分),要统一时把税码税率改读参数。
// ============================================================
import type { CountryPack, DeadlineDef, ParamDef } from './types';

const TAT = 'https://tat.gov.ng/Nigeria-Tax-Act-2025.pdf';
const PWC_ADMIN = 'https://taxsummaries.pwc.com/nigeria/individual/tax-administration';
const PWC_CIT = 'https://taxsummaries.pwc.com/nigeria/corporate/taxes-on-corporate-income';
const PWC_OTHER = 'https://taxsummaries.pwc.com/nigeria/individual/other-taxes';
const SOVOS = 'https://sovos.com/regulatory-updates/vat/nigeria-nrs-publishes-e-invoicing-timeline/';
const ALUKO = 'https://aluko-oyebode.com/insights/deduction-of-tax-at-source-regulations-2024/';

const NTA_GAZETTE = 'https://www.lirs.gov.ng/assets/docs/Gazette%20-%20NIGERIA%20TAX%20ACT,%202025.pdf';
const DATE_RE = '^\\d{4}-\\d{2}-\\d{2}$';
const MD_RE = '^(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$';

/** 资本免税额类别:[编码, 中文, 英文, 默认年率%];10% 建筑 / 农业开支 / 桅杆 / 无形资产 / 重型运输,20% 厂房设备类,25% 车辆 / 软件 / 其他资本支出 */
const CA_CLASSES: [string, string, string, number][] = [
  ['buildings', '建筑物', 'Buildings', 10], ['agriExpense', '农业开支', 'Agricultural expenditure', 10], ['masts', '桅杆(通信塔)', 'Masts', 10],
  ['intangibles', '无形资产', 'Intangible assets', 10], ['heavyTransport', '重型运输设备', 'Heavy transport', 10],
  ['plant', '厂房设备', 'Plant and machinery', 20], ['agriEquipment', '农业设备', 'Agricultural equipment', 20], ['furniture', '家具配件', 'Furniture and fittings', 20],
  ['mining', '采矿设备', 'Mining', 20], ['otherEquipment', '其他设备', 'Other equipment', 20],
  ['motorVehicles', '机动车', 'Motor vehicles', 25], ['software', '软件', 'Software', 25], ['otherCapex', '其他资本支出', 'Other capital expenditure', 25],
];

const PARAMS: ParamDef[] = [
  { key: 'vatRate', group: 'vat', nameZh: '增值税税率', nameEn: 'VAT rate', type: 'percent', default: 7.5, unit: '%', source: TAT, sourceNote: 'NTAA s.22' },
  { key: 'vatDueDay', group: 'vat', nameZh: '增值税申报截止日(次月几号)', nameEn: 'VAT filing due day (of next month)', type: 'int', default: 21, unit: '日', min: 1, max: 31, source: TAT, sourceNote: 'NTAA s.22' },
  { key: 'whtDueDay', group: 'wht', nameZh: '预提税汇缴截止日(次月几号)', nameEn: 'WHT remittance due day (of next month)', type: 'int', default: 21, unit: '日', min: 1, max: 31, source: TAT, sourceNote: 'NTAA s.28 / s.107' },
  { key: 'whtSmallTxnExempt', group: 'wht', nameZh: '小额交易免扣预提税门槛(单笔)', nameEn: 'WHT exemption threshold per transaction', type: 'amount', default: 2000000, unit: 'NGN', source: ALUKO },
  { key: 'payeDueDay', group: 'paye', nameZh: '个税(PAYE)汇缴截止日(次月几号)', nameEn: 'PAYE remittance due day (of next month)', type: 'int', default: 10, unit: '日', min: 1, max: 31, source: PWC_ADMIN },
  { key: 'payeAnnualDue', group: 'paye', nameZh: '雇主年度个税申报截止日(次年 月-日)', nameEn: 'Employer annual PAYE return due date (MM-DD, next year)', type: 'text', default: '01-31', pattern: MD_RE, source: TAT, sourceNote: 'NTAA s.14' },
  { key: 'citRate', group: 'cit', nameZh: '企业所得税税率', nameEn: 'Company income tax rate', type: 'percent', default: 30, unit: '%', source: PWC_CIT },
  { key: 'smallCoCitRate', group: 'cit', nameZh: '小公司企业所得税税率', nameEn: 'Small company CIT rate', type: 'percent', default: 0, unit: '%', source: PWC_CIT },
  { key: 'devLevyRate', group: 'cit', nameZh: '发展税税率', nameEn: 'Development levy rate', type: 'percent', default: 4, unit: '%', source: PWC_CIT },
  { key: 'minEtrRate', group: 'cit', nameZh: '最低有效税率', nameEn: 'Minimum effective tax rate', type: 'percent', default: 15, unit: '%', source: PWC_CIT },
  { key: 'citFilingMonths', group: 'cit', nameZh: '企业所得税申报期限(财年末后几个月)', nameEn: 'CIT filing deadline (months after fiscal year end)', type: 'int', default: 6, unit: '月', min: 1, max: 24, source: TAT, sourceNote: 'NTAA s.11' },
  { key: 'smallCoTurnover', group: 'cit', nameZh: '小公司营业额上限', nameEn: 'Small company turnover ceiling', type: 'amount', default: 100000000, unit: 'NGN', source: PWC_CIT, sourceNote: '公报原版为 5000 万,勘误版为 1 亿,待确认' },
  { key: 'smallCoFixedAssets', group: 'cit', nameZh: '小公司固定资产净值上限', nameEn: 'Small company fixed assets ceiling', type: 'amount', default: 250000000, unit: 'NGN', source: PWC_CIT },
  { key: 'minEtrTurnover', group: 'cit', nameZh: '适用最低有效税率的营业额门槛', nameEn: 'Turnover threshold for minimum effective tax rate', type: 'amount', default: 50000000000, unit: 'NGN', source: PWC_CIT, sourceNote: '公报原版 200 亿 vs 勘误版 500 亿' },
  { key: 'einvLargeTurnover', group: 'einvoice', nameZh: '电子发票:大型纳税人营业额门槛', nameEn: 'E-invoicing: large taxpayer turnover threshold', type: 'amount', default: 5000000000, unit: 'NGN', source: SOVOS },
  { key: 'einvMediumTurnover', group: 'einvoice', nameZh: '电子发票:中型纳税人营业额门槛', nameEn: 'E-invoicing: medium taxpayer turnover threshold', type: 'amount', default: 1000000000, unit: 'NGN', source: SOVOS },
  { key: 'einvLargeFrom', group: 'einvoice', nameZh: '电子发票:大型纳税人起用日', nameEn: 'E-invoicing: large taxpayers from', type: 'text', default: '2026-04-01', pattern: DATE_RE, source: SOVOS },
  { key: 'einvMediumFrom', group: 'einvoice', nameZh: '电子发票:中型纳税人起用日', nameEn: 'E-invoicing: medium taxpayers from', type: 'text', default: '2027-01-01', pattern: DATE_RE, source: SOVOS },
  { key: 'einvEmergingFrom', group: 'einvoice', nameZh: '电子发票:其他纳税人起用日', nameEn: 'E-invoicing: other taxpayers from', type: 'text', default: '2028-01-01', pattern: DATE_RE, source: SOVOS },
  { key: 'pensionEr', group: 'payroll', nameZh: '养老金雇主缴费率(参考)', nameEn: 'Pension employer rate (reference)', type: 'percent', default: 10, unit: '%', source: PWC_OTHER },
  { key: 'pensionEe', group: 'payroll', nameZh: '养老金雇员缴费率(参考)', nameEn: 'Pension employee rate (reference)', type: 'percent', default: 8, unit: '%', source: PWC_OTHER },
  { key: 'nhfRate', group: 'payroll', nameZh: '国民住房基金费率(参考)', nameEn: 'NHF rate (reference)', type: 'percent', default: 2.5, unit: '%', source: PWC_OTHER },
  { key: 'nsitfRate', group: 'payroll', nameZh: 'NSITF 雇主费率(参考)', nameEn: 'NSITF employer rate (reference)', type: 'percent', default: 1, unit: '%', source: PWC_OTHER },
  // 资本免税额(NTA 2025 第一附表):直线法单一年率,无初始免税额;年内使用不足一年按月份比例;账面保留名义值至处置;
  // 未申请的免税额结转,利润不足抵扣的余额无限期结转;只有已缴 VAT / 进口税费的资本支出可计提(NTA s.27(2))。
  ...CA_CLASSES.map(([key, nameZh, nameEn, rate]): ParamDef => ({
    key: `caRate_${key}`, group: 'capitalAllowance', nameZh: `资本免税额年率:${nameZh}`, nameEn: `Capital allowance annual rate: ${nameEn}`,
    type: 'percent', default: rate, unit: '%', source: NTA_GAZETTE, sourceNote: 'NTA 2025 第一附表(Schedule 1)',
  })),
  { key: 'caRequireVatProof', group: 'capitalAllowance', nameZh: '资本免税额须有已缴 VAT 证明', nameEn: 'Capital allowance requires VAT paid proof', type: 'bool', default: true, source: NTA_GAZETTE, sourceNote: 'NTA s.27(2):VAT 缴纳情况「未知」时按不可计提处理并列为待核实' },
  { key: 'caNominalPct', group: 'capitalAllowance', nameZh: '账面保留名义值(占成本)', nameEn: 'Nominal value retained (% of cost)', type: 'percent', default: 1, unit: '%', source: NTA_GAZETTE, sourceNote: '免税额计提到只剩成本的 1%,保留至处置' },
  { key: 'caProfitCapPct', group: 'capitalAllowance', nameZh: '资本免税额抵扣上限(占可评税利润)', nameEn: 'Capital allowance cap (% of assessable profit)', type: 'percent', default: 100, unit: '%', source: NTA_GAZETTE, sourceNote: '新法未见利润比例限制,待确认' },
];

// ---------------- 截止日规则 ----------------

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 月度:期间 YYYY-MM 的次月 day 日(超过当月天数取月末) */
function nextMonthDay(period: string, day: unknown): string | null {
  const d = num(day);
  if (d === null) return null;
  const [y, m] = period.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${pad(nm)}-${pad(Math.min(Math.max(1, Math.trunc(d)), lastDay(ny, nm)))}`;
}

const fyYear = (period: string) => Number(period.slice(2));

/** 财年结束月:起始月 1 → 12 月;否则起始月 − 1(财年结束所在年份即期间 FYyyyy 的 yyyy) */
function fiscalEndMonth(startMonth: number) {
  return startMonth === 1 ? 12 : startMonth - 1;
}

const DEADLINES: DeadlineDef[] = [
  {
    code: 'vat', nameZh: '增值税(VAT)申报', nameEn: 'VAT return', freq: 'monthly',
    rule: (period, p) => nextMonthDay(period, p.vatDueDay), appliesTo: (c) => c.vatRegistered,
  },
  {
    code: 'wht', nameZh: '预提税(WHT)汇缴', nameEn: 'WHT remittance', freq: 'monthly',
    rule: (period, p) => nextMonthDay(period, p.whtDueDay), appliesTo: () => true,
  },
  {
    code: 'paye', nameZh: '个税(PAYE)月度汇缴', nameEn: 'PAYE monthly remittance', freq: 'monthly',
    rule: (period, p) => nextMonthDay(period, p.payeDueDay), appliesTo: (c) => c.hasPayeStaff,
  },
  {
    code: 'paye_annual', nameZh: '雇主年度个税申报', nameEn: 'Employer annual PAYE return', freq: 'annual',
    // 按自然年:FY2025 的申报在 2026 年 payeAnnualDue(MM-DD)
    rule: (period, p) => {
      const md = typeof p.payeAnnualDue === 'string' && /^\d{2}-\d{2}$/.test(p.payeAnnualDue) ? p.payeAnnualDue : null;
      if (!md) return null;
      const y = fyYear(period) + 1;
      const [m, d] = md.split('-').map(Number);
      return `${y}-${md.slice(0, 2)}-${pad(Math.min(d, lastDay(y, m)))}`;
    },
    appliesTo: (c) => c.hasPayeStaff,
  },
  {
    code: 'cit', nameZh: '企业所得税 + 发展税申报', nameEn: 'CIT + development levy return', freq: 'annual',
    // 财年末(最后一天)后 citFilingMonths 个月,取该月月末
    rule: (period, p, ctx) => {
      const n = num(p.citFilingMonths);
      if (n === null) return null;
      const endY = fyYear(period);
      const endM = fiscalEndMonth(ctx.fiscalStartMonth);
      const total = endY * 12 + (endM - 1) + Math.trunc(n);
      const y = Math.floor(total / 12);
      const m = (total % 12) + 1;
      return `${y}-${pad(m)}-${pad(lastDay(y, m))}`;
    },
    appliesTo: () => true,
  },
];



export const NG_PACK: CountryPack = { code: 'NG', nameZh: '尼日利亚', nameEn: 'Nigeria', params: PARAMS, deadlines: DEADLINES };
