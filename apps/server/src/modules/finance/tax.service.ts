// ============================================================
// 税务台账:按税码汇总与明细、增值税(中国)/ VAT(尼日利亚)申报汇总、预提税 WHT 清单、月末结转增值税
// 取数:已过账凭证中税码科目上的分录。
//   - 分录带税码:按该税码计;红字分录金额为负,自然冲减
//   - 分录没带税码:归该科目的默认税码(排序最前);但与税种正方向相反的未标税码分录视为「缴纳 / 结转」,不计入应税额
//   - 计税依据:分录上填了用填的,否则按 税额 ÷ 税率 推算(标记为推算)
// 正方向:销项 / 代扣 = 贷方;进项 / 被扣缴 = 借方。
// 结转增值税(月末):销项转出冲抵进项,差额转「未交增值税 / VAT 应缴净额」;进项大于销项的留在进项科目下期继续抵扣。
// ============================================================
import { Body, Controller, Get, Injectable, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { companyBookWhere } from '../../core/request-context';
import { AuditService } from '../../core/core.module';
import { GlService } from './gl.service';
import { POSTED } from './pl-closing';
import { taxCodeDateWhere } from './tax-code';
import { VoucherService } from './voucher.service';

type Kind = 'vat_output' | 'vat_input' | 'wht_payable' | 'wht_receivable' | 'other';
const POSITIVE_CREDIT: Kind[] = ['vat_output', 'wht_payable', 'other'];
const r2 = (v: number) => Math.round(v * 100) / 100;
/** 申报截止:尼日利亚 VAT / WHT 次月 21 日(FIRS);中国增值税次月 15 日(遇节假日顺延) */
const DUE_DAY: Record<string, number> = { CN: 15, NG: 21 };

// ---------------- 台账 ----------------

interface TaxLine {
  id: string; date: string; period: string; voucherId: string; voucherNo: string; summary: string; accountCode: string; partnerId: string | null;
  code: string; tax: number; base: number; estimated: boolean;
}

@Injectable()
export class TaxService {
  constructor(private readonly prisma: PrismaService, private readonly gl: GlService, private readonly vouchers: VoucherService, private readonly audit: AuditService) {}

  /** 税码列表;传 date 时只留当天在生效期内的(选择器按单据日期过滤;台账内部取数不传,历史税码照常参与) */
  codes(date?: string | null) {
    return this.prisma.taxCode.findMany({ where: taxCodeDateWhere(date), orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
  }

  /** 期间内的计税分录与缴纳 / 结转分录 */
  private async lines(bookIds: string[], from: string, to: string) {
    const codes = await this.codes();
    const accounts = [...new Set(codes.map((c) => c.glAccountCode))];
    const defaultOf = new Map<string, (typeof codes)[number]>();
    for (const c of codes) if (!defaultOf.has(c.glAccountCode)) defaultOf.set(c.glAccountCode, c);
    const rows = await this.prisma.voucherLine.findMany({
      where: { accountCode: { in: accounts }, voucher: { bookId: { in: bookIds }, status: { in: POSTED }, period: { gte: from, lte: to } } },
      include: { voucher: { select: { id: true, voucherNo: true, voucherDate: true, period: true, sourceType: true } } },
      orderBy: [{ voucher: { voucherDate: 'asc' } }, { seq: 'asc' }],
      take: 20000,
    });
    const taxed: TaxLine[] = [];
    const settled: (Omit<TaxLine, 'base' | 'estimated' | 'code'> & { amount: number })[] = [];
    for (const l of rows) {
      const tc = (l.taxCode && codes.find((c) => c.code === l.taxCode)) || defaultOf.get(l.accountCode)!;
      const sign = POSITIVE_CREDIT.includes(tc.kind as Kind) ? -1 : 1;
      const tax = r2(sign * (Number(l.debit) - Number(l.credit)));
      const common = {
        id: l.id, date: l.voucher.voucherDate.toISOString().slice(0, 10), period: l.voucher.period, voucherId: l.voucher.id, voucherNo: l.voucher.voucherNo,
        summary: l.summary, accountCode: l.accountCode, partnerId: l.partnerId,
      };
      if (l.voucher.sourceType === 'vat_transfer' || (!l.taxCode && tax < 0)) {
        settled.push({ ...common, tax: -tax, amount: -tax });
        continue;
      }
      const rate = Number(tc.rate);
      const base = l.taxBase !== null ? Number(l.taxBase) : rate ? r2((tax * 100) / rate) : 0;
      taxed.push({ ...common, code: tc.code, tax, base, estimated: l.taxBase === null });
    }
    return { codes, taxed, settled };
  }

  private async partnerNames(ids: (string | null)[]) {
    const list = await this.prisma.partner.findMany({ where: { id: { in: ids.filter((x): x is string => !!x) } }, select: { id: true, code: true, nameZh: true, nameEn: true, taxNo: true } });
    return new Map(list.map((p) => [p.id, p]));
  }

  /** 按税码汇总(期间范围) */
  async ledger(bookId: string, from: string, to: string, includeChildren: boolean) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const { codes, taxed } = await this.lines(bookIds, from, to);
    const rows = codes.map((c) => {
      const ls = taxed.filter((l) => l.code === c.code);
      return {
        code: c.code, nameZh: c.nameZh, nameEn: c.nameEn, jurisdiction: c.jurisdiction, kind: c.kind, rate: Number(c.rate), glAccountCode: c.glAccountCode,
        base: r2(ls.reduce((s, l) => s + l.base, 0)), tax: r2(ls.reduce((s, l) => s + l.tax, 0)), count: ls.length, estimated: ls.some((l) => l.estimated),
      };
    }).filter((r) => r.count);
    return { from, to, rows };
  }

  /** 某税码的明细 */
  async detail(bookId: string, from: string, to: string, includeChildren: boolean, code: string) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const { taxed } = await this.lines(bookIds, from, to);
    const ls = taxed.filter((l) => l.code === code);
    const names = await this.partnerNames(ls.map((l) => l.partnerId));
    return ls.map((l) => ({ ...l, partner: l.partnerId ? names.get(l.partnerId) ?? null : null }));
  }

  /** 申报汇总(单期):增值税 / VAT 应纳税额与留抵、WHT 代扣与缴纳、被扣缴抵税凭证 */
  async summary(bookId: string, p: string, includeChildren: boolean) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const { codes, taxed, settled } = await this.lines(bookIds, p, p);
    const accBal = async (accs: string[], period: Prisma.StringFilter) => {
      if (!accs.length) return 0;
      const a = await this.prisma.voucherLine.aggregate({ where: { accountCode: { in: accs }, voucher: { bookId: { in: bookIds }, status: { in: POSTED }, period } }, _sum: { debit: true, credit: true } });
      return r2(Number(a._sum.debit ?? 0) - Number(a._sum.credit ?? 0));
    };
    const sumKind = (jur: string, kind: Kind) => r2(taxed.filter((l) => codes.find((c) => c.code === l.code && c.jurisdiction === jur && c.kind === kind)).reduce((s, l) => s + l.tax, 0));
    const accsOf = (jur: string, kinds: Kind[]) => [...new Set(codes.filter((c) => c.jurisdiction === jur && kinds.includes(c.kind as Kind)).map((c) => c.glAccountCode))];
    const [y, m] = [Number(p.slice(0, 4)), Number(p.slice(5, 7))];
    const due = (jur: string) => new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, DUE_DAY[jur])).toISOString().slice(0, 10);
    const out = [];
    for (const jur of ['CN', 'NG']) {
      const output = sumKind(jur, 'vat_output');
      const input = sumKind(jur, 'vat_input');
      // 上期留抵:期初时销项、进项科目合计的借方余额(销项已结转清零后,剩下的就是未抵完的进项)
      const openVat = await accBal(accsOf(jur, ['vat_output', 'vat_input']), { lt: p });
      const broughtForward = Math.max(0, openVat);
      const net = r2(output - input - broughtForward);
      const netAccount = (await this.vouchers.settings()).accounts[jur === 'CN' ? 'vatNetCN' : 'vatNetNG'] ?? (jur === 'CN' ? '2221.04' : '2221.12');
      const transfer = await this.prisma.voucher.findFirst({
        where: { sourceType: 'vat_transfer', sourceId: `${bookId}|${p}|${jur}`, status: { not: 'void' }, reversalOfId: null, reversal: { is: null } },
        select: { id: true, voucherNo: true, status: true },
      });
      const whtAccs = accsOf(jur, ['wht_payable']);
      const whtRecAccs = accsOf(jur, ['wht_receivable']);
      out.push({
        jurisdiction: jur, dueDate: due(jur),
        vat: {
          output, input, broughtForward, payable: Math.max(0, net), carriedForward: Math.max(0, -net), transfer,
          netAccount, netBalance: r2(-(await accBal([netAccount], { lte: p }))),
          // 本期缴纳:未交增值税 / VAT 应缴净额科目本期借方(结转凭证除外)
          paid: r2(Number((await this.prisma.voucherLine.aggregate({
            where: { accountCode: netAccount, voucher: { bookId: { in: bookIds }, status: { in: POSTED }, period: p, sourceType: { not: 'vat_transfer' } } }, _sum: { debit: true },
          }))._sum.debit ?? 0)),
        },
        wht: {
          withheld: sumKind(jur, 'wht_payable'),
          remitted: r2(settled.filter((s) => whtAccs.includes(s.accountCode)).reduce((x, s) => x + s.amount, 0)),
          outstanding: r2(-(await accBal(whtAccs, { lte: p }))),
          credits: sumKind(jur, 'wht_receivable'),
          creditBalance: await accBal(whtRecAccs, { lte: p }),
        },
      });
    }
    return { period: p, jurisdictions: out.filter((j) => j.vat.output || j.vat.input || j.vat.broughtForward || j.wht.withheld || j.wht.outstanding || j.wht.credits || j.wht.creditBalance || j.jurisdiction === 'CN') };
  }

  /** WHT 清单:按往来单位汇总(代扣:向税局缴纳并给供应商开具扣缴凭证;被扣缴:向客户索取抵税凭证) */
  async wht(bookId: string, from: string, to: string, includeChildren: boolean, side: 'payable' | 'receivable') {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const { codes, taxed } = await this.lines(bookIds, from, to);
    const kind = side === 'payable' ? 'wht_payable' : 'wht_receivable';
    const ls = taxed.filter((l) => codes.find((c) => c.code === l.code)?.kind === kind);
    const names = await this.partnerNames(ls.map((l) => l.partnerId));
    const by = new Map<string, { partner: unknown; base: number; tax: number; count: number; codes: Set<string> }>();
    for (const l of ls) {
      const k = l.partnerId ?? '';
      const x = by.get(k) ?? { partner: names.get(k) ?? null, base: 0, tax: 0, count: 0, codes: new Set<string>() };
      x.base += l.base; x.tax += l.tax; x.count += 1; x.codes.add(l.code);
      by.set(k, x);
    }
    return {
      rows: [...by].map(([partnerId, x]) => ({ partnerId: partnerId || null, partner: x.partner, base: r2(x.base), tax: r2(x.tax), count: x.count, codes: [...x.codes] })).sort((a, b) => b.tax - a.tax),
      lines: ls.map((l) => ({ ...l, partner: l.partnerId ? names.get(l.partnerId) ?? null : null })),
    };
  }

  /**
   * 发票勾稽:按税码对比「账面税额」(已过账凭证)与「已登记发票税额」(已审批发票,外币按发票汇率折本位币)
   * 账面按凭证期间、发票按开票日期,存在时间性差异属正常;另列已审批发货单 / 入库单中尚未开票的清单
   */
  async invoiceReconcile(bookId: string, from: string, to: string, includeChildren: boolean) {
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const { codes, taxed } = await this.lines(bookIds, from, to);
    const start = new Date(`${from}-01T00:00:00.000Z`);
    const [ty, tm] = [Number(to.slice(0, 4)), Number(to.slice(5, 7))];
    const end = new Date(Date.UTC(tm === 12 ? ty + 1 : ty, tm === 12 ? 0 : tm, 1));
    const invoices = await this.prisma.invoice.findMany({
      where: { status: 'approved', taxCode: { not: null }, invoiceDate: { gte: start, lt: end } },
      select: { taxCode: true, taxAmount: true, rate: true },
    });
    const invoiceTaxOf = new Map<string, number>();
    for (const i of invoices) invoiceTaxOf.set(i.taxCode!, (invoiceTaxOf.get(i.taxCode!) ?? 0) + Number(i.taxAmount) * Number(i.rate));
    const rows = codes.map((c) => {
      const bookTax = r2(taxed.filter((l) => l.code === c.code).reduce((x, l) => x + l.tax, 0));
      const invoiceTax = r2(invoiceTaxOf.get(c.code) ?? 0);
      return { code: c.code, nameZh: c.nameZh, nameEn: c.nameEn, kind: c.kind, bookTax, invoiceTax, diff: r2(bookTax - invoiceTax) };
    }).filter((r) => r.bookTax || r.invoiceTax);
    type Pending = { docType: string; id: string; docNo: string; docDate: Date; partnerId: string | null; currency: string; totalAmount: Prisma.Decimal; invoicedAmount: Prisma.Decimal };
    const [dn, gr] = await Promise.all([
      this.prisma.$queryRaw<Pending[]>(Prisma.sql`SELECT 'delivery_note' AS "docType", id, "docNo", "docDate", "customerId" AS "partnerId", currency, "totalAmount", "invoicedAmount" FROM "DeliveryNote" WHERE status = 'approved' AND "docDate" < ${end} AND "totalAmount" - "invoicedAmount" > 0.01 ORDER BY "docDate" DESC, "docNo" DESC LIMIT 200`),
      this.prisma.$queryRaw<Pending[]>(Prisma.sql`SELECT 'goods_receipt' AS "docType", id, "docNo", "docDate", "supplierId" AS "partnerId", currency, "totalAmount", "invoicedAmount" FROM "GoodsReceipt" WHERE status = 'approved' AND "docDate" < ${end} AND "totalAmount" - "invoicedAmount" > 0.01 ORDER BY "docDate" DESC, "docNo" DESC LIMIT 200`),
    ]);
    // 截至期末、最新的在前,最多 200 条;总数另查,界面提示「仅显示最近 200 条」
    const pending = [...dn, ...gr].sort((a, b) => b.docDate.getTime() - a.docDate.getTime() || b.docNo.localeCompare(a.docNo)).slice(0, 200);
    const countRows = await this.prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT
      (SELECT COUNT(*) FROM "DeliveryNote" WHERE status = 'approved' AND "docDate" < ${end} AND "totalAmount" - "invoicedAmount" > 0.01)
    + (SELECT COUNT(*) FROM "GoodsReceipt" WHERE status = 'approved' AND "docDate" < ${end} AND "totalAmount" - "invoicedAmount" > 0.01) AS n`);
    const uninvoicedCount = Number(countRows[0]?.n ?? 0);
    const names = await this.partnerNames(pending.map((p) => p.partnerId));
    const uninvoiced = pending.map((p) => {
      const partner = p.partnerId ? names.get(p.partnerId) : undefined;
      return {
        docType: p.docType, id: p.id, docNo: p.docNo, docDate: p.docDate.toISOString().slice(0, 10), partnerId: p.partnerId,
        partnerNameZh: partner?.nameZh ?? null, partnerNameEn: partner?.nameEn ?? null, currency: p.currency,
        totalAmount: Number(p.totalAmount), invoicedAmount: Number(p.invoicedAmount), uninvoiced: r2(Number(p.totalAmount) - Number(p.invoicedAmount)),
      };
    });
    return { from, to, rows, uninvoiced, uninvoicedCount };
  }

  /** 月末结转增值税 / VAT(生成待审核凭证) */
  async transferVat(user: AuthUser, bookId: string, p: string, jur: 'CN' | 'NG') {
    const book = await this.prisma.accountBook.findFirst({ where: { id: bookId, ...companyBookWhere() } });
    if (!book) throw new BizException('common.notFound', 404);
    if (book.closedPeriod && p <= book.closedPeriod) throw new BizException('finance.periodClosed', 400, { period: p });
    const ids = await this.vouchers.generate('vat_transfer', `${bookId}|${p}|${jur}`);
    if (!ids.length) {
      const exists = await this.prisma.voucher.findFirst({ where: { sourceType: 'vat_transfer', sourceId: `${bookId}|${p}|${jur}`, status: { not: 'void' }, reversalOfId: null, reversal: { is: null } } });
      if (!exists) throw new BizException('finance.vatNothing', 400, { period: p });
      return { ids: [], existing: exists.voucherNo };
    }
    await this.prisma.voucher.updateMany({ where: { id: { in: ids } }, data: { createdById: user.id } });
    await this.audit.log(user.id, 'finance.tax.vat_transfer', `book:${bookId}`, { period: p, jurisdiction: jur, vouchers: ids });
    return { ids };
  }

  async exportExcel(bookId: string, from: string, to: string, includeChildren: boolean) {
    const [ledger, pay, rec] = await Promise.all([
      this.ledger(bookId, from, to, includeChildren), this.wht(bookId, from, to, includeChildren, 'payable'), this.wht(bookId, from, to, includeChildren, 'receivable'),
    ]);
    const bookIds = await this.gl.bookIds(bookId, includeChildren);
    const { taxed } = await this.lines(bookIds, from, to);
    const names = await this.partnerNames(taxed.map((l) => l.partnerId));
    const wb = new ExcelJS.Workbook();
    const sheet = (name: string, head: string[], rows: (string | number)[][], money: number[]) => {
      const ws = wb.addWorksheet(name);
      ws.addRow([`${name}  ${from} ~ ${to}`]).font = { bold: true, size: 13 };
      ws.addRow(head).font = { bold: true };
      rows.forEach((r) => ws.addRow(r));
      ws.columns.forEach((c, i) => { c.width = money.includes(i) ? 16 : i === 1 ? 32 : 18; if (money.includes(i)) c.numFmt = '#,##0.00'; });
    };
    sheet('税码汇总', ['税码', '名称', '国家', '税率%', '科目', '计税依据', '税额', '笔数'], ledger.rows.map((r) => [r.code, r.nameZh, r.jurisdiction, r.rate, r.glAccountCode, r.base, r.tax, r.count]), [5, 6]);
    sheet('计税明细', ['日期', '摘要', '凭证号', '税码', '往来单位', '税号', '计税依据', '税额', '依据为推算'], taxed.map((l) => {
      const p = l.partnerId ? names.get(l.partnerId) : undefined;
      return [l.date, l.summary, l.voucherNo, l.code, p ? `${p.code} ${p.nameZh}` : '', p?.taxNo ?? '', l.base, l.tax, l.estimated ? '是' : ''];
    }), [6, 7]);
    const whtRows = (x: typeof pay) => x.rows.map((r) => {
      const p = r.partner as { code: string; nameZh: string; taxNo: string | null } | null;
      return [p ? `${p.code} ${p.nameZh}` : '(未填往来单位)', p?.taxNo ?? '', r.codes.join(', '), r.base, r.tax, r.count];
    });
    sheet('WHT代扣清单', ['往来单位', '税号(TIN)', '税码', '计税依据', '代扣税额', '笔数'], whtRows(pay), [3, 4]);
    sheet('WHT被扣缴清单', ['往来单位', '税号(TIN)', '税码', '计税依据', '被扣缴税额', '笔数'], whtRows(rec), [3, 4]);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const flag = z.enum(['1', '0']).default('0').transform((v) => v === '1');
const dateQ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rangeQ = z.object({ bookId: z.string().min(1).max(40), from: period, to: period, includeChildren: flag });

@Controller('finance/tax')
export class TaxController {
  constructor(private readonly tax: TaxService) {}

  @Get('codes')
  @RequirePerm('finance:voucher:view')
  codes(@Query(new ZodPipe(z.object({ date: dateQ.optional() }))) q: { date?: string }) {
    return this.tax.codes(q.date);
  }

  @Get('ledger')
  @RequirePerm('finance:voucher:view')
  ledger(@Query(new ZodPipe(rangeQ)) q: z.infer<typeof rangeQ>) {
    return this.tax.ledger(q.bookId, q.from, q.to, q.includeChildren);
  }

  @Get('detail')
  @RequirePerm('finance:voucher:view')
  detail(@Query(new ZodPipe(rangeQ.extend({ code: z.string().min(1).max(40) }))) q: z.infer<typeof rangeQ> & { code: string }) {
    return this.tax.detail(q.bookId, q.from, q.to, q.includeChildren, q.code);
  }

  @Get('summary')
  @RequirePerm('finance:voucher:view')
  summary(@Query(new ZodPipe(z.object({ bookId: z.string().min(1).max(40), period, includeChildren: flag }))) q: { bookId: string; period: string; includeChildren: boolean }) {
    return this.tax.summary(q.bookId, q.period, q.includeChildren);
  }

  @Get('wht')
  @RequirePerm('finance:voucher:view')
  wht(@Query(new ZodPipe(rangeQ.extend({ side: z.enum(['payable', 'receivable']) }))) q: z.infer<typeof rangeQ> & { side: 'payable' | 'receivable' }) {
    return this.tax.wht(q.bookId, q.from, q.to, q.includeChildren, q.side);
  }

  @Get('invoice-reconcile')
  @RequirePerm('finance:voucher:view')
  invoiceReconcile(@Query(new ZodPipe(rangeQ)) q: z.infer<typeof rangeQ>) {
    return this.tax.invoiceReconcile(q.bookId, q.from, q.to, q.includeChildren);
  }

  @Get('export')
  @RequirePerm('finance:voucher:view')
  async export(@Query(new ZodPipe(rangeQ)) q: z.infer<typeof rangeQ>, @Res({ passthrough: true }) res: Response) {
    const buf = await this.tax.exportExcel(q.bookId, q.from, q.to, q.includeChildren);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`税务台账-${q.from}-${q.to}.xlsx`)}`,
    });
    return new StreamableFile(buf);
  }

  @Post('vat-transfer')
  @RequirePerm('finance:voucher:manage')
  transfer(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ bookId: z.string().min(1).max(40), period, jurisdiction: z.enum(['CN', 'NG']) }))) dto: { bookId: string; period: string; jurisdiction: 'CN' | 'NG' }) {
    return this.tax.transferVat(u, dto.bookId, dto.period, dto.jurisdiction);
  }
}
