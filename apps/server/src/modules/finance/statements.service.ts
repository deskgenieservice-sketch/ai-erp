// ============================================================
// 财务报表(企业会计准则一般企业报表格式,按本系统科目表取数)
//   资产负债表:期末余额 / 年初余额;利润表:本期金额 / 本年累计
//   取数口径:已审核 / 已推送凭证;可含下级项目帐套(合并口径,内部往来 1199 双方相反自动抵消)
//   未分配利润 = 本年利润 + 利润分配 + 尚未结转的损益,所以没结转损益时资产负债表同样平衡
//   利润表发生额剔除「结转损益」凭证(否则结转后收入费用都变成 0)
//   任何有余额却没归到报表项目的科目都会列在「未归类科目」里,防止漏数
//   standard=ifrs 时按尼日利亚 IFRS(IAS 1)格式出 Statement of Financial Position / Profit or Loss and OCI,取数层与 CAS 共用;
//   可选按展示币种折算(IAS 21 列报货币折算:资产负债期末汇率、损益按月末汇率逐月折算、权益按历史汇率,差额进外币报表折算差额,见 translation 处说明)
// 报送包:科目余额表 + 两张报表的标准 JSON,预留给将来向上级 / 集团报送(可签名推送到配置的地址)
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHmac } from 'node:crypto';
import ExcelJS from 'exceljs';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { companyBookWhere } from '../../core/request-context';
import { bookCurrency, bookFiscalStart, fiscalYearStart } from '../../core/books';
import { rateBetween } from '../../core/fx';
import { GlService, prevPeriod } from './gl.service';
import { ASSIGNABLE_CF_CODES, CF_ITEMS, CASH_PREFIXES, cashFlowItemFor, DEFAULT_CASH_FLOW_MAP, isCashAccount } from './cash-flow';
import { PL_CATEGORIES, POSTED } from './pl-closing';
import { VoucherService } from './voucher.service';

type Side = 'debit' | 'credit';
export type Standard = 'cas' | 'ifrs';
interface Item {
  code: string; nameZh: string; nameEn: string;
  /** 取数科目(编码前缀,含下级);side = 报表项目的正方向 */
  accounts?: string[]; side?: Side;
  /** 排除的科目前缀(命中则不计入该行,如 1221.03 单列) */
  exclude?: string[];
  /** 合计行:其他项目编码与符号 */
  sum?: [string, 1 | -1][];
  total?: boolean;
  /** 未分配利润:另加未结转损益 */
  withOpenPl?: boolean;
}

const BS_ASSETS: Item[] = [
  { code: 'A01', nameZh: '货币资金', nameEn: 'Cash and cash equivalents', accounts: ['1001', '1002', '1012'], side: 'debit' },
  { code: 'A02', nameZh: '应收票据', nameEn: 'Notes receivable', accounts: ['1121'], side: 'debit' },
  { code: 'A03', nameZh: '应收账款', nameEn: 'Accounts receivable', accounts: ['1122', '1231'], side: 'debit' },
  { code: 'A04', nameZh: '预付款项', nameEn: 'Prepayments', accounts: ['1123'], side: 'debit' },
  { code: 'A05', nameZh: '其他应收款', nameEn: 'Other receivables', accounts: ['1221'], side: 'debit' },
  { code: 'A06', nameZh: '存货(含合同履约成本)', nameEn: 'Inventories (incl. contract costs)', accounts: ['1401', '1402', '1403', '1404', '1405', '1406', '1408', '1411', '5401'], side: 'debit' },
  { code: 'A07', nameZh: '合同资产', nameEn: 'Contract assets', accounts: ['1125'], side: 'debit' },
  { code: 'A08', nameZh: '其他流动资产(含内部往来)', nameEn: 'Other current assets (incl. inter-unit)', accounts: ['1199', '1901'], side: 'debit' },
  { code: 'A10', nameZh: '流动资产合计', nameEn: 'Total current assets', total: true, sum: [['A01', 1], ['A02', 1], ['A03', 1], ['A04', 1], ['A05', 1], ['A06', 1], ['A07', 1], ['A08', 1]] },
  { code: 'A11', nameZh: '固定资产', nameEn: 'Property, plant and equipment', accounts: ['1601', '1602', '1603'], side: 'debit' },
  { code: 'A12', nameZh: '在建工程', nameEn: 'Construction in progress', accounts: ['1604'], side: 'debit' },
  { code: 'A13', nameZh: '无形资产', nameEn: 'Intangible assets', accounts: ['1701', '1702'], side: 'debit' },
  { code: 'A14', nameZh: '长期待摊费用', nameEn: 'Long-term prepaid expenses', accounts: ['1801'], side: 'debit' },
  { code: 'A20', nameZh: '非流动资产合计', nameEn: 'Total non-current assets', total: true, sum: [['A11', 1], ['A12', 1], ['A13', 1], ['A14', 1]] },
  { code: 'A99', nameZh: '资产总计', nameEn: 'TOTAL ASSETS', total: true, sum: [['A10', 1], ['A20', 1]] },
];
const BS_LIAB: Item[] = [
  { code: 'L01', nameZh: '短期借款', nameEn: 'Short-term borrowings', accounts: ['2001'], side: 'credit' },
  { code: 'L02', nameZh: '应付票据', nameEn: 'Notes payable', accounts: ['2201'], side: 'credit' },
  { code: 'L03', nameZh: '应付账款', nameEn: 'Accounts payable', accounts: ['2202'], side: 'credit' },
  { code: 'L04', nameZh: '预收款项 / 合同负债', nameEn: 'Advances / contract liabilities', accounts: ['2203', '2204'], side: 'credit' },
  { code: 'L05', nameZh: '应付职工薪酬', nameEn: 'Employee benefits payable', accounts: ['2211'], side: 'credit' },
  { code: 'L06', nameZh: '应交税费', nameEn: 'Taxes payable', accounts: ['2221'], side: 'credit' },
  { code: 'L07', nameZh: '其他应付款', nameEn: 'Other payables', accounts: ['2231', '2232', '2241'], side: 'credit' },
  { code: 'L10', nameZh: '流动负债合计', nameEn: 'Total current liabilities', total: true, sum: [['L01', 1], ['L02', 1], ['L03', 1], ['L04', 1], ['L05', 1], ['L06', 1], ['L07', 1]] },
  { code: 'L11', nameZh: '长期借款', nameEn: 'Long-term borrowings', accounts: ['2501'], side: 'credit' },
  { code: 'L12', nameZh: '长期应付款', nameEn: 'Long-term payables', accounts: ['2701'], side: 'credit' },
  { code: 'L20', nameZh: '非流动负债合计', nameEn: 'Total non-current liabilities', total: true, sum: [['L11', 1], ['L12', 1]] },
  { code: 'L30', nameZh: '负债合计', nameEn: 'TOTAL LIABILITIES', total: true, sum: [['L10', 1], ['L20', 1]] },
  { code: 'E01', nameZh: '实收资本', nameEn: 'Paid-in capital', accounts: ['4001'], side: 'credit' },
  { code: 'E02', nameZh: '资本公积', nameEn: 'Capital reserve', accounts: ['4002'], side: 'credit' },
  { code: 'E03', nameZh: '盈余公积', nameEn: 'Surplus reserve', accounts: ['4101'], side: 'credit' },
  { code: 'E04', nameZh: '未分配利润', nameEn: 'Retained earnings', accounts: ['4103', '4104'], side: 'credit', withOpenPl: true },
  { code: 'E10', nameZh: '所有者权益合计', nameEn: 'TOTAL EQUITY', total: true, sum: [['E01', 1], ['E02', 1], ['E03', 1], ['E04', 1]] },
  { code: 'E99', nameZh: '负债和所有者权益总计', nameEn: 'TOTAL LIABILITIES AND EQUITY', total: true, sum: [['L30', 1], ['E10', 1]] },
];
const IS: Item[] = [
  { code: 'P01', nameZh: '一、营业收入', nameEn: 'Revenue', accounts: ['6001', '6051'], side: 'credit' },
  { code: 'P02', nameZh: '减:营业成本', nameEn: 'Less: Cost of sales', accounts: ['6401', '6402'], side: 'debit' },
  { code: 'P03', nameZh: '税金及附加', nameEn: 'Taxes and surcharges', accounts: ['6403'], side: 'debit' },
  { code: 'P04', nameZh: '销售费用', nameEn: 'Selling expenses', accounts: ['6601'], side: 'debit' },
  { code: 'P05', nameZh: '管理费用', nameEn: 'Administrative expenses', accounts: ['6602'], side: 'debit' },
  { code: 'P06', nameZh: '财务费用', nameEn: 'Finance costs', accounts: ['6603'], side: 'debit' },
  { code: 'P09', nameZh: '资产减值损失', nameEn: 'Impairment losses', accounts: ['6701'], side: 'debit' },
  { code: 'P07', nameZh: '加:投资收益', nameEn: 'Add: Investment income', accounts: ['6111'], side: 'credit' },
  { code: 'P08', nameZh: '其他收益', nameEn: 'Other income', accounts: ['6117'], side: 'credit' },
  { code: 'P10', nameZh: '二、营业利润', nameEn: 'Operating profit', total: true, sum: [['P01', 1], ['P02', -1], ['P03', -1], ['P04', -1], ['P05', -1], ['P06', -1], ['P09', -1], ['P07', 1], ['P08', 1]] },
  { code: 'P11', nameZh: '加:营业外收入', nameEn: 'Add: Non-operating income', accounts: ['6301'], side: 'credit' },
  { code: 'P12', nameZh: '减:营业外支出', nameEn: 'Less: Non-operating expenses', accounts: ['6711'], side: 'debit' },
  { code: 'P20', nameZh: '三、利润总额', nameEn: 'Profit before tax', total: true, sum: [['P10', 1], ['P11', 1], ['P12', -1]] },
  { code: 'P21', nameZh: '减:所得税费用', nameEn: 'Less: Income tax expense', accounts: ['6801'], side: 'debit' },
  { code: 'P30', nameZh: '四、净利润', nameEn: 'Net profit', total: true, sum: [['P20', 1], ['P21', -1]] },
];

