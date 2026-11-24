// ============================================================
// 客户信用额度控制
//   在途应收(本位币)= 已审批发货单合计 − 已审批销售退货合计 − 已审批收款单合计
//   发货单提交 / 审批时:额度已设置(> 0)且 在途 + 本单 > 额度 → 拒绝
//   ponytail: 在途只算已审批单据,审批中的发货单不占额度,并发提交靠审批时再校验一次兜底;
//             收款单不区分是否关联合同(预收款也冲减),按客户汇总,够用;要按账龄 / 信用期控制时再扩展
// ============================================================
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';
import type { DocRecord } from '../docengine/doc-def';

type Db = Prisma.TransactionClient;
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));

/** 客户在途应收(本位币,两位小数);excludeDnId 用于排除本张发货单自己 */
export async function customerArBase(db: Db, customerId: string, excludeDnId?: string) {
  const [dns, returns, receipts] = await Promise.all([
    db.deliveryNote.findMany({ where: { customerId, status: 'approved', ...(excludeDnId ? { id: { not: excludeDnId } } : {}) }, select: { totalAmount: true, rate: true } }),
    db.salesReturn.findMany({ where: { customerId, status: 'approved' }, select: { totalAmount: true, rate: true } }),
    db.fundBill.findMany({ where: { docType: 'receipt', partnerId: customerId, status: 'approved' }, select: { totalAmount: true, rate: true } }),
  ]);
  const sum = (rows: { totalAmount: Prisma.Decimal; rate: Prisma.Decimal }[]) => rows.reduce((s, r) => s.add(r.totalAmount.mul(r.rate)), D(0));
  return sum(dns).sub(sum(returns)).sub(sum(receipts)).toDecimalPlaces(2);
}

/** 发货单校验信用额度:额度为空视为不控制(0 = 不允许赊销) */
export async function assertCredit(db: Db, dn: DocRecord) {
  const partner = await db.partner.findUnique({ where: { id: String(dn.customerId) }, select: { creditLimit: true } });
  const limit = partner?.creditLimit ?? null;
  if (limit === null) return;
  const used = await customerArBase(db, String(dn.customerId), dn.id);
  const need = D(dn.totalAmount).mul(D(dn.rate)).toDecimalPlaces(2);
  if (used.add(need).gt(limit)) {
    throw new BizException('trade.creditLimit', 400, { limit: limit.toFixed(2), used: used.toFixed(2), need: need.toFixed(2) });
  }
}
