// ============================================================
// 固定资产折旧计算(年限平均法,分段)与相关凭证规则
// 折旧额由卡片参数 + 已审批的资产变更单确定性算出,不另存折旧明细:
//   第 0 段(卡片):可提总额 = 原值 × (1 − 残值率) − 期初累计折旧;剩余月数 = 使用月数 − 期初已提月数
//   每张变更单从生效期间起开新段(未来适用法,已入账折旧不追溯):
//     新段可提总额 = 新原值 × (1 − 新残值率) − 生效前累计折旧 − 累计减值;剩余月数 = 新使用月数 − 生效前已提月数
//   段内月折旧额 = 可提总额 / 剩余月数(四舍五入到分),段内最后一个月补齐尾差
//   入账当月不提,次月起提(可在卡片上指定开始计提期间);处置当月照提,次月起停提
// 卡片上的 原值 / 使用月数 / 残值率 始终是入账时的值;部门 / 项目 / 保管人 / 存放地点 为当前值(变更单审批时回写),
// 历史期间的归属由变更单上的「变更前」快照还原(holderAt)。
// 部分处置(原值调减):按 调减额 / 生效前原值 的比例同时终止确认累计折旧与减值准备,净值转固定资产清理。
// 减值转回:仅当财务设置允许(IFRS;中国准则不允许转回),不超过生效前减值准备余额。
// ponytail: 减值转回只校验不超过已提减值,未按 IAS 36.117 校验「不超过假设未减值时的账面价值」;
//           一张资产同一时间只允许一张在途变更单,生效期间严格递增。
// ============================================================
import { Prisma } from '@prisma/client';
import type { DraftLine, DraftVoucher, PostingContext } from './posting';

type Num = Prisma.Decimal | number;

/** 已审批变更单中参与计算的字段(按生效期间升序) */
export interface AssetChangeCalc {
  effectivePeriod: string;
  addCostBase: Num;
  newUsefulLifeMonths: number | null;
  newSalvageRate: Num | null;
  impairment: Num;
  /** 原值调减(部分处置,本位币) */
  reduceCostBase: Num;
  /** 减值转回(本位币) */
  impairmentReversal: Num;
  fromDeptId: string | null;
  toDeptId: string | null;
  fromProjectId: string | null;
  toProjectId: string | null;
  projectChanged: boolean;
}

export interface AssetCalc {
  baseAmount: Num;
  salvageRate: Num;
  usefulLifeMonths: number;
  depStartPeriod: string | null;
  docDate: Date;
  openingAccumDep: Num;
  openingMonths: number;
  disposalDate: Date | null;
  deptId?: string;
  projectId?: string | null;
  changes?: AssetChangeCalc[];
}

const ym = (d: Date) => d.toISOString().slice(0, 7);
const cents = (v: Num) => Math.round(Number(v) * 100);
export const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));
export function addMonths(p: string, n: number) {
  const t = Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7)) - 1 + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
const periodEnd = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0));

/** 开始计提期间:卡片指定,否则入账次月 */
export const depStart = (a: AssetCalc) => a.depStartPeriod ?? addMonths(ym(a.docDate), 1);

/** 折旧段(金额单位:分);from = 本段生效期间(第 0 段为空串) */
interface Segment {
  from: string;
  start: string;
  cost: number;
  impair: number;
  accum0: number;
  /** 段初已提月数(含期初) */
  done0: number;
  months: number;
  depreciable: number;
  monthly: number;
}

function segment(from: string, start: string, cost: number, salvage: number, life: number, accum0: number, done0: number, impair: number): Segment {
  const months = Math.max(0, life - done0);
  const depreciable = Math.max(0, Math.round(cost * (1 - salvage / 100)) - accum0 - impair);
  return { from, start, cost, impair, accum0, done0, months, depreciable, monthly: months ? Math.round(depreciable / months) : 0 };
}