// ---------------- 尼日利亚 IFRS(IAS 1)模板:code 以 F 开头,避免与 CAS 冲突 ----------------
const IFRS_ASSETS: Item[] = [
  { code: 'F_N01', nameZh: '不动产、厂房和设备', nameEn: 'Property, plant and equipment', accounts: ['1601', '1602', '1603', '1604'], side: 'debit' },
  { code: 'F_N02', nameZh: '无形资产', nameEn: 'Intangible assets', accounts: ['1701', '1702'], side: 'debit' },
  { code: 'F_N03', nameZh: '其他非流动资产', nameEn: 'Other non-current assets', accounts: ['1801'], side: 'debit' },
  { code: 'F_N10', nameZh: '非流动资产合计', nameEn: 'Total non-current assets', total: true, sum: [['F_N01', 1], ['F_N02', 1], ['F_N03', 1]] },
  { code: 'F_C01', nameZh: '存货', nameEn: 'Inventories', accounts: ['1401', '1402', '1403', '1404', '1405', '1406', '1408', '1411'], side: 'debit' },
  { code: 'F_C02', nameZh: '合同履约成本(IFRS 15)', nameEn: 'Costs to fulfil contracts', accounts: ['5401'], side: 'debit' },
  { code: 'F_C03', nameZh: '合同资产', nameEn: 'Contract assets', accounts: ['1125'], side: 'debit' },
  { code: 'F_C04', nameZh: '应收账款及其他应收款', nameEn: 'Trade and other receivables', accounts: ['1121', '1122', '1231', '1221'], exclude: ['1221.03'], side: 'debit' },
  { code: 'F_C05', nameZh: '预付款项', nameEn: 'Prepayments', accounts: ['1123'], side: 'debit' },
  { code: 'F_C06', nameZh: '预提税抵税凭证 / 当期税项资产', nameEn: 'WHT credit notes / current tax assets', accounts: ['1221.03'], side: 'debit' },
  { code: 'F_C07', nameZh: '其他流动资产', nameEn: 'Other current assets', accounts: ['1199', '1901'], side: 'debit' },
  { code: 'F_C08', nameZh: '现金及现金等价物', nameEn: 'Cash and cash equivalents', accounts: ['1001', '1002', '1012'], side: 'debit' },
  { code: 'F_C10', nameZh: '流动资产合计', nameEn: 'Total current assets', total: true, sum: [['F_C01', 1], ['F_C02', 1], ['F_C03', 1], ['F_C04', 1], ['F_C05', 1], ['F_C06', 1], ['F_C07', 1], ['F_C08', 1]] },
  { code: 'F_A99', nameZh: '资产总计', nameEn: 'TOTAL ASSETS', total: true, sum: [['F_N10', 1], ['F_C10', 1]] },
];
const IFRS_LIAB: Item[] = [
  { code: 'F_Q01', nameZh: '股本', nameEn: 'Share capital', accounts: ['4001'], side: 'credit' },
  { code: 'F_Q02', nameZh: '其他储备', nameEn: 'Other reserves', accounts: ['4002', '4101'], side: 'credit' },
  { code: 'F_Q03', nameZh: '留存收益', nameEn: 'Retained earnings', accounts: ['4103', '4104'], side: 'credit', withOpenPl: true },
  // 外币报表折算差额(折算储备):仅展示币种折算时有值,本位币列报恒为 0
  { code: 'F_Q04', nameZh: '外币报表折算差额', nameEn: 'Foreign currency translation reserve', accounts: [], side: 'credit' },
  { code: 'F_Q10', nameZh: '权益合计', nameEn: 'Total equity', total: true, sum: [['F_Q01', 1], ['F_Q02', 1], ['F_Q03', 1], ['F_Q04', 1]] },
  { code: 'F_M01', nameZh: '长期借款', nameEn: 'Borrowings (non-current)', accounts: ['2501'], side: 'credit' },
  { code: 'F_M02', nameZh: '其他非流动负债', nameEn: 'Other non-current liabilities', accounts: ['2701'], side: 'credit' },
  { code: 'F_M10', nameZh: '非流动负债合计', nameEn: 'Total non-current liabilities', total: true, sum: [['F_M01', 1], ['F_M02', 1]] },
  { code: 'F_K01', nameZh: '应付账款及其他应付款', nameEn: 'Trade and other payables', accounts: ['2201', '2202', '2231', '2232', '2241'], side: 'credit' },
  { code: 'F_K02', nameZh: '应付职工薪酬', nameEn: 'Employee benefit obligations', accounts: ['2211'], side: 'credit' },
  { code: 'F_K03', nameZh: '合同负债', nameEn: 'Contract liabilities', accounts: ['2203', '2204'], side: 'credit' },
  { code: 'F_K04', nameZh: '短期借款', nameEn: 'Borrowings (current)', accounts: ['2001'], side: 'credit' },
  { code: 'F_K05', nameZh: '税项负债', nameEn: 'Tax liabilities (VAT, WHT, PAYE, CIT)', accounts: ['2221'], side: 'credit' },
  { code: 'F_K10', nameZh: '流动负债合计', nameEn: 'Total current liabilities', total: true, sum: [['F_K01', 1], ['F_K02', 1], ['F_K03', 1], ['F_K04', 1], ['F_K05', 1]] },
  { code: 'F_L30', nameZh: '负债合计', nameEn: 'Total liabilities', total: true, sum: [['F_M10', 1], ['F_K10', 1]] },
  { code: 'F_E99', nameZh: '权益和负债总计', nameEn: 'TOTAL EQUITY AND LIABILITIES', total: true, sum: [['F_Q10', 1], ['F_L30', 1]] },
];
/** 损益表按功能法列报(IAS 1.103) */
const IFRS_IS: Item[] = [
  { code: 'F_R01', nameZh: '收入', nameEn: 'Revenue', accounts: ['6001'], side: 'credit' },
  { code: 'F_R02', nameZh: '销售成本', nameEn: 'Cost of sales', accounts: ['6401', '6402'], side: 'debit' },
  { code: 'F_R03', nameZh: '毛利', nameEn: 'Gross profit', total: true, sum: [['F_R01', 1], ['F_R02', -1]] },
  { code: 'F_R04', nameZh: '其他收益', nameEn: 'Other income', accounts: ['6051', '6117', '6301'], side: 'credit' },
  { code: 'F_R05', nameZh: '销售及分销费用', nameEn: 'Selling and distribution expenses', accounts: ['6601'], side: 'debit' },
  { code: 'F_R06', nameZh: '管理费用', nameEn: 'Administrative expenses', accounts: ['6602', '6403'], side: 'debit' },
  { code: 'F_R07', nameZh: '其他费用', nameEn: 'Other expenses', accounts: ['6711', '6701'], side: 'debit' },
  { code: 'F_R08', nameZh: '经营利润', nameEn: 'Operating profit', total: true, sum: [['F_R03', 1], ['F_R04', 1], ['F_R05', -1], ['F_R06', -1], ['F_R07', -1]] },
  { code: 'F_R09', nameZh: '财务收入', nameEn: 'Finance income', accounts: ['6111'], side: 'credit' },
  { code: 'F_R10', nameZh: '财务费用', nameEn: 'Finance costs', accounts: ['6603'], side: 'debit' },
  { code: 'F_R11', nameZh: '税前利润', nameEn: 'Profit before tax', total: true, sum: [['F_R08', 1], ['F_R09', 1], ['F_R10', -1]] },
  { code: 'F_R12', nameZh: '所得税费用', nameEn: 'Income tax expense', accounts: ['6801'], side: 'debit' },
  { code: 'F_R13', nameZh: '本年利润', nameEn: 'Profit for the year', total: true, sum: [['F_R11', 1], ['F_R12', -1]] },
  // 其他综合收益:科目表没有对应科目,本位币列报为 0;展示币种折算时 = 本期折算储备变动
  { code: 'F_R14', nameZh: '其他综合收益', nameEn: 'Other comprehensive income', accounts: [], side: 'credit' },
  { code: 'F_R15', nameZh: '综合收益总额', nameEn: 'Total comprehensive income', total: true, sum: [['F_R13', 1], ['F_R14', 1]] },
];

