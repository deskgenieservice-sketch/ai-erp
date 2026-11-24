// ============================================================
// 财务协同单据(通用单据引擎配置)
//   借款单:员工备用金 / 出差借款;报销时核销
//   差旅报销单:与通用报销单分开,明细为行程(交通 / 住宿 / 补助 = 天数 × 标准 / 其他),可核销借款
//   业务支付申请:无合同的费用 / 预付 / 税费支付
//   保证金付款单:投标、履约、质量保证金;退回时下推收款单,回写已退回
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, SectionMeta } from '../docengine/doc-def';
import { ATT, BID_RESULT_STAGE, contractAttachments, INSPECT_STAGE, ISSUE_STAGE, LEAVE_BACK_STAGE, OWNER_CONFIRM_STAGE, OWNER_REPLY_STAGE, PAY_ATTACHMENTS, PAY_STAGE, POA_ISSUE_STAGE, POD_STAGE, RECEIVE_FUND_STAGE, SIGN_STAGE, SUB_CONFIRM_STAGE, TRIP_BACK_STAGE, TRIP_READY_STAGE } from '../docengine/stage-kits';
import { payeeCardFields, payeeCardHeader } from '../docengine/payee-card';
import { assetChangePush } from './asset-change.defs';
import { DEFAULT_ACCOUNT_KEYS } from './posting';
import { checkClaimTrip, rootTripId } from './trip-matter';
import { assertAccountProject } from './reimburse-account';

/** 费用摊销:报销金额按项目 / 核算科目归集;合计须等于报销合计(只有一行时自动等于) */
const ALLOC_SECTION = { key: 'alloc', titleZh: '费用摊销', titleEn: 'Cost Allocation', afterLines: true };
interface AllocRow { projectId: string | null; accountCode: string | null; amount: number; remark: string | null }
const allocSchema = z.array(z.object({
  projectId: z.string().max(40).nullish().transform((v) => v || null),
  accountCode: z.string().trim().max(40).nullish().transform((v) => v || null),
  amount: z.coerce.number().min(0).max(1e12).default(0),
  remark: z.string().trim().max(200).nullish().transform((v) => v || null),
})).max(50).default([]);

/** 摊销校验:至少一行;每行科目为可报销末级科目、金额 > 0;合计 = 报销合计 */
async function checkAllocations(db: Prisma.TransactionClient, d: DocRecord) {
  const rows = (Array.isArray(d.allocations) ? d.allocations : []) as AllocRow[];
  if (!rows.length) throw new BizException('finance.allocRequired');
  let sum = new Prisma.Decimal(0);
  for (const [i, r] of rows.entries()) {
    await checkExpenseAccount(db, r.accountCode, 'finance.travelSubject');
    await assertAccountProject(db, r.accountCode, r.projectId, i + 1);
    if (!(Number(r.amount) > 0)) throw new BizException('finance.allocAmount', 400, { row: i + 1 });
    if (r.projectId && !(await db.project.findUnique({ where: { id: r.projectId }, select: { id: true } }))) throw new BizException('finance.allocProject', 400, { row: i + 1 });
    sum = sum.add(new Prisma.Decimal(r.amount).toDecimalPlaces(2));
  }
  if (!sum.eq(new Prisma.Decimal(String(d.totalAmount ?? 0)))) throw new BizException('finance.allocMismatch', 400, { alloc: sum.toFixed(2), total: new Prisma.Decimal(String(d.totalAmount ?? 0)).toFixed(2) });
}

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const num = (v: unknown) => Number(v ?? 0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const money = z.coerce.number().min(0).max(1e10).default(0);

const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '业务信息', titleEn: 'Business Information' },
];
const FIN_GROUP = { code: 'finance', nameZh: '财务部', nameEn: 'Finance', color: '#13c2c2' };

