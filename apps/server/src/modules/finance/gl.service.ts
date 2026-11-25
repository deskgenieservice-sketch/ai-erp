// ============================================================
// 总账(自建,不依赖外部财务软件)
//   手工凭证:计提、折旧、税费、调整等没有业务单据的分录;制单人不能审核自己的凭证
//   期初余额:帐套启用期间之前的余额,记成一张「期初」凭证(期间 = 启用期间的上一个月),直接审核
//   账簿:科目汇总(期间范围,含上级科目汇总)、明细账(逐笔 + 余额)、辅助余额表(按往来 / 项目 / 部门 / 员工 / 合同)
//   期末:结转损益(损益类科目余额转本年利润,财年最后一个月再转未分配利润)、结账 / 反结账
// 余额口径:只统计已审核 / 已推送凭证;方向余额 = 借 − 贷(借方科目)或 贷 − 借(贷方科目)
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser } from '../../common/auth';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { companyBookWhere } from '../../core/request-context';
import { AuditService } from '../../core/core.module';
import { rateOn } from '../../core/fx';
import { bookCurrency, bookFiscalStart, fiscalYearStart } from '../../core/books';
import type { Db, DraftLine } from './posting';
import { VoucherService } from './voucher.service';
import { ReconcileService } from './reconcile.service';
import { revaluationRows } from './fx-revaluation';

const ZERO = new Prisma.Decimal(0);
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
import { ASSIGNABLE_CF_CODES } from './cash-flow';
import { PL_CATEGORIES, POSTED } from './pl-closing';
const AUX_KEYS = ['deptId', 'projectId', 'partnerId', 'employeeId', 'contractCode'] as const;
type AuxKey = (typeof AUX_KEYS)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const lineSchema = z.object({
  summary: z.string().trim().min(1).max(200),
  accountCode: z.string().trim().min(1).max(40),
  side: z.enum(['debit', 'credit']),
  /** 原币金额(本位币时即本位币);负数表示红字 */
  amount: z.coerce.number().refine((v) => v !== 0 && Math.abs(v) < 1e12, 'amount'),
  currency: z.string().length(3).default('CNY'),
  /** 外币可指定汇率,不填按凭证日期取日期汇率 */
  rate: z.coerce.number().positive().max(1e6).nullish(),
  deptId: optId, projectId: optId, partnerId: optId, employeeId: optId, contractCode: z.string().trim().max(40).nullish().transform((v) => v || null),
  /** 税码与计税依据(原币;不填按税额 ÷ 税率推算),供税务台账使用 */
  taxCode: z.string().trim().max(40).nullish().transform((v) => v || null),
  taxBase: z.coerce.number().min(-1e13).max(1e13).nullish(),
  /** 现金流量项目码(逐笔指定,可空;空 = 按科目对照),须是可归属项目 */
  cashFlowItem: z.string().trim().max(10).nullish().transform((v) => v || null),
});
export const manualSchema = z.object({
  bookId: z.string().min(1).max(40),
  date: isoDate,
  summary: z.string().trim().min(1).max(200),
  attachments: z.coerce.number().int().min(0).max(999).default(0),
  lines: z.array(lineSchema).min(2).max(200),
});
export const openingSchema = z.object({
  lines: z.array(z.object({
    accountCode: z.string().trim().min(1).max(40),
    /** 按科目余额方向的余额(借方科目填借方余额,贷方科目填贷方余额;反方向余额填负数) */
    amount: z.coerce.number().refine((v) => v !== 0 && Math.abs(v) < 1e13, 'amount'),
    currency: z.string().length(3).default('CNY'),
    origAmount: z.coerce.number().nullish(),
    deptId: optId, projectId: optId, partnerId: optId, employeeId: optId, contractCode: z.string().trim().max(40).nullish().transform((v) => v || null),
  })).max(2000),
});

