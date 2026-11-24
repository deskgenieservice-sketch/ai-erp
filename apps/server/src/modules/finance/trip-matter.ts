// ============================================================
// 「一件事」(一次出差):原申请 + 0..N 张补充申请(延期、追加预算、事后补报)
//   - 补充申请始终指向原申请(选了补充申请时自动换成它的原申请),不会出现「补充的补充」
//   - 这件事的预算 = 原申请 + 已批复补充申请的金额(补报、后批的都算,只要报销提交 / 审批时已批复)
//   - 一事一报:一件事只能有一张有效(审批中 / 已审批)差旅报销;报销审批通过即「闭合」,之后不能再补充申请
//   - 境内 = 出差申请(BusinessTrip),境外 = 因公出国(境)审批(OverseasTrip),规则相同
// 出差 / 出国申请的补充校验、差旅报销的校验与下推、前端预算显示都用这里,规则只写一次
// ============================================================
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';
import { lockRow } from '../../core/row-lock';

export type TripKind = 'domestic' | 'overseas';
type Db = Prisma.TransactionClient;

/** 占用一件事的报销状态(草稿、驳回、撤回不占用) */
const ACTIVE_CLAIM = ['approving', 'approved'];
const tripSelect = { id: true, docNo: true, status: true, ownerId: true, currency: true, totalAmount: true, baseAmount: true, isSupplement: true, parentTripId: true, docDate: true } as const;

const trips = (db: Db, kind: TripKind) => (kind === 'overseas' ? db.overseasTrip : db.businessTrip) as unknown as Prisma.BusinessTripDelegate;
export const tripModel = (kind: TripKind) => (kind === 'overseas' ? 'overseasTrip' : 'businessTrip');
export const tripKey = (kind: TripKind) => (kind === 'overseas' ? 'overseasTripId' : 'businessTripId');

/** 原申请 id:补充申请 → 其原申请;原申请 → 自己;不存在 → null */
export async function rootTripId(db: Db, kind: TripKind, id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const t = await trips(db, kind).findUnique({ where: { id }, select: { isSupplement: true, parentTripId: true } });
  if (!t) return null;
  return t.isSupplement && t.parentTripId ? t.parentTripId : id;
}

/** 汇总一件事:原申请、补充申请、已批预算、待批补充数、占用的报销 */
export async function tripMatter(db: Db, kind: TripKind, rootId: string) {
  const root = await trips(db, kind).findUnique({ where: { id: rootId }, select: tripSelect });
  const supplements = await trips(db, kind).findMany({ where: { parentTripId: rootId, isSupplement: true }, select: tripSelect, orderBy: { docDate: 'asc' } });
  const approved = [root, ...supplements].filter((t): t is NonNullable<typeof t> => !!t && t.status === 'approved');
  const budgetBase = approved.reduce((s, t) => s.add(t.baseAmount), new Prisma.Decimal(0));
  // 币种一致时按原币比较(更直观);不一致按本位币
  const currency = approved.length && approved.every((t) => t.currency === approved[0].currency) ? approved[0].currency : null;
  const budget = currency ? approved.reduce((s, t) => s.add(t.totalAmount), new Prisma.Decimal(0)) : null;
  const claims = await db.travelClaim.findMany({
    where: { [tripKey(kind)]: rootId, tripType: kind, status: { in: ACTIVE_CLAIM } },
    select: { id: true, docNo: true, status: true, totalAmount: true, baseAmount: true, currency: true },
  });
  return {
    root, supplements, approved, budgetBase, currency, budget,
    pending: supplements.filter((t) => t.status === 'approving').length,
    claims,
    /** 报销已审批通过:出差闭合 */
    closed: claims.some((c) => c.status === 'approved'),
  };
}

