// 单据「收款银行卡」:借款单、差旅报销单等付给员工本人的单据共用
// - 下拉只列单据上那个人(ownerId:借款人 / 报销人)的有效银行卡(前端按 refFilter.userField 过滤)
// - 不选时自动用本人该币种的默认卡;本币种没有默认卡就取任一默认卡
// - 保存时把户名 / 开户行 / 账号抄成快照存在单据上:以后本人改卡、删卡,已提交的单据仍按原卡付款
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';
import type { FieldMeta } from './doc-def';

export const payeeCardFields = (): FieldMeta[] => [
  { key: 'payeeCardId', labelZh: '收款银行卡', labelEn: 'Payee Bank Card', type: 'ref', ref: 'userBankCard', refFilter: { userField: 'ownerId' }, section: 'biz', span: 12 },
  { key: 'payeeName', labelZh: '收款户名', labelEn: 'Account Name', type: 'text', readonly: true, section: 'biz' },
  { key: 'payeeBank', labelZh: '开户银行', labelEn: 'Bank', type: 'text', readonly: true, section: 'biz' },
  { key: 'payeeAccount', labelZh: '收款账号', labelEn: 'Account No.', type: 'text', readonly: true, section: 'biz', span: 12 },
];

/** computeHeader 里调用:校验所选卡属于单据上的人,并返回快照字段 */
export async function payeeCardHeader(db: Prisma.TransactionClient, h: Record<string, unknown>): Promise<Record<string, unknown>> {
  const ownerId = h.ownerId ? String(h.ownerId) : '';
  const id = h.payeeCardId ? String(h.payeeCardId) : '';
  if (id) {
    const card = await db.userBankCard.findUnique({ where: { id } });
    if (!card || card.userId !== ownerId) {
      throw new BizException('validation.failed', 400, undefined, [{ path: 'payeeCardId', message: 'bank card does not belong to this person' }]);
    }
    // 卡已被本人删除(停用):保留单据上原有快照不动,避免已提交单据在后续环节保存时报错
    if (!card.isActive) return { payeeCardId: id };
    return snapshot(card);
  }
  if (!ownerId) return {};
  const defaults = await db.userBankCard.findMany({ where: { userId: ownerId, isActive: true, isDefault: true }, orderBy: { createdAt: 'asc' } });
  const card = defaults.find((c) => c.currency === h.currency) ?? defaults[0];
  return card ? snapshot(card) : { payeeCardId: null, payeeName: null, payeeBank: null, payeeAccount: null };
}

function snapshot(c: { id: string; accountName: string; bankName: string; bankCode: string | null; accountNo: string }) {
  return {
    payeeCardId: c.id,
    payeeName: c.accountName,
    payeeBank: [c.bankName, c.bankCode].filter(Boolean).join(' / '),
    payeeAccount: c.accountNo,
  };
}
