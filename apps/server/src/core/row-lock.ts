// 行锁:在事务内对某张表的一行加 SELECT … FOR UPDATE,用于「剩余额度校验 + 回写累计」这类先读后写,
// 防止两张单据同时审批都读到同一个剩余量而超额(如两张收款单同时核销同一张计量单)
import type { Prisma } from '@prisma/client';

/** model 为 Prisma 模型名(如 purchaseOrderLine / fundBill),只接受字母,表名按 Prisma 默认规则首字母大写 */
export async function lockRow(db: Prisma.TransactionClient, model: string, id: string) {
  if (!/^[a-zA-Z]+$/.test(model)) throw new Error(`invalid model ${model}`);
  const table = model[0].toUpperCase() + model.slice(1);
  await db.$queryRawUnsafe(`SELECT id FROM "${table}" WHERE id = $1 FOR UPDATE`, id);
}