export function prevPeriod(p: string) {
  const [y, m] = p.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
export function nextPeriod(p: string) {
  const [y, m] = p.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}
const periodEnd = (p: string) => {
  const [y, m] = p.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0));
};


@Injectable()
export class GlService {
  constructor(private readonly prisma: PrismaService, private readonly vouchers: VoucherService, private readonly audit: AuditService, private readonly reconcile: ReconcileService) {}

  // ---------------- 公共 ----------------

  private async book(id: string) {
    // 其他公司的帐套视同不存在(多公司各自记账)
    const b = await this.prisma.accountBook.findFirst({ where: { id, ...companyBookWhere() } });
    if (!b) throw new BizException('common.notFound', 404);
    return b;
  }

  /** 帐套(可含全部下级帐套) */
  async bookIds(bookId: string, includeChildren: boolean) {
    await this.book(bookId);
    const ids = [bookId];
    if (includeChildren) {
      const stack = [bookId];
      while (stack.length) {
        const kids = await this.prisma.accountBook.findMany({ where: { parentId: stack.pop()! }, select: { id: true } });
        kids.forEach((k) => { ids.push(k.id); stack.push(k.id); });
      }
    }
    return ids;
  }

  /** 科目编码匹配:本科目及全部下级(1221 匹配 1221、1221.01……) */
  private accountFilter(code: string): Prisma.VoucherLineWhereInput {
    return { OR: [{ accountCode: code }, { accountCode: { startsWith: `${code}.` } }] };
  }

  // ---------------- 手工凭证 ----------------

  /** 组装分录:外币按汇率折本位币;校验借贷平衡、科目、期间未关账 */
  private async buildLines(db: Db, input: z.infer<typeof manualSchema>) {
    const accounts = await db.account.findMany({ where: { code: { in: input.lines.map((l) => l.accountCode) } } });
    const taxCodes = await db.taxCode.findMany({ where: { code: { in: input.lines.map((l) => l.taxCode).filter((x): x is string => !!x) } } });
    const lines: DraftLine[] = [];
    const baseCode = await bookCurrency(db, input.bookId);
    let dr = ZERO;
    let cr = ZERO;
    for (const [i, l] of input.lines.entries()) {
      const a = accounts.find((x) => x.code === l.accountCode);
      if (!a || !a.isActive || !a.isLeaf) throw new BizException('finance.accountInvalid', 400, { row: i + 1, code: l.accountCode });
      if (l.cashFlowItem && !ASSIGNABLE_CF_CODES.has(l.cashFlowItem)) throw new BizException('finance.cfItemInvalid', 400, { code: l.cashFlowItem });
      const fx = l.rate ? { rate: D(l.rate) } : await rateOn(db, l.currency, input.date, baseCode);
      if (!fx) throw new BizException('finance.fxRateMissing', 400, { currency: l.currency });
      const base = D(l.amount).mul(fx.rate).toDecimalPlaces(2);
      if (l.side === 'debit') dr = dr.add(base); else cr = cr.add(base);
      if (l.taxCode) {
        const tc = taxCodes.find((x) => x.code === l.taxCode);
        if (!tc || !tc.isActive) throw new BizException('finance.taxCodeInvalid', 400, { code: l.taxCode });
        if (tc.glAccountCode !== l.accountCode) throw new BizException('finance.taxCodeAccount', 400, { row: i + 1, code: tc.code, account: tc.glAccountCode });
      }
      lines.push({
        summary: l.summary, accountCode: l.accountCode, debit: l.side === 'debit' ? base : ZERO, credit: l.side === 'credit' ? base : ZERO,
        currency: l.currency, rate: D(fx.rate), origAmount: D(l.amount),
        deptId: l.deptId, projectId: l.projectId, partnerId: l.partnerId, employeeId: l.employeeId, contractCode: l.contractCode,
        cashFlowItem: l.cashFlowItem,
        taxCode: l.taxCode, taxBase: l.taxCode && l.taxBase !== null && l.taxBase !== undefined ? D(l.taxBase).mul(fx.rate).toDecimalPlaces(2) : null,
      });
    }
    if (!dr.equals(cr)) throw new BizException('finance.unbalanced', 400, { debit: dr.toString(), credit: cr.toString() });
    return { lines, total: dr };
  }

