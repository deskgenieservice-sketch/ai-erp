// ============================================================
// 期末调汇(外币折算)
//   凭证按业务发生日汇率记本位币,同时保留原币。月末把「期末调汇」科目(银行、应收、应付、预付、保证金等货币性科目)
//   的外币原币余额按期末汇率重估:应有本位币余额 = 原币余额 × 期末汇率,与账面本位币余额的差额记「财务费用-汇兑损益」。
//   调汇分录同样带原币币种(原币金额为 0),所以下期重估时会把本期调整一并算进账面余额,不会重复调整。
//   按 科目 + 币种 + 辅助核算(部门 / 项目 / 往来 / 员工 / 合同)分组,保证往来明细账与总账一致。
// ============================================================
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';
import { rateOn } from '../../core/fx';
import { bookCurrency } from '../../core/books';
import type { Db, DraftLine, DraftVoucher, PostingContext } from './posting';

export interface RevalRow {
  accountCode: string; currency: string;
  deptId: string | null; projectId: string | null; partnerId: string | null; employeeId: string | null; contractCode: string | null;
  orig: Prisma.Decimal; base: Prisma.Decimal; rate: Prisma.Decimal; target: Prisma.Decimal; diff: Prisma.Decimal;
}

/** 期间最后一天 */
export function periodEnd(period: string): Date {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0));
}

/**
 * 预付 / 预收是非货币性项目,不参与调汇(按发生日汇率固定)。种子数据把 1123、2203 也标了 fxRevalue,这里按科目编码强制排除。
 * ponytail: 应收 / 应付科目里混记的预付 / 预收和应收应付分不开,目前仍会被调汇;拆分到独立科目或按单据类型过滤留到 P0 处理。
 */
const NON_MONETARY = ['1123', '2203', '2204'];

/** 计算某帐套某期间的调汇明细(只统计已审核 / 已推送凭证,含本期及以前) */
export async function revaluationRows(db: Db, bookId: string, period: string): Promise<RevalRow[]> {
  const baseCode = await bookCurrency(db, bookId);
  const accounts = (await db.account.findMany({ where: { fxRevalue: true, isActive: true, code: { notIn: NON_MONETARY } }, select: { code: true } })).map((a) => a.code);
  if (!accounts.length) return [];
  const raw = await db.$queryRaw<Omit<RevalRow, 'rate' | 'target' | 'diff'>[]>`
    SELECT l."accountCode", l.currency, l."deptId", l."projectId", l."partnerId", l."employeeId", l."contractCode",
           SUM(CASE WHEN l.debit <> 0 THEN l."origAmount" ELSE -l."origAmount" END) AS orig,
           SUM(l.debit - l.credit) AS base
    FROM "VoucherLine" l JOIN "Voucher" v ON v.id = l."voucherId"
    WHERE v."bookId" = ${bookId} AND v.status IN ('approved', 'pushed') AND v.period <= ${period}
      AND l."accountCode" = ANY(${accounts}) AND l.currency <> ${baseCode}
    GROUP BY l."accountCode", l.currency, l."deptId", l."projectId", l."partnerId", l."employeeId", l."contractCode"
    ORDER BY l."accountCode", l.currency`;
  const end = periodEnd(period);
  const rates = new Map<string, Prisma.Decimal>();
  const out: RevalRow[] = [];
  for (const r of raw) {
    if (!rates.has(r.currency)) {
      const fx = await rateOn(db, r.currency, end, baseCode);
      if (!fx) throw new BizException('finance.fxRateMissing', 400, { currency: r.currency });
      rates.set(r.currency, fx.rate);
    }
    const rate = rates.get(r.currency)!;
    const orig = new Prisma.Decimal(r.orig ?? 0);
    const bal = new Prisma.Decimal(r.base ?? 0);
    const target = orig.mul(rate).toDecimalPlaces(2);
    out.push({ ...r, orig, base: bal, rate, target, diff: target.sub(bal) });
  }
  return out;
}

/** 凭证规则:docId = 帐套id|期间 */
export async function fxRevaluationRule(ctx: PostingContext, docId: string): Promise<DraftVoucher | null> {
  const [bookId, period] = docId.split('|');
  const rows = (await revaluationRows(ctx.db, bookId, period)).filter((r) => r.diff.abs().gte(0.01));
  if (!rows.length) return null;
  const gainLoss = ctx.account('fxGainLoss');
  const groups = new Map<string, DraftLine[]>();
  for (const r of rows) {
    const cur = { currency: r.currency, rate: r.rate };
    const aux = { deptId: r.deptId, projectId: r.projectId, partnerId: r.partnerId, employeeId: r.employeeId, contractCode: r.contractCode };
    const amt = r.diff.abs();
    const summary = `期末调汇 ${period} ${r.currency} @${r.rate.toString()}`;
    // 原币金额为 0:只调整本位币
    const line = (debit: boolean, account: string, a: Partial<DraftLine>): DraftLine => ({
      summary, accountCode: account, debit: debit ? amt : new Prisma.Decimal(0), credit: debit ? new Prisma.Decimal(0) : amt,
      currency: r.currency, rate: r.rate, origAmount: new Prisma.Decimal(0), ...a,
    });
    const lines = groups.get(r.projectId ?? '') ?? [];
    const up = r.diff.gt(0); // 本位币余额需要增加(借方方向)
    lines.push(line(up, r.accountCode, aux), line(!up, gainLoss, { projectId: r.projectId, deptId: r.deptId }));
    groups.set(r.projectId ?? '', lines);
  }
  return {
    date: periodEnd(period), summary: `期末调汇 ${period}`, sourceNo: `调汇 ${period}`, attachments: 0, bookId,
    groups: [...groups].map(([projectId, lines]) => ({ projectId: projectId || null, lines })),
  };
}