/** 付款账户校验:账户启用且币种与单据一致(未选账户时按币种取默认账户,不校验) */
async function checkPayBank(db: Prisma.TransactionClient, d: DocRecord) {
  if (!d.bankAccountId) return;
  const bank = await db.bankAccount.findUnique({ where: { id: String(d.bankAccountId) } });
  if (!bank || !bank.isActive) throw new BizException('common.notFound', 404);
  if (bank.currency !== d.currency) throw new BizException('finance.bankCurrency', 400, { bank: bank.currency, doc: String(d.currency) });
}

/** 费用科目校验:末级、允许报销、启用(与通用报销单的科目范围一致) */
async function checkExpenseAccount(db: Prisma.TransactionClient, code: unknown, errKey: string) {
  const a = code ? await db.account.findUnique({ where: { code: String(code) } }) : null;
  if (!a || !a.reimbursable || !a.isLeaf || !a.isActive) throw new BizException(errKey);
}

/** 财务设置「科目设置」里的差旅费科目(差旅报销单的默认费用科目) */
export async function travelAccountOf(db: Prisma.TransactionClient): Promise<string> {
  const row = await db.setting.findUnique({ where: { key: 'finance' } });
  const accounts = ((row?.value ?? {}) as { accounts?: Record<string, string> }).accounts ?? {};
  return accounts.travel ?? DEFAULT_ACCOUNT_KEYS.travel.code;
}

// ---------------- 借款单 ----------------

export const loanBill: DocDef = {
  code: 'loan_bill', nameZh: '借款单', nameEn: 'Loan Request', prefix: 'JK', perm: 'finance:loan',
  model: 'loanBill', sections: SECTIONS, amountFromHeader: true,
  fields: [
    { key: 'purpose', labelZh: '借款事由', labelEn: 'Purpose', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'basic' },
    { key: 'repayDate', labelZh: '预计还款/报销日', labelEn: 'Expected Settlement', type: 'date', section: 'biz', list: true },
    { key: 'offsetAmount', labelZh: '已核销', labelEn: 'Settled', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'bankAccountId', labelZh: '付款账户(财务填写)', labelEn: 'Paying Account', type: 'ref', ref: 'bankAccount', section: 'biz', span: 12 },
    ...payeeCardFields(),
  ],
  headerSchema: z.object({ purpose: z.string().trim().min(1).max(200), projectId: optId, repayDate: optDate, bankAccountId: optId, payeeCardId: optId }),
  computeHeader: async (db, h) => payeeCardHeader(db, h),
  title: (d) => String(d.purpose),
  validate: async (db, d) => checkPayBank(db, d),
  progress: (d) => [{ labelZh: '核销进度', labelEn: 'Settled', done: num(d.offsetAmount), total: num(d.totalAmount) }],
  stages: [PAY_STAGE], attachmentTypes: PAY_ATTACHMENTS, postOn: 'paid',
  app: { category: 'finance', icon: 'WalletOutlined', color: '#ff7a45', sort: 3 },
  launchGroup: FIN_GROUP,
};

// ---------------- 差旅报销单 ----------------

/** 交通工具(差旅报销明细;出差申请共用,下推时值原样带过去) */
export const VEHICLES = [
  { value: 'plane', labelZh: '飞机', labelEn: 'Flight' },
  { value: 'train', labelZh: '火车', labelEn: 'Train' },
  { value: 'car', labelZh: '汽车', labelEn: 'Car' },
  { value: 'ship', labelZh: '轮船', labelEn: 'Ship' },
  { value: 'other', labelZh: '其他', labelEn: 'Other' },
];

