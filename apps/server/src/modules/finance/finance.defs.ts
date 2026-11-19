// ============================================================
// 财务协同单据(通用单据引擎配置)
//   借款单:员工备用金 / 出差借款;报销时核销
//   差旅报销单:与通用报销单分开,明细为行程(交通 / 住宿 / 补助 = 天数 × 标准 / 其他),可核销借款
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { DocDef, SectionMeta } from '../docengine/doc-def';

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

// ---------------- 借款单 ----------------

export const loanBill: DocDef = {
  code: 'loan_bill', nameZh: '借款单', nameEn: 'Loan Request', prefix: 'JK', perm: 'finance:loan',
  model: 'loanBill', sections: SECTIONS, amountFromHeader: true,
  fields: [
    { key: 'purpose', labelZh: '借款事由', labelEn: 'Purpose', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'basic' },
    { key: 'repayDate', labelZh: '预计还款/报销日', labelEn: 'Expected Settlement', type: 'date', section: 'biz', list: true },
    { key: 'offsetAmount', labelZh: '已核销', labelEn: 'Settled', type: 'money', readonly: true, section: 'biz', list: true },
  ],
  headerSchema: z.object({ purpose: z.string().trim().min(1).max(200), projectId: optId, repayDate: optDate }),
  title: (d) => String(d.purpose),
  progress: (d) => [{ labelZh: '核销进度', labelEn: 'Settled', done: num(d.offsetAmount), total: num(d.totalAmount) }],
  app: { category: 'finance', icon: 'WalletOutlined', color: '#ff7a45', sort: 3 },
  launchGroup: FIN_GROUP,
};

// ---------------- 差旅报销单 ----------------

const VEHICLES = [
  { value: 'plane', labelZh: '飞机', labelEn: 'Flight' },
  { value: 'train', labelZh: '火车', labelEn: 'Train' },
  { value: 'car', labelZh: '汽车', labelEn: 'Car' },
  { value: 'ship', labelZh: '轮船', labelEn: 'Ship' },
  { value: 'other', labelZh: '其他', labelEn: 'Other' },
];

export const travelClaim: DocDef = {
  code: 'travel_claim', nameZh: '差旅费报销单', nameEn: 'Travel Expense Claim', prefix: 'CL', perm: 'finance:travel',
  model: 'travelClaim', lineModel: 'travelClaimLine', sections: SECTIONS,
  fields: [
    { key: 'tripReason', labelZh: '出差事由', labelEn: 'Trip Purpose', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'basic', list: true },
    {
      key: 'tripType', labelZh: '出差类型', labelEn: 'Trip Type', type: 'select', section: 'basic',
      options: [{ value: 'domestic', labelZh: '境内', labelEn: 'Domestic' }, { value: 'overseas', labelZh: '境外', labelEn: 'Overseas' }],
    },
    { key: 'attachments', labelZh: '附件张数', labelEn: 'Receipts', type: 'number', section: 'biz', precision: 0 },
    { key: 'loanId', labelZh: '核销借款单', labelEn: 'Offset Loan', type: 'ref', ref: 'doc:loan_bill', section: 'biz' },
    { key: 'loanOffset', labelZh: '核销借款金额', labelEn: 'Loan Offset', type: 'money', section: 'biz' },
    { key: 'payAmount', labelZh: '实付金额', labelEn: 'Payable', type: 'money', readonly: true, section: 'biz', list: true },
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
    tripReason: z.string().trim().min(1).max(200), projectId: optId, tripType: optStr(20),
    attachments: z.coerce.number().int().min(0).max(999).default(0),
    loanId: optId, loanOffset: money,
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
  // 实付 = 报销合计 − 核销借款
  computeHeader: async (_db, h, total) => ({ payAmount: total.sub(D(h.loanOffset)) }),
  title: (d) => String(d.tripReason),
  validate: async (db, d) => {
    for (const l of d.lines ?? []) {
      if ((l.arriveDate as Date) < (l.departDate as Date)) throw new BizException('finance.dateOrder', 400, { row: l.seq });
    }
    if (D(d.loanOffset).gt(D(d.totalAmount))) throw new BizException('finance.offsetOverClaim');
    if (D(d.loanOffset).gt(0)) {
      if (!d.loanId) throw new BizException('finance.loanRequired');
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

export const FINANCE_DEFS = [loanBill, travelClaim];
