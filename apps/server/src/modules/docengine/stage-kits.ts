// ============================================================
// 常用办理阶段与附件分类(各业务单据按需组合)
//   合同类:签订(签订日期 + 签署版)        付款类:出纳付款(实付日期、付款账户、流水号,水单)
//   签认类:业主签认 / 分包方签认 / 业主批复  物流类:签收 / 质检验收
//   行政类:出具委托书 / 行前办理 / 回国销差 / 销假 / 发放 / 开标结果
// store = 'doc' 的阶段写入单据表的列(记账、台账要用);store = 'event' 的只记在里程碑上
// ============================================================
import { z } from 'zod';
import type { AttachmentType, StageDef } from './doc-def';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const opts = (pairs: [string, string, string][]) => pairs.map(([value, labelZh, labelEn]) => ({ value, labelZh, labelEn }));

export const att = (key: string, labelZh: string, labelEn: string, extra: Partial<AttachmentType> = {}): AttachmentType => ({ key, labelZh, labelEn, ...extra });

// ---------------- 合同 ----------------

export const SIGN_STAGE: StageDef = {
  key: 'sign', nameZh: '签订', nameEn: 'Sign', kind: 'handle', event: 'signed', attachments: ['signed'],
  fields: [{ key: 'signedDate', labelZh: '签订日期', labelEn: 'Signed Date', type: 'date', required: true }],
  schema: z.object({ signedDate: isoDate }),
};

/** 合同附件:正文(requireBody 时提交前必传)、签署版(签订阶段上传)、相关资料、译文 */
export const contractAttachments = (requireBody: boolean): AttachmentType[] => [
  att('body', '合同正文', 'Contract Text', { requiredOnSubmit: requireBody }),
  att('signed', '签署版', 'Signed Copy', { stage: 'sign' }),
  att('related', '相关资料', 'Supporting Documents'),
  att('translation', '合同译文', 'Translation'),
  att('template', '合同范本', 'Contract Template'),
];

// ---------------- 付款 ----------------

export const PAY_STAGE: StageDef = {
  key: 'pay', nameZh: '出纳付款', nameEn: 'Cashier Payment', kind: 'handle', event: 'paid',
  fields: [
    { key: 'paidDate', labelZh: '实付日期', labelEn: 'Paid Date', type: 'date', required: true },
    { key: 'bankAccountId', labelZh: '付款账户', labelEn: 'Paying Account', type: 'ref', ref: 'bankAccount', required: true },
    { key: 'bankRef', labelZh: '银行流水号', labelEn: 'Bank Reference', type: 'text' },
  ],
  schema: z.object({ paidDate: isoDate, bankAccountId: z.string().min(1).max(40), bankRef: optStr(60) }),
};
export const PAY_ATTACHMENTS: AttachmentType[] = [att('bank_slip', '银行水单', 'Bank Slip', { stage: 'pay' })];

/** 收款单的到账确认(与付款共用字段,里程碑为 received_fund) */
export const RECEIVE_FUND_STAGE: StageDef = {
  ...PAY_STAGE, key: 'receive_fund', nameZh: '出纳确认到账', nameEn: 'Confirm Receipt', event: 'paid',
  fields: [
    { key: 'paidDate', labelZh: '到账日期', labelEn: 'Received Date', type: 'date', required: true },
    { key: 'bankAccountId', labelZh: '收款账户', labelEn: 'Receiving Account', type: 'ref', ref: 'bankAccount', required: true },
    { key: 'bankRef', labelZh: '银行流水号', labelEn: 'Bank Reference', type: 'text' },
  ],
};

// ---------------- 签认 / 批复 ----------------