  private assertOpen(book: { closedPeriod: string | null; startPeriod: string }, p: string) {
    if (book.closedPeriod && p <= book.closedPeriod) throw new BizException('finance.periodClosed', 400, { period: p });
    if (p < book.startPeriod) throw new BizException('finance.beforeStart', 400, { period: p, start: book.startPeriod });
  }

  async createManual(user: AuthUser, input: z.infer<typeof manualSchema>) {
    const book = await this.book(input.bookId);
    const p = input.date.slice(0, 7);
    this.assertOpen(book, p);
    const settings = await this.vouchers.settings();
    const v = await this.prisma.$transaction(async (tx) => {
      const { lines, total } = await this.buildLines(tx, input);
      const { voucherNo } = await this.vouchers.numberFor(tx, book, new Date(input.date), settings.voucherWord || '记');
      return tx.voucher.create({
        data: {
          bookId: book.id, voucherNo, voucherDate: new Date(input.date), period: p, word: settings.voucherWord || '记',
          sourceType: 'manual', sourceId: `manual:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`, sourceNo: voucherNo,
          summary: input.summary, attachments: input.attachments, totalDebit: total, totalCredit: total, createdById: user.id,
          lines: { create: lines.map((l, i) => ({ ...l, seq: i + 1 })) },
        },
      });
    });
    await this.audit.log(user.id, 'finance.voucher.manual_create', `voucher:${v.id}`, { voucherNo: v.voucherNo });
    return { id: v.id, voucherNo: v.voucherNo };
  }

  /** 修改手工凭证:只能改待审核的、本人制单的;凭证号不变,日期不能跨期间 */
  async updateManual(user: AuthUser, id: string, input: z.infer<typeof manualSchema>) {
    const v = await this.vouchers.load(id);
    if (v.sourceType !== 'manual' || v.status !== 'pending') throw new BizException('finance.voucherState');
    if (v.createdById !== user.id) throw new BizException('doc.notOwner', 403);
    if (input.bookId !== v.bookId || input.date.slice(0, 7) !== v.period) throw new BizException('finance.manualPeriod');
    this.assertOpen(v.book, v.period);
    await this.prisma.$transaction(async (tx) => {
      const { lines, total } = await this.buildLines(tx, input);
      await tx.voucherLine.deleteMany({ where: { voucherId: id } });
      await tx.voucher.update({
        where: { id },
        data: {
          voucherDate: new Date(input.date), summary: input.summary, attachments: input.attachments, totalDebit: total, totalCredit: total,
          lines: { create: lines.map((l, i) => ({ ...l, seq: i + 1 })) },
        },
      });
    });
    await this.audit.log(user.id, 'finance.voucher.manual_update', `voucher:${id}`, { voucherNo: v.voucherNo });
    return { id };
  }

  async deleteManual(user: AuthUser, id: string) {
    const v = await this.vouchers.load(id);
    if (v.sourceType !== 'manual' || v.status !== 'pending') throw new BizException('finance.voucherState');
    if (v.createdById !== user.id) throw new BizException('doc.notOwner', 403);
    await this.prisma.voucher.delete({ where: { id } });
    await this.audit.log(user.id, 'finance.voucher.manual_delete', `voucher:${id}`, { voucherNo: v.voucherNo });
    return true;
  }

  // ---------------- 期初余额 ----------------