const matches = (code: string, prefixes: string[]) => prefixes.some((p) => code === p || code.startsWith(`${p}.`));
/** 科目是否归入该报表项目(命中取数前缀且不在排除前缀内) */
/**
 * 往来按方向重分类(资产负债表):按往来单位 / 员工明细判断余额方向,反方向的余额列到对方报表项目
 *   应收账款贷方余额 → 预收款项;预收款项借方余额 → 应收账款;预付账款贷方余额 → 应付账款;应付账款借方余额 → 预付款项;
 *   其他应收款贷方余额 → 其他应付款;其他应付款借方余额 → 其他应收款。
 * [借方科目前缀, 贷方科目前缀]
 */
const RECLASS_PAIRS: [string, string][] = [['1122', '2203'], ['1123', '2202'], ['1221', '2241']];

const hit = (code: string, it: Item) => matches(code, it.accounts ?? []) && !(it.exclude && matches(code, it.exclude));
const r2 = (v: number) => Math.round(v * 100) / 100;
/** 期间最后一天 YYYY-MM-DD */
const monthEnd = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10);
const nextPeriod = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 1)).toISOString().slice(0, 7);
/** 按历史汇率折算的权益科目(股本 / 资本公积 / 盈余公积)与留存收益科目 */
const EQ_HISTORICAL = ['4001', '4002', '4101'];
const EQ_RETAINED = ['4103', '4104'];
/** 展示币种折算现金流量表多出的一行:期末 − 期初 − 折算后净增加额(紧跟「期初现金」之后) */
const CF_TRANSLATION_ROW = { code: 'C85', nameZh: '汇率折算变动对现金的影响', nameEn: 'Effect of exchange rate changes on cash (translation)' };