export const travelClaim: DocDef = {
  code: 'travel_claim', nameZh: '差旅费报销单', nameEn: 'Travel Expense Claim', prefix: 'CL', perm: 'finance:travel',
  model: 'travelClaim', lineModel: 'travelClaimLine', sections: [...SECTIONS, ALLOC_SECTION],
  fields: [
    { key: 'tripReason', labelZh: '出差事由', labelEn: 'Trip Purpose', type: 'text', required: true, section: 'basic', span: 12, list: true },
    // 项目 / 费用科目改在「费用摊销」逐行填,表头取第一行(列表、项目树沿用)
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'basic', list: true, hidden: true },
    { key: 'accountCode', labelZh: '费用科目', labelEn: 'Expense Account', type: 'ref', ref: 'expenseAccount', section: 'basic', hidden: true },
    {
      key: 'tripType', labelZh: '出差类型', labelEn: 'Trip Type', type: 'select', section: 'basic', required: true,
      options: [{ value: 'domestic', labelZh: '境内', labelEn: 'Domestic' }, { value: 'overseas', labelZh: '境外', labelEn: 'Overseas' }],
    },
    // 出差依据(费用摊销区块):境内关联出差申请、境外关联因公出国(境)审批,只选原申请(补充申请自动归入);规则见 trip-matter.ts
    {
      key: 'businessTripId', labelZh: '关联出差申请', labelEn: 'Business Trip', type: 'ref', ref: 'doc:business_trip', section: 'alloc', span: 12,
      refFilter: { ownerId: '@ownerId', isSupplement: 'false' }, showWhen: { field: 'tripType', equals: 'domestic' }, requiredWhenShown: true,
    },
    {
      key: 'overseasTripId', labelZh: '关联出国(境)审批', labelEn: 'Overseas Trip', type: 'ref', ref: 'doc:overseas_trip', section: 'alloc', span: 12,
      refFilter: { ownerId: '@ownerId', isSupplement: 'false' }, showWhen: { field: 'tripType', equals: 'overseas' }, requiredWhenShown: true,
    },
    { key: 'allocations', labelZh: '费用摊销', labelEn: 'Cost Allocation', type: 'json', section: 'alloc', span: 24 },
    { key: 'attachments', labelZh: '附件张数', labelEn: 'Receipts', type: 'number', section: 'biz', precision: 0 },
    { key: 'loanId', labelZh: '核销借款单', labelEn: 'Offset Loan', type: 'ref', ref: 'doc:loan_bill', section: 'biz' },
    { key: 'loanOffset', labelZh: '核销借款金额', labelEn: 'Loan Offset', type: 'money', section: 'biz' },
    { key: 'payAmount', labelZh: '实付金额', labelEn: 'Payable', type: 'money', readonly: true, section: 'biz', list: true },
    ...payeeCardFields(),
  ],
  lineColumns: [
    { key: 'travelerId', labelZh: '出差人', labelEn: 'Traveler', type: 'ref', ref: 'user', required: true, width: 110 },
    { key: 'departDate', labelZh: '出发日期', labelEn: 'Depart', type: 'date', required: true, width: 130 },
    { key: 'arriveDate', labelZh: '返回日期', labelEn: 'Return', type: 'date', required: true, width: 130 },
    { key: 'fromPlace', labelZh: '出发地', labelEn: 'From', type: 'text', required: true, width: 110 },
    { key: 'toPlace', labelZh: '目的地', labelEn: 'To', type: 'text', required: true, width: 110 },
    { key: 'vehicle', labelZh: '交通工具', labelEn: 'Transport', type: 'select', options: VEHICLES, width: 100 },
    { key: 'transportFee', labelZh: '交通费', labelEn: 'Transport Fee', type: 'number', width: 110, precision: 2 },
    { key: 'hotelFee', labelZh: '住宿费', labelEn: 'Hotel', type: 'number', width: 110, precision: 2 },
    { key: 'allowanceDays', labelZh: '补助天数', labelEn: 'Allowance Days', type: 'number', width: 90, precision: 1 },
    { key: 'allowanceRate', labelZh: '补助标准/天', labelEn: 'Daily Rate', type: 'number', width: 100, precision: 2 },
    { key: 'allowance', labelZh: '补助', labelEn: 'Allowance', type: 'money', readonly: true, width: 100 },
    { key: 'otherFee', labelZh: '其他', labelEn: 'Other', type: 'number', width: 90, precision: 2 },
    { key: 'amount', labelZh: '本行合计', labelEn: 'Line Total', type: 'money', readonly: true, width: 120 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({
    tripReason: z.string().trim().min(1).max(200), projectId: optId, accountCode: optStr(40),
    tripType: z.enum(['domestic', 'overseas']).default('domestic'), businessTripId: optId, overseasTripId: optId, allocations: allocSchema,
    attachments: z.coerce.number().int().min(0).max(999).default(0),
    loanId: optId, loanOffset: money, payeeCardId: optId,
  }),
  lineSchema: z.object({
    travelerId: z.string().min(1).max(40),
    departDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), arriveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    fromPlace: z.string().trim().min(1).max(60), toPlace: z.string().trim().min(1).max(60), vehicle: optStr(20),
    transportFee: money, hotelFee: money, allowanceDays: z.coerce.number().min(0).max(366).default(0), allowanceRate: money, otherFee: money,
    remark: optStr(200),
  }),
  // 行合计 = 交通 + 住宿 + 补助(天数 × 标准)+ 其他;引擎按 qty(1) × price(合计) 计算金额
  computeLine: (l) => {
    const allowance = D(l.allowanceDays).mul(D(l.allowanceRate)).toDecimalPlaces(2);
    const total = D(l.transportFee).add(D(l.hotelFee)).add(allowance).add(D(l.otherFee));
    return {
      departDate: new Date(String(l.departDate)), arriveDate: new Date(String(l.arriveDate)),
      allowance, qty: 1, price: total,
    };
  },
  // 实付 = 报销合计 − 核销借款;摊销只有一行时金额 = 报销合计;表头项目 / 科目取摊销第一行;关联出差一律指向原申请
  computeHeader: async (db, h, total) => {
    const raw = (h.allocations ?? []) as AllocRow[];
    const allocations = raw.length === 1 ? [{ ...raw[0], amount: Number(total) }] : raw;
    const overseas = h.tripType === 'overseas';
    return {
      payAmount: total.sub(D(h.loanOffset)), ...(await payeeCardHeader(db, h)),
      allocations, projectId: allocations[0]?.projectId ?? null, accountCode: allocations[0]?.accountCode ?? null,
      ...(overseas
        ? { overseasTripId: await rootTripId(db, 'overseas', h.overseasTripId as string | null) }
        : { businessTripId: await rootTripId(db, 'domestic', h.businessTripId as string | null) }),
    };
  },
  loadDefaults: async (db) => ({ tripType: 'domestic', allocations: [{ projectId: null, accountCode: await travelAccountOf(db), amount: 0, remark: null }] }),
  title: (d) => String(d.tripReason),
  validate: async (db, d) => {
    await checkAllocations(db, d);
    await checkClaimTrip(db, d);
    for (const l of d.lines ?? []) {
      if ((l.arriveDate as Date) < (l.departDate as Date)) throw new BizException('finance.dateOrder', 400, { row: l.seq });
    }
    if (D(d.loanOffset).gt(D(d.totalAmount))) throw new BizException('finance.offsetOverClaim');
    if (D(d.loanOffset).gt(0)) {
      if (!d.loanId) throw new BizException('finance.loanRequired');
      await lockRow(db, 'loanBill', String(d.loanId));
      const loan = await db.loanBill.findUnique({ where: { id: String(d.loanId) } });
      if (!loan || loan.status !== 'approved' || loan.ownerId !== d.ownerId) throw new BizException('finance.loanInvalid');
      if (loan.currency !== d.currency) throw new BizException('trade.currencyMismatch', 400, { currency: loan.currency });
      const left = loan.totalAmount.sub(loan.offsetAmount);
      if (D(d.loanOffset).gt(left)) throw new BizException('trade.overAmount', 400, { left: left.toString() });
    }
  },
  onApproved: async (db, d) => {
    if (d.loanId && D(d.loanOffset).gt(0)) {
      await db.loanBill.update({ where: { id: String(d.loanId) }, data: { offsetAmount: { increment: D(d.loanOffset) } } });
    }
  },
  app: { category: 'finance', icon: 'CarOutlined', color: '#faad14', sort: 2 },
  launchGroup: FIN_GROUP,
};