  async opening(bookId: string) {
    const book = await this.book(bookId);
    const v = await this.prisma.voucher.findFirst({ where: { bookId, sourceType: 'opening', status: { not: 'void' } }, include: { lines: { orderBy: { seq: 'asc' } } } });
    const accounts = await this.prisma.account.findMany({ where: { code: { in: (v?.lines ?? []).map((l) => l.accountCode) } } });
    const lines = (v?.lines ?? []).map((l) => {
      const a = accounts.find((x) => x.code === l.accountCode);
      const sign = a?.direction === 'credit' ? -1 : 1;
      return {
        accountCode: l.accountCode, amount: sign * (Number(l.debit) - Number(l.credit)), currency: l.currency, origAmount: Number(l.origAmount) * (l.credit.gt(0) ? -sign : sign),
        deptId: l.deptId, projectId: l.projectId, partnerId: l.partnerId, employeeId: l.employeeId, contractCode: l.contractCode,
      };
    });
    const locked = await this.openingLocked(book);
    return { startPeriod: book.startPeriod, openingPeriod: prevPeriod(book.startPeriod), voucherId: v?.id ?? null, voucherNo: v?.voucherNo ?? null, locked, lines };
  }

  /** 启用期间已结账后期初不能再改 */
  private async openingLocked(book: { closedPeriod: string | null; startPeriod: string }) {
    return !!book.closedPeriod && book.closedPeriod >= book.startPeriod;
  }