export const OWNER_CONFIRM_STAGE: StageDef = {
  key: 'owner_confirm', nameZh: '业主签认', nameEn: 'Owner Certification', kind: 'handle', event: 'confirmed', attachments: ['owner_confirmation'], amountField: 'confirmedAmount',
  fields: [
    { key: 'confirmedAmount', labelZh: '签认金额', labelEn: 'Certified Amount', type: 'money', required: true },
    { key: 'confirmedDate', labelZh: '签认日期', labelEn: 'Certified Date', type: 'date', required: true },
  ],
  schema: z.object({ confirmedAmount: z.coerce.number().min(0).max(1e13), confirmedDate: isoDate }),
};

export const SUB_CONFIRM_STAGE: StageDef = {
  key: 'sub_confirm', nameZh: '分包方签认', nameEn: 'Subcontractor Confirmation', kind: 'handle', event: 'confirmed', store: 'event', attachments: ['sub_confirmation'],
  fields: [{ key: 'confirmDate', labelZh: '签认日期', labelEn: 'Confirmed Date', type: 'date', required: true }],
  schema: z.object({ confirmDate: isoDate }),
};

export const OWNER_REPLY_STAGE: StageDef = {
  key: 'owner_reply', nameZh: '业主批复', nameEn: 'Owner Approval', kind: 'handle', event: 'replied', store: 'event', attachments: ['approval'], amountField: undefined,
  fields: [
    { key: 'replyNo', labelZh: '批复文号', labelEn: 'Approval No.', type: 'text', required: true },
    { key: 'approvedAmount', labelZh: '批复金额', labelEn: 'Approved Amount', type: 'money', required: true },
    { key: 'replyDate', labelZh: '批复日期', labelEn: 'Approval Date', type: 'date', required: true },
  ],
  schema: z.object({ replyNo: z.string().trim().min(1).max(60), approvedAmount: z.coerce.number().min(0).max(1e13), replyDate: isoDate }),
};

// ---------------- 物流 ----------------

export const POD_STAGE: StageDef = {
  key: 'pod', nameZh: '客户签收', nameEn: 'Proof of Delivery', kind: 'handle', event: 'received', store: 'event', attachments: ['pod'],
  fields: [{ key: 'receivedDate', labelZh: '签收日期', labelEn: 'Received Date', type: 'date', required: true }, { key: 'receiver', labelZh: '签收人', labelEn: 'Received By', type: 'text' }],
  schema: z.object({ receivedDate: isoDate, receiver: optStr(60) }),
};

const INSPECT_RESULT = opts([['pass', '合格', 'Passed'], ['partial', '部分合格', 'Partially Passed'], ['fail', '不合格', 'Failed']]);
export const INSPECT_STAGE: StageDef = {
  key: 'inspect', nameZh: '质检验收', nameEn: 'Inspection', kind: 'handle', event: 'inspected', store: 'event',
  fields: [
    { key: 'inspectResult', labelZh: '验收结论', labelEn: 'Result', type: 'select', options: INSPECT_RESULT, required: true },
    { key: 'inspectDate', labelZh: '验收日期', labelEn: 'Inspection Date', type: 'date', required: true },
    { key: 'inspectNote', labelZh: '问题说明', labelEn: 'Notes', type: 'textarea' },
  ],
  schema: z.object({ inspectResult: z.enum(['pass', 'partial', 'fail']), inspectDate: isoDate, inspectNote: optStr(1000) }),
};

// ---------------- 行政 ----------------

export const POA_ISSUE_STAGE: StageDef = {
  key: 'poa_issue', nameZh: '出具委托书', nameEn: 'Issue POA', kind: 'handle', event: 'poa_issued', store: 'event', attachments: ['sealed'],
  fields: [
    { key: 'poaNo', labelZh: '委托书编号', labelEn: 'POA No.', type: 'text', required: true },
    { key: 'validUntil', labelZh: '有效期至', labelEn: 'Valid Until', type: 'date', required: true },
  ],
  schema: z.object({ poaNo: z.string().trim().min(1).max(60), validUntil: isoDate }),
};

