// ============================================================
// 物资批次追溯:入库单(已审批)的每一行是一个批次;领料 / 发货出库时分配到批次(默认先进先出,领料可在草稿时手工指定)
// 只做数量追溯——出库成本仍按移动加权平均(stock-cost.ts),凭证口径不变
//   批次剩余 = 入库量 − Σ(分配量 − 退回量)(不含草稿的手工指定)
//   退料:按原领料行的分配,从最近的批次开始退回
//   启用前已有的出库:首次使用时按先进先出补一条「历史出库」分配(seedHistory),使批次剩余与账面结存一致
// ============================================================
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';
import { lockStock } from './stock-cost';

type Db = Prisma.TransactionClient;
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));

export interface BatchRow {
  receiptLineId: string; receiptId: string; receiptNo: string; receiptDate: Date; itemId: string; warehouseId: string;
  qty: Prisma.Decimal; used: Prisma.Decimal; remaining: Prisma.Decimal; supplierId: string | null; materialPlanId: string | null; projectId: string | null;
}

/** 某仓库某物料的批次(按入库日期、单号先进先出排序),含已用与剩余 */
export async function batchesOf(db: Db, warehouseId: string, itemId: string, excludeDocId?: string): Promise<BatchRow[]> {
  await seedHistory(db, warehouseId, itemId, excludeDocId);
  const lines = await db.goodsReceiptLine.findMany({
    where: { itemId, doc: { warehouseId, status: 'approved' } },
    select: { id: true, qty: true, doc: { select: { id: true, docNo: true, docDate: true, supplierId: true, materialPlanId: true, projectId: true } } },
    orderBy: [{ doc: { docDate: 'asc' } }, { doc: { docNo: 'asc' } }, { seq: 'asc' }],
  });
  if (!lines.length) return [];
  const used = await db.stockBatchAlloc.groupBy({
    by: ['receiptLineId'], where: { receiptLineId: { in: lines.map((l) => l.id) }, planned: false }, _sum: { qty: true, returnedQty: true },
  });
  const usedOf = new Map(used.map((u) => [u.receiptLineId, D(u._sum.qty).sub(D(u._sum.returnedQty))]));
  return lines.map((l) => {
    const u = usedOf.get(l.id) ?? D(0);
    return {
      receiptLineId: l.id, receiptId: l.doc.id, receiptNo: l.doc.docNo, receiptDate: l.doc.docDate, itemId, warehouseId,
      qty: l.qty, used: u, remaining: Prisma.Decimal.max(D(0), l.qty.sub(u)),
      supplierId: l.doc.supplierId, materialPlanId: l.doc.materialPlanId, projectId: l.doc.projectId,
    };
  });
}

/**
 * 启用批次追溯前已发生的出库(没有分配记录):按先进先出补一条「历史出库」分配,只补一次。
 * 历史出库量 = 入库单入库总量 − 账面结存(结存含期初等非入库单来源时按 0 处理,不会多扣)
 */
async function seedHistory(db: Db, warehouseId: string, itemId: string, excludeDocId?: string) {
  // 与出入库同一把锁:并发查询 / 审批不会重复补记
  await lockStock(db, [{ itemId, warehouseId }]);
  const exists = await db.stockBatchAlloc.findFirst({ where: { warehouseId, itemId }, select: { id: true } });
  if (exists) return;
  const lines = await db.goodsReceiptLine.findMany({
    where: { itemId, doc: { warehouseId, status: 'approved' } },
    select: { id: true, qty: true, doc: { select: { id: true, docNo: true } } },
    orderBy: [{ doc: { docDate: 'asc' } }, { doc: { docNo: 'asc' } }, { seq: 'asc' }],
  });
  if (!lines.length) return;
  const received = lines.reduce((s, l) => s.add(l.qty), D(0));
  const bal = await db.stockMove.aggregate({ where: { warehouseId, itemId, ...(excludeDocId ? { docId: { not: excludeDocId } } : {}) }, _sum: { qty: true } });
  let gone = Prisma.Decimal.max(D(0), received.sub(Prisma.Decimal.max(D(0), D(bal._sum.qty))));
  for (const l of lines) {
    if (gone.lte(0)) break;
    const q = Prisma.Decimal.min(gone, l.qty);
    await db.stockBatchAlloc.create({
      data: {
        receiptLineId: l.id, receiptId: l.doc.id, receiptNo: l.doc.docNo, itemId, warehouseId,
        outDocType: 'history', outDocId: '-', outDocNo: '启用前出库', outLineId: '-', qty: q,
      },
    });
    gone = gone.sub(q);
  }
}

export interface AllocInput { warehouseId: string; itemId: string; qty: Prisma.Decimal; outDocType: string; outDocId: string; outDocNo: string; outLineId: string }

/**
 * 出库分配批次:领料行有手工指定(planned)且仍够用时按指定,否则先进先出;
 * 批次不够(有期初等非入库单来源的库存)时,不足部分不记批次(账面库存已由 checkStock 校验)
 */
