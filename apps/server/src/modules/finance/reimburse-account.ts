// ============================================================
// 报销 / 支付所选费用科目的辅助核算:科目要求挂项目(如合同履约成本各明细)而单据没挂项目时,提交就拦下,
// 不等到财务审核凭证时才报「辅助核算不全」。通用报销、差旅报销(费用摊销)、业务支付申请共用
// ============================================================
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';

export async function assertAccountProject(db: Prisma.TransactionClient, code: string | null | undefined, projectId: string | null | undefined, row?: number) {
  if (!code || projectId) return;
  const a = await db.account.findUnique({ where: { code }, select: { auxProject: true, nameZh: true } });
  if (a?.auxProject) throw new BizException('finance.accountNeedsProject', 400, { row: row ? `第 ${row} 行` : '', code, name: a.nameZh });
}
