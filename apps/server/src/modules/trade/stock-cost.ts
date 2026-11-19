// ============================================================
// 库存计价:移动加权平均
//   StockMove.amount = 该笔出入库的本位币金额(入库为正、出库为负)。
//   某物料 + 仓库的结存单价 = Σamount / Σqty。出库按当时结存单价计价后单价不变,
//   所以任意时点把全部流水汇总,就是移动加权平均的结果,不需要单独的余额表。
//   出清(出库数量 = 结存数量)时直接取剩余全部金额,避免尾差留在库存里。
//   同一物料 + 仓库的出入库用事务级 advisory lock 串行,防止并发审批读到同一结存。
// ============================================================
import { Prisma } from '@prisma/client';

type Db = Prisma.TransactionClient;
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));

/** 库存台账可配置字段权限的字段(库管员默认看不到金额) */
export const STOCK_FIELD_RESOURCE = {
  code: 'stock', nameZh: '库存台账', nameEn: 'Stock Ledger',
  fields: [
    { key: 'avgCost', nameZh: '结存单价', nameEn: 'Average cost' },
    { key: 'amount', nameZh: '结存金额', nameEn: 'Stock value' },
  ],
};

/**
 * 锁定若干「物料 + 仓库」直到事务结束。
 * 先去重排序再加锁:多张单据同时锁多个物料时顺序一致,不会互相死锁。
 */
export async function lockStock(db: Db, pairs: { itemId: string; warehouseId: string }[]) {
  const keys = [...new Set(pairs.map((p) => `stock:${p.itemId}:${p.warehouseId}`))].sort();
  for (const key of keys) await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/** 结存数量与金额 */
export async function stockBalance(db: Db, itemId: string, warehouseId: string) {
  const agg = await db.stockMove.aggregate({ where: { itemId, warehouseId }, _sum: { qty: true, amount: true } });
  return { qty: agg._sum.qty ?? D(0), amount: agg._sum.amount ?? D(0) };
}

/** 按移动加权平均计算本次出库成本(本位币,正数) */
export async function issueCost(db: Db, itemId: string, warehouseId: string, qty: Prisma.Decimal) {
  const bal = await stockBalance(db, itemId, warehouseId);
  if (bal.qty.lte(0) || bal.amount.lte(0)) return D(0);
  if (qty.gte(bal.qty)) return bal.amount;
  return bal.amount.mul(qty).div(bal.qty).toDecimalPlaces(2);
}

/** 单价 = 金额 / 数量(展示用) */
export function unitCostOf(amount: Prisma.Decimal, qty: Prisma.Decimal) {
  return qty.isZero() ? D(0) : amount.div(qty).abs().toDecimalPlaces(4);
}