/** 段内截至期间 p(含)已提的月数 */
const doneIn = (s: Segment, p: string) => Math.min(Math.max(monthsBetween(s.start, p) + 1, 0), s.months);
/** 段内截至期间 p(含)的累计折旧(分,含段初累计) */
const accumIn = (s: Segment, p: string) => {
  const n = doneIn(s, p);
  return s.accum0 + (n === s.months ? s.depreciable : s.monthly * n);
};

export function segments(a: AssetCalc): Segment[] {
  let salvage = Number(a.salvageRate);
  let life = a.usefulLifeMonths;
  let s = segment('', depStart(a), cents(a.baseAmount), salvage, life, cents(a.openingAccumDep), a.openingMonths, 0);
  let done = a.openingMonths;
  const out = [s];
  for (const c of a.changes ?? []) {
    const before = addMonths(c.effectivePeriod, -1);
    const accum = accumIn(s, before);
    done += doneIn(s, before);
    salvage = c.newSalvageRate === null ? salvage : Number(c.newSalvageRate);
    life = c.newUsefulLifeMonths ?? life;
    const start = c.effectivePeriod > s.start ? c.effectivePeriod : s.start;
    const reduce = cents(c.reduceCostBase ?? 0);
    const off = derecognized(s.cost, accum, s.impair, reduce);
    s = segment(c.effectivePeriod, start, s.cost - reduce + cents(c.addCostBase), salvage, life, accum - off.accum, done,
      s.impair - off.impair + cents(c.impairment) - cents(c.impairmentReversal ?? 0));
    out.push(s);
  }
  return out;
}

/** 部分处置按比例终止确认的累计折旧 / 减值准备(分);调减前后与凭证共用,保证一致 */
export function derecognized(costCents: number, accumCents: number, impairCents: number, reduceCents: number) {
  if (!reduceCents || !costCents) return { accum: 0, impair: 0 };
  const ratio = reduceCents / costCents;
  return { accum: Math.round(accumCents * ratio), impair: Math.round(impairCents * ratio) };
}

/** 期间 p 适用的段 */
function segAt(a: AssetCalc, p: string) {
  const all = segments(a);
  return all.filter((s) => s.from <= p).pop() ?? all[0];
}

/** 折旧参数(单位:分),取期间 p 适用的段;不传 p 取最新一段 */
export function plan(a: AssetCalc, p = '9999-12') {
  const s = segAt(a, p);
  return { depreciable: s.depreciable, months: s.months, monthly: s.monthly, start: depStart(a), segStart: s.start, end: s.months ? addMonths(s.start, s.months - 1) : null };
}

/** 某期间的折旧额(元) */
export function depFor(a: AssetCalc, p: string): number {
  if (a.disposalDate && p > ym(a.disposalDate)) return 0;
  const s = segAt(a, p);
  const k = monthsBetween(s.start, p);
  if (!s.months || k < 0 || k >= s.months) return 0;
  return (k === s.months - 1 ? s.depreciable - s.monthly * (s.months - 1) : s.monthly) / 100;
}

/** 截至某期间(含)的累计折旧(元,含期初累计折旧) */
export function accumTo(a: AssetCalc, p: string): number {
  const last = a.disposalDate && ym(a.disposalDate) < p ? ym(a.disposalDate) : p;
  return accumIn(segAt(a, last), last) / 100;
}

/** 截至某期间(含)已提折旧月数(含期初) */
export function monthsDoneTo(a: AssetCalc, p: string): number {
  const last = a.disposalDate && ym(a.disposalDate) < p ? ym(a.disposalDate) : p;
  const s = segAt(a, last);
  return s.done0 + doneIn(s, last);
}

/** 截至某期间(含)的原值(元,含追加) */
export const costAt = (a: AssetCalc, p: string) => segAt(a, p).cost / 100;
/** 截至某期间(含)的累计减值(元) */
export const impairmentTo = (a: AssetCalc, p: string) => segAt(a, p).impair / 100;
/** 截至某期间(含)的净值 = 原值 − 累计折旧 − 减值准备 */
export const netAt = (a: AssetCalc, p: string) => Math.round((costAt(a, p) - accumTo(a, p) - impairmentTo(a, p)) * 100) / 100;

