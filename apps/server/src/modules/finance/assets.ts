// ============================================================
// 固定资产折旧计算(年限平均法)与相关凭证规则
// 折旧额由卡片参数确定性算出,不另存折旧明细:
//   可提折旧总额 = 原值 × (1 − 残值率) − 期初累计折旧;剩余月数 = 使用月数 − 期初已提月数
//   月折旧额 = 可提总额 / 剩余月数(四舍五入到分),最后一个月补齐尾差
//   入账当月不提,次月起提(可在卡片上指定开始计提期间);处置当月照提,次月起停提
// 卡片审批后不能修改(单据引擎规则),所以已入账的折旧不会因改卡片而变。
// ponytail: 只支持年限平均法、不支持资产变更(原值 / 年限调整)和减值;需要时加「资产变更单」并把计算改为分段。
// ============================================================
import { Prisma } from '@prisma/client';
import type { DraftLine, DraftVoucher, PostingContext } from './posting';

export interface AssetCalc {
  baseAmount: Prisma.Decimal | number;
  salvageRate: Prisma.Decimal | number;
  usefulLifeMonths: number;
  depStartPeriod: string | null;
  docDate: Date;
  openingAccumDep: Prisma.Decimal | number;
  openingMonths: number;
  disposalDate: Date | null;
}

const ym = (d: Date) => d.toISOString().slice(0, 7);
const cents = (v: Prisma.Decimal | number) => Math.round(Number(v) * 100);
export const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));
export function addMonths(p: string, n: number) {
  const t = Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7)) - 1 + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
const periodEnd = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0));

/** 开始计提期间:卡片指定,否则入账次月 */
export const depStart = (a: AssetCalc) => a.depStartPeriod ?? addMonths(ym(a.docDate), 1);

/** 折旧参数(单位:分) */
export function plan(a: AssetCalc) {
  const depreciable = Math.max(0, Math.round(cents(a.baseAmount) * (1 - Number(a.salvageRate) / 100)) - cents(a.openingAccumDep));
  const months = Math.max(0, a.usefulLifeMonths - a.openingMonths);
  const monthly = months ? Math.round(depreciable / months) : 0;
  return { depreciable, months, monthly, start: depStart(a), end: months ? addMonths(depStart(a), months - 1) : null };
}

/** 某期间的折旧额(元) */
export function depFor(a: AssetCalc, p: string): number {
  const { depreciable, months, monthly, start } = plan(a);
  const k = monthsBetween(start, p);
  if (!months || k < 0 || k >= months) return 0;
  if (a.disposalDate && p > ym(a.disposalDate)) return 0;
  return (k === months - 1 ? depreciable - monthly * (months - 1) : monthly) / 100;
}

/** 截至某期间(含)的累计折旧(元,含期初累计折旧) */
export function accumTo(a: AssetCalc, p: string): number {
  const { depreciable, months, monthly, start } = plan(a);
  const last = a.disposalDate && ym(a.disposalDate) < p ? ym(a.disposalDate) : p;
  const n = Math.min(Math.max(monthsBetween(start, last) + 1, 0), months);
  return (cents(a.openingAccumDep) + (n === months ? depreciable : monthly * n)) / 100;
}

// ---------------- 凭证规则 ----------------

/** 资产入账(卡片审批通过):借 固定资产 贷 银行存款 / 其他应付款;期初资产不生成 */
export async function fixedAssetRule(ctx: PostingContext, id: string): Promise<DraftVoucher | null> {
  const a = await ctx.db.fixedAsset.findUnique({ where: { id } });
  if (!a || a.fundingSource === 'opening') return null;
  const cur = { currency: a.currency, rate: a.rate };
  const credit = a.fundingSource === 'payable'
    ? ctx.cr(`购入 ${a.assetName}`, ctx.account('otherPayable'), a.totalAmount, cur, { partnerId: a.partnerId, projectId: a.projectId })
    : ctx.cr(`购入 ${a.assetName}`, await ctx.bank(a.currency), a.totalAmount, cur, { projectId: a.projectId });
  return {
    date: a.docDate, summary: `固定资产入账 ${a.assetName}`, sourceNo: a.docNo, attachments: 0,
    groups: [{ projectId: a.projectId, lines: [ctx.dr(`购入 ${a.assetName}`, ctx.account('fixedAsset'), a.totalAmount, cur, { deptId: a.deptId, projectId: a.projectId }), credit] }],
  };
}

/** 计提折旧(docId = 期间 YYYY-MM):全部在用资产按项目分组(项目资产进项目帐套),借 折旧费用 贷 累计折旧 */
export async function depreciationRule(ctx: PostingContext, period: string): Promise<DraftVoucher | null> {
  const assets = await ctx.db.fixedAsset.findMany({ where: { status: 'approved' }, orderBy: { docNo: 'asc' } });
  const base = await ctx.db.currency.findFirst({ where: { isBase: true } });
  const cur = { currency: base?.code ?? 'CNY', rate: 1 };
  const groups = new Map<string, DraftLine[]>();
  for (const a of assets) {
    const amt = depFor(a, period);
    if (!amt) continue;
    const expense = (await ctx.isEngProject(a.projectId)) ? ctx.account('contractCostDep') : a.expenseAccount || ctx.account('depExpense');
    const aux = { deptId: a.deptId, projectId: a.projectId };
    const lines = groups.get(a.projectId ?? '') ?? [];
    lines.push(ctx.dr(`计提折旧 ${a.docNo} ${a.assetName}`, expense, amt, cur, aux), ctx.cr(`计提折旧 ${a.docNo} ${a.assetName}`, ctx.account('accumDep'), amt, cur, aux));
    groups.set(a.projectId ?? '', lines);
  }
  if (!groups.size) return null;
  return {
    date: periodEnd(period), summary: `计提固定资产折旧 ${period}`, sourceNo: `折旧 ${period}`, attachments: 0,
    groups: [...groups].map(([pid, lines]) => ({ projectId: pid || null, lines })),
  };
}

/** 资产处置:借 累计折旧(截至处置当月)、固定资产清理(净值) 贷 固定资产(原值);清理收入与净损益由会计另做凭证 */
export async function assetDisposalRule(ctx: PostingContext, id: string): Promise<DraftVoucher | null> {
  const a = await ctx.db.fixedAsset.findUnique({ where: { id } });
  if (!a?.disposalDate) return null;
  const base = await ctx.db.currency.findFirst({ where: { isBase: true } });
  const cur = { currency: base?.code ?? 'CNY', rate: 1 };
  const accum = accumTo(a, ym(a.disposalDate));
  const net = Math.round((Number(a.baseAmount) - accum) * 100) / 100;
  const aux = { deptId: a.deptId, projectId: a.projectId };
  const s = `处置 ${a.docNo} ${a.assetName}`;
  const lines = [
    ctx.dr(s, ctx.account('accumDep'), accum, cur, aux),
    ctx.dr(s, ctx.account('assetDisposal'), net, cur, aux),
    ctx.cr(s, ctx.account('fixedAsset'), a.baseAmount, cur, aux),
  ];
  return { date: a.disposalDate, summary: `固定资产处置 ${a.assetName}`, sourceNo: a.docNo, attachments: 0, groups: [{ projectId: a.projectId, lines }] };
}
