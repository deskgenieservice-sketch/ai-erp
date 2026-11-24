// ============================================================
// 出口退税申报的取数:发货单 + 物料 → 出库成本、进项税率、退税率、应退税额与进项税额转出
//   出库成本:发货单该物料的库存流水成本(本位币),扣除已退货部分按比例折减
//   进项税率:该物料最近一次已审批入库单行的税率;没有入库记录则取物料默认进项税码的税率
//   应退税额 = 出库成本 × 退税率%;进项税额转出 = 出库成本 × max(进项税率 − 退税率, 0)%
// 同一发货单同一物料只能出现在一张「有效」(审批中 / 已审批)的申报单里
// 本文件不依赖 trade.defs.ts(trade.defs 的发货单下推要引用这里)
// ============================================================
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';

type Db = Prisma.TransactionClient;
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const LIVE = ['approved', 'approving'];

export type RefundKey = { deliveryId: string; itemId: string };

export interface RefundRow extends RefundKey {
  deliveryNo: string;
  customsDeclNo: string;
  shipQty: Prisma.Decimal;
  costBase: Prisma.Decimal;
  vatRate: Prisma.Decimal;
  refundRate: Prisma.Decimal;
  refundAmount: Prisma.Decimal;
  transferOut: Prisma.Decimal;
}

const keyOf = (deliveryId: string, itemId: string) => `${deliveryId}|${itemId}`;

/** 已被有效申报单占用的「发货单 + 物料」(excludeDocId 排除某张申报单自己),值为占用它的申报单号 */
export async function occupiedRefundKeys(db: Db, deliveryIds: string[], excludeDocId?: string): Promise<Map<string, string>> {
  if (!deliveryIds.length) return new Map();
  const rows = await db.exportRefundLine.findMany({
    where: { deliveryId: { in: deliveryIds }, doc: { status: { in: LIVE }, ...(excludeDocId ? { id: { not: excludeDocId } } : {}) } },
    select: { deliveryId: true, itemId: true, doc: { select: { docNo: true } } },
  });
  return new Map(rows.map((r) => [keyOf(r.deliveryId, r.itemId), r.doc.docNo]));
}

/** 某个发货单可申报的物料行(已审批、有报关单号、未被有效申报单占用);发货单没有报关单号时抛错 */
export async function refundLinesOfDelivery(db: Db, deliveryId: string): Promise<RefundKey[]> {
  const dn = await db.deliveryNote.findUnique({ where: { id: deliveryId }, select: { id: true, status: true, customsDeclNo: true, lines: { select: { itemId: true } } } });
  if (!dn) throw new BizException('common.notFound', 404);
  if (!dn.customsDeclNo?.trim()) throw new BizException('trade.tsNoCustoms');
  const occupied = await occupiedRefundKeys(db, [dn.id]);
  const items = [...new Set(dn.lines.map((l) => l.itemId))];
  return items.filter((itemId) => !occupied.has(keyOf(dn.id, itemId))).map((itemId) => ({ deliveryId: dn.id, itemId }));
}

/** 申报所属期(YYYY-MM)内已审批、有报关单号、尚未申报的全部发货单行 */
export async function pullRefundLines(db: Db, period: string): Promise<RefundKey[]> {
  if (!/^\d{4}-\d{2}$/.test(period)) return [];
  const from = new Date(`${period}-01T00:00:00.000Z`);
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  const dns = await db.deliveryNote.findMany({
    where: { status: 'approved', customsDeclNo: { not: null }, docDate: { gte: from, lt: to } },
    orderBy: [{ docDate: 'asc' }, { docNo: 'asc' }], select: { id: true, customsDeclNo: true, lines: { orderBy: { seq: 'asc' }, select: { itemId: true } } }, take: 500,
  });
  const live = dns.filter((d) => d.customsDeclNo?.trim());
  const occupied = await occupiedRefundKeys(db, live.map((d) => d.id));
  // 退税率为 0 的物料(非退税商品或还没维护)不带出,免得提交时被校验拦下;需要申报的先去物料里维护退税率
  const itemIds = [...new Set(live.flatMap((d) => d.lines.map((l) => l.itemId)))];
  const refundable = new Set((await db.item.findMany({ where: { id: { in: itemIds }, refundRate: { gt: 0 } }, select: { id: true } })).map((i) => i.id));
  const out: RefundKey[] = [];
  for (const dn of live) {
    for (const itemId of new Set(dn.lines.map((l) => l.itemId))) {
      if (refundable.has(itemId) && !occupied.has(keyOf(dn.id, itemId))) out.push({ deliveryId: dn.id, itemId });
    }
  }
  return out;
}

/** 物料最近一次已审批入库单行的进项税率;没有入库记录取物料默认进项税码的税率;都没有 0 */
export async function vatRateOf(db: Db, itemId: string): Promise<Prisma.Decimal> {
  const last = await db.goodsReceiptLine.findFirst({
    where: { itemId, doc: { status: 'approved' } },
    orderBy: [{ doc: { docDate: 'desc' } }, { doc: { docNo: 'desc' } }], select: { taxRate: true },
  });
  if (last) return last.taxRate;
  const item = await db.item.findUnique({ where: { id: itemId }, select: { purchaseTaxCode: true } });
  const tc = item?.purchaseTaxCode ? await db.taxCode.findUnique({ where: { code: item.purchaseTaxCode }, select: { rate: true } }) : null;
  return tc?.rate ?? D(0);
}

/** 算一行:发货单 + 物料不存在或没有可申报数量时抛 trade.tsSource */
export async function computeRefundRow(db: Db, key: RefundKey): Promise<RefundRow> {
  const dn = await db.deliveryNote.findUnique({ where: { id: key.deliveryId }, select: { id: true, docNo: true, customsDeclNo: true, lines: { where: { itemId: key.itemId } } } });
  if (!dn || !dn.lines.length) throw new BizException('trade.tsSource');
  const shipQty = dn.lines.reduce((s, l) => s.add(l.qty).sub(l.returnedQty), D(0));
  if (!shipQty.gt(0)) throw new BizException('trade.tsSource');
  const item = await db.item.findUnique({ where: { id: key.itemId }, select: { refundRate: true } });
  const moves = await db.stockMove.findMany({ where: { docType: 'delivery_note', docId: dn.id, itemId: key.itemId }, select: { qty: true, amount: true } });
  const outQty = moves.reduce((s, m) => s.add(m.qty.neg()), D(0));
  const outCost = moves.reduce((s, m) => s.add(m.amount.neg()), D(0));
  // 已退货的部分不再申报:按未退数量占出库数量的比例折减成本
  const costBase = outQty.gt(0) ? outCost.mul(shipQty).div(outQty).toDecimalPlaces(2) : D(0);
  const vatRate = await vatRateOf(db, key.itemId);
  const refundRate = item?.refundRate ?? D(0);
  const refundAmount = costBase.mul(refundRate).div(100).toDecimalPlaces(2);
  const diff = vatRate.sub(refundRate);
  const transferOut = diff.gt(0) ? costBase.mul(diff).div(100).toDecimalPlaces(2) : D(0);
  return { ...key, deliveryNo: dn.docNo, customsDeclNo: dn.customsDeclNo ?? '', shipQty, costBase, vatRate, refundRate, refundAmount, transferOut };
}