/** 折算用分录:权益科目与损益科目(已剔除结转损益凭证),net = 贷 − 借(本位币),按 期间 / 凭证日 / 科目 汇总 */
interface TrLine { period: string; date: string; code: string; net: number }
/** 展示币种折算上下文:汇率已一次取齐,折算计算全部同步 */
interface Translation {
  presentCurrency: string;
  translationRates: { closing: number; opening: number; monthly: Record<string, number> };
  yearStart: string;
  /** 月末汇率 */
  monthly: Record<string, number>;
  /** 凭证日期汇率 */
  dated: Map<string, number>;
  lines: TrLine[];
  plCodes: Set<string>;
}

@Injectable()
export class StatementsService {
  constructor(private readonly prisma: PrismaService, private readonly gl: GlService, private readonly vouchers: VoucherService) {}

  /** 各科目 借 − 贷 */
  private async balances(bookIds: string[], period: Prisma.StringFilter, excludePlClosing = false) {
    const rows = await this.prisma.voucherLine.groupBy({
      by: ['accountCode'],
      where: { voucher: { bookId: { in: bookIds }, status: { in: POSTED }, period, ...(excludePlClosing ? { sourceType: { not: 'pl_closing' } } : {}) } },
      _sum: { debit: true, credit: true },
    });
    return new Map(rows.map((r) => [r.accountCode, Number(r._sum.debit ?? 0) - Number(r._sum.credit ?? 0)]));
  }

  /**
   * 往来重分类后的余额:在 bal(科目 借 − 贷)基础上,把各往来对象反方向的余额从原科目移到对方科目前缀。
   * 只处理带往来单位 / 员工辅助核算的分录;没有辅助核算的余额不动。
   */
  private async reclassified(bookIds: string[], period: Prisma.StringFilter, bal: Map<string, number>) {
    const prefixes = RECLASS_PAIRS.flat();
    const rows = await this.prisma.voucherLine.groupBy({
      by: ['accountCode', 'partnerId', 'employeeId'],
      where: {
        voucher: { bookId: { in: bookIds }, status: { in: POSTED }, period },
        OR: prefixes.map((c) => ({ accountCode: { startsWith: c } })),
        AND: [{ OR: [{ partnerId: { not: null } }, { employeeId: { not: null } }] }],
      },
      _sum: { debit: true, credit: true },
    });
    const out = new Map(bal);
    const add = (code: string, v: number) => out.set(code, (out.get(code) ?? 0) + v);
    for (const r of rows) {
      const b = Number(r._sum.debit ?? 0) - Number(r._sum.credit ?? 0);
      if (Math.abs(b) < 0.005) continue;
      const pair = RECLASS_PAIRS.find(([dr, cr]) => matches(r.accountCode, [dr]) || matches(r.accountCode, [cr]));
      if (!pair) continue;
      const debitSide = matches(r.accountCode, [pair[0]]);
      // 借方科目出现贷方余额 / 贷方科目出现借方余额 → 移到对方
      if ((debitSide && b < 0) || (!debitSide && b > 0)) {
        add(r.accountCode, -b);
        add(debitSide ? pair[1] : pair[0], b);
      }
    }
    return out;
  }

  /** 按模板计算一列 */
  private compute(items: Item[], bal: Map<string, number>, openPl = 0, override?: Map<string, number>) {
    const out = new Map<string, number>();
    for (const it of items) {
      if (override?.has(it.code)) { out.set(it.code, r2(override.get(it.code) ?? 0)); continue; }
      if (it.sum) {
        out.set(it.code, r2(it.sum.reduce((s, [c, k]) => s + k * (out.get(c) ?? 0), 0)));
        continue;
      }
      let v = 0;
      for (const [code, b] of bal) if (hit(code, it)) v += it.side === 'credit' ? -b : b;
      if (it.withOpenPl) v += openPl;
      out.set(it.code, r2(v));
    }
    return out;
  }

  private async plAccounts() {
    return (await this.prisma.account.findMany({ where: { category: { in: PL_CATEGORIES } }, select: { code: true } })).map((a) => a.code);
  }

  /** 有余额但没有归到任何报表项目的科目 */
  private unmapped(bal: Map<string, number>, items: Item[], skip: (code: string) => boolean) {
    return [...bal].filter(([code, b]) => Math.abs(b) >= 0.005 && !skip(code) && !items.some((it) => hit(code, it))).map(([code, b]) => ({ code, balance: r2(b) }));
  }

