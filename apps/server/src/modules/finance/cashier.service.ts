// ============================================================
// 出纳:资金日报、银行 / 现金日记账、银行流水导入、银行对账、余额调节表
// 日记账不另记一套账:直接取总账里该资金账户科目 + 币种的已过账分录(原币),出纳与会计只有一个数。
// 对账 = 银行流水 ↔ 日记账分录勾兑:自动按「金额相同 + 日期相近(流水号命中优先)」一对一勾兑,
//        其余手工多对多勾兑(两边原币合计相等);银行已收付、企业未入账的(手续费、利息),可从流水直接生成凭证。
// 余额调节表(截至某日):
//   企业日记账余额 + 银收企未收 − 银付企未付 = 银行对账单余额 + 企收银未收 − 企付银未付
//   「未达」= 截至该日未勾兑,或勾兑的另一边日期在该日之后。
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AuthUser } from '../../common/auth';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { companyBookWhere } from '../../core/request-context';
import { AuditService } from '../../core/core.module';
import { GlService } from './gl.service';
import { POSTED } from './pl-closing';
import { DateOrder, parseStatementFile, StatementParseError } from './statement-parser';

export const matchSchema = z.object({
  statementIds: z.array(z.string().min(1).max(40)).min(1).max(200),
  voucherLineIds: z.array(z.string().min(1).max(40)).min(1).max(200),
});
export const autoMatchSchema = z.object({ toleranceDays: z.coerce.number().int().min(0).max(31).default(5) });
export const stmtVoucherSchema = z.object({
  accountCode: z.string().trim().min(1).max(40),
  summary: z.string().trim().min(1).max(200),
  bookId: z.string().max(40).nullish(),
  deptId: z.string().max(40).nullish(), projectId: z.string().max(40).nullish(), partnerId: z.string().max(40).nullish(),
});

const r2 = (v: number) => Math.round(v * 100) / 100;
const day = (d: Date) => d.toISOString().slice(0, 10);
const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const days = (a: string, b: string) => Math.abs(toDate(a).getTime() - toDate(b).getTime()) / 86_400_000;

type Bank = Prisma.BankAccountGetPayload<object>;
type JLine = Prisma.VoucherLineGetPayload<{ include: { voucher: { select: { id: true; voucherNo: true; voucherDate: true; sourceType: true; sourceNo: true } }; bankRec: true } }>;

/** 日记账分录的原币发生额(收入为正):借方行取原币,贷方行取负;红字行金额本身为负,符号自然正确 */
function signedOrig(l: { debit: Prisma.Decimal; origAmount: Prisma.Decimal }) {
  return l.debit.isZero() ? -Number(l.origAmount) : Number(l.origAmount);
}

@Injectable()
export class CashierService {
  constructor(private readonly prisma: PrismaService, private readonly gl: GlService, private readonly audit: AuditService) {}

  // ---------------- 公共 ----------------

  private async bank(id: string): Promise<Bank> {
    const b = await this.prisma.bankAccount.findUnique({ where: { id } });
    if (!b) throw new BizException('common.notFound', 404);
    return b;
  }

  /** 该资金账户的日记账分录条件:科目 + 币种 + 已过账(当前公司的启用帐套;停用的帐套不计入) */
  private journalWhere(b: Bank, range: { from?: string; to?: string; before?: string } = {}): Prisma.VoucherLineWhereInput {
    const date = range.before ? { lt: toDate(range.before) } : { ...(range.from ? { gte: toDate(range.from) } : {}), ...(range.to ? { lte: toDate(range.to) } : {}) };
    return { accountCode: b.glAccountCode, currency: b.currency, voucher: { status: { in: POSTED }, voucherDate: date, book: { isActive: true, ...companyBookWhere() } } };
  }

  /** 原币余额(按借贷方向分别汇总原币) */
  private async origBalance(b: Bank, range: { from?: string; to?: string; before?: string }) {
    const where = this.journalWhere(b, range);
    const [dr, cr, base] = await Promise.all([
      this.prisma.voucherLine.aggregate({ where: { ...where, debit: { not: 0 } }, _sum: { origAmount: true } }),
      this.prisma.voucherLine.aggregate({ where: { ...where, debit: 0 }, _sum: { origAmount: true } }),
      this.prisma.voucherLine.aggregate({ where, _sum: { debit: true, credit: true } }),
    ]);
    const income = Number(dr._sum.origAmount ?? 0);
    const expense = Number(cr._sum.origAmount ?? 0);
    return { income: r2(income), expense: r2(expense), net: r2(income - expense), baseNet: r2(Number(base._sum.debit ?? 0) - Number(base._sum.credit ?? 0)) };
  }