// ---------------- 业务支付申请 ----------------

const PAY_TYPES = [
  { value: 'expense', labelZh: '费用支出', labelEn: 'Expense' },
  { value: 'prepay', labelZh: '预付款', labelEn: 'Prepayment' },
  { value: 'tax', labelZh: '税费', labelEn: 'Taxes' },
];

export const paymentRequest: DocDef = {
  code: 'payment_request', nameZh: '业务支付申请', nameEn: 'Payment Request', prefix: 'ZF', perm: 'finance:payreq',
  model: 'paymentRequest', sections: SECTIONS, amountFromHeader: true,
  fields: [
    { key: 'payType', labelZh: '支付类型', labelEn: 'Payment Type', type: 'select', options: PAY_TYPES, required: true, section: 'basic', list: true },
    { key: 'payeeId', labelZh: '收款单位', labelEn: 'Payee', type: 'ref', ref: 'partner', required: true, section: 'basic', list: true },
    { key: 'accountCode', labelZh: '费用科目', labelEn: 'Expense Account', type: 'ref', ref: 'expenseAccount', section: 'basic' },
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'biz' },
    { key: 'bankAccount', labelZh: '收款账户', labelEn: 'Bank Account', type: 'text', section: 'biz', span: 12 },
    { key: 'bankAccountId', labelZh: '付款账户(财务填写)', labelEn: 'Paying Account', type: 'ref', ref: 'bankAccount', section: 'biz', span: 12 },
    { key: 'purpose', labelZh: '支付事由', labelEn: 'Purpose', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    payType: z.enum(['expense', 'prepay', 'tax']), payeeId: z.string().min(1).max(40), accountCode: optStr(40), projectId: optId,
    bankAccount: optStr(100), bankAccountId: optId, purpose: z.string().trim().min(1).max(1000),
  }),
  title: (d) => `支付 ${PAY_TYPES.find((t) => t.value === d.payType)?.labelZh ?? ''} ${String(d.purpose).slice(0, 30)}`,
  validate: async (db, d) => {
    await checkPayBank(db, d);
    if (d.payType === 'expense') {
      await checkExpenseAccount(db, d.accountCode, 'finance.payreqSubject');
      await assertAccountProject(db, d.accountCode as string | null, d.projectId as string | null);
    }
  },
  conditionFields: [{ key: 'baseAmount', nameZh: '本位币金额', nameEn: 'Base amount' }, { key: 'payType', nameZh: '支付类型', nameEn: 'Payment type' }],
  stages: [PAY_STAGE], attachmentTypes: [...PAY_ATTACHMENTS, ATT.quotation], postOn: 'paid',
  app: { category: 'finance', icon: 'PayCircleOutlined', color: '#1677ff', sort: 4 },
  launchGroup: FIN_GROUP,
};