export const TRIP_READY_STAGE: StageDef = {
  key: 'trip_ready', nameZh: '行前办理', nameEn: 'Pre-trip Arrangements', kind: 'handle', event: 'trip_ready', store: 'event', attachments: ['travel_docs'],
  fields: [{ key: 'visaNo', labelZh: '签证号', labelEn: 'Visa No.', type: 'text' }, { key: 'flightNo', labelZh: '航班', labelEn: 'Flight', type: 'text' }],
  schema: z.object({ visaNo: optStr(60), flightNo: optStr(60) }),
};

export const TRIP_BACK_STAGE: StageDef = {
  key: 'trip_back', nameZh: '回国销差', nameEn: 'Trip Closure', kind: 'handle', event: 'trip_closed', store: 'event',
  fields: [{ key: 'actualReturnDate', labelZh: '实际返回日期', labelEn: 'Actual Return Date', type: 'date', required: true }],
  schema: z.object({ actualReturnDate: isoDate }),
};

/** 境内出差返回销差(与回国销差同一事件 trip_closed,名称不同) */
export const BTRIP_BACK_STAGE: StageDef = { ...TRIP_BACK_STAGE, nameZh: '返回销差', nameEn: 'Trip Closure' };

export const LEAVE_BACK_STAGE: StageDef = {
  key: 'leave_back', nameZh: '销假', nameEn: 'Return from Leave', kind: 'handle', event: 'resumed', store: 'event',
  fields: [{ key: 'actualReturnDate', labelZh: '实际返岗日期', labelEn: 'Actual Return Date', type: 'date', required: true }],
  schema: z.object({ actualReturnDate: isoDate }),
};

export const ISSUE_STAGE: StageDef = {
  key: 'issue', nameZh: '发放', nameEn: 'Issue', kind: 'handle', event: 'issued', store: 'event',
  fields: [{ key: 'issuedDate', labelZh: '发放日期', labelEn: 'Issued Date', type: 'date', required: true }, { key: 'issueNote', labelZh: '发放说明', labelEn: 'Notes', type: 'textarea' }],
  schema: z.object({ issuedDate: isoDate, issueNote: optStr(1000) }),
};

const BID_RESULT = opts([['won', '中标', 'Won'], ['lost', '未中标', 'Lost'], ['cancelled', '流标 / 取消', 'Cancelled']]);
export const BID_RESULT_STAGE: StageDef = {
  key: 'bid_result', nameZh: '开标结果', nameEn: 'Bid Result', kind: 'handle', event: 'bid_result', store: 'event', attachments: ['result'],
  fields: [
    { key: 'bidResult', labelZh: '结果', labelEn: 'Result', type: 'select', options: BID_RESULT, required: true },
    { key: 'openDate', labelZh: '开标日期', labelEn: 'Opening Date', type: 'date', required: true },
  ],
  schema: z.object({ bidResult: z.enum(['won', 'lost', 'cancelled']), openDate: isoDate }),
};

export const ATT = {
  ownerConfirmation: att('owner_confirmation', '业主签认件', 'Owner Certificate', { stage: 'owner_confirm' }),
  subConfirmation: att('sub_confirmation', '分包方签认件', 'Subcontractor Confirmation', { stage: 'sub_confirm' }),
  pod: att('pod', '签收单', 'Proof of Delivery', { stage: 'pod' }),
  inspection: att('inspection', '验收记录', 'Inspection Record', { stage: 'inspect' }),
  travelDocs: att('travel_docs', '签证 / 机票', 'Visa / Tickets', { stage: 'trip_ready' }),
  invitation: att('invitation', '邀请函', 'Invitation Letter'),
  quotation: att('quotation', '报价 / 发票', 'Quotation / Invoice'),
  bidFile: att('bid_file', '投标文件', 'Bid Documents'),
  pi: att('pi', 'PI / 形式发票', 'Proforma Invoice'),
  shipping: att('shipping', '提单 / 装箱单 / 商业发票', 'B/L, Packing List, CI'),
  customs: att('customs', '报关 / Form M / SONCAP', 'Customs / Form M / SONCAP'),
};