  /** 凭证作废 / 反审核 / 删除后,相关勾兑自动解除(勾兑只认已过账分录) */
  private async prune(bankId: string) {
    const stale = await this.prisma.bankRecMatch.findMany({
      where: {
        bankAccountId: bankId,
        OR: [{ journal: { none: {} } }, { statements: { none: {} } }, { journal: { some: { voucherLine: { voucher: { status: { notIn: POSTED } } } } } }],
      },
      select: { id: true },
    });
    if (stale.length) await this.prisma.bankRecMatch.deleteMany({ where: { id: { in: stale.map((m) => m.id) } } });
  }

  // ---------------- 资金日报 / 日记账 ----------------

  /** 资金日报:各资金账户期间内的期初、收入、支出、期末(原币)及期末本位币 */
  async fundReport(from: string, to: string) {
    const banks = await this.prisma.bankAccount.findMany({ where: { isActive: true }, orderBy: [{ kind: 'asc' }, { sort: 'asc' }, { code: 'asc' }] });
    const rows = [];
    for (const b of banks) {
      const [open, cur, upTo] = await Promise.all([this.origBalance(b, { before: from }), this.origBalance(b, { from, to }), this.origBalance(b, { to })]);
      const unmatched = b.kind === 'bank' ? await this.prisma.bankStatementLine.count({ where: { bankAccountId: b.id, matchId: null } }) : 0;
      rows.push({
        id: b.id, code: b.code, nameZh: b.nameZh, nameEn: b.nameEn, kind: b.kind, bankName: b.bankName, accountNo: b.accountNo, currency: b.currency,
        glAccountCode: b.glAccountCode, opening: open.net, income: cur.income, expense: cur.expense, closing: r2(open.net + cur.net), closingBase: upTo.baseNet,
        unmatchedStatements: unmatched,
      });
    }
    return { from, to, rows, totalBase: r2(rows.reduce((s, r) => s + r.closingBase, 0)) };
  }

  /** 日记账:期初 → 逐笔(含对方科目、往来、勾兑状态)→ 本期合计 */
  async journal(bankId: string, from: string, to: string) {
    const b = await this.bank(bankId);
    const open = await this.origBalance(b, { before: from });
    const lines: JLine[] = await this.prisma.voucherLine.findMany({
      where: this.journalWhere(b, { from, to }),
      include: { voucher: { select: { id: true, voucherNo: true, voucherDate: true, sourceType: true, sourceNo: true } }, bankRec: true },
      orderBy: [{ voucher: { voucherDate: 'asc' } }, { voucher: { voucherNo: 'asc' } }, { seq: 'asc' }],
      take: 5000,
    });
    // 对方科目:同一凭证里的其他分录
    const others = await this.prisma.voucherLine.findMany({
      where: { voucherId: { in: [...new Set(lines.map((l) => l.voucherId))] } },
      select: { voucherId: true, accountCode: true, partnerId: true, id: true },
    });
    const partnerIds = [...new Set(others.map((o) => o.partnerId).filter((x): x is string => !!x))];
    const partners = await this.prisma.partner.findMany({ where: { id: { in: partnerIds } }, select: { id: true, nameZh: true, nameEn: true } });
    let bal = open.net;
    let inc = 0;
    let exp = 0;
    const rows = lines.map((l) => {
      const amt = signedOrig(l);
      bal += amt;
      if (amt > 0) inc += amt; else exp -= amt;
      const opp = others.filter((o) => o.voucherId === l.voucherId && o.id !== l.id);
      const partner = partners.find((p) => p.id === (l.partnerId ?? opp.find((o) => o.partnerId)?.partnerId));
      return {
        id: l.id, date: day(l.voucher.voucherDate), voucherId: l.voucher.id, voucherNo: l.voucher.voucherNo, sourceType: l.voucher.sourceType, sourceNo: l.voucher.sourceNo,
        summary: l.summary, oppAccounts: [...new Set(opp.map((o) => o.accountCode))].join(', '), partner: partner ?? null,
        income: amt > 0 ? r2(amt) : 0, expense: amt < 0 ? r2(-amt) : 0, balance: r2(bal), matched: !!l.bankRec,
      };
    });
    return {
      account: { id: b.id, code: b.code, nameZh: b.nameZh, nameEn: b.nameEn, currency: b.currency, kind: b.kind },
      opening: open.net, income: r2(inc), expense: r2(exp), closing: r2(bal), rows, truncated: lines.length >= 5000,
    };
  }

