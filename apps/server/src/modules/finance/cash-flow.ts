// ============================================================
// 现金流量表(直接法,企业会计准则一般企业格式)
// 取数原理:凭证里现金科目(库存现金、银行存款、其他货币资金及资金账户科目)的变动,由同一张凭证的非现金分录解释。
//   每条非现金分录对现金的贡献 = 贷方 − 借方(凭证借贷平衡,所以各分录贡献之和 = 该凭证现金净变动);
//   按分录科目归入现金流量项目:贡献为正归「流入项目」,为负归「流出项目」。
//   只有现金科目的凭证(账户间划转、提现)贡献为 0,自然不计入;期末调汇凭证一律归「汇率变动影响」。
// 科目 → 项目的对照取最长前缀匹配,默认表见 DEFAULT_CASH_FLOW_MAP,可在财务设置 cashFlowMap 中覆盖。
// 逐笔指定:分录(VoucherLine.cashFlowItem)指定了有效的可归属项目时优先采用;未指定则按上述科目对照。
// ============================================================

export interface CfItem { code: string; nameZh: string; nameEn: string; kind?: 'in' | 'out'; total?: boolean; sum?: [string, 1 | -1][] }

export const CF_ITEMS: CfItem[] = [
  { code: 'OP', nameZh: '一、经营活动产生的现金流量', nameEn: 'I. Cash flows from operating activities', total: true, sum: [] },
  { code: 'C01', nameZh: '销售商品、提供劳务收到的现金', nameEn: 'Cash received from sales of goods and services', kind: 'in' },
  { code: 'C02', nameZh: '收到的税费返还', nameEn: 'Tax refunds received', kind: 'in' },
  { code: 'C03', nameZh: '收到其他与经营活动有关的现金', nameEn: 'Other cash received from operating activities', kind: 'in' },
  { code: 'C09', nameZh: '经营活动现金流入小计', nameEn: 'Subtotal of operating cash inflows', total: true, sum: [['C01', 1], ['C02', 1], ['C03', 1]] },
  { code: 'C11', nameZh: '购买商品、接受劳务支付的现金', nameEn: 'Cash paid for goods and services', kind: 'out' },
  { code: 'C12', nameZh: '支付给职工以及为职工支付的现金', nameEn: 'Cash paid to and on behalf of employees', kind: 'out' },
  { code: 'C13', nameZh: '支付的各项税费', nameEn: 'Taxes paid', kind: 'out' },
  { code: 'C14', nameZh: '支付其他与经营活动有关的现金', nameEn: 'Other cash paid for operating activities', kind: 'out' },
  { code: 'C19', nameZh: '经营活动现金流出小计', nameEn: 'Subtotal of operating cash outflows', total: true, sum: [['C11', 1], ['C12', 1], ['C13', 1], ['C14', 1]] },
  { code: 'C20', nameZh: '经营活动产生的现金流量净额', nameEn: 'Net cash from operating activities', total: true, sum: [['C09', 1], ['C19', -1]] },
  { code: 'IN', nameZh: '二、投资活动产生的现金流量', nameEn: 'II. Cash flows from investing activities', total: true, sum: [] },
  { code: 'C21', nameZh: '收回投资收到的现金', nameEn: 'Cash received from disposal of investments', kind: 'in' },
  { code: 'C22', nameZh: '取得投资收益收到的现金', nameEn: 'Cash received from investment income', kind: 'in' },
  { code: 'C23', nameZh: '处置固定资产、无形资产和其他长期资产收回的现金净额', nameEn: 'Net cash from disposal of long-term assets', kind: 'in' },
  { code: 'C24', nameZh: '收到其他与投资活动有关的现金', nameEn: 'Other cash received from investing activities', kind: 'in' },
  { code: 'C29', nameZh: '投资活动现金流入小计', nameEn: 'Subtotal of investing cash inflows', total: true, sum: [['C21', 1], ['C22', 1], ['C23', 1], ['C24', 1]] },
  { code: 'C31', nameZh: '购建固定资产、无形资产和其他长期资产支付的现金', nameEn: 'Cash paid for long-term assets', kind: 'out' },
  { code: 'C32', nameZh: '投资支付的现金', nameEn: 'Cash paid for investments', kind: 'out' },
  { code: 'C33', nameZh: '支付其他与投资活动有关的现金', nameEn: 'Other cash paid for investing activities', kind: 'out' },
  { code: 'C39', nameZh: '投资活动现金流出小计', nameEn: 'Subtotal of investing cash outflows', total: true, sum: [['C31', 1], ['C32', 1], ['C33', 1]] },
  { code: 'C40', nameZh: '投资活动产生的现金流量净额', nameEn: 'Net cash from investing activities', total: true, sum: [['C29', 1], ['C39', -1]] },
  { code: 'FI', nameZh: '三、筹资活动产生的现金流量', nameEn: 'III. Cash flows from financing activities', total: true, sum: [] },
  { code: 'C41', nameZh: '吸收投资收到的现金', nameEn: 'Cash received from capital contributions', kind: 'in' },
  { code: 'C42', nameZh: '取得借款收到的现金', nameEn: 'Cash received from borrowings', kind: 'in' },
  { code: 'C43', nameZh: '收到其他与筹资活动有关的现金', nameEn: 'Other cash received from financing activities', kind: 'in' },
  { code: 'C49', nameZh: '筹资活动现金流入小计', nameEn: 'Subtotal of financing cash inflows', total: true, sum: [['C41', 1], ['C42', 1], ['C43', 1]] },
  { code: 'C51', nameZh: '偿还债务支付的现金', nameEn: 'Cash repayments of borrowings', kind: 'out' },
  { code: 'C52', nameZh: '分配股利、利润或偿付利息支付的现金', nameEn: 'Dividends and interest paid', kind: 'out' },
  { code: 'C53', nameZh: '支付其他与筹资活动有关的现金', nameEn: 'Other cash paid for financing activities', kind: 'out' },
  { code: 'C59', nameZh: '筹资活动现金流出小计', nameEn: 'Subtotal of financing cash outflows', total: true, sum: [['C51', 1], ['C52', 1], ['C53', 1]] },
  { code: 'C60', nameZh: '筹资活动产生的现金流量净额', nameEn: 'Net cash from financing activities', total: true, sum: [['C49', 1], ['C59', -1]] },
  { code: 'C70', nameZh: '四、汇率变动对现金及现金等价物的影响', nameEn: 'IV. Effect of exchange rate changes on cash', kind: 'in' },
  { code: 'C80', nameZh: '五、现金及现金等价物净增加额', nameEn: 'V. Net increase in cash and cash equivalents', total: true, sum: [['C20', 1], ['C40', 1], ['C60', 1], ['C70', 1]] },
  { code: 'C81', nameZh: '加:期初现金及现金等价物余额', nameEn: 'Add: cash at beginning of period', total: true, sum: [] },
  { code: 'C90', nameZh: '六、期末现金及现金等价物余额', nameEn: 'VI. Cash at end of period', total: true, sum: [['C80', 1], ['C81', 1]] },
];