const fmt = (v: Prisma.Decimal | number) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 预算构成的人话,如「原申请 CC01 3,000.00 + 补充 CC05 2,000.00」 */
export function budgetDetail(m: Awaited<ReturnType<typeof tripMatter>>) {
  const amt = (t: { totalAmount: Prisma.Decimal; baseAmount: Prisma.Decimal; currency: string }) => (m.currency ? `${fmt(t.totalAmount)}` : `${fmt(t.baseAmount)}(本位币)`);
  return m.approved.map((t) => `${t.isSupplement ? '补充' : '原申请'} ${t.docNo} ${amt(t)}`).join(' + ');
}

/**
 * 出差 / 出国申请保存时规整补充申请:不是补充 → 清掉原申请;是补充 → 指向原申请(选了补充申请时换成它的原申请)
 */
export async function normalizeSupplement(db: Db, kind: TripKind, h: Record<string, unknown>) {
  if (!h.isSupplement) return { isSupplement: false, parentTripId: null };
  return { isSupplement: true, parentTripId: await rootTripId(db, kind, h.parentTripId as string | null) };
}

/** 补充申请提交 / 审批时校验:原申请须为本人已批复的原申请,且这件事未闭合(报销已审批通过的不能再补充) */
export async function checkSupplement(db: Db, kind: TripKind, d: Record<string, unknown>) {
  if (!d.isSupplement) return;
  const rootId = d.parentTripId ? String(d.parentTripId) : null;
  if (!rootId) throw new BizException('oa.parentTripRequired');
  if (rootId === d.id) throw new BizException('oa.parentTripInvalid');
  const m = await tripMatter(db, kind, rootId);
  if (!m.root || m.root.isSupplement || m.root.status !== 'approved') throw new BizException('oa.parentTripInvalid');
  if (m.root.ownerId !== d.ownerId) throw new BizException('oa.parentTripNotOwner');
  if (m.closed) throw new BizException('oa.tripClosed', 400, { trip: m.root.docNo, claim: m.claims.find((c) => c.status === 'approved')?.docNo ?? '' });
}

/**
 * 差旅报销的出差依据(提交与审批通过时都校验):
 *   关联原申请(本人、已批复)→ 一事一报(无其他有效报销)→ 报销合计不超过这件事已批预算合计
 */
export async function checkClaimTrip(db: Db, d: Record<string, unknown>) {
  const kind: TripKind = d.tripType === 'overseas' ? 'overseas' : 'domestic';
  const rootId = await rootTripId(db, kind, d[tripKey(kind)] as string | null);
  if (!rootId) throw new BizException(kind === 'overseas' ? 'finance.overseasTripRequired' : 'finance.businessTripRequired');
  // 锁原申请:同一件事的两张报销同时提交时排队判断
  await lockRow(db, tripModel(kind), rootId);
  const m = await tripMatter(db, kind, rootId);
  if (!m.root || m.root.status !== 'approved') throw new BizException('finance.tripNotApproved');
  if (m.root.ownerId !== d.ownerId) throw new BizException('finance.tripNotOwner');
  const other = m.claims.find((c) => c.id !== d.id);
  if (other) throw new BizException('finance.tripClaimed', 400, { trip: m.root.docNo, claim: other.docNo });
  const total = new Prisma.Decimal(String(d.totalAmount ?? 0));
  const base = new Prisma.Decimal(String(d.baseAmount ?? 0));
  const over = m.currency && m.currency === d.currency ? total.gt(m.budget!) : base.gt(m.budgetBase);
  if (over) {
    throw new BizException('finance.overTripBudget', 400, {
      trip: m.root.docNo,
      budget: m.currency && m.currency === d.currency ? `${m.currency} ${fmt(m.budget!)}` : `${fmt(m.budgetBase)}(本位币)`,
      claim: m.currency && m.currency === d.currency ? `${m.currency} ${fmt(total)}` : `${fmt(base)}(本位币)`,
      detail: budgetDetail(m),
      pending: m.pending ? `;另有 ${m.pending} 张补充申请待批,批复后才计入` : '',
    });
  }
}
