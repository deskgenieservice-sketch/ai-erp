// ============================================================
// 财务报表(企业会计准则一般企业报表格式,按本系统科目表取数)
//   资产负债表:期末余额 / 年初余额;利润表:本期金额 / 本年累计
//   取数口径:已审核 / 已推送凭证;可含下级项目帐套(合并口径,内部往来 1199 双方相反自动抵消)
//   未分配利润 = 本年利润 + 利润分配 + 尚未结转的损益,所以没结转损益时资产负债表同样平衡
//   利润表发生额剔除「结转损益」凭证(否则结转后收入费用都变成 0)
//   任何有余额却没归到报表项目的科目都会列在「未归类科目」里,防止漏数
// 报送包:科目余额表 + 两张报表的标准 JSON,预留给将来向上级 / 集团报送(可签名推送到配置的地址)
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHmac } from 'node:crypto';
import ExcelJS from 'exceljs';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { GlService } from './gl.service';
import { CF_ITEMS, CASH_PREFIXES, cashFlowItemFor, DEFAULT_CASH_FLOW_MAP, isCashAccount } from './cash-flow';
import { PL_CATEGORIES, POSTED } from './pl-closing';
import { VoucherService } from './voucher.service';

type Side = 'debit' | 'credit';
interface Item {
  code: string; nameZh: string; nameEn: string;
  /** 取数科目(编码前缀,含下级);side = 报表项目的正方向 */
  accounts?: string[]; side?: Side;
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
  { code: 'P07', nameZh: '加:投资收益', nameEn: 'Add: Investment income', accounts: ['6111'], side: 'credit' },
  { code: 'P08', nameZh: '其他收益', nameEn: 'Other income', accounts: ['6117'], side: 'credit' },
  { code: 'P10', nameZh: '二、营业利润', nameEn: 'Operating profit', total: true, sum: [['P01', 1], ['P02', -1], ['P03', -1], ['P04', -1], ['P05', -1], ['P06', -1], ['P07', 1], ['P08', 1]] },
  { code: 'P11', nameZh: '加:营业外收入', nameEn: 'Add: Non-operating income', accounts: ['6301'], side: 'credit' },
  { code: 'P12', nameZh: '减:营业外支出', nameEn: 'Less: Non-operating expenses', accounts: ['6711'], side: 'debit' },
  { code: 'P20', nameZh: '三、利润总额', nameEn: 'Profit before tax', total: true, sum: [['P10', 1], ['P11', 1], ['P12', -1]] },
  { code: 'P21', nameZh: '减:所得税费用', nameEn: 'Less: Income tax expense', accounts: ['6801'], side: 'debit' },
  { code: 'P30', nameZh: '四、净利润', nameEn: 'Net profit', total: true, sum: [['P20', 1], ['P21', -1]] },
];

