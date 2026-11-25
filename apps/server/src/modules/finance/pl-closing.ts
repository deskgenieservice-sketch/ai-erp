// 结转损益凭证规则(单独成文件:posting.ts 引用它,避免与 gl.service 循环依赖)
import { Prisma } from '@prisma/client';
import { bookCurrency, bookFiscalStart, fiscalYearStart, isFiscalYearEnd } from '../../core/books';
import type { DraftLine, DraftVoucher, PostingContext } from './posting';

const ZERO = new Prisma.Decimal(0);
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
export const POSTED = ['approved', 'pushed'];
/** 损益类科目(结转到本年利润);成本类(合同履约成本等)不结转 */
export const PL_CATEGORIES = ['income', 'expense'];
const periodEnd = (p: string) => {
  const [y, m] = p.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0));
};

/**
 * 结转损益规则(docId = 帐套id|期间):损益类科目截至本期的余额转「本年利润」,保留项目 / 部门辅助核算;
 * 财年最后一个月同时把本年利润全年余额转「利润分配-未分配利润」。
 */
export async function plClosingRule(ctx: PostingContext, docId: string): Promise<DraftVoucher | null> {
  const [bookId, p] = docId.split('|');
  const accounts = await ctx.db.account.findMany({ where: { category: { in: PL_CATEGORIES } }, select: { code: true } });
  const rows = await ctx.db.voucherLine.groupBy({
    by: ['accountCode', 'projectId', 'deptId'],
    where: { accountCode: { in: accounts.map((a) => a.code) }, voucher: { bookId, status: { in: POSTED }, period: { lte: p } } },
    _sum: { debit: true, credit: true },
  });
  const profit = ctx.account('currentProfit');
  const cur = { currency: await bookCurrency(ctx.db, bookId), rate: 1 };
  const startMonth = await bookFiscalStart(ctx.db, bookId);
  const groups = new Map<string, DraftLine[]>();
  const net = new Map<string, Prisma.Decimal>(); // 按项目的本年利润增加额(贷方为正)
  for (const r of rows) {
    const bal = D(r._sum.debit).sub(D(r._sum.credit)); // 借方余额为正
    if (bal.isZero()) continue;
    const lines = groups.get(r.projectId ?? '') ?? [];
    const summary = `结转损益 ${p}`;
    // 借方余额(费用)→ 贷记该科目;贷方余额(收入)→ 借记该科目
    lines.push(bal.gt(0) ? ctx.cr(summary, r.accountCode, bal, cur, { projectId: r.projectId, deptId: r.deptId }) : ctx.dr(summary, r.accountCode, bal.neg(), cur, { projectId: r.projectId, deptId: r.deptId }));
    groups.set(r.projectId ?? '', lines);
    net.set(r.projectId ?? '', (net.get(r.projectId ?? '') ?? ZERO).sub(bal));
  }
  for (const [pid, amt] of net) {
    if (amt.isZero()) continue;
    const projectId = pid || null;
    groups.get(pid)!.push(amt.gt(0) ? ctx.cr(`结转损益 ${p}`, profit, amt, cur, { projectId }) : ctx.dr(`结转损益 ${p}`, profit, amt.neg(), cur, { projectId }));
  }
  // 财年最后一个月:本年利润全年余额(含本次结转)转未分配利润
  if (isFiscalYearEnd(p, startMonth)) {
    const yearRows = await ctx.db.voucherLine.groupBy({
      by: ['projectId'], where: { accountCode: profit, voucher: { bookId, status: { in: POSTED }, period: { gte: fiscalYearStart(p, startMonth), lte: p } } }, _sum: { debit: true, credit: true },
    });
    const pids = new Set([...yearRows.map((r) => r.projectId ?? ''), ...net.keys()]);
    for (const pid of pids) {
      const before = yearRows.find((r) => (r.projectId ?? '') === pid);
      const credit = D(before?._sum.credit).sub(D(before?._sum.debit)).add(net.get(pid) ?? ZERO);
      if (credit.isZero()) continue;
      const projectId = pid || null;
      const lines = groups.get(pid) ?? [];
      const s = `年末利润分配 ${fiscalYearStart(p, startMonth).slice(0, 4)}`;
      if (credit.gt(0)) lines.push(ctx.dr(s, profit, credit, cur, { projectId }), ctx.cr(s, ctx.account('retainedEarnings'), credit, cur, { projectId }));
      else lines.push(ctx.cr(s, profit, credit.neg(), cur, { projectId }), ctx.dr(s, ctx.account('retainedEarnings'), credit.neg(), cur, { projectId }));
      groups.set(pid, lines);
    }
  }
  if (![...groups.values()].some((g) => g.length)) return null;
  return {
    date: periodEnd(p), summary: `结转损益 ${p}`, sourceNo: `结转 ${p}`, attachments: 0, bookId,
    groups: [...groups].filter(([, l]) => l.length).map(([pid, lines]) => ({ projectId: pid || null, lines })),
  };
}