/** 期间 p 的使用部门 / 项目:卡片是当前值,倒推晚于 p 生效的变更,还原成变更前快照 */
export function holderAt(a: AssetCalc, p: string): { deptId: string | null; projectId: string | null } {
  let deptId = a.deptId ?? null;
  let projectId = a.projectId ?? null;
  for (const c of [...(a.changes ?? [])].reverse()) {
    if (c.effectivePeriod <= p) break;
    if (c.toDeptId) deptId = c.fromDeptId;
    if (c.projectChanged) projectId = c.fromProjectId;
  }
  return { deptId, projectId };
}

/** 给资产挂上已审批变更单(按生效期间升序) */
export async function withChanges<T extends { id: string }>(db: Prisma.TransactionClient, assets: T[]): Promise<(T & { changes: AssetChangeCalc[] })[]> {
  const rows = assets.length
    ? await db.assetChange.findMany({ where: { assetId: { in: assets.map((a) => a.id) }, status: 'approved' }, orderBy: [{ effectivePeriod: 'asc' }, { docNo: 'asc' }] })
    : [];
  return assets.map((a) => ({ ...a, changes: rows.filter((c) => c.assetId === a.id) }));
}

// ---------------- 凭证规则 ----------------

/** 资产入账(卡片审批通过):借 固定资产 贷 银行存款 / 其他应付款;期初资产不生成 */
export async function fixedAssetRule(ctx: PostingContext, id: string): Promise<DraftVoucher | null> {
  const a = await ctx.db.fixedAsset.findUnique({ where: { id } });
  if (!a || a.fundingSource === 'opening') return null;
  // 入账凭证按入账时的归属(卡片可能已被变更单改成当前归属)
  const [full] = await withChanges(ctx.db, [a]);
  const h = holderAt(full, ym(a.docDate));
  const cur = { currency: a.currency, rate: a.rate };
  const credit = a.fundingSource === 'payable'
    ? ctx.cr(`购入 ${a.assetName}`, ctx.account('otherPayable'), a.totalAmount, cur, { partnerId: a.partnerId, projectId: h.projectId })
    : ctx.cr(`购入 ${a.assetName}`, await ctx.bank(a.currency), a.totalAmount, cur, { projectId: h.projectId });
  return {
    date: a.docDate, summary: `固定资产入账 ${a.assetName}`, sourceNo: a.docNo, attachments: 0,
    groups: [{ projectId: h.projectId, lines: [ctx.dr(`购入 ${a.assetName}`, ctx.account('fixedAsset'), a.totalAmount, cur, { deptId: h.deptId, projectId: h.projectId }), credit] }],
  };
}

/** 计提折旧(docId = 期间 YYYY-MM):全部在用资产按当期归属项目分组(项目资产进项目帐套),借 折旧费用 贷 累计折旧 */
export async function depreciationRule(ctx: PostingContext, period: string): Promise<DraftVoucher | null> {
  const assets = await withChanges(ctx.db, await ctx.db.fixedAsset.findMany({ where: { status: 'approved' }, orderBy: { docNo: 'asc' } }));
  const base = await ctx.db.currency.findFirst({ where: { isBase: true } });
  const cur = { currency: base?.code ?? 'CNY', rate: 1 };
  const groups = new Map<string, DraftLine[]>();
  for (const a of assets) {
    const amt = depFor(a, period);
    if (!amt) continue;
    const h = holderAt(a, period);
    // 工程项目记合同履约成本;制造项目的设备厂房折旧进制造费用(完工入库时分配);其余按卡片费用科目
    const expense = (await ctx.isEngProject(h.projectId)) ? ctx.account('contractCostDep')
      : (await ctx.projectKind(h.projectId)) === 'manufacturing' ? ctx.account('mfgOverhead') : a.expenseAccount || ctx.account('depExpense');
    const aux = { deptId: h.deptId, projectId: h.projectId };
    const lines = groups.get(h.projectId ?? '') ?? [];
    lines.push(ctx.dr(`计提折旧 ${a.docNo} ${a.assetName}`, expense, amt, cur, aux), ctx.cr(`计提折旧 ${a.docNo} ${a.assetName}`, ctx.account('accumDep'), amt, cur, aux));
    groups.set(h.projectId ?? '', lines);
  }
  if (!groups.size) return null;
  return {
    date: periodEnd(period), summary: `计提固定资产折旧 ${period}`, sourceNo: `折旧 ${period}`, attachments: 0,
    groups: [...groups].map(([pid, lines]) => ({ projectId: pid || null, lines })),
  };
}