  /**
   * 展示币种折算(仅 IFRS;为空或等于本位币不折算),按 IAS 21.39-41 列报货币折算:
   *   资产、负债按报表日(期末)汇率;收入、费用按月末汇率逐月折算后相加;
   *   股本 / 资本公积 / 盈余公积按凭证日期的历史汇率;留存收益 = 期初折算 + 各月净利润折算 ± 非结转损益的利润分配分录(按凭证日汇率);
   *   差额计入外币报表折算差额(折算储备,F_Q04),本期变动列示在其他综合收益(F_R14)。
   * ponytail: 仍是近似:① 月末汇率近似交易日汇率;② 权益历史汇率按凭证日期而非出资日;
   * ③ 汇率一次性取全量日期汇率表在内存里匹配、分录一次性读入内存聚合(数据量大时改为 SQL 按期间 / 日期聚合)。
   * 若需逐笔交易日汇率,可把损益改为按凭证日期折算(把 plBalance 里的月末汇率换成 dated 汇率)。
   */
  private async translation(bookId: string, bookIds: string[], standard: Standard, presentCurrency: string | undefined, p: string): Promise<Translation | null> {
    if (standard !== 'ifrs' || !presentCurrency) return null;
    const baseCode = await bookCurrency(this.prisma, bookId);
    if (presentCurrency === baseCode) return null;
    const noRate = () => new BizException('common.notFound', 404, { reason: `no exchange rate for ${presentCurrency}` });
    // 1 单位展示币种 = ? 本位币(= 1 ÷ 本位币→展示币种汇率;下游统一用「本位币 ÷ 汇率」折成展示币种),取生效日 ≤ 该日的最近汇率
    const rateAt = async (date: string) => {
      const fx = await rateBetween(this.prisma, baseCode, presentCurrency, date);
      if (!fx || !(Number(fx.rate) > 0)) throw noRate();
      return 1 / Number(fx.rate);
    };
    const yearStart = fiscalYearStart(p, await bookFiscalStart(this.prisma, bookId));
    const plCodes = new Set(await this.plAccounts());
    const rows = await this.prisma.voucherLine.findMany({
      where: {
        voucher: { bookId: { in: bookIds }, status: { in: POSTED }, period: { lte: p }, sourceType: { not: 'pl_closing' } },
        OR: [{ accountCode: { in: [...plCodes] } }, ...[...EQ_HISTORICAL, ...EQ_RETAINED].map((c) => ({ accountCode: { startsWith: c } }))],
      },
      select: { accountCode: true, debit: true, credit: true, voucher: { select: { period: true, voucherDate: true } } },
    });
    const agg = new Map<string, TrLine>();
    for (const r of rows) {
      const code = r.accountCode;
      if (!plCodes.has(code) && !matches(code, EQ_HISTORICAL) && !matches(code, EQ_RETAINED)) continue;
      const date = r.voucher.voucherDate.toISOString().slice(0, 10);
      const key = `${r.voucher.period}|${date}|${code}`;
      const l = agg.get(key) ?? { period: r.voucher.period, date, code, net: 0 };
      l.net += Number(r.credit) - Number(r.debit);
      agg.set(key, l);
    }
    const lines = [...agg.values()];
    // 需要月末汇率的期间:最早有数据的期间(含启用前的期初)到报表期间,外加年初前一月
    const first = lines.reduce((m, l) => (l.period < m ? l.period : m), prevPeriod(yearStart));
    const monthly: Record<string, number> = {};
    for (let m = first; m <= p; m = nextPeriod(m)) monthly[m] = await rateAt(monthEnd(m));
    const dated = new Map<string, number>();
    for (const l of lines) if (!dated.has(l.date)) dated.set(l.date, await rateAt(l.date));
    return { presentCurrency, translationRates: { closing: monthly[p], opening: monthly[prevPeriod(yearStart)], monthly }, yearStart, monthly, dated, lines, plCodes };
  }

  /** 损益科目按月末汇率逐月折算后的累计发生额(借 − 贷,与 balances 同符号) */
  private plBalance(tr: Translation, from: string, to: string) {
    const out = new Map<string, number>();
    for (const l of tr.lines) {
      if (!tr.plCodes.has(l.code) || l.period < from || l.period > to) continue;
      out.set(l.code, (out.get(l.code) ?? 0) - l.net / tr.monthly[l.period]);
    }
    return out;
  }

  /**
   * 展示币种下 upTo 期末的资产负债表各行(含 F_Q04 折算差额);reserve 为折算差额。
   * 资产 / 负债按 upTo 月末汇率;股本 / 储备按凭证日历史汇率;留存收益 = 历史汇率的非损益分录 + 各月损益折算累计。
   */
  private async translatedBs(bookIds: string[], tr: Translation, upTo: string) {
    const rate = tr.monthly[upTo];
    const local = await this.reclassified(bookIds, { lte: upTo }, await this.balances(bookIds, { lte: upTo }));
    const scaled = new Map([...local].map(([c, b]) => [c, b / rate] as [string, number]));
    const histo = (prefixes: string[]) => tr.lines.reduce((s, l) => (l.period <= upTo && !tr.plCodes.has(l.code) && matches(l.code, prefixes) ? s + l.net / (tr.dated.get(l.date) ?? rate) : s), 0);
    const openPl = [...this.plBalance(tr, '0000-00', upTo).values()].reduce((s, v) => s - v, 0);
    const equity = new Map<string, number>([
      ['F_Q01', histo(['4001'])], ['F_Q02', histo(['4002', '4101'])], ['F_Q03', histo(EQ_RETAINED) + openPl], ['F_Q04', 0],
    ]);
    const cA = this.compute(IFRS_ASSETS, scaled);
    const pass1 = this.compute(IFRS_LIAB, scaled, 0, equity);
    const reserve = r2((cA.get('F_A99') ?? 0) - (pass1.get('F_L30') ?? 0) - (pass1.get('F_Q01') ?? 0) - (pass1.get('F_Q02') ?? 0) - (pass1.get('F_Q03') ?? 0));
    equity.set('F_Q04', reserve);
    const cL = this.compute(IFRS_LIAB, scaled, 0, equity);
    return { values: new Map([...cA, ...cL]), reserve };
  }