  // ---------------- 银行流水 ----------------

  async statements(bankId: string, q: { from?: string; to?: string; status?: 'matched' | 'unmatched' }) {
    await this.bank(bankId);
    await this.prune(bankId);
    const rows = await this.prisma.bankStatementLine.findMany({
      where: {
        bankAccountId: bankId,
        txnDate: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) },
        ...(q.status === 'matched' ? { matchId: { not: null } } : q.status === 'unmatched' ? { matchId: null } : {}),
      },
      orderBy: [{ txnDate: 'asc' }, { createdAt: 'asc' }],
      take: 5000,
    });
    return rows.map((r) => ({ ...r, txnDate: day(r.txnDate), amount: Number(r.amount), balance: r.balance === null ? null : Number(r.balance) }));
  }

  /** 导入流水:同一份文件重复导入自动去重;对账启用日之前的行跳过;有无法识别的行则整份不导入 */
  async importStatements(user: AuthUser, bankId: string, file: { buffer: Buffer; originalname: string }, dateOrder: DateOrder = 'auto') {
    const b = await this.bank(bankId);
    if (b.kind !== 'bank') throw new BizException('validation.failed');
    let parsed: Awaited<ReturnType<typeof parseStatementFile>>;
    try {
      parsed = await parseStatementFile(file.buffer, file.originalname, dateOrder);
    } catch (e) {
      if (e instanceof StatementParseError) throw new BizException('finance.stmtFile', 400, { reason: e.message });
      throw e;
    }
    if (parsed.errors.length) return { created: 0, duplicated: 0, beforeStart: 0, errors: parsed.errors.slice(0, 50) };
    const start = b.recStartDate ? day(b.recStartDate) : null;
    const kept = parsed.rows.filter((r) => !start || r.txnDate >= start);
    // 指纹带「文件内第几次出现」:同日同额同摘要的两笔真实交易不会被误当成重复
    const seen = new Map<string, number>();
    const batchId = randomUUID();
    const data = kept.map((r) => {
      const base = [r.txnDate, r.amount.toFixed(2), r.refNo ?? '', r.balance ?? '', r.summary ?? ''].join('|');
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return {
        bankAccountId: b.id, txnDate: toDate(r.txnDate), amount: new Prisma.Decimal(r.amount), summary: r.summary, counterparty: r.counterparty,
        refNo: r.refNo, balance: r.balance === null ? null : new Prisma.Decimal(r.balance), fingerprint: `${base}#${n}`.slice(0, 500), batchId, createdById: user.id,
      };
    });
    const res = await this.prisma.bankStatementLine.createMany({ data, skipDuplicates: true });
    await this.audit.log(user.id, 'finance.cashier.import', `bank:${b.id}`, { batchId, rows: parsed.rows.length, created: res.count });
    return { created: res.count, duplicated: kept.length - res.count, beforeStart: parsed.rows.length - kept.length, errors: [] };
  }

  async deleteStatements(user: AuthUser, bankId: string, ids: string[]) {
    await this.prune(bankId);
    const rows = await this.prisma.bankStatementLine.findMany({ where: { id: { in: ids }, bankAccountId: bankId } });
    if (rows.some((r) => r.matchId)) throw new BizException('finance.stmtMatched');
    const res = await this.prisma.bankStatementLine.deleteMany({ where: { id: { in: rows.map((r) => r.id) }, matchId: null } });
    await this.audit.log(user.id, 'finance.cashier.stmt_delete', `bank:${bankId}`, { n: res.count });
    return { deleted: res.count };
  }

  // ---------------- 勾兑 ----------------

  /** 可参与对账的未勾兑分录(对账启用日起;原币为 0 的调汇分录不参与) */
  private async openJournal(b: Bank, to?: string) {
    const lines = await this.prisma.voucherLine.findMany({
      where: { ...this.journalWhere(b, { from: b.recStartDate ? day(b.recStartDate) : undefined, to }), bankRec: { is: null }, origAmount: { not: 0 } },
      include: { voucher: { select: { id: true, voucherNo: true, voucherDate: true, sourceType: true, sourceNo: true } } },
      orderBy: [{ voucher: { voucherDate: 'asc' } }, { seq: 'asc' }],
      take: 5000,
    });
    return lines.map((l) => ({
      id: l.id, date: day(l.voucher.voucherDate), voucherId: l.voucher.id, voucherNo: l.voucher.voucherNo, sourceNo: l.voucher.sourceNo, summary: l.summary, amount: r2(signedOrig(l)),
    }));
  }

  /** 对账工作台:两边未勾兑项 */
  async workbench(bankId: string) {
    const b = await this.bank(bankId);
    await this.prune(bankId);
    const [statements, journal] = await Promise.all([this.statements(bankId, { status: 'unmatched' }), this.openJournal(b)]);
    return { account: { id: b.id, code: b.code, nameZh: b.nameZh, nameEn: b.nameEn, currency: b.currency, recStartDate: b.recStartDate ? day(b.recStartDate) : null }, statements, journal };
  }

  /** 自动勾兑:金额相同、日期相差不超过 N 天的一对一配对;流水号 / 单据号命中优先,其次日期最近 */
  async autoMatch(user: AuthUser, bankId: string, toleranceDays: number) {
    const b = await this.bank(bankId);
    await this.prune(bankId);
    const [stmts, journal] = await Promise.all([this.statements(bankId, { status: 'unmatched' }), this.openJournal(b)]);
    const byAmount = new Map<string, typeof journal>();
    for (const j of journal) {
      const k = j.amount.toFixed(2);
      byAmount.set(k, [...(byAmount.get(k) ?? []), j]);
    }
    const pairs: { s: string; j: string; score: number }[] = [];
    for (const s of stmts) {
      for (const j of byAmount.get(s.amount.toFixed(2)) ?? []) {
        const gap = days(s.txnDate, j.date);
        if (gap > toleranceDays) continue;
        const text = `${s.refNo ?? ''} ${s.summary ?? ''}`;
        const refHit = (s.refNo && (j.summary.includes(s.refNo) || j.sourceNo.includes(s.refNo))) || (j.sourceNo && text.includes(j.sourceNo));
        pairs.push({ s: s.id, j: j.id, score: (refHit ? 0 : 1000) + gap });
      }
    }
    pairs.sort((a, b2) => a.score - b2.score);
    const usedS = new Set<string>();
    const usedJ = new Set<string>();
    const chosen = pairs.filter((p) => {
      if (usedS.has(p.s) || usedJ.has(p.j)) return false;
      usedS.add(p.s); usedJ.add(p.j);
      return true;
    });
    await this.prisma.$transaction(async (tx) => {
      for (const p of chosen) {
        const m = await tx.bankRecMatch.create({ data: { bankAccountId: b.id, auto: true, createdById: user.id, journal: { create: [{ voucherLineId: p.j }] } } });
        const upd = await tx.bankStatementLine.updateMany({ where: { id: p.s, matchId: null }, data: { matchId: m.id } });
        if (upd.count !== 1) throw new BizException('finance.recTaken', 409);
      }
    });
    await this.audit.log(user.id, 'finance.cashier.auto_match', `bank:${b.id}`, { matched: chosen.length, toleranceDays });
    return { matched: chosen.length };
  }

  /** 手工勾兑(多对多,两边原币合计相等) */
  async manualMatch(user: AuthUser, bankId: string, input: z.infer<typeof matchSchema>) {
    const b = await this.bank(bankId);
    await this.prune(bankId);
    const stmts = await this.prisma.bankStatementLine.findMany({ where: { id: { in: input.statementIds }, bankAccountId: b.id } });
    const lines = await this.prisma.voucherLine.findMany({ where: { id: { in: input.voucherLineIds }, ...this.journalWhere(b) }, include: { bankRec: true } });
    if (stmts.length !== new Set(input.statementIds).size || lines.length !== new Set(input.voucherLineIds).size) throw new BizException('finance.recEmpty');
    if (stmts.some((s) => s.matchId) || lines.some((l) => l.bankRec)) throw new BizException('finance.recTaken', 409);
    const sSum = r2(stmts.reduce((s, x) => s + Number(x.amount), 0));
    const jSum = r2(lines.reduce((s, x) => s + signedOrig(x), 0));
    if (sSum !== jSum) throw new BizException('finance.recUnbalanced', 400, { stmt: sSum.toFixed(2), journal: jSum.toFixed(2) });
    const m = await this.prisma.$transaction(async (tx) => {
      const match = await tx.bankRecMatch.create({ data: { bankAccountId: b.id, createdById: user.id, journal: { create: lines.map((l) => ({ voucherLineId: l.id })) } } });
      const upd = await tx.bankStatementLine.updateMany({ where: { id: { in: stmts.map((s) => s.id) }, matchId: null }, data: { matchId: match.id } });
      if (upd.count !== stmts.length) throw new BizException('finance.recTaken', 409);
      return match;
    });
    await this.audit.log(user.id, 'finance.cashier.match', `bank:${b.id}`, { matchId: m.id, stmt: stmts.length, journal: lines.length, amount: sSum });
    return { id: m.id };
  }

  /** 已勾兑记录(可按日期筛),用于查看与取消 */
  async matches(bankId: string, from?: string, to?: string) {
    await this.bank(bankId);
    await this.prune(bankId);
    const list = await this.prisma.bankRecMatch.findMany({
      where: {
        bankAccountId: bankId,
        ...(from || to ? { statements: { some: { txnDate: { ...(from ? { gte: toDate(from) } : {}), ...(to ? { lte: toDate(to) } : {}) } } } } : {}),
      },
      include: { statements: true, journal: { include: { voucherLine: { include: { voucher: { select: { voucherNo: true, voucherDate: true } } } } } } },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });
    return list.map((m) => ({
      id: m.id, auto: m.auto, createdAt: m.createdAt,
      statements: m.statements.map((s) => ({ id: s.id, txnDate: day(s.txnDate), amount: Number(s.amount), summary: s.summary, refNo: s.refNo })),
      journal: m.journal.map((j) => ({ id: j.voucherLineId, date: day(j.voucherLine.voucher.voucherDate), voucherNo: j.voucherLine.voucher.voucherNo, summary: j.voucherLine.summary, amount: r2(signedOrig(j.voucherLine)) })),
    }));
  }

  async unmatch(user: AuthUser, bankId: string, ids: string[]) {
    const res = await this.prisma.bankRecMatch.deleteMany({ where: { id: { in: ids }, bankAccountId: bankId } });
    await this.audit.log(user.id, 'finance.cashier.unmatch', `bank:${bankId}`, { n: res.count });
    return { removed: res.count };
  }

  /** 银行已收付、企业未入账的流水(手续费、利息、扣税)→ 生成手工凭证(待审核),审核后再勾兑 */
  async voucherFromStatement(user: AuthUser, bankId: string, stmtId: string, input: z.infer<typeof stmtVoucherSchema>) {
    const b = await this.bank(bankId);
    const s = await this.prisma.bankStatementLine.findFirst({ where: { id: stmtId, bankAccountId: b.id } });
    if (!s) throw new BizException('common.notFound', 404);
    if (s.matchId) throw new BizException('finance.recTaken', 409);
    const glAcc = await this.prisma.account.findUnique({ where: { code: b.glAccountCode } });
    if (!glAcc || !glAcc.isLeaf || !glAcc.isActive) throw new BizException('finance.bankAccountInvalid', 400, { code: b.glAccountCode });
    const bookId = input.bookId || (await this.prisma.accountBook.findFirst({ where: { isDefault: true }, select: { id: true } }))?.id;
    if (!bookId) throw new BizException('common.notFound', 404);
    const amt = Math.abs(Number(s.amount));
    const income = Number(s.amount) > 0;
    const aux = { deptId: input.deptId || null, projectId: input.projectId || null, partnerId: input.partnerId || null, employeeId: null, contractCode: null, taxCode: null, cashFlowItem: null };
    const none = { deptId: null, projectId: null, partnerId: null, employeeId: null, contractCode: null, taxCode: null, cashFlowItem: null };
    return this.gl.createManual(user, {
      bookId, date: day(s.txnDate), summary: input.summary, attachments: 0,
      lines: [
        { summary: input.summary, accountCode: b.glAccountCode, side: income ? 'debit' : 'credit', amount: amt, currency: b.currency, rate: null, ...none },
        { summary: input.summary, accountCode: input.accountCode, side: income ? 'credit' : 'debit', amount: amt, currency: b.currency, rate: null, ...aux },
      ],
    });
  }

  // ---------------- 余额调节表 ----------------

  async reconciliation(bankId: string, asOf: string) {
    const b = await this.bank(bankId);
    await this.prune(bankId);
    const start = b.recStartDate ? day(b.recStartDate) : null;
    const end = toDate(asOf);
    const [book, stmtSum, stmts, journal, matches] = await Promise.all([
      this.origBalance(b, { to: asOf }),
      this.prisma.bankStatementLine.aggregate({ where: { bankAccountId: b.id, txnDate: { lte: end } }, _sum: { amount: true } }),
      this.prisma.bankStatementLine.findMany({ where: { bankAccountId: b.id, txnDate: { lte: end } }, orderBy: { txnDate: 'asc' } }),
      this.prisma.voucherLine.findMany({
        where: { ...this.journalWhere(b, { from: start ?? undefined, to: asOf }), origAmount: { not: 0 } },
        include: { voucher: { select: { voucherNo: true, voucherDate: true } }, bankRec: true },
        orderBy: { voucher: { voucherDate: 'asc' } },
      }),
      this.prisma.bankRecMatch.findMany({
        where: { bankAccountId: b.id },
        select: { id: true, statements: { select: { txnDate: true } }, journal: { select: { voucherLine: { select: { voucher: { select: { voucherDate: true } } } } } } },
      }),
    ]);
    // 勾兑在截至日是否「已完成」:两边都不晚于截至日
    const doneBy = new Map(matches.map((m) => {
      const dates = [...m.statements.map((s) => s.txnDate), ...m.journal.map((j) => j.voucherLine.voucher.voucherDate)];
      return [m.id, dates.every((d) => d <= end)];
    }));
    const bankOnly = stmts.filter((s) => !s.matchId || !doneBy.get(s.matchId))
      .map((s) => ({ id: s.id, date: day(s.txnDate), summary: s.summary, counterparty: s.counterparty, refNo: s.refNo, amount: Number(s.amount) }));
    const bookOnly = journal.filter((l) => !l.bankRec || !doneBy.get(l.bankRec.matchId))
      .map((l) => ({ id: l.id, date: day(l.voucher.voucherDate), voucherNo: l.voucher.voucherNo, summary: l.summary, amount: r2(signedOrig(l)) }));
    const sum = (list: { amount: number }[], pos: boolean) => r2(list.filter((x) => (pos ? x.amount > 0 : x.amount < 0)).reduce((s, x) => s + Math.abs(x.amount), 0));
    const bankBalance = r2(Number(b.stmtOpening) + Number(stmtSum._sum.amount ?? 0));
    const bankInBookNot = sum(bankOnly, true);
    const bankOutBookNot = sum(bankOnly, false);
    const bookInBankNot = sum(bookOnly, true);
    const bookOutBankNot = sum(bookOnly, false);
    const adjustedBook = r2(book.net + bankInBookNot - bankOutBookNot);
    const adjustedBank = r2(bankBalance + bookInBankNot - bookOutBankNot);
    // 最后一条流水自带的银行余额,用于核对导入是否完整
    const lastWithBalance = [...stmts].reverse().find((s) => s.balance !== null);
    return {
      account: { id: b.id, code: b.code, nameZh: b.nameZh, nameEn: b.nameEn, currency: b.currency, recStartDate: start, stmtOpening: Number(b.stmtOpening) },
      asOf, bookBalance: book.net, bankBalance, bankInBookNot, bankOutBookNot, bookInBankNot, bookOutBankNot, adjustedBook, adjustedBank,
      balanced: adjustedBook === adjustedBank, difference: r2(adjustedBook - adjustedBank),
      statementBalance: lastWithBalance ? { date: day(lastWithBalance.txnDate), balance: Number(lastWithBalance.balance) } : null,
      bankOnly, bookOnly,
    };
  }
}