// ---------------- 保证金付款单 ----------------

const DEPOSIT_TYPES = [
  { value: 'bid', labelZh: '投标保证金', labelEn: 'Bid Bond' },
  { value: 'performance', labelZh: '履约保证金', labelEn: 'Performance Bond' },
  { value: 'quality', labelZh: '质量保证金', labelEn: 'Quality Bond' },
  { value: 'other', labelZh: '其他保证金', labelEn: 'Other Deposit' },
];

export const depositPayment: DocDef = {
  code: 'deposit_payment', nameZh: '保证金付款单', nameEn: 'Deposit Payment', prefix: 'BZ', perm: 'finance:deposit',
  model: 'depositPayment', sections: SECTIONS, amountFromHeader: true,
  fields: [
    { key: 'depositType', labelZh: '保证金类型', labelEn: 'Deposit Type', type: 'select', options: DEPOSIT_TYPES, required: true, section: 'basic', list: true },
    { key: 'payeeId', labelZh: '收款单位', labelEn: 'Payee', type: 'ref', ref: 'partner', required: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'basic' },
    { key: 'bidId', labelZh: '关联投标', labelEn: 'Bid', type: 'ref', ref: 'doc:bid', readonly: true, section: 'basic' },
    { key: 'refundDue', labelZh: '预计退回日期', labelEn: 'Expected Refund', type: 'date', section: 'biz', list: true },
    { key: 'refundedAmount', labelZh: '已退回', labelEn: 'Refunded', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'bankAccountId', labelZh: '付款账户(财务填写)', labelEn: 'Paying Account', type: 'ref', ref: 'bankAccount', section: 'biz', span: 12 },
    { key: 'purpose', labelZh: '付款事由', labelEn: 'Purpose', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    depositType: z.enum(['bid', 'performance', 'quality', 'other']), payeeId: z.string().min(1).max(40), projectId: optId, bidId: optId,
    refundDue: optDate, bankAccountId: optId, purpose: z.string().trim().min(1).max(1000),
  }),
  title: (d) => `${DEPOSIT_TYPES.find((t) => t.value === d.depositType)?.labelZh ?? '保证金'} ${String(d.purpose).slice(0, 30)}`,
  validate: async (db, d) => checkPayBank(db, d),
  progress: (d) => [{ labelZh: '退回进度', labelEn: 'Refunded', done: num(d.refundedAmount), total: num(d.totalAmount) }],
  pushTo: [{
    target: 'receipt', labelZh: '保证金退回(收款)', labelEn: 'Record Refund (Receipt)',
    map: (d) => ({
      header: { partnerId: d.payeeId, sourceType: 'deposit_payment', sourceId: d.id, totalAmount: num(d.totalAmount) - num(d.refundedAmount), currency: d.currency },
      lines: [],
    }),
  }],
  conditionFields: [{ key: 'baseAmount', nameZh: '本位币金额', nameEn: 'Base amount' }, { key: 'depositType', nameZh: '保证金类型', nameEn: 'Deposit type' }],
  stages: [PAY_STAGE], attachmentTypes: PAY_ATTACHMENTS, postOn: 'paid',
  app: { category: 'finance', icon: 'SafetyCertificateOutlined', color: '#faad14', sort: 5 },
  launchGroup: FIN_GROUP,
};