  async balanceSheet(bookId: string, p: string, includeChildren: boolean, standard: Standard = 'cas', presentCurrency?: string) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const yearStart = fiscalYearStart(p, await bookFiscalStart(this.prisma, bookId));
    const ifrs = standard === 'ifrs';
    const [assets, liab] = ifrs ? [IFRS_ASSETS, IFRS_LIAB] : [BS_ASSETS, BS_LIAB];
    const [tA, tL] = ifrs ? ['F_A99', 'F_E99'] : ['A99', 'E99'];
    const [rawEnd, rawBegin, pl, tr] = await Promise.all([this.balances(bookIds, { lte: p }), this.balances(bookIds, { lt: yearStart }), this.plAccounts(), this.translation(bookId, bookIds, standard, presentCurrency, p)]);
    // 往来按方向重分类(只影响列报,不改账)
    const [end, begin] = await Promise.all([this.reclassified(bookIds, { lte: p }, rawEnd), this.reclassified(bookIds, { lt: yearStart }, rawBegin)]);
    const openPl = (b: Map<string, number>) => [...b].filter(([c]) => pl.includes(c)).reduce((s, [, v]) => s - v, 0);
    const items = [...assets, ...liab];
    const cEnd = this.compute(items, end, openPl(end));
    const cBegin = this.compute(items, begin, openPl(begin));
    let vEnd = cEnd;
    let vBegin = cBegin;
    if (tr) {
      // 年初列按上年末(年初前一月月末)汇率
      const [e, b] = await Promise.all([this.translatedBs(bookIds, tr, p), this.translatedBs(bookIds, tr, prevPeriod(yearStart))]);
      vEnd = e.values;
      vBegin = b.values;
    }
    const row = (it: Item) => ({ code: it.code, nameZh: it.nameZh, nameEn: it.nameEn, total: !!it.total, closing: vEnd.get(it.code) ?? 0, yearStart: vBegin.get(it.code) ?? 0 });
    // 平衡检查用本位币差额(折算差额是平衡项,折算后恒平衡,会掩盖本位币不平),展示币种下按期末汇率折算
    const localDiff = r2((cEnd.get(tA) ?? 0) - (cEnd.get(tL) ?? 0));
    const diff = tr ? r2(localDiff / tr.translationRates.closing) : localDiff;
    return {
      period: p, assets: assets.map(row), liabilities: liab.map(row), balanced: Math.abs(diff) < 0.01, diff,
      unmapped: this.unmapped(end, items, (c) => pl.includes(c)),
      ...(ifrs ? { standard, presentCurrency: tr?.presentCurrency ?? null, translationRates: tr?.translationRates ?? null } : {}),
    };
  }

  async incomeStatement(bookId: string, p: string, includeChildren: boolean, standard: Standard = 'cas', presentCurrency?: string) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const ifrs = standard === 'ifrs';
    const tpl = ifrs ? IFRS_IS : IS;
    const yearStart = fiscalYearStart(p, await bookFiscalStart(this.prisma, bookId));
    const [cur, ytd, pl, tr] = await Promise.all([
      this.balances(bookIds, { equals: p }, true), this.balances(bookIds, { gte: yearStart, lte: p }, true), this.plAccounts(), this.translation(bookId, bookIds, standard, presentCurrency, p),
    ]);
    let cCur: Map<string, number>;
    let cYtd: Map<string, number>;
    if (tr) {
      // 损益按月末汇率逐月折算后相加;其他综合收益 = 折算储备变动(本期 = 期末 − 上月末,本年累计 = 期末 − 年初)
      const [rEnd, rPrev, rYear] = await Promise.all([p, prevPeriod(p), prevPeriod(yearStart)].map((u) => this.translatedBs(bookIds, tr, u)));
      cCur = this.compute(tpl, this.plBalance(tr, p, p), 0, new Map([['F_R14', rEnd.reserve - rPrev.reserve]]));
      cYtd = this.compute(tpl, this.plBalance(tr, yearStart, p), 0, new Map([['F_R14', rEnd.reserve - rYear.reserve]]));
    } else {
      cCur = this.compute(tpl, cur);
      cYtd = this.compute(tpl, ytd);
    }
    return {
      period: p,
      rows: tpl.map((it) => ({ code: it.code, nameZh: it.nameZh, nameEn: it.nameEn, total: !!it.total, current: cCur.get(it.code) ?? 0, ytd: cYtd.get(it.code) ?? 0 })),
      unmapped: this.unmapped(ytd, tpl, (c) => !pl.includes(c)),
      ...(ifrs ? { standard, presentCurrency: tr?.presentCurrency ?? null, translationRates: tr?.translationRates ?? null } : {}),
    };
  }

  // ---------------- 现金流量表(直接法,见 cash-flow.ts)----------------

  /** 科目 → 现金流量项目对照:默认表 + 财务自定义(Setting finance:cashFlowMap) */
  async cashFlowMap() {
    const row = await this.prisma.setting.findUnique({ where: { key: 'finance:cashFlowMap' } });
    const custom = (row?.value ?? {}) as Record<string, [string, string]>;
    return { defaults: DEFAULT_CASH_FLOW_MAP, custom, effective: { ...DEFAULT_CASH_FLOW_MAP, ...custom } };
  }

  async saveCashFlowMap(custom: Record<string, [string, string]>, userId: string) {
    await this.prisma.setting.upsert({ where: { key: 'finance:cashFlowMap' }, create: { key: 'finance:cashFlowMap', value: custom, updatedBy: userId }, update: { value: custom, updatedBy: userId } });
    return this.cashFlowMap();
  }

  /** 期间范围内的现金流量:各项目金额 + 明细(可选) */
  private async cashFlowRange(bookIds: string[], from: string, to: string, detailItem?: string) {
    const [banks, map] = await Promise.all([this.prisma.bankAccount.findMany({ select: { glAccountCode: true } }), this.cashFlowMap()]);
    const extra = new Set(banks.map((b) => b.glAccountCode));
    const cashWhere: Prisma.VoucherLineWhereInput = {
      OR: [{ accountCode: { in: [...extra, ...CASH_PREFIXES] } }, ...CASH_PREFIXES.map((p) => ({ accountCode: { startsWith: `${p}.` } }))],
    };
    const vouchers = await this.prisma.voucher.findMany({
      where: { bookId: { in: bookIds }, status: { in: POSTED }, period: { gte: from, lte: to }, lines: { some: cashWhere } },
      select: { id: true, voucherNo: true, voucherDate: true, sourceType: true, lines: { select: { accountCode: true, summary: true, debit: true, credit: true, cashFlowItem: true } } },
    });
    const amounts = new Map<string, number>();
    const detail: { voucherId: string; voucherNo: string; date: string; summary: string; accountCode: string; amount: number; source: 'line' | 'map' }[] = [];
    let net = 0;
    for (const v of vouchers) {
      for (const l of v.lines) {
        if (isCashAccount(l.accountCode, extra)) { net += Number(l.debit) - Number(l.credit); continue; }
        const contribution = Number(l.credit) - Number(l.debit);
        if (!contribution) continue;
        // 分录逐笔指定了有效项目时优先,否则按科目对照
        const byLine = !!l.cashFlowItem && ASSIGNABLE_CF_CODES.has(l.cashFlowItem);
        const code = byLine ? l.cashFlowItem! : cashFlowItemFor(l.accountCode, map.effective, contribution, v.sourceType === 'fx_revaluation');
        const kind = CF_ITEMS.find((i) => i.code === code)?.kind ?? 'in';
        const amt = kind === 'in' ? contribution : -contribution;
        amounts.set(code, (amounts.get(code) ?? 0) + amt);
        if (detailItem === code) detail.push({ voucherId: v.id, voucherNo: v.voucherNo, date: v.voucherDate.toISOString().slice(0, 10), summary: l.summary, accountCode: l.accountCode, amount: r2(amt), source: byLine ? 'line' : 'map' });
      }
    }
    const cashBal = async (period: Prisma.StringFilter) => {
      const a = await this.prisma.voucherLine.aggregate({ where: { AND: [cashWhere, { voucher: { bookId: { in: bookIds }, status: { in: POSTED }, period } }] }, _sum: { debit: true, credit: true } });
      return r2(Number(a._sum.debit ?? 0) - Number(a._sum.credit ?? 0));
    };
    const opening = await cashBal({ lt: from });
    // 合计行
    const vals = new Map<string, number>();
    for (const it of CF_ITEMS) {
      if (it.code === 'C81') vals.set(it.code, opening);
      else if (it.sum) vals.set(it.code, r2(it.sum.reduce((s, [c, sign]) => s + sign * (vals.get(c) ?? 0), 0)));
      else vals.set(it.code, r2(amounts.get(it.code) ?? 0));
    }
    return { vals, opening, net: r2(net), detail };
  }

  /**
   * 展示币种下的现金流量表:按月调用 cashFlowRange 取本位币数,各项目按当月月末汇率折算后相加(IAS 21 / IAS 7.25-26);
   * 期初现金按上期末汇率、期末现金按报表期末汇率;两者之差扣除折算后净增加额 = 汇率折算变动对现金的影响(C85)。
   */
  private async cashFlowTranslated(bookIds: string[], p: string, tr: Translation) {
    const months: string[] = [];
    for (let m = tr.yearStart; m <= p; m = nextPeriod(m)) months.push(m);
    const res = await Promise.all(months.map((m) => this.cashFlowRange(bookIds, m, m)));
    const column = (from: number) => {
      const idx = res.map((_, i) => i).filter((i) => i >= from);
      const sums = new Map<string, number>();
      let netLocal = 0;
      for (const i of idx) {
        const r = res[i];
        for (const it of CF_ITEMS) if (!it.sum) sums.set(it.code, (sums.get(it.code) ?? 0) + (r.vals.get(it.code) ?? 0) / tr.monthly[months[i]]);
        netLocal += r.net;
      }
      const openingT = r2(res[from].opening / tr.monthly[prevPeriod(months[from])]);
      const closingT = r2((res[from].opening + netLocal) / tr.monthly[months[months.length - 1]]);
      const vals = new Map<string, number>();
      for (const it of CF_ITEMS) {
        if (it.code === 'C81') vals.set(it.code, openingT);
        else if (it.sum) vals.set(it.code, r2(it.sum.reduce((x, [c, sign]) => x + sign * (vals.get(c) ?? 0), 0)));
        else vals.set(it.code, r2(sums.get(it.code) ?? 0));
      }
      const effect = r2(closingT - openingT - (vals.get('C80') ?? 0));
      vals.set('C85', effect);
      vals.set('C90', r2((vals.get('C80') ?? 0) + openingT + effect));
      return { vals, openingT, closingT };
    };
    const cur = column(months.length - 1);
    const ytd = column(0);
    const last = res[res.length - 1];
    const localDiff = r2((last.vals.get('C80') ?? 0) - last.net);
    const rows = CF_ITEMS.flatMap((it) => {
      const row = { code: it.code, nameZh: it.nameZh, nameEn: it.nameEn, total: !!it.total, header: !!it.sum && !it.sum.length && it.code !== 'C81', current: cur.vals.get(it.code) ?? 0, ytd: ytd.vals.get(it.code) ?? 0 };
      return it.code === 'C81' ? [row, { ...CF_TRANSLATION_ROW, total: false, header: false, current: cur.vals.get('C85') ?? 0, ytd: ytd.vals.get('C85') ?? 0 }] : [row];
    });
    return {
      period: p, presentCurrency: tr.presentCurrency, translationRates: tr.translationRates, rows,
      // 核对在本位币口径(折算差额是平衡项);展示金额按展示币种
      check: { netIncrease: cur.vals.get('C80') ?? 0, cashChange: r2(cur.closingT - cur.openingT), balanced: Math.abs(localDiff) < 0.01, diff: localDiff },
    };
  }

  async cashFlow(bookId: string, p: string, includeChildren: boolean, standard: Standard = 'cas', presentCurrency?: string) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const tr = await this.translation(bookId, bookIds, standard, presentCurrency, p);
    if (tr) return this.cashFlowTranslated(bookIds, p, tr);
    const [cur, ytd] = await Promise.all([this.cashFlowRange(bookIds, p, p), this.cashFlowRange(bookIds, fiscalYearStart(p, await bookFiscalStart(this.prisma, bookId)), p)]);
    const diff = r2((cur.vals.get('C80') ?? 0) - cur.net);
    return {
      period: p, presentCurrency: null, translationRates: null,
      rows: CF_ITEMS.map((it) => ({ code: it.code, nameZh: it.nameZh, nameEn: it.nameEn, total: !!it.total, header: !!it.sum && !it.sum.length && it.code !== 'C81', current: cur.vals.get(it.code) ?? 0, ytd: ytd.vals.get(it.code) ?? 0 })),
      // 核对:现金流量净增加额 = 现金科目期末 − 期初
      check: { netIncrease: cur.vals.get('C80') ?? 0, cashChange: cur.net, balanced: Math.abs(diff) < 0.01, diff },
    };
  }

  /** 某个现金流量项目的构成明细(哪些凭证分录归到了该项目) */
  async cashFlowDetail(bookId: string, from: string, to: string, includeChildren: boolean, item: string) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    return (await this.cashFlowRange(bookIds, from, to, item)).detail;
  }

  async exportExcel(bookId: string, p: string, includeChildren: boolean, standard: Standard = 'cas', presentCurrency?: string) {
    const ifrs = standard === 'ifrs';
    const [bs, is, cf, book, baseCode] = await Promise.all([
      this.balanceSheet(bookId, p, includeChildren, standard, presentCurrency), this.incomeStatement(bookId, p, includeChildren, standard, presentCurrency), this.cashFlow(bookId, p, includeChildren, standard, presentCurrency),
      this.prisma.accountBook.findFirst({ where: { id: bookId, ...companyBookWhere() } }), bookCurrency(this.prisma, bookId),
    ]);
    const shown = ifrs && bs.presentCurrency ? bs.presentCurrency : baseCode;
    const wb = new ExcelJS.Workbook();
    const sheet = (name: string, title: string, head: string[], rows: (string | number)[][], unit: string) => {
      const ws = wb.addWorksheet(name);
      ws.addRow([title]).font = { bold: true, size: 14 };
      ws.addRow([ifrs
        ? `Book: ${book?.code ?? ''} ${book?.nameEn ?? ''}${includeChildren ? ' (incl. sub-books)' : ''}  Period: ${p}  ${unit}`
        : `帐套:${book?.code ?? ''} ${book?.nameZh ?? ''}${includeChildren ? '(含下级帐套)' : ''}  期间:${p}  单位:元`]);
      ws.addRow(head).font = { bold: true };
      rows.forEach((r) => ws.addRow(r));
      ws.columns.forEach((c, i) => { c.width = i === 0 ? 34 : 18; if (i > 0) c.numFmt = '#,##0.00'; });
    };
    const nm = (r: { nameZh: string; nameEn: string }) => (ifrs ? r.nameEn : r.nameZh);
    const n = (r: { nameZh: string; nameEn: string; total: boolean }) => (r.total ? nm(r) : `  ${nm(r)}`);
    if (ifrs) {
      sheet('Statement of Financial Position', 'Statement of Financial Position', ['Item', 'Closing', 'Opening of year'], [...bs.assets, ...bs.liabilities].map((r) => [n(r), r.closing, r.yearStart]), `Currency: ${shown}`);
      sheet('Profit or Loss and OCI', 'Statement of Profit or Loss and OCI', ['Item', 'Current period', 'Year to date'], is.rows.map((r) => [n(r), r.current, r.ytd]), `Currency: ${shown}`);
      sheet('Statement of Cash Flows', 'Statement of Cash Flows (IAS 7, direct method)', ['Item', 'Current period', 'Year to date'], cf.rows.map((r) => [n(r), r.header ? '' : r.current, r.header ? '' : r.ytd]), `Currency: ${shown}`);
    } else {
      sheet('资产负债表', '资产负债表', ['项目', '期末余额', '年初余额'], [...bs.assets, ...bs.liabilities].map((r) => [n(r), r.closing, r.yearStart]), '');
      sheet('利润表', '利润表', ['项目', '本期金额', '本年累计'], is.rows.map((r) => [n(r), r.current, r.ytd]), '');
      sheet('现金流量表', '现金流量表', ['项目', '本期金额', '本年累计'], cf.rows.map((r) => [n(r), r.header ? '' : r.current, r.header ? '' : r.ytd]), '');
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ---------------- 报送包(预留给上级 / 集团报送)----------------

  async reportPackage(bookId: string, p: string, includeChildren: boolean, standard: Standard = 'cas', presentCurrency?: string) {
    const book = await this.prisma.accountBook.findFirst({ where: { id: bookId, ...companyBookWhere() } });
    if (!book) throw new BizException('common.notFound', 404);
    const [tb, bs, is, cf, baseCode] = await Promise.all([
      this.gl.summary({ bookId, from: p, to: p, includeChildren }), this.balanceSheet(bookId, p, includeChildren, standard, presentCurrency),
      this.incomeStatement(bookId, p, includeChildren, standard, presentCurrency), this.cashFlow(bookId, p, includeChildren, standard, presentCurrency), bookCurrency(this.prisma, bookId),
    ]);
    // 自检:折算储备(F_Q04)期末 − 年初 == 利润表本年累计其他综合收益(F_R14)
    const q04 = bs.liabilities.find((r) => r.code === 'F_Q04');
    const r14 = is.rows.find((r) => r.code === 'F_R14');
    const translationReserve = standard === 'ifrs' && bs.translationRates && q04 && r14 ? Math.abs(q04.closing - q04.yearStart - r14.ytd) <= 0.01 : undefined;
    return {
      schema: 'ai-erp.report-package/v1',
      book: { code: book.code, externalCode: book.externalCode, name: book.nameZh, includeChildren, closed: !!book.closedPeriod && p <= book.closedPeriod },
      period: p, currency: baseCode, standard, presentCurrency: bs.presentCurrency ?? null, generatedAt: new Date().toISOString(),
      trialBalance: tb.rows.filter((r) => r.isLeaf).map((r) => ({ account: r.code, name: r.nameZh, opening: r.opening, debit: r.debit, credit: r.credit, closing: r.closing, direction: r.direction })),
      balanceSheet: [...bs.assets, ...bs.liabilities].map((r) => ({ item: r.code, name: standard === 'ifrs' ? r.nameEn : r.nameZh, closing: r.closing, yearStart: r.yearStart })),
      incomeStatement: is.rows.map((r) => ({ item: r.code, name: standard === 'ifrs' ? r.nameEn : r.nameZh, current: r.current, ytd: r.ytd })),
      cashFlowStatement: cf.rows.filter((r) => !r.header).map((r) => ({ item: r.code, name: r.nameZh, current: r.current, ytd: r.ytd })),
      checks: { balanced: bs.balanced, cashFlowBalanced: cf.check.balanced, ...(translationReserve === undefined ? {} : { translationReserve }), unmappedAccounts: [...bs.unmapped, ...is.unmapped].map((x) => x.code) },
    };
  }

  /** 推送报送包到「财务设置 → 报表报送地址」,HMAC-SHA256 签名(与凭证 Webhook 同一密钥) */
  async pushReportPackage(bookId: string, p: string, includeChildren: boolean, standard: Standard = 'cas', presentCurrency?: string) {
    const settings = await this.vouchers.settings();
    const url = settings.reportWebhookUrl;
    if (!url) throw new BizException('finance.connectorFailed', 400, { reason: 'report webhook url not configured' });
    const body = JSON.stringify(await this.reportPackage(bookId, p, includeChildren, standard, presentCurrency));
    const sig = createHmac('sha256', process.env.FINANCE_WEBHOOK_SECRET ?? process.env.WEBHOOK_SECRET ?? '').update(body).digest('hex');
    let res: Response;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Erp-Signature': sig, 'X-Erp-Event': 'finance.report' }, body, signal: AbortSignal.timeout(20_000) });
    } catch (e) {
      throw new BizException('finance.connectorFailed', 502, { reason: e instanceof Error ? e.message : String(e) });
    }
    if (!res.ok) throw new BizException('finance.connectorFailed', 502, { reason: `HTTP ${res.status}` });
    return { ok: true, status: res.status };
  }
}