/** 现金科目(编码前缀,含下级);资金账户对应的科目另行并入 */
export const CASH_PREFIXES = ['1001', '1002', '1012'];

/** 科目前缀 → [贡献为正时的流入项目, 贡献为负时的流出项目];流出项目也可以是流入项目(表示冲减,如销售退款) */
export const DEFAULT_CASH_FLOW_MAP: Record<string, [string, string]> = {
  // 经营:销售
  '6001': ['C01', 'C01'], '6051': ['C01', 'C01'], '1121': ['C01', 'C01'], '1122': ['C01', 'C01'], '1125': ['C01', 'C01'], '2203': ['C01', 'C01'], '2204': ['C01', 'C01'],
  // 经营:采购(供应商退款冲减流出)
  '1123': ['C11', 'C11'], '2201': ['C11', 'C11'], '2202': ['C11', 'C11'], '1401': ['C11', 'C11'], '1403': ['C11', 'C11'], '1405': ['C11', 'C11'],
  '5401': ['C11', 'C11'], '6401': ['C11', 'C11'], '6402': ['C11', 'C11'],
  // 经营:职工、税费、其他
  '2211': ['C12', 'C12'], '2221': ['C02', 'C13'], '6403': ['C02', 'C13'], '6801': ['C02', 'C13'],
  '1221': ['C03', 'C14'], '2241': ['C03', 'C14'], '6601': ['C03', 'C14'], '6602': ['C03', 'C14'], '6603': ['C03', 'C14'], '6301': ['C03', 'C14'], '6711': ['C03', 'C14'],
  // 利息收入算经营,利息支出算筹资
  '6603.03': ['C03', 'C52'],
  // 汇兑损益:随货币资金折算产生
  '6603.01': ['C70', 'C70'],
  // 投资
  '1601': ['C23', 'C31'], '1604': ['C23', 'C31'], '1606': ['C23', 'C31'], '1701': ['C23', 'C31'], '1801': ['C23', 'C31'],
  '1101': ['C21', 'C32'], '1501': ['C21', 'C32'], '1511': ['C21', 'C32'], '6111': ['C22', 'C32'],
  // 筹资
  '4001': ['C41', 'C53'], '4002': ['C41', 'C53'], '2001': ['C42', 'C51'], '2501': ['C42', 'C51'], '4104': ['C43', 'C52'], '2232': ['C43', 'C52'],
};
const FALLBACK: [string, string] = ['C03', 'C14'];

export function isCashAccount(code: string, extra: Set<string>) {
  return extra.has(code) || CASH_PREFIXES.some((p) => code === p || code.startsWith(`${p}.`));
}

/** 最长前缀匹配 */
export function cashFlowItemFor(code: string, map: Record<string, [string, string]>, contribution: number, fx: boolean): string {
  if (fx) return 'C70';
  let best: [string, string] | undefined;
  let len = -1;
  for (const [prefix, pair] of Object.entries(map)) {
    if ((code === prefix || code.startsWith(`${prefix}.`)) && prefix.length > len) { best = pair; len = prefix.length; }
  }
  const pair = best ?? FALLBACK;
  return contribution >= 0 ? pair[0] : pair[1];
}

/** 可归属的现金流量项目码(排除标题 / 合计行);逐笔指定与对照表都只能用这些 */
export const ASSIGNABLE_CF_CODES = new Set(CF_ITEMS.filter((i) => i.kind).map((i) => i.code));