/** 资产处置:借 累计折旧(截至处置当月)、减值准备、固定资产清理(净值) 贷 固定资产(原值,含追加);清理收入与净损益由会计另做凭证 */
export async function assetDisposalRule(ctx: PostingContext, id: string): Promise<DraftVoucher | null> {
  const raw = await ctx.db.fixedAsset.findUnique({ where: { id } });
  if (!raw?.disposalDate) return null;
  const [a] = await withChanges(ctx.db, [raw]);
  const p = ym(raw.disposalDate);
  const base = await ctx.db.currency.findFirst({ where: { isBase: true } });
  const cur = { currency: base?.code ?? 'CNY', rate: 1 };
  const aux = holderAt(a, p);
  const s = `处置 ${a.docNo} ${a.assetName}`;
  const impair = impairmentTo(a, p);
  const lines = [
    ctx.dr(s, ctx.account('accumDep'), accumTo(a, p), cur, aux),
    ...(impair ? [ctx.dr(s, ctx.account('assetImpairment'), impair, cur, aux)] : []),
    ctx.dr(s, ctx.account('assetDisposal'), netAt(a, p), cur, aux),
    ctx.cr(s, ctx.account('fixedAsset'), costAt(a, p), cur, aux),
  ];
  return { date: raw.disposalDate, summary: `固定资产处置 ${a.assetName}`, sourceNo: a.docNo, attachments: 0, groups: [{ projectId: aux.projectId, lines }] };
}

/**
 * 资产变更(变更单审批通过):
 *   追加原值      借 固定资产  贷 银行存款 / 其他应付款
 *   计提减值      借 资产减值损失  贷 固定资产减值准备
 *   部分处置      借 累计折旧、减值准备(按调减比例)、固定资产清理(净值)  贷 固定资产(调减额)
 *   减值转回      借 固定资产减值准备  贷 资产减值损失
 *   跨项目调拨    原项目:借 累计折旧、减值准备、内部往来(净值)  贷 固定资产(原值)
 *                 新项目:借 固定资产  贷 累计折旧、减值准备、内部往来
 *                 调拨金额取生效前一期末的余额;本单的追加 / 减值记在新项目上
 *   部门 / 使用年限 / 残值率 / 保管人 / 存放地点的变化不产生凭证(折旧从生效期起按新参数计提)
 */