// ---------------- 固定资产卡片 ----------------

const ASSET_CATEGORIES = [
  { value: 'building', labelZh: '房屋及建筑物', labelEn: 'Buildings' },
  { value: 'machinery', labelZh: '机器设备', labelEn: 'Machinery' },
  { value: 'vehicle', labelZh: '运输设备', labelEn: 'Vehicles' },
  { value: 'electronic', labelZh: '电子设备', labelEn: 'Electronics' },
  { value: 'office', labelZh: '办公家具', labelEn: 'Office furniture' },
  { value: 'other', labelZh: '其他', labelEn: 'Other' },
];
const FUNDING = [
  { value: 'bank', labelZh: '银行付款', labelEn: 'Paid by bank' },
  { value: 'payable', labelZh: '应付(其他应付款)', labelEn: 'On credit (other payables)' },
  { value: 'opening', labelZh: '期初资产(已在期初余额中)', labelEn: 'Opening asset (in opening balances)' },
];

export const fixedAsset: DocDef = {
  code: 'fixed_asset', nameZh: '固定资产卡片', nameEn: 'Fixed Asset', prefix: 'ZC', perm: 'finance:asset',
  model: 'fixedAsset', sections: [...SECTIONS, { key: 'dep', titleZh: '折旧', titleEn: 'Depreciation' }], amountFromHeader: true,
  fields: [
    { key: 'assetName', labelZh: '资产名称', labelEn: 'Asset Name', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'category', labelZh: '资产类别', labelEn: 'Category', type: 'select', options: ASSET_CATEGORIES, required: true, section: 'basic', list: true },
    { key: 'spec', labelZh: '规格型号', labelEn: 'Spec / Model', type: 'text', section: 'basic' },
    { key: 'location', labelZh: '存放地点', labelEn: 'Location', type: 'text', section: 'basic' },
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'basic', list: true },
    { key: 'fundingSource', labelZh: '资金来源', labelEn: 'Funding', type: 'select', options: FUNDING, required: true, section: 'biz' },
    { key: 'partnerId', labelZh: '供应商(应付时必填)', labelEn: 'Supplier (on credit)', type: 'ref', ref: 'partner', section: 'biz' },
    { key: 'usefulLifeMonths', labelZh: '使用月数', labelEn: 'Useful Life (months)', type: 'number', required: true, section: 'dep', list: true, precision: 0 },
    { key: 'salvageRate', labelZh: '净残值率 %', labelEn: 'Salvage Rate %', type: 'number', section: 'dep', precision: 2 },
    { key: 'depStartPeriod', labelZh: '开始计提期间(空 = 入账次月)', labelEn: 'Depreciate From (blank = next month)', type: 'text', section: 'dep' },
    { key: 'expenseAccount', labelZh: '折旧费用科目(空 = 默认)', labelEn: 'Expense Account (blank = default)', type: 'text', section: 'dep' },
    { key: 'openingAccumDep', labelZh: '期初累计折旧', labelEn: 'Opening Accum. Depreciation', type: 'money', section: 'dep' },
    { key: 'openingMonths', labelZh: '期初已提月数', labelEn: 'Months Already Depreciated', type: 'number', section: 'dep', precision: 0 },
    { key: 'disposalDate', labelZh: '处置日期', labelEn: 'Disposal Date', type: 'date', readonly: true, section: 'dep', list: true },
    { key: 'disposalReason', labelZh: '处置说明', labelEn: 'Disposal Note', type: 'text', readonly: true, section: 'dep', span: 12 },
  ],
  headerSchema: z.object({
    assetName: z.string().trim().min(1).max(100), category: z.enum(['building', 'machinery', 'vehicle', 'electronic', 'office', 'other']),
    spec: optStr(100), location: optStr(100), projectId: optId,
    fundingSource: z.enum(['bank', 'payable', 'opening']).default('bank'), partnerId: optId,
    usefulLifeMonths: z.coerce.number().int().min(1).max(1200), salvageRate: z.coerce.number().min(0).max(100).default(5),
    depStartPeriod: z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM').nullish().transform((v) => v || null),
    expenseAccount: z.string().trim().regex(/^[0-9.]{1,40}$/).nullish().transform((v) => v || null),
    openingAccumDep: money, openingMonths: z.coerce.number().int().min(0).max(1200).default(0),
  }),
  title: (d) => String(d.assetName),
  validate: async (db, d) => {
    if (d.fundingSource === 'payable' && !d.partnerId) throw new BizException('finance.assetPartner');
    if (num(d.openingMonths) >= num(d.usefulLifeMonths) && num(d.openingMonths) > 0) throw new BizException('finance.assetMonths');
    if (num(d.openingAccumDep) > num(d.baseAmount) * (1 - num(d.salvageRate) / 100) + 0.005) throw new BizException('finance.assetAccum');
    if (d.expenseAccount) {
      const a = await db.account.findUnique({ where: { code: String(d.expenseAccount) } });
      if (!a || !a.isLeaf || !a.isActive) throw new BizException('finance.accountInvalid', 400, { row: 1, code: String(d.expenseAccount) });
    }
  },
  pushTo: [assetChangePush],
  defaults: () => ({ fundingSource: 'bank', salvageRate: 5, usefulLifeMonths: 60, openingAccumDep: 0, openingMonths: 0 }),
  app: { category: 'finance', icon: 'BuildOutlined', color: '#2f54eb', sort: 6 },
  launchGroup: FIN_GROUP,
};

export const FINANCE_DEFS = [loanBill, travelClaim, paymentRequest, depositPayment, fixedAsset];