  /** 保存期初:整体替换期初凭证;借贷必须平衡(资产 = 负债 + 权益) */
  async saveOpening(user: AuthUser, bookId: string, input: z.infer<typeof openingSchema>) {
    const book = await this.book(bookId);
    if (await this.openingLocked(book)) throw new BizException('finance.openingLocked');
    const accounts = await this.prisma.account.findMany({ where: { code: { in: input.lines.map((l) => l.accountCode) } } });
    const baseCode = await bookCurrency(this.prisma, bookId);
    const lines: DraftLine[] = input.lines.map((l, i) => {
      const a = accounts.find((x) => x.code === l.accountCode);
      if (!a || !a.isActive || !a.isLeaf) throw new BizException('finance.accountInvalid', 400, { row: i + 1, code: l.accountCode });
      if (PL_CATEGORIES.includes(a.category)) throw new BizException('finance.openingPl', 400, { code: a.code });
      // 余额方向:科目方向的正余额记在该方向
      const debitSide = (a.direction === 'debit') === (l.amount > 0);
      const amt = D(Math.abs(l.amount)).toDecimalPlaces(2);
      const orig = D(Math.abs(l.origAmount ?? l.amount));
      return {
        summary: '期初余额', accountCode: a.code, debit: debitSide ? amt : ZERO, credit: debitSide ? ZERO : amt,
        currency: l.currency, rate: orig.isZero() ? D(1) : amt.div(orig).toDecimalPlaces(10), origAmount: l.currency === baseCode ? amt : orig,
        deptId: l.deptId, projectId: l.projectId, partnerId: l.partnerId, employeeId: l.employeeId, contractCode: l.contractCode,
      };
    });
    const dr = lines.reduce((s, l) => s.add(l.debit), ZERO);
    const cr = lines.reduce((s, l) => s.add(l.credit), ZERO);
    if (!dr.equals(cr)) throw new BizException('finance.openingUnbalanced', 400, { debit: dr.toString(), credit: cr.toString(), diff: dr.sub(cr).toString() });
    await this.vouchers.check({ lines: lines.map((l, i) => ({ ...l, seq: i + 1, deptId: l.deptId ?? null, projectId: l.projectId ?? null, partnerId: l.partnerId ?? null, employeeId: l.employeeId ?? null, contractCode: l.contractCode ?? null })) });
    const p = prevPeriod(book.startPeriod);
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.voucher.deleteMany({ where: { bookId, sourceType: 'opening' } });
      if (!lines.length) return null;
      const voucherNo = `期初-${book.code}-${p.replace('-', '')}`;
      const v = await tx.voucher.create({
        data: {
          bookId, voucherNo, voucherDate: periodEnd(p), period: p, word: '期初', sourceType: 'opening', sourceId: bookId, sourceNo: voucherNo,
          summary: `期初余额(启用期间 ${book.startPeriod})`, status: 'approved', reviewerId: user.id, reviewedAt: new Date(), createdById: user.id,
          totalDebit: dr, totalCredit: cr, lines: { create: lines.map((l, i) => ({ ...l, seq: i + 1 })) },
        },
      });
      return v.id;
    });
    await this.audit.log(user.id, 'finance.opening.save', `book:${bookId}`, { lines: lines.length, total: dr.toString() });
    return { voucherId: id, total: dr.toString() };
  }

  // ---------------- 账簿 ----------------

  /** 分录按科目(及可选辅助核算)汇总 */
  private async sums(where: Prisma.VoucherLineWhereInput, by: ('accountCode' | AuxKey)[]) {
    return this.prisma.voucherLine.groupBy({ by, where, _sum: { debit: true, credit: true } });
  }

  private posted(bookIds: string[], range: { from?: string; to?: string; before?: string }, extra: Prisma.VoucherWhereInput = {}): Prisma.VoucherLineWhereInput {
    const periodCond = range.before ? { lt: range.before } : { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) };
    return { voucher: { bookId: { in: bookIds }, status: { in: POSTED }, period: periodCond, ...extra } };
  }

  /** 科目汇总表(期间范围):期初 / 本期借贷 / 期末,含上级科目汇总行 */
  async summary(q: { bookId: string; from: string; to: string; includeChildren: boolean; projectId?: string }) {
    const bookIds = await this.bookIds(q.bookId, q.includeChildren);
    const aux = q.projectId ? { projectId: q.projectId } : {};
    const [opening, current, accounts] = await Promise.all([
      this.sums({ ...this.posted(bookIds, { before: q.from }), ...aux }, ['accountCode']),
      this.sums({ ...this.posted(bookIds, { from: q.from, to: q.to }), ...aux }, ['accountCode']),
      this.prisma.account.findMany({ orderBy: { code: 'asc' } }),
    ]);
    const n = (v: Prisma.Decimal | null | undefined) => Number(v ?? 0);
    const leaf = new Map<string, { od: number; oc: number; d: number; c: number }>();
    for (const r of opening) leaf.set(r.accountCode, { od: n(r._sum.debit), oc: n(r._sum.credit), d: 0, c: 0 });
    for (const r of current) {
      const x = leaf.get(r.accountCode) ?? { od: 0, oc: 0, d: 0, c: 0 };
      x.d = n(r._sum.debit); x.c = n(r._sum.credit);
      leaf.set(r.accountCode, x);
    }
    // 上级科目 = 下级之和
    const all = new Map(leaf);
    for (const [code, x] of leaf) {
      const parts = code.split('.');
      for (let i = parts.length - 1; i > 0; i--) {
        const parent = parts.slice(0, i).join('.');
        const p = all.get(parent) ?? { od: 0, oc: 0, d: 0, c: 0 };
        all.set(parent, { od: p.od + x.od, oc: p.oc + x.oc, d: p.d + x.d, c: p.c + x.c });
      }
    }
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const rows = [...all.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([code, x]) => {
      const a = accounts.find((y) => y.code === code);
      const sign = a?.direction === 'credit' ? -1 : 1;
      const open = sign * (x.od - x.oc);
      return {
        code, nameZh: a?.nameZh ?? code, nameEn: a?.nameEn ?? code, direction: a?.direction ?? 'debit', category: a?.category ?? '', isLeaf: leaf.has(code),
        level: code.split('.').length, opening: r2(open), debit: r2(x.d), credit: r2(x.c), closing: r2(open + sign * (x.d - x.c)),
      };
    });
    const leafRows = rows.filter((r) => leaf.has(r.code));
    return {
      rows,
      total: { debit: r2(leafRows.reduce((s, r) => s + r.debit, 0)), credit: r2(leafRows.reduce((s, r) => s + r.credit, 0)) },
    };
  }

  /** 明细账:期初余额 → 逐笔分录(含余额)→ 每月本月合计 / 本年累计 */
  async detail(q: { bookId: string; accountCode: string; from: string; to: string; includeChildren: boolean } & Partial<Record<AuxKey, string>>) {
    const bookIds = await this.bookIds(q.bookId, q.includeChildren);
    const account = await this.prisma.account.findUnique({ where: { code: q.accountCode } });
    if (!account) throw new BizException('common.notFound', 404);
    const sign = account.direction === 'credit' ? -1 : 1;
    const aux: Prisma.VoucherLineWhereInput = Object.fromEntries(AUX_KEYS.filter((k) => q[k]).map((k) => [k, q[k]]));
    const acc = this.accountFilter(q.accountCode);
    const [open, lines] = await Promise.all([
      this.prisma.voucherLine.aggregate({ where: { AND: [acc, aux, this.posted(bookIds, { before: q.from })] }, _sum: { debit: true, credit: true } }),
      this.prisma.voucherLine.findMany({
        where: { AND: [acc, aux, this.posted(bookIds, { from: q.from, to: q.to })] },
        include: { voucher: { select: { id: true, voucherNo: true, voucherDate: true, period: true, sourceType: true, sourceNo: true } } },
        orderBy: [{ voucher: { period: 'asc' } }, { voucher: { voucherDate: 'asc' } }, { voucher: { voucherNo: 'asc' } }, { seq: 'asc' }],
        take: 5000,
      }),
    ]);
    const r2 = (v: number) => Math.round(v * 100) / 100;
    let bal = sign * (Number(open._sum.debit ?? 0) - Number(open._sum.credit ?? 0));
    // 本年累计:从财年起点(或起始期间)累计
    const startMonth = await bookFiscalStart(this.prisma, q.bookId);
    const yearStart = fiscalYearStart(q.from, startMonth);
    const ytdBefore = await this.prisma.voucherLine.aggregate({
      where: { AND: [acc, aux, this.posted(bookIds, { from: yearStart, to: prevPeriod(q.from) < yearStart ? '0000-00' : prevPeriod(q.from) })] }, _sum: { debit: true, credit: true },
    });
    let ytdD = Number(ytdBefore._sum.debit ?? 0);
    let ytdC = Number(ytdBefore._sum.credit ?? 0);
    const rows: Record<string, unknown>[] = [{ kind: 'opening', summary: '期初余额', balance: r2(bal), period: q.from }];
    let cur = '';
    let mD = 0;
    let mC = 0;
    const flush = () => {
      if (!cur) return;
      rows.push({ kind: 'month', period: cur, summary: '本月合计', debit: r2(mD), credit: r2(mC), balance: r2(bal) });
      rows.push({ kind: 'ytd', period: cur, summary: '本年累计', debit: r2(ytdD), credit: r2(ytdC), balance: r2(bal) });
    };
    for (const l of lines) {
      if (l.voucher.period !== cur) {
        flush();
        if (cur && fiscalYearStart(l.voucher.period, startMonth) !== fiscalYearStart(cur, startMonth)) { ytdD = 0; ytdC = 0; }
        cur = l.voucher.period; mD = 0; mC = 0;
      }
      const d = Number(l.debit);
      const c = Number(l.credit);
      bal += sign * (d - c);
      mD += d; mC += c; ytdD += d; ytdC += c;
      rows.push({
        kind: 'line', period: l.voucher.period, date: l.voucher.voucherDate.toISOString().slice(0, 10), voucherId: l.voucher.id, voucherNo: l.voucher.voucherNo,
        summary: l.summary, accountCode: l.accountCode, debit: r2(d), credit: r2(c), balance: r2(bal), currency: l.currency, origAmount: Number(l.origAmount),
        deptId: l.deptId, projectId: l.projectId, partnerId: l.partnerId, employeeId: l.employeeId, contractCode: l.contractCode,
      });
    }
    flush();
    return { account: { code: account.code, nameZh: account.nameZh, nameEn: account.nameEn, direction: account.direction }, rows, truncated: lines.length >= 5000 };
  }

  /** 辅助余额表:某科目按一个辅助核算维度列出期初 / 本期借贷 / 期末(往来对账、项目明细) */
  async auxBalance(q: { bookId: string; accountCode: string; dim: AuxKey; from: string; to: string; includeChildren: boolean }) {
    const bookIds = await this.bookIds(q.bookId, q.includeChildren);
    const account = await this.prisma.account.findUnique({ where: { code: q.accountCode } });
    if (!account) throw new BizException('common.notFound', 404);
    const sign = account.direction === 'credit' ? -1 : 1;
    const acc = this.accountFilter(q.accountCode);
    const [opening, current] = await Promise.all([
      this.prisma.voucherLine.groupBy({ by: [q.dim], where: { AND: [acc, this.posted(bookIds, { before: q.from })] }, _sum: { debit: true, credit: true } }),
      this.prisma.voucherLine.groupBy({ by: [q.dim], where: { AND: [acc, this.posted(bookIds, { from: q.from, to: q.to })] }, _sum: { debit: true, credit: true } }),
    ]);
    const keys = new Set([...opening, ...current].map((r) => (r as Record<string, unknown>)[q.dim] as string | null));
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const rows = [...keys].map((k) => {
      const o = opening.find((r) => (r as Record<string, unknown>)[q.dim] === k);
      const c = current.find((r) => (r as Record<string, unknown>)[q.dim] === k);
      const open = sign * (Number(o?._sum.debit ?? 0) - Number(o?._sum.credit ?? 0));
      const d = Number(c?._sum.debit ?? 0);
      const cr = Number(c?._sum.credit ?? 0);
      return { key: k, opening: r2(open), debit: r2(d), credit: r2(cr), closing: r2(open + sign * (d - cr)) };
    }).filter((r) => r.opening || r.debit || r.credit || r.closing);
    return { account: { code: account.code, nameZh: account.nameZh, nameEn: account.nameEn, direction: account.direction }, dim: q.dim, rows };
  }

  // ---------------- 期末:结转损益 / 结账 ----------------

  /** 期末检查清单 */
  async closeStatus(bookId: string, p: string) {
    const book = await this.book(bookId);
    const [pending, plAccounts, plClosing, fx] = await Promise.all([
      this.prisma.voucher.count({ where: { bookId, period: p, status: 'pending' } }),
      this.prisma.account.findMany({ where: { category: { in: PL_CATEGORIES } }, select: { code: true } }),
      this.prisma.voucher.findFirst({ where: { bookId, sourceType: 'pl_closing', sourceId: `${bookId}|${p}`, status: { not: 'void' }, reversalOfId: null, reversal: { is: null } }, select: { id: true, voucherNo: true, status: true } }),
      this.prisma.voucher.findFirst({ where: { bookId, sourceType: 'fx_revaluation', sourceId: `${bookId}|${p}`, status: { not: 'void' }, reversalOfId: null, reversal: { is: null } }, select: { id: true, voucherNo: true, status: true } }),
    ]);
    const pl = await this.prisma.voucherLine.aggregate({
      where: { accountCode: { in: plAccounts.map((a) => a.code) }, voucher: { bookId, status: { in: POSTED }, period: { lte: p } } }, _sum: { debit: true, credit: true },
    });
    const plRest = await this.prisma.voucherLine.groupBy({
      by: ['accountCode'], where: { accountCode: { in: plAccounts.map((a) => a.code) }, voucher: { bookId, status: { in: POSTED }, period: { lte: p } } }, _sum: { debit: true, credit: true },
    });
    const plOpen = plRest.some((r) => !D(r._sum.debit).equals(D(r._sum.credit)));
    const expected = book.closedPeriod ? nextPeriod(book.closedPeriod) : book.startPeriod;
    const closed = !!book.closedPeriod && p <= book.closedPeriod;
    // 账实核对(已结账期间不再算,省时间)
    const reconcile = closed ? null : await this.reconcile.summary(bookId, p);
    // 有外币余额需要调汇却还没做调汇凭证:提醒(调汇不是必做,没有外币业务的帐套不需要)
    let fxNeeded: boolean | 'rateMissing' = false;
    if (!closed && !fx) {
      try {
        fxNeeded = (await revaluationRows(this.prisma, bookId, p)).some((r) => r.diff.abs().gte(0.01));
      } catch {
        fxNeeded = 'rateMissing';
      }
    }
    return {
      book: { id: book.id, code: book.code, startPeriod: book.startPeriod, closedPeriod: book.closedPeriod },
      period: p, expectedPeriod: expected, closed,
      pendingVouchers: pending, plBalanceOpen: plOpen, plNet: Number(pl._sum.credit ?? 0) - Number(pl._sum.debit ?? 0),
      plClosing, fxRevaluation: fx, fxNeeded, reconcile,
      /** 阻断结账的账实问题:凭证生成失败、批了却没凭证的单据 */
      blockers: reconcile ? (reconcile.failures + reconcile.missing) : 0,
    };
  }

  /** 生成结转损益凭证(待审核) */
  async closePl(user: AuthUser, bookId: string, p: string) {
    const st = await this.closeStatus(bookId, p);
    if (st.closed) throw new BizException('finance.periodClosed', 400, { period: p });
    if (st.pendingVouchers) throw new BizException('finance.closePending', 400, { n: st.pendingVouchers });
    if (st.plClosing) throw new BizException('finance.plDone', 400, { no: st.plClosing.voucherNo });
    const ids = await this.vouchers.generate('pl_closing', `${bookId}|${p}`);
    if (ids.length) await this.prisma.voucher.updateMany({ where: { id: { in: ids } }, data: { createdById: user.id } });
    await this.audit.log(user.id, 'finance.pl_closing', `book:${bookId}`, { period: p, vouchers: ids });
    return { ids };
  }

  /**
   * 结账:按顺序逐月结;本期没有待审核凭证、损益已结平;凭证生成失败 / 批了没凭证的单据要先处理。
   * 账实问题确实无法当期处理时,可填写理由强制结账(force + reason),记审计日志。
   */
  async close(user: AuthUser, bookId: string, p: string, force?: { reason: string }) {
    const st = await this.closeStatus(bookId, p);
    if (p !== st.expectedPeriod) throw new BizException('finance.closeOrder', 400, { period: st.expectedPeriod });
    if (st.pendingVouchers) throw new BizException('finance.closePending', 400, { n: st.pendingVouchers });
    if (st.plBalanceOpen) throw new BizException('finance.closePl');
    if (st.plClosing && st.plClosing.status === 'pending') throw new BizException('finance.closePending', 400, { n: 1 });
    if (st.blockers && !force?.reason?.trim()) {
      throw new BizException('finance.closeReconcile', 400, { failures: st.reconcile?.failures ?? 0, missing: st.reconcile?.missing ?? 0 });
    }
    await this.prisma.accountBook.update({ where: { id: bookId }, data: { closedPeriod: p } });
    await this.audit.log(user.id, 'finance.period.close', `book:${bookId}`, {
      period: p, ...(st.blockers ? { forced: true, reason: force?.reason, reconcile: st.reconcile } : {}),
    });
    return { closedPeriod: p };
  }

  /** 反结账:只能退回最近一个已结账期间 */
  async reopen(user: AuthUser, bookId: string) {
    const book = await this.book(bookId);
    if (!book.closedPeriod) throw new BizException('finance.voucherState');
    const back = book.closedPeriod <= book.startPeriod ? null : prevPeriod(book.closedPeriod);
    await this.prisma.accountBook.update({ where: { id: bookId }, data: { closedPeriod: back } });
    await this.audit.log(user.id, 'finance.period.reopen', `book:${bookId}`, { from: book.closedPeriod, to: back });
    return { closedPeriod: back };
  }
}
