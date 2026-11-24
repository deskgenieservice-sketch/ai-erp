// ============================================================
// 销售佣金取数:销售合同挂代理商 + 佣金率 + 计佣基数
//   计佣基数:按回款 = 合同已收款(原币);按合同额 = 合同价税合计
//   应计佣金 = 基数 × 佣金率%;本次可结 = 应计 − 此前已结算(佣金结算单审批后回写合同 commissionSettled)
// ============================================================
import { Prisma } from '@prisma/client';

type Db = Prisma.TransactionClient;
export interface CommissionContract {
  id: string; docNo: string; status: string; agentId: string | null; currency: string; projectId: string | null; contractCode: string | null;
  commissionRate: Prisma.Decimal; commissionBasis: string; commissionSettled: Prisma.Decimal; totalAmount: Prisma.Decimal; receivedAmount: Prisma.Decimal;
}

export interface CommissionFigures { basisAmount: Prisma.Decimal; commissionRate: Prisma.Decimal; commissionDue: Prisma.Decimal; settledBefore: Prisma.Decimal; left: Prisma.Decimal }

export const COMMISSION_SELECT = {
  id: true, docNo: true, status: true, agentId: true, currency: true, projectId: true, contractCode: true,
  commissionRate: true, commissionBasis: true, commissionSettled: true, totalAmount: true, receivedAmount: true,
} as const;

/** 合同的计佣数字;left 可能为负(已多结),调用方按 0 处理 */
export function commissionFigures(sc: CommissionContract): CommissionFigures {
  const basisAmount = sc.commissionBasis === 'contract' ? sc.totalAmount : sc.receivedAmount;
  const commissionDue = basisAmount.mul(sc.commissionRate).div(100).toDecimalPlaces(2);
  return { basisAmount, commissionRate: sc.commissionRate, commissionDue, settledBefore: sc.commissionSettled, left: commissionDue.sub(sc.commissionSettled) };
}

/** 该代理商所有已审批、本次可结 > 0 的销售合同(币种与本单一致) */
export async function settleableContracts(db: Db, agentId: string, currency: string): Promise<CommissionContract[]> {
  const rows = await db.salesContract.findMany({
    where: { agentId, status: 'approved', currency, commissionRate: { gt: 0 } },
    orderBy: [{ docDate: 'asc' }, { docNo: 'asc' }], select: COMMISSION_SELECT, take: 500,
  });
  return rows.filter((r) => commissionFigures(r).left.gt(0));
}