export async function allocate(db: Db, a: AllocInput) {
  const batches = await batchesOf(db, a.warehouseId, a.itemId, a.outDocId);
  const planned = await db.stockBatchAlloc.findMany({ where: { outLineId: a.outLineId, planned: true } });
  await db.stockBatchAlloc.deleteMany({ where: { outLineId: a.outLineId, planned: true } });
  let left = a.qty;
  const take = async (b: BatchRow, q: Prisma.Decimal) => {
    await db.stockBatchAlloc.create({
      data: {
        receiptLineId: b.receiptLineId, receiptId: b.receiptId, receiptNo: b.receiptNo, itemId: a.itemId, warehouseId: a.warehouseId,
        outDocType: a.outDocType, outDocId: a.outDocId, outDocNo: a.outDocNo, outLineId: a.outLineId, qty: q,
      },
    });
    b.remaining = b.remaining.sub(q);
    left = left.sub(q);
  };
  const plannedSum = planned.reduce((s, p) => s.add(p.qty), D(0));
  // 手工指定的批次仍够用才按指定;期间被其他单据领走而不足时,整行改按先进先出(不让审批失败)
  const plannedOk = planned.length > 0 && plannedSum.equals(a.qty)
    && planned.every((p) => { const b = batches.find((x) => x.receiptLineId === p.receiptLineId); return !!b && b.remaining.gte(p.qty); });
  if (plannedOk) {
    for (const p of planned) await take(batches.find((x) => x.receiptLineId === p.receiptLineId)!, p.qty);
    return;
  }
  for (const b of batches) {
    if (left.lte(0)) break;
    if (b.remaining.lte(0)) continue;
    await take(b, Prisma.Decimal.min(left, b.remaining));
  }
}

/** 退料:退回到原领料行的批次,从最近入库的批次开始 */
export async function returnToBatches(db: Db, outLineId: string, qty: Prisma.Decimal) {
  const allocs = await db.stockBatchAlloc.findMany({ where: { outLineId, planned: false }, orderBy: [{ receiptNo: 'desc' }] });
  let left = qty;
  for (const x of allocs) {
    if (left.lte(0)) break;
    const can = x.qty.sub(x.returnedQty);
    if (can.lte(0)) continue;
    const q = Prisma.Decimal.min(can, left);
    await db.stockBatchAlloc.update({ where: { id: x.id }, data: { returnedQty: { increment: q } } });
    left = left.sub(q);
  }
}

/** 领料草稿手工指定批次:校验数量合计 = 领料数量、批次剩余够用 */
export async function setPlanned(db: Db, a: Omit<AllocInput, 'qty'> & { qty: Prisma.Decimal; picks: { receiptLineId: string; qty: number }[] }) {
  await db.stockBatchAlloc.deleteMany({ where: { outLineId: a.outLineId, planned: true } });
  const picks = a.picks.filter((p) => p.qty > 0);
  if (!picks.length) return;
  const sum = picks.reduce((s, p) => s.add(D(p.qty)), D(0));
  if (!sum.equals(a.qty)) throw new BizException('eng.batchSum', 400, { sum: sum.toString(), qty: a.qty.toString() });
  const batches = await batchesOf(db, a.warehouseId, a.itemId);
  // 同一张单据其他行已指定的同批次数量也要扣掉(两行同物料不能都指定满同一批次)
  const sibling = await db.stockBatchAlloc.groupBy({
    by: ['receiptLineId'], where: { outDocId: a.outDocId, outLineId: { not: a.outLineId }, planned: true, itemId: a.itemId, warehouseId: a.warehouseId }, _sum: { qty: true },
  });
  for (const x of sibling) {
    const b = batches.find((y) => y.receiptLineId === x.receiptLineId);
    if (b) b.remaining = b.remaining.sub(D(x._sum.qty));
  }
  for (const p of picks) {
    const b = batches.find((x) => x.receiptLineId === p.receiptLineId);
    if (!b || b.remaining.lt(D(p.qty))) throw new BizException('eng.batchShort', 400, { batch: b?.receiptNo ?? p.receiptLineId });
    await db.stockBatchAlloc.create({
      data: {
        receiptLineId: b.receiptLineId, receiptId: b.receiptId, receiptNo: b.receiptNo, itemId: a.itemId, warehouseId: a.warehouseId,
        outDocType: a.outDocType, outDocId: a.outDocId, outDocNo: a.outDocNo, outLineId: a.outLineId, qty: D(p.qty), planned: true,
      },
    });
  }
}

/**
 * 出库并优先从指定入库行的批次扣(采购退货:退哪一批就扣哪一批);该批次不够时,不足部分按先进先出扣其他批次。
 * 批次不够(有期初等非入库单来源的库存)时,不足部分不记批次(账面库存由调用方校验)
 */
export async function allocateFromReceiptLine(db: Db, a: AllocInput, receiptLineId: string) {
  const batches = await batchesOf(db, a.warehouseId, a.itemId, a.outDocId);
  const ordered = [...batches.filter((b) => b.receiptLineId === receiptLineId), ...batches.filter((b) => b.receiptLineId !== receiptLineId)];
  let left = a.qty;
  for (const b of ordered) {
    if (left.lte(0)) break;
    if (b.remaining.lte(0)) continue;
    const q = Prisma.Decimal.min(left, b.remaining);
    await db.stockBatchAlloc.create({
      data: {
        receiptLineId: b.receiptLineId, receiptId: b.receiptId, receiptNo: b.receiptNo, itemId: a.itemId, warehouseId: a.warehouseId,
        outDocType: a.outDocType, outDocId: a.outDocId, outDocNo: a.outDocNo, outLineId: a.outLineId, qty: q,
      },
    });
    left = left.sub(q);
  }
}