export async function assetChangeRule(ctx: PostingContext, id: string): Promise<DraftVoucher | null> {
  const c = await ctx.db.assetChange.findUnique({ where: { id } });
  if (!c || c.status !== 'approved') return null;
  const raw = await ctx.db.fixedAsset.findUnique({ where: { id: c.assetId } });
  if (!raw) return null;
  const [a] = await withChanges(ctx.db, [raw]);
  const base = await ctx.db.currency.findFirst({ where: { isBase: true } });
  const baseCur = { currency: base?.code ?? 'CNY', rate: 1 };
  const s = `资产变更 ${a.docNo} ${a.assetName}`.slice(0, 200);
  const before = addMonths(c.effectivePeriod, -1);
  const now = holderAt(a, c.effectivePeriod);
  const aux = { deptId: now.deptId, projectId: now.projectId };
  const groups = new Map<string | null, DraftLine[]>();
  const push = (pid: string | null, ...ls: DraftLine[]) => groups.set(pid, [...(groups.get(pid) ?? []), ...ls]);

  if (c.projectChanged) {
    const old = { deptId: c.fromDeptId, projectId: c.fromProjectId };
    const cost = costAt(a, before), accum = accumTo(a, before), impair = impairmentTo(a, before);
    const net = Math.round((cost - accum - impair) * 100) / 100;
    if (cost) {
      // 内部往来按项目核算:公司级一方用对方项目
      const iuOld = { projectId: old.projectId ?? now.projectId }, iuNew = { projectId: now.projectId ?? old.projectId };
      push(old.projectId,
        ctx.dr(`${s} 调出`, ctx.account('accumDep'), accum, baseCur, old),
        ...(impair ? [ctx.dr(`${s} 调出`, ctx.account('assetImpairment'), impair, baseCur, old)] : []),
        ...(net ? [ctx.dr(`${s} 调出`, ctx.account('interUnit'), net, baseCur, iuOld)] : []),
        ctx.cr(`${s} 调出`, ctx.account('fixedAsset'), cost, baseCur, old));
      push(now.projectId,
        ctx.dr(`${s} 调入`, ctx.account('fixedAsset'), cost, baseCur, aux),
        ctx.cr(`${s} 调入`, ctx.account('accumDep'), accum, baseCur, aux),
        ...(impair ? [ctx.cr(`${s} 调入`, ctx.account('assetImpairment'), impair, baseCur, aux)] : []),
        ...(net ? [ctx.cr(`${s} 调入`, ctx.account('interUnit'), net, baseCur, iuNew)] : []));
    }
  }
  if (c.addCost.gt(0)) {
    const cur = { currency: c.currency, rate: c.rate };
    const credit = c.fundingSource === 'payable'
      ? ctx.cr(`${s} 追加`, ctx.account('otherPayable'), c.addCost, cur, { partnerId: c.partnerId, projectId: now.projectId })
      : ctx.cr(`${s} 追加`, await ctx.bank(c.currency), c.addCost, cur, { projectId: now.projectId });
    push(now.projectId, ctx.dr(`${s} 追加`, ctx.account('fixedAsset'), c.addCost, cur, aux), credit);
  }
  if (c.impairment.gt(0)) {
    push(now.projectId,
      ctx.dr(`${s} 减值`, ctx.account('impairmentLoss'), c.impairment, baseCur, aux),
      ctx.cr(`${s} 减值`, ctx.account('assetImpairment'), c.impairment, baseCur, aux));
  }
  const reduce = Number(c.reduceCostBase ?? 0);
  if (reduce > 0) {
    const off = derecognized(cents(costAt(a, before)), cents(accumTo(a, before)), cents(impairmentTo(a, before)), cents(reduce));
    const net = Math.round((reduce * 100 - off.accum - off.impair)) / 100;
    push(now.projectId,
      ctx.dr(`${s} 部分处置`, ctx.account('accumDep'), off.accum / 100, baseCur, aux),
      ...(off.impair ? [ctx.dr(`${s} 部分处置`, ctx.account('assetImpairment'), off.impair / 100, baseCur, aux)] : []),
      ...(net ? [ctx.dr(`${s} 部分处置`, ctx.account('assetDisposal'), net, baseCur, aux)] : []),
      ctx.cr(`${s} 部分处置`, ctx.account('fixedAsset'), reduce, baseCur, aux));
  }
  if (Number(c.impairmentReversal ?? 0) > 0) {
    push(now.projectId,
      ctx.dr(`${s} 减值转回`, ctx.account('assetImpairment'), c.impairmentReversal, baseCur, aux),
      ctx.cr(`${s} 减值转回`, ctx.account('impairmentLoss'), c.impairmentReversal, baseCur, aux));
  }
  if (!groups.size) return null;
  return {
    date: c.docDate,
    summary: s, sourceNo: c.docNo, attachments: 0,
    groups: [...groups].map(([projectId, lines]) => ({ projectId, lines })),
  };
}
