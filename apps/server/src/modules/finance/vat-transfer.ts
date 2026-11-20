// 月末结转增值税 / VAT 凭证规则(单独成文件,posting.ts 引用它,避免与 tax.service 循环依赖)
// 销项余额转出冲抵进项,差额转「未交增值税 / VAT 应缴净额」;进项大于销项的部分留在进项科目下期继续抵扣。
import { POSTED } from './pl-closing';
import type { DraftLine, DraftVoucher, PostingContext } from './posting';

const r2 = (v: number) => Math.round(v * 100) / 100;
const periodEnd = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0));

/** docId = 帐套id|期间|CN/NG */
export async function vatTransferRule(ctx: PostingContext, docId: string): Promise<DraftVoucher | null> {
  const [bookId, p, jur] = docId.split('|');
  const codes = await ctx.db.taxCode.findMany({ where: { jurisdiction: jur, kind: { in: ['vat_output', 'vat_input'] } } });
  const outAccs = [...new Set(codes.filter((c) => c.kind === 'vat_output').map((c) => c.glAccountCode))];
  const inAccs = [...new Set(codes.filter((c) => c.kind === 'vat_input').map((c) => c.glAccountCode))];
  const bal = async (accs: string[]) => {
    const rows = await ctx.db.voucherLine.groupBy({ by: ['accountCode'], where: { accountCode: { in: accs }, voucher: { bookId, status: { in: POSTED }, period: { lte: p } } }, _sum: { debit: true, credit: true } });
    return rows.map((r) => ({ code: r.accountCode, dr: Number(r._sum.debit ?? 0) - Number(r._sum.credit ?? 0) }));
  };
  const outs = (await bal(outAccs)).map((x) => ({ code: x.code, amt: r2(-x.dr) })).filter((x) => x.amt > 0);
  const ins = (await bal(inAccs)).map((x) => ({ code: x.code, amt: r2(x.dr) })).filter((x) => x.amt > 0);
  const output = r2(outs.reduce((s, x) => s + x.amt, 0));
  if (!output) return null;
  const base = await ctx.db.currency.findFirst({ where: { isBase: true } });
  const cur = { currency: base?.code ?? 'CNY', rate: 1 };
  const s = `结转${jur === 'CN' ? '增值税' : ' VAT'} ${p}`;
  const lines: DraftLine[] = outs.map((x) => ctx.dr(s, x.code, x.amt, cur));
  let left = output;
  for (const x of ins) {
    const amt = r2(Math.min(x.amt, left));
    if (amt <= 0) break;
    lines.push(ctx.cr(s, x.code, amt, cur));
    left = r2(left - amt);
  }
  if (left > 0) lines.push(ctx.cr(s, ctx.account(jur === 'CN' ? 'vatNetCN' : 'vatNetNG'), left, cur));
  return { date: periodEnd(p), summary: s, sourceNo: `${jur}-VAT ${p}`, attachments: 0, bookId, groups: [{ projectId: null, lines }] };
}