const matches = (code: string, prefixes: string[]) => prefixes.some((p) => code === p || code.startsWith(`${p}.`));
const r2 = (v: number) => Math.round(v * 100) / 100;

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

  /** 按模板计算一列 */
  private compute(items: Item[], bal: Map<string, number>, openPl = 0) {
    const out = new Map<string, number>();
    for (const it of items) {
      if (it.sum) {
        out.set(it.code, r2(it.sum.reduce((s, [c, k]) => s + k * (out.get(c) ?? 0), 0)));
        continue;
      }
      let v = 0;
      for (const [code, b] of bal) if (matches(code, it.accounts ?? [])) v += it.side === 'credit' ? -b : b;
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
    const all = items.flatMap((i) => i.accounts ?? []);
    return [...bal].filter(([code, b]) => Math.abs(b) >= 0.005 && !skip(code) && !matches(code, all)).map(([code, b]) => ({ code, balance: r2(b) }));
  }

  async balanceSheet(bookId: string, p: string, includeChildren: boolean) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const yearStart = `${p.slice(0, 4)}-01`;
    const [end, begin, pl] = await Promise.all([this.balances(bookIds, { lte: p }), this.balances(bookIds, { lt: yearStart }), this.plAccounts()]);
    const openPl = (b: Map<string, number>) => [...b].filter(([c]) => pl.includes(c)).reduce((s, [, v]) => s - v, 0);
    const items = [...BS_ASSETS, ...BS_LIAB];
    const cEnd = this.compute(items, end, openPl(end));
    const cBegin = this.compute(items, begin, openPl(begin));
    const row = (it: Item) => ({ code: it.code, nameZh: it.nameZh, nameEn: it.nameEn, total: !!it.total, closing: cEnd.get(it.code) ?? 0, yearStart: cBegin.get(it.code) ?? 0 });
    const diff = r2((cEnd.get('A99') ?? 0) - (cEnd.get('E99') ?? 0));
    return {
      period: p, assets: BS_ASSETS.map(row), liabilities: BS_LIAB.map(row), balanced: Math.abs(diff) < 0.01, diff,
      unmapped: this.unmapped(end, items, (c) => pl.includes(c)),
    };
  }

  async incomeStatement(bookId: string, p: string, includeChildren: boolean) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const [cur, ytd, pl] = await Promise.all([
      this.balances(bookIds, { equals: p }, true), this.balances(bookIds, { gte: `${p.slice(0, 4)}-01`, lte: p }, true), this.plAccounts(),
    ]);
    const cCur = this.compute(IS, cur);
    const cYtd = this.compute(IS, ytd);
    return {
      period: p,
      rows: IS.map((it) => ({ code: it.code, nameZh: it.nameZh, nameEn: it.nameEn, total: !!it.total, current: cCur.get(it.code) ?? 0, ytd: cYtd.get(it.code) ?? 0 })),
      unmapped: this.unmapped(ytd, IS, (c) => !pl.includes(c)),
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
      select: { id: true, voucherNo: true, voucherDate: true, sourceType: true, lines: { select: { accountCode: true, summary: true, debit: true, credit: true } } },
    });
    const amounts = new Map<string, number>();
    const detail: { voucherId: string; voucherNo: string; date: string; summary: string; accountCode: string; amount: number }[] = [];
    let net = 0;
    for (const v of vouchers) {
      for (const l of v.lines) {
        if (isCashAccount(l.accountCode, extra)) { net += Number(l.debit) - Number(l.credit); continue; }
        const contribution = Number(l.credit) - Number(l.debit);
        if (!contribution) continue;
        const code = cashFlowItemFor(l.accountCode, map.effective, contribution, v.sourceType === 'fx_revaluation');
        const kind = CF_ITEMS.find((i) => i.code === code)?.kind ?? 'in';
        const amt = kind === 'in' ? contribution : -contribution;
        amounts.set(code, (amounts.get(code) ?? 0) + amt);
        if (detailItem === code) detail.push({ voucherId: v.id, voucherNo: v.voucherNo, date: v.voucherDate.toISOString().slice(0, 10), summary: l.summary, accountCode: l.accountCode, amount: r2(amt) });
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

  async cashFlow(bookId: string, p: string, includeChildren: boolean) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const [cur, ytd] = await Promise.all([this.cashFlowRange(bookIds, p, p), this.cashFlowRange(bookIds, `${p.slice(0, 4)}-01`, p)]);
    const diff = r2((cur.vals.get('C80') ?? 0) - cur.net);
    return {
      period: p,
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

  async exportExcel(bookId: string, p: string, includeChildren: boolean) {
    const [bs, is, cf, book] = await Promise.all([
      this.balanceSheet(bookId, p, includeChildren), this.incomeStatement(bookId, p, includeChildren), this.cashFlow(bookId, p, includeChildren),
      this.prisma.accountBook.findUnique({ where: { id: bookId } }),
    ]);
    const wb = new ExcelJS.Workbook();
    const sheet = (name: string, title: string, head: string[], rows: (string | number)[][]) => {
      const ws = wb.addWorksheet(name);
      ws.addRow([title]).font = { bold: true, size: 14 };
      ws.addRow([`帐套:${book?.code ?? ''} ${book?.nameZh ?? ''}${includeChildren ? '(含下级帐套)' : ''}  期间:${p}  单位:元`]);
      ws.addRow(head).font = { bold: true };
      rows.forEach((r) => ws.addRow(r));
      ws.columns.forEach((c, i) => { c.width = i === 0 ? 34 : 18; if (i > 0) c.numFmt = '#,##0.00'; });
    };
    const n = (r: { nameZh: string; total: boolean }) => (r.total ? r.nameZh : `  ${r.nameZh}`);
    sheet('资产负债表', '资产负债表', ['项目', '期末余额', '年初余额'], [...bs.assets, ...bs.liabilities].map((r) => [n(r), r.closing, r.yearStart]));
    sheet('利润表', '利润表', ['项目', '本期金额', '本年累计'], is.rows.map((r) => [n(r), r.current, r.ytd]));
    sheet('现金流量表', '现金流量表', ['项目', '本期金额', '本年累计'], cf.rows.map((r) => [n(r), r.header ? '' : r.current, r.header ? '' : r.ytd]));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ---------------- 报送包(预留给上级 / 集团报送)----------------

  async reportPackage(bookId: string, p: string, includeChildren: boolean) {
    const book = await this.prisma.accountBook.findUnique({ where: { id: bookId } });
    if (!book) throw new BizException('common.notFound', 404);
    const [tb, bs, is, cf, base] = await Promise.all([
      this.gl.summary({ bookId, from: p, to: p, includeChildren }), this.balanceSheet(bookId, p, includeChildren),
      this.incomeStatement(bookId, p, includeChildren), this.cashFlow(bookId, p, includeChildren), this.prisma.currency.findFirst({ where: { isBase: true } }),
    ]);
    return {
      schema: 'ai-erp.report-package/v1',
      book: { code: book.code, externalCode: book.externalCode, name: book.nameZh, includeChildren, closed: !!book.closedPeriod && p <= book.closedPeriod },
      period: p, currency: base?.code ?? 'CNY', generatedAt: new Date().toISOString(),
      trialBalance: tb.rows.filter((r) => r.isLeaf).map((r) => ({ account: r.code, name: r.nameZh, opening: r.opening, debit: r.debit, credit: r.credit, closing: r.closing, direction: r.direction })),
      balanceSheet: [...bs.assets, ...bs.liabilities].map((r) => ({ item: r.code, name: r.nameZh, closing: r.closing, yearStart: r.yearStart })),
      incomeStatement: is.rows.map((r) => ({ item: r.code, name: r.nameZh, current: r.current, ytd: r.ytd })),
      cashFlowStatement: cf.rows.filter((r) => !r.header).map((r) => ({ item: r.code, name: r.nameZh, current: r.current, ytd: r.ytd })),
      checks: { balanced: bs.balanced, cashFlowBalanced: cf.check.balanced, unmappedAccounts: [...bs.unmapped, ...is.unmapped].map((x) => x.code) },
    };
  }

  /** 推送报送包到「财务设置 → 报表报送地址」,HMAC-SHA256 签名(与凭证 Webhook 同一密钥) */
  async pushReportPackage(bookId: string, p: string, includeChildren: boolean) {
    const settings = await this.vouchers.settings();
    const url = settings.reportWebhookUrl;
    if (!url) throw new BizException('finance.connectorFailed', 400, { reason: 'report webhook url not configured' });
    const body = JSON.stringify(await this.reportPackage(bookId, p, includeChildren));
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
