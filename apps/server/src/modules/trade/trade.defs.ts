// ============================================================
// 贸易业务单据定义(通用单据引擎配置)
// 业务链:报价单 → 销售合同 →(采购询价比价)→ 采购订单 → 入库单;销售合同 → 发货单(含报关);合同 → 收款单;订单 → 付款单
// 过账规则(审批通过时、在审批事务内执行,失败整体回滚):
//   入库单:库存 +,采购订单行已入库 +
//   发货单:校验库存 → 库存 −,销售合同行已发货 +
//   收款单:销售合同已收款 +      付款单:采购订单已付款 +
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, FieldMeta, SectionMeta } from '../docengine/doc-def';
import { withContractNature } from '../docengine/contract-kit';
import { allocate } from './stock-batches';
import { assertCredit } from './credit';
import { refundLinesOfDelivery } from './export-refund';

/** 采购订单追溯材料需用计划:订单 ← 采购申请(或 ← 询价 ← 采购申请),采购申请的来源需用计划 */
async function planOfOrder(db: Prisma.TransactionClient, orderId: string): Promise<string | null> {
  const up = await db.docLink.findMany({ where: { toType: 'purchase_order', toId: orderId, fromType: { in: ['purchase_requisition', 'purchase_inquiry'] } } });
  const reqIds = up.filter((x) => x.fromType === 'purchase_requisition').map((x) => x.fromId);
  const rq = up.filter((x) => x.fromType === 'purchase_inquiry').map((x) => x.fromId);
  if (rq.length) reqIds.push(...(await db.docLink.findMany({ where: { toType: 'purchase_inquiry', toId: { in: rq }, fromType: 'purchase_requisition' } })).map((x) => x.fromId));
  if (!reqIds.length) return null;
  const req = await db.purchaseRequisition.findFirst({ where: { id: { in: reqIds }, sourceId: { not: null } }, select: { sourceId: true } });
  return req?.sourceId ?? null;
}
import { invoicePush } from '../finance/invoice.defs';
import { assertTaxCodeUsable, dayOf } from '../finance/tax-code';
import { assertProjectActive, assignContractCode, CONTRACT_CODE_FIELD } from '../engineering/contract-code';
import { ATT, BID_RESULT_STAGE, contractAttachments, INSPECT_STAGE, ISSUE_STAGE, LEAVE_BACK_STAGE, OWNER_CONFIRM_STAGE, OWNER_REPLY_STAGE, PAY_ATTACHMENTS, PAY_STAGE, POA_ISSUE_STAGE, POD_STAGE, RECEIVE_FUND_STAGE, SIGN_STAGE, SUB_CONFIRM_STAGE, TRIP_BACK_STAGE, TRIP_READY_STAGE } from '../docengine/stage-kits';
import { issueCost, lockStock, stockBalance, unitCostOf } from './stock-cost';

export const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
export const num = (v: unknown) => Number(v ?? 0);
export const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v || null);
export const optId = z.string().max(40).nullish().transform((v) => v || null);

// ---------------- 公共片段 ----------------

export const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '业务信息', titleEn: 'Business Information' },
];
const SHIP_SECTIONS: SectionMeta[] = [...SECTIONS, { key: 'ship', titleZh: '物流与报关', titleEn: 'Logistics & Customs' }];

/** 物流跟踪用的表头字段(采购订单 / 发货单共用):业务信息,不影响审批;实际开船 / 到港日由物流节点回写 */
const SHIP_TRACK_FIELDS: FieldMeta[] = [
  { key: 'etd', labelZh: '预计开船', labelEn: 'ETD', type: 'date', section: 'ship', list: true },
  { key: 'eta', labelZh: '预计到港', labelEn: 'ETA', type: 'date', section: 'ship', list: true },
  { key: 'atd', labelZh: '实际开船', labelEn: 'ATD', type: 'date', readonly: true, section: 'ship' },
  { key: 'ata', labelZh: '实际到港', labelEn: 'ATA', type: 'date', readonly: true, section: 'ship' },
];

const INCOTERMS = ['EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DDP'].map((v) => ({ value: v, labelZh: v, labelEn: v }));
const COMMISSION_BASIS = [
  { value: 'received', labelZh: '按回款', labelEn: 'By collections' },
  { value: 'contract', labelZh: '按合同额', labelEn: 'By contract value' },
];
const PAY_METHODS = [
  { value: 'TT', labelZh: '电汇 T/T', labelEn: 'T/T' },
  { value: 'LC', labelZh: '信用证 L/C', labelEn: 'L/C' },
  { value: 'DP', labelZh: '付款交单 D/P', labelEn: 'D/P' },
  { value: 'CASH', labelZh: '现金', labelEn: 'Cash' },
];

/** 标准明细:物料 / 数量 / 单价 / 金额(+ 执行量列) */
function itemLines(extra: FieldMeta[] = [], taxSide?: 'sales' | 'purchase'): FieldMeta[] {
  return [
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'qty', labelZh: '数量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 3 },
    { key: 'price', labelZh: '单价', labelEn: 'Unit Price', type: 'number', required: true, width: 120, precision: 4 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 130 },
    ...(taxSide ? taxLineColumns(taxSide) : []),
    ...extra,
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 200 },
  ];
}

const lineSchema = z.object({
  itemId: z.string().min(1).max(40),
  qty: z.coerce.number().positive().max(1e9),
  price: z.coerce.number().min(0).max(1e9).default(0),
  remark: optStr(200),
});
/** 带税单据的明细:多一个税码(留空 = 按物料 / 财务设置默认,见 docengine/doc-tax.ts) */
export const taxLineSchema = lineSchema.extend({ taxCode: optStr(40) });
/** 入库/发货明细:多一个来源行(采购订单行 / 销售合同行),用于执行量回写 */
const sourcedLineSchema = taxLineSchema.extend({ sourceLine: optId });

/** 带税单据表头:单价含税开关 + 只读的不含税金额 / 税额 */
export const TAX_HEADER_FIELDS: FieldMeta[] = [
  { key: 'taxInclusive', labelZh: '单价含税', labelEn: 'Prices Incl. Tax', type: 'boolean', section: 'biz' },
  { key: 'netAmount', labelZh: '不含税金额', labelEn: 'Net Amount', type: 'money', readonly: true, section: 'biz' },
  { key: 'taxAmount', labelZh: '税额', labelEn: 'Tax', type: 'money', readonly: true, section: 'biz', list: true },
];
export const taxHeaderSchema = { taxInclusive: z.coerce.boolean().default(false) };

/** 带税单据的明细税列(插在金额之后):销售选销项税码,采购选进项税码 */
export function taxLineColumns(side: 'sales' | 'purchase'): FieldMeta[] {
  return [
    { key: 'taxCode', labelZh: '税码', labelEn: 'Tax Code', type: 'ref', ref: 'taxCode', refFilter: { kind: side === 'sales' ? 'vat_output' : 'vat_input' }, width: 150 },
    { key: 'taxAmount', labelZh: '税额', labelEn: 'Tax', type: 'money', readonly: true, width: 110 },
  ];
}

/** 剩余数量的明细(下推用) */
function remainingLines(lines: DocRecord['lines'], doneField: string, keepPrice = true) {
  return (lines ?? [])
    .map((l) => ({ itemId: l.itemId, qty: num(l.qty) - num(l[doneField]), price: keepPrice ? num(l.price) : 0, taxCode: l.taxCode ?? null, sourceLine: l.id, remark: l.remark }))
    .filter((l) => l.qty > 0);
}

export async function itemName(db: Prisma.TransactionClient, itemId: unknown) {
  return (await db.item.findUnique({ where: { id: String(itemId) } }))?.nameZh ?? String(itemId);
}

/** 校验来源单据行剩余量(入库对采购订单、发货对销售合同) */
async function checkSourceRemaining(
  db: Prisma.TransactionClient, doc: DocRecord,
  sourceModel: 'purchaseOrderLine' | 'salesContractLine', doneField: 'receivedQty' | 'shippedQty',
) {
  const want = new Map<string, Prisma.Decimal>();
  for (const l of doc.lines ?? []) if (l.sourceLine) want.set(String(l.sourceLine), (want.get(String(l.sourceLine)) ?? D(0)).add(D(l.qty)));
  const parentId = doc.orderId ?? doc.contractId;
  for (const [lineId, qty] of want) {
    await lockRow(db, sourceModel, lineId);
    const src = await (db[sourceModel] as unknown as { findUnique(a: object): Promise<Record<string, unknown> | null> }).findUnique({ where: { id: lineId } });
    // 来源行必须属于本单的来源订单 / 合同
    if (!src || (parentId && src.docId !== parentId)) throw new BizException('doc.badSource');
    const left = D(src.qty).sub(D(src[doneField]));
    if (qty.gt(left)) throw new BizException('trade.overQty', 400, { item: await itemName(db, src.itemId), left: left.toString() });
  }
}

export async function stockOf(db: Prisma.TransactionClient, itemId: string, warehouseId: string) {
  return (await stockBalance(db, itemId, warehouseId)).qty;
}

// ---------------- 销售报价单 ----------------

const QUOTE_RESULTS = [
  { value: 'pending', labelZh: '待客户确认', labelEn: 'Pending' },
  { value: 'won', labelZh: '已成交', labelEn: 'Won' },
];

/** 报价明细:多一列成本单价(报价币种),用于估算毛利 */
const quoteLineSchema = taxLineSchema.extend({ costPrice: z.coerce.number().min(0).max(1e9).default(0) });

export const quotation: DocDef = {
  code: 'quotation', nameZh: '销售报价单', nameEn: 'Sales Quotation', prefix: 'QT', perm: 'trade:qt',
  model: 'quotation', lineModel: 'quotationLine', sections: SECTIONS,
  fields: [
    { key: 'customerId', labelZh: '客户', labelEn: 'Customer', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', list: true },
    { key: 'inquiryRef', labelZh: '客户询价单号', labelEn: 'Inquiry Ref.', type: 'text', section: 'basic', list: true },
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'basic' },
    { key: 'validUntil', labelZh: '报价有效期至', labelEn: 'Valid Until', type: 'date', required: true, section: 'basic', list: true },
    { key: 'incoterm', labelZh: '贸易术语', labelEn: 'Incoterm', type: 'select', options: INCOTERMS, section: 'biz' },
    { key: 'destPort', labelZh: '目的港', labelEn: 'Destination Port', type: 'text', section: 'biz' },
    { key: 'leadTime', labelZh: '交货期', labelEn: 'Lead Time', type: 'text', section: 'biz', span: 12 },
    { key: 'paymentTerm', labelZh: '付款条件', labelEn: 'Payment Terms', type: 'text', section: 'biz', span: 12 },
    { key: 'costAmount', labelZh: '预估成本', labelEn: 'Estimated Cost', type: 'money', readonly: true, section: 'biz' },
    { key: 'marginRate', labelZh: '预估毛利率(%)', labelEn: 'Est. Margin (%)', type: 'number', readonly: true, precision: 2, section: 'biz', list: true },
    ...TAX_HEADER_FIELDS,
    { key: 'quoteResult', labelZh: '报价结果', labelEn: 'Result', type: 'select', options: QUOTE_RESULTS, readonly: true, section: 'biz', list: true },
  ],
  tax: { side: 'sales' },
  lineColumns: itemLines([{ key: 'costPrice', labelZh: '成本单价', labelEn: 'Unit Cost', type: 'number', width: 110, precision: 4 }], 'sales'),
  headerSchema: z.object({
    ...taxHeaderSchema,
    customerId: z.string().min(1).max(40), inquiryRef: optStr(100), projectId: optId,
    validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), incoterm: optStr(10), destPort: optStr(100), leadTime: optStr(100), paymentTerm: optStr(200),
  }),
  lineSchema: quoteLineSchema,
  // 毛利率 = (不含税报价金额 − Σ数量×成本单价)/ 不含税报价金额(收入不含销项税)
  computeHeader: async (_db, _h, _total, lines) => {
    const cost = lines.reduce((s, l) => s.add(D(l.qty).mul(D(l.costPrice)).toDecimalPlaces(2)), D(0));
    const income = lines.reduce((s, l) => s.add(D(l.netAmount ?? l.amount)), D(0));
    const marginRate = income.gt(0) ? income.sub(cost).div(income).mul(100).toDecimalPlaces(2) : D(0);
    return { costAmount: cost, marginRate };
  },
  validate: async (_db, d) => {
    if (d.validUntil && (d.validUntil as Date) < (d.docDate as Date)) throw new BizException('trade.quoteValidity');
  },
  title: (d) => `报价 ${d.inquiryRef ?? ''} ${d.destPort ? `→ ${d.destPort}` : ''}`.trim(),
  defaults: () => ({ currency: 'USD', incoterm: 'FOB', validUntil: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10) }),
  pushTo: [{
    target: 'sales_contract', labelZh: '客户确认,转销售合同', labelEn: 'Convert to Sales Contract',
    map: (d) => ({
      header: {
        customerId: d.customerId, projectId: d.projectId, incoterm: d.incoterm, paymentTerm: d.paymentTerm, destPort: d.destPort,
        currency: d.currency, contractNo: d.inquiryRef, taxInclusive: d.taxInclusive,
      },
      lines: (d.lines ?? []).map((l) => ({ itemId: l.itemId, qty: num(l.qty), price: num(l.price), taxCode: l.taxCode ?? null, remark: l.remark })),
    }),
  }],
  app: { category: 'trade', icon: 'FileSearchOutlined', color: '#2f54eb', sort: 1 },
  launchGroup: { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' },
};

/** 销售合同审批通过:来源报价单标记为已成交 */
async function markQuotationWon(db: Prisma.TransactionClient, contractId: string) {
  const links = await db.docLink.findMany({ where: { fromType: 'quotation', toType: 'sales_contract', toId: contractId }, select: { fromId: true } });
  if (links.length) await db.quotation.updateMany({ where: { id: { in: links.map((l) => l.fromId) } }, data: { quoteResult: 'won' } });
}

// ---------------- 销售合同 ----------------

export const salesContract: DocDef = withContractNature({
  code: 'sales_contract', nameZh: '销售合同', nameEn: 'Sales Contract', prefix: 'SC', perm: 'trade:sc',
  model: 'salesContract', lineModel: 'salesContractLine', sections: SECTIONS, aiReview: 'trade_sale',
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    // 有佣金率必须选代理商,代理商须是启用的「代理商」类往来单位
    if (d.agentId) {
      const agent = await db.partner.findUnique({ where: { id: String(d.agentId) }, select: { kinds: true, isActive: true } });
      if (!agent || !agent.isActive || !agent.kinds.includes('agent')) throw new BizException('trade.scAgent');
    } else if (D(d.commissionRate).gt(0)) throw new BizException('trade.scAgentNeeded');
  },
  onApproved: async (db, d) => {
    await assignContractCode(db, 'salesContract', d);
    await markQuotationWon(db, d.id);
  },
  fields: [
    { key: 'signedDate', labelZh: '签订日期', labelEn: 'Signed Date', type: 'date', readonly: true, section: 'basic', list: true },
    { key: 'endDate', labelZh: '合同到期日', labelEn: 'Expiry Date', type: 'date', section: 'basic' },
    CONTRACT_CODE_FIELD,
    { key: 'customerId', labelZh: '客户', labelEn: 'Customer', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', list: true },
    { key: 'contractNo', labelZh: '客户合同号', labelEn: 'Customer Contract No.', type: 'text', section: 'basic', list: true },
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, section: 'basic' },
    { key: 'incoterm', labelZh: '贸易术语', labelEn: 'Incoterm', type: 'select', options: INCOTERMS, section: 'biz' },
    { key: 'paymentTerm', labelZh: '付款条件', labelEn: 'Payment Terms', type: 'text', section: 'biz', span: 12 },
    { key: 'destPort', labelZh: '目的港', labelEn: 'Destination Port', type: 'text', section: 'biz' },
    { key: 'deliveryDate', labelZh: '交货期', labelEn: 'Delivery Date', type: 'date', section: 'biz', list: true },
    { key: 'receivedAmount', labelZh: '已收款', labelEn: 'Received', type: 'money', readonly: true, section: 'biz' },
    { key: 'invoicedAmount', labelZh: '已开票', labelEn: 'Invoiced', type: 'money', readonly: true, section: 'biz' },
    // 销售佣金:挂代理商的合同按佣金率计提,由「佣金结算单」结算
    { key: 'agentId', labelZh: '代理商', labelEn: 'Agent', type: 'ref', ref: 'partner', refFilter: { kind: 'agent' }, section: 'biz' },
    { key: 'commissionRate', labelZh: '佣金率(%)', labelEn: 'Commission Rate (%)', type: 'number', precision: 2, section: 'biz' },
    { key: 'commissionBasis', labelZh: '计佣基数', labelEn: 'Commission Basis', type: 'select', options: COMMISSION_BASIS, section: 'biz' },
    { key: 'commissionSettled', labelZh: '已结算佣金', labelEn: 'Commission Settled', type: 'money', readonly: true, section: 'biz' },
    ...TAX_HEADER_FIELDS,
  ],
  tax: { side: 'sales' },
  lineColumns: itemLines([{ key: 'shippedQty', labelZh: '已发货', labelEn: 'Shipped', type: 'number', readonly: true, width: 100, precision: 3 }], 'sales'),
  headerSchema: z.object({ endDate: optDate,
    ...taxHeaderSchema,
    customerId: z.string().min(1).max(40), contractNo: optStr(60), projectId: z.string().min(1).max(40), incoterm: optStr(10),
    paymentTerm: optStr(200), destPort: optStr(100), deliveryDate: optDate,
    agentId: optId, commissionRate: z.coerce.number().min(0).max(100).default(0), commissionBasis: z.enum(['received', 'contract']).default('received'),
  }),
  lineSchema: taxLineSchema,
  title: (d) => `${d.contractNo ?? ''} ${d.destPort ? `→ ${d.destPort}` : ''}`.trim() || '销售合同',
  defaults: () => ({ currency: 'USD', incoterm: 'FOB' }),
  progress: (d) => [
    // 不同物料单位不同(吨/袋),数量不能直接相加,按金额折算进度
    { labelZh: '发货进度(金额)', labelEn: 'Shipped (value)', done: (d.lines ?? []).reduce((s, l) => s + num(l.shippedQty) * num(l.price), 0), total: num(d.totalAmount) },
    { labelZh: '收款进度', labelEn: 'Received', done: num(d.receivedAmount), total: num(d.totalAmount) },
    { labelZh: '开票进度', labelEn: 'Invoiced', done: num(d.invoicedAmount), total: num(d.totalAmount) },
  ],
  pushTo: [
    {
      target: 'purchase_inquiry', labelZh: '采购询价比价', labelEn: 'Create Purchase RFQ',
      map: (d) => ({
        header: { contractId: d.id, projectId: d.projectId, currency: 'CNY' },
        lines: (d.lines ?? []).map((l) => ({ itemId: l.itemId, qty: num(l.qty), price: 0, supplierId: null, awarded: false })),
      }),
    },
    {
      target: 'purchase_order', labelZh: '生成采购订单', labelEn: 'Create Purchase Order',
      map: (d) => ({
        header: { contractId: d.id, projectId: d.projectId, currency: 'CNY', supplierId: null },
        lines: (d.lines ?? []).map((l) => ({ itemId: l.itemId, qty: num(l.qty), price: 0, remark: l.remark })),
      }),
    },
    {
      target: 'delivery_note', labelZh: '生成发货单', labelEn: 'Create Delivery Note',
      map: (d) => ({ header: { contractId: d.id, customerId: d.customerId, destPort: d.destPort, taxInclusive: d.taxInclusive }, lines: remainingLines(d.lines, 'shippedQty') }),
    },
    {
      target: 'receipt', labelZh: '生成收款单', labelEn: 'Create Receipt',
      map: (d) => ({
        header: { partnerId: d.customerId, sourceType: 'sales_contract', sourceId: d.id, totalAmount: num(d.totalAmount) - num(d.receivedAmount) },
        lines: [],
      }),
    },
    invoicePush('sales_contract'),
  ],
  stages: [SIGN_STAGE], attachmentTypes: [...contractAttachments(false), ATT.pi], pushRequires: 'signed',
  app: { category: 'trade', icon: 'FileProtectOutlined', color: '#13c2c2', sort: 2 },
  launchGroup: { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' },
}, { pricing: false });

// ---------------- 采购申请 ----------------

export const purchaseRequisition: DocDef = {
  code: 'purchase_requisition', nameZh: '采购申请', nameEn: 'Purchase Requisition', prefix: 'PQ', perm: 'trade:pq',
  model: 'purchaseRequisition', lineModel: 'purchaseRequisitionLine', sections: SECTIONS,
  fields: [
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'needDate', labelZh: '需求日期', labelEn: 'Need Date', type: 'date', section: 'basic', list: true },
    { key: 'sourceId', labelZh: '来源需用计划', labelEn: 'Source Plan', type: 'ref', ref: 'doc:material_plan', readonly: true, section: 'basic' },
    { key: 'reason', labelZh: '申请理由', labelEn: 'Reason', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  lineColumns: itemLines(),
  headerSchema: z.object({ projectId: z.string().min(1).max(40), needDate: optDate, sourceId: optId, reason: z.string().trim().min(1).max(1000) }),
  lineSchema,
  title: (d) => `采购申请 ${String(d.reason).slice(0, 30)}`,
  defaults: () => ({ currency: 'CNY' }),
  validate: (db, d) => assertProjectActive(db, d.projectId),
  pushTo: [
    {
      target: 'purchase_inquiry', labelZh: '询价比价', labelEn: 'Create Purchase RFQ',
      map: (d) => ({
        header: { projectId: d.projectId, currency: d.currency, purpose: d.reason },
        lines: (d.lines ?? []).map((l) => ({ itemId: l.itemId, qty: num(l.qty), price: num(l.price), supplierId: null, awarded: false })),
      }),
    },
    {
      target: 'purchase_order', labelZh: '直接生成采购订单', labelEn: 'Create Purchase Order',
      map: (d) => ({
        header: { projectId: d.projectId, currency: d.currency, supplierId: null, deliveryDate: d.needDate },
        lines: (d.lines ?? []).map((l) => ({ itemId: l.itemId, qty: num(l.qty), price: num(l.price), remark: l.remark })),
      }),
    },
  ],
  conditionFields: [{ key: 'baseAmount', nameZh: '本位币金额', nameEn: 'Base amount' }],
  app: { category: 'trade', icon: 'ShoppingOutlined', color: '#13c2c2', sort: 3 },
  launchGroup: { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' },
};

// ---------------- 采购询价单(比价)----------------

/**
 * 每行 = 一家供应商对一个物料的报价;同一物料可有多行(多家比价),比价后勾选「中标」。
 * 提交校验:每个物料恰好一家中标;中标价不是最低价时须在说明里写理由。
 * 下推采购订单:按中标供应商逐个生成(每次生成一家尚未下单的供应商)。
 */
const rfqLineSchema = lineSchema.extend({
  supplierId: z.string().min(1).max(40),
  leadDays: z.coerce.number().int().min(0).max(3650).nullish().transform((v) => (v === null || v === undefined ? null : v)),
  awarded: z.coerce.boolean().default(false),
});

async function checkAward(db: Prisma.TransactionClient, d: DocRecord) {
  const byItem = new Map<string, NonNullable<DocRecord['lines']>>();
  for (const l of d.lines ?? []) byItem.set(String(l.itemId), [...(byItem.get(String(l.itemId)) ?? []), l]);
  // 先查每个物料是否恰好一家中标(结构问题优先提示),再查非最低价理由
  for (const [itemId, rows] of byItem) {
    if (rows.filter((r) => r.awarded).length !== 1) throw new BizException('trade.rfqAward', 400, { item: await itemName(db, itemId) });
  }
  for (const [itemId, rows] of byItem) {
    const won = rows.filter((r) => r.awarded);
    const lowest = rows.reduce((m, r) => (D(r.price).lt(m) ? D(r.price) : m), D(won[0].price));
    if (D(won[0].price).gt(lowest) && !String(won[0].remark ?? '').trim()) {
      throw new BizException('trade.rfqReason', 400, { item: await itemName(db, itemId), lowest: lowest.toString() });
    }
  }
}

export const purchaseInquiry: DocDef = {
  code: 'purchase_inquiry', nameZh: '采购询价单', nameEn: 'Purchase RFQ', prefix: 'RQ', perm: 'trade:rq',
  model: 'purchaseInquiry', lineModel: 'purchaseInquiryLine', sections: SECTIONS, totalFlag: 'awarded',
  fields: [
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'contractId', labelZh: '来源销售合同', labelEn: 'Source Contract', type: 'ref', ref: 'doc:sales_contract', readonly: true, section: 'basic' },
    { key: 'deadline', labelZh: '报价截止', labelEn: 'Quote Deadline', type: 'date', section: 'basic', list: true },
    { key: 'purpose', labelZh: '采购用途 / 比价说明', labelEn: 'Purpose / Notes', type: 'textarea', section: 'biz', span: 24 },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 200 },
    { key: 'qty', labelZh: '数量', labelEn: 'Qty', type: 'number', required: true, width: 100, precision: 3 },
    { key: 'supplierId', labelZh: '报价供应商', labelEn: 'Supplier', type: 'ref', ref: 'partner', refFilter: { kind: 'supplier' }, required: true, width: 200 },
    { key: 'price', labelZh: '报价单价', labelEn: 'Quoted Price', type: 'number', required: true, width: 110, precision: 4 },
    { key: 'amount', labelZh: '报价金额', labelEn: 'Amount', type: 'money', readonly: true, width: 120 },
    { key: 'leadDays', labelZh: '交货天数', labelEn: 'Lead Days', type: 'number', width: 90, precision: 0 },
    { key: 'awarded', labelZh: '中标', labelEn: 'Awarded', type: 'boolean', width: 70 },
    { key: 'remark', labelZh: '说明(非最低价中标须填理由)', labelEn: 'Remark (reason if not lowest)', type: 'text', width: 220 },
  ],
  headerSchema: z.object({ projectId: z.string().min(1).max(40), contractId: optId, deadline: optDate, purpose: optStr(1000) }),
  lineSchema: rfqLineSchema,
  title: (d) => `询价比价 ${d.purpose ? String(d.purpose).slice(0, 30) : ''}`.trim(),
  defaults: () => ({ currency: 'CNY' }),
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    await checkAward(db, d);
  },
  pushTo: [{
    target: 'purchase_order', labelZh: '按中标供应商生成采购订单', labelEn: 'Create PO for Awarded Supplier',
    map: async (d, db) => {
      // 已生成(含草稿)采购订单的供应商跳过,每次生成下一家
      const links = await db.docLink.findMany({ where: { fromType: 'purchase_inquiry', fromId: d.id, toType: 'purchase_order' }, select: { toId: true } });
      const done = new Set((await db.purchaseOrder.findMany({ where: { id: { in: links.map((l) => l.toId) } }, select: { supplierId: true } })).map((p) => p.supplierId));
      const awarded = (d.lines ?? []).filter((l) => l.awarded);
      const supplierId = [...new Set(awarded.map((l) => String(l.supplierId)))].find((s) => !done.has(s));
      if (!supplierId) throw new BizException('trade.rfqAllOrdered');
      return {
        header: { supplierId, projectId: d.projectId, contractId: d.contractId, currency: d.currency },
        lines: awarded.filter((l) => l.supplierId === supplierId).map((l) => ({ itemId: l.itemId, qty: num(l.qty), price: num(l.price), remark: l.remark })),
      };
    },
  }],
  app: { category: 'trade', icon: 'FileSearchOutlined', color: '#fa541c', sort: 3 },
  launchGroup: { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' },
};

// ---------------- 采购订单 ----------------

export const purchaseOrder: DocDef = {
  code: 'purchase_order', nameZh: '采购订单', nameEn: 'Purchase Order', prefix: 'PO', perm: 'trade:po',
  model: 'purchaseOrder', lineModel: 'purchaseOrderLine', sections: SHIP_SECTIONS, aiReview: 'trade_purchase',
  validate: (db, d) => assertProjectActive(db, d.projectId),
  onApproved: (db, d) => assignContractCode(db, 'purchaseOrder', d),
  fields: [
    { key: 'signedDate', labelZh: '签订日期', labelEn: 'Signed Date', type: 'date', readonly: true, section: 'basic', list: true },
    CONTRACT_CODE_FIELD,
    { key: 'supplierId', labelZh: '供应商', labelEn: 'Supplier', type: 'ref', ref: 'partner', refFilter: { kind: 'supplier' }, required: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, section: 'basic' },
    { key: 'contractId', labelZh: '来源销售合同', labelEn: 'Source Contract', type: 'ref', ref: 'doc:sales_contract', readonly: true, section: 'basic' },
    { key: 'deliveryDate', labelZh: '要求到货', labelEn: 'Required Date', type: 'date', section: 'biz', list: true },
    { key: 'paymentTerm', labelZh: '付款条件', labelEn: 'Payment Terms', type: 'text', section: 'biz', span: 12 },
    { key: 'blNo', labelZh: '提单号', labelEn: 'B/L No.', type: 'text', section: 'ship' },
    { key: 'vessel', labelZh: '船名航次', labelEn: 'Vessel / Voyage', type: 'text', section: 'ship' },
    { key: 'destPort', labelZh: '目的港', labelEn: 'Destination Port', type: 'text', section: 'ship' },
    ...SHIP_TRACK_FIELDS,
    { key: 'paidAmount', labelZh: '已付款', labelEn: 'Paid', type: 'money', readonly: true, section: 'biz' },
    { key: 'invoicedAmount', labelZh: '已开票', labelEn: 'Invoiced', type: 'money', readonly: true, section: 'biz' },
    ...TAX_HEADER_FIELDS,
  ],
  tax: { side: 'purchase' },
  lineColumns: itemLines([{ key: 'receivedQty', labelZh: '已入库', labelEn: 'Received', type: 'number', readonly: true, width: 100, precision: 3 }], 'purchase'),
  headerSchema: z.object({
    ...taxHeaderSchema,
    supplierId: z.string().min(1).max(40), projectId: z.string().min(1).max(40), contractId: optId, deliveryDate: optDate, paymentTerm: optStr(200),
    blNo: optStr(60), vessel: optStr(100), destPort: optStr(100), etd: optDate, eta: optDate,
  }),
  lineSchema: taxLineSchema,
  title: (d) => `采购 ${d.paymentTerm ?? ''}`.trim(),
  progress: (d) => [
    { labelZh: '入库进度(金额)', labelEn: 'Received (value)', done: (d.lines ?? []).reduce((s, l) => s + num(l.receivedQty) * num(l.price), 0), total: num(d.totalAmount) },
    { labelZh: '付款进度', labelEn: 'Paid', done: num(d.paidAmount), total: num(d.totalAmount) },
    { labelZh: '开票进度', labelEn: 'Invoiced', done: num(d.invoicedAmount), total: num(d.totalAmount) },
  ],
  pushTo: [
    {
      target: 'goods_receipt', labelZh: '生成入库单', labelEn: 'Create Goods Receipt',
      // 工程采购:带出项目,并沿 采购订单 ← 询价 / 采购申请 ← 需用计划 追溯到材料需用计划
      map: async (d, db) => ({
        header: { orderId: d.id, supplierId: d.supplierId, taxInclusive: d.taxInclusive, projectId: d.projectId ?? null, materialPlanId: await planOfOrder(db, d.id) },
        lines: remainingLines(d.lines, 'receivedQty'),
      }),
    },
    {
      target: 'payment', labelZh: '生成付款单', labelEn: 'Create Payment',
      map: (d) => ({
        header: { partnerId: d.supplierId, sourceType: 'purchase_order', sourceId: d.id, totalAmount: num(d.totalAmount) - num(d.paidAmount) },
        lines: [],
      }),
    },
    invoicePush('purchase_order'),
  ],
  stages: [SIGN_STAGE], attachmentTypes: [...contractAttachments(false), ATT.pi], pushRequires: 'signed',
  app: { category: 'trade', icon: 'ShoppingCartOutlined', color: '#fa8c16', sort: 3 },
  launchGroup: { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' },
};

// ---------------- 入库单 ----------------

export const goodsReceipt: DocDef = {
  code: 'goods_receipt', nameZh: '入库单', nameEn: 'Goods Receipt', prefix: 'GR', perm: 'trade:gr',
  model: 'goodsReceipt', lineModel: 'goodsReceiptLine', sections: SECTIONS,
  fields: [
    { key: 'warehouseId', labelZh: '入库仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', list: true },
    { key: 'supplierId', labelZh: '供应商', labelEn: 'Supplier', type: 'ref', ref: 'partner', refFilter: { kind: 'supplier' }, section: 'basic', list: true },
    { key: 'orderId', labelZh: '来源采购订单', labelEn: 'Source PO', type: 'ref', ref: 'doc:purchase_order', readonly: true, section: 'basic' },
    // 工程物资:所属项目与材料需用计划(从采购订单下推时自动追溯;也可手选),在需用计划上可查全貌
    { key: 'projectId', labelZh: '所属项目', labelEn: 'Project', type: 'ref', ref: 'project', section: 'basic', list: true },
    { key: 'materialPlanId', labelZh: '材料需用计划', labelEn: 'Material Plan', type: 'ref', ref: 'doc:material_plan', refFilter: { projectId: '@projectId' }, section: 'basic', list: true },
    { key: 'invoicedAmount', labelZh: '已开票', labelEn: 'Invoiced', type: 'money', readonly: true, section: 'biz' },
    ...TAX_HEADER_FIELDS,
  ],
  tax: { side: 'purchase' },
  lineColumns: itemLines([{ key: 'returnedQty', labelZh: '已退货', labelEn: 'Returned', type: 'number', readonly: true, width: 100, precision: 3 }], 'purchase'),
  headerSchema: z.object({ ...taxHeaderSchema, warehouseId: z.string().min(1).max(40), supplierId: optId, orderId: optId, projectId: optId, materialPlanId: optId }),
  lineSchema: sourcedLineSchema,
  title: (d) => (d.materialPlanId ? '材料入库' : '采购入库'),
  validate: async (db, d) => {
    await checkSourceRemaining(db, d, 'purchaseOrderLine', 'receivedQty');
    // 需用计划须已审批、与所属项目一致
    if (d.materialPlanId) {
      const plan = await db.materialPlan.findUnique({ where: { id: String(d.materialPlanId) }, select: { projectId: true, status: true } });
      if (!plan || plan.status !== 'approved') throw new BizException('eng.grPlan');
      if (d.projectId && plan.projectId !== d.projectId) throw new BizException('eng.grPlanProject');
      if (!d.projectId) await db.goodsReceipt.update({ where: { id: d.id }, data: { projectId: plan.projectId } });
    }
  },
  onApproved: async (db, d) => {
    const warehouseId = String(d.warehouseId);
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
    for (const l of d.lines ?? []) {
      // 入库成本 = 不含税金额折本位币(进项税单独抵扣,见 posting.ts)
      const amount = D(l.netAmount ?? l.amount).mul(D(d.rate)).toDecimalPlaces(2);
      await db.stockMove.create({
        data: {
          itemId: String(l.itemId), warehouseId, qty: D(l.qty), amount, unitCost: unitCostOf(amount, D(l.qty)),
          docType: 'goods_receipt', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
        },
      });
      if (l.sourceLine) await db.purchaseOrderLine.update({ where: { id: String(l.sourceLine) }, data: { receivedQty: { increment: D(l.qty) } } });
    }
  },
  progress: (d) => [{ labelZh: '开票进度', labelEn: 'Invoiced', done: num(d.invoicedAmount), total: num(d.totalAmount) }],
  pushTo: [
    invoicePush('goods_receipt'),
    {
      target: 'purchase_return', labelZh: '生成采购退货单', labelEn: 'Create Purchase Return',
      map: (d) => ({
        header: { supplierId: d.supplierId, warehouseId: d.warehouseId, receiptId: d.id, taxInclusive: d.taxInclusive },
        lines: remainingLines(d.lines, 'returnedQty'),
      }),
    },
    {
      target: 'landed_cost', labelZh: '生成到岸费用分摊单', labelEn: 'Create Landed Cost Allocation',
      // 带出本入库单全部行;分摊口径与金额在分摊单里填(货值 = 该行不含税金额折本位币)
      map: (d) => ({
        header: { costType: 'freight', allocBy: 'amount' },
        lines: (d.lines ?? []).map((l) => ({ sourceLine: l.id, receiptId: d.id, itemId: l.itemId, warehouseId: d.warehouseId, qty: num(l.qty), goodsValue: D(l.netAmount ?? l.amount).mul(D(d.rate)).toDecimalPlaces(2).toNumber() })),
      }),
    },
  ],
  stages: [INSPECT_STAGE], attachmentTypes: [ATT.shipping, ATT.customs, ATT.inspection],
  app: { category: 'trade', icon: 'InboxOutlined', color: '#722ed1', sort: 4 },
  launchGroup: { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' },
};

// ---------------- 发货单(含报关) ----------------

export const deliveryNote: DocDef = {
  code: 'delivery_note', nameZh: '发货单', nameEn: 'Delivery Note', prefix: 'DN', perm: 'trade:dn',
  model: 'deliveryNote', lineModel: 'deliveryNoteLine', sections: SHIP_SECTIONS,
  fields: [
    { key: 'customerId', labelZh: '客户', labelEn: 'Customer', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', list: true },
    { key: 'warehouseId', labelZh: '出库仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', list: true },
    { key: 'contractId', labelZh: '来源销售合同', labelEn: 'Source Contract', type: 'ref', ref: 'doc:sales_contract', readonly: true, section: 'basic' },
    { key: 'blNo', labelZh: '提单号', labelEn: 'B/L No.', type: 'text', section: 'ship', list: true },
    { key: 'vessel', labelZh: '船名航次', labelEn: 'Vessel / Voyage', type: 'text', section: 'ship' },
    { key: 'customsDeclNo', labelZh: '报关单号', labelEn: 'Customs Decl. No.', type: 'text', section: 'ship' },
    { key: 'destPort', labelZh: '目的港', labelEn: 'Destination Port', type: 'text', section: 'ship' },
    ...SHIP_TRACK_FIELDS,
    { key: 'invoicedAmount', labelZh: '已开票', labelEn: 'Invoiced', type: 'money', readonly: true, section: 'biz' },
    ...TAX_HEADER_FIELDS,
  ],
  tax: { side: 'sales' },
  lineColumns: itemLines([{ key: 'returnedQty', labelZh: '已退货', labelEn: 'Returned', type: 'number', readonly: true, width: 100, precision: 3 }], 'sales'),
  headerSchema: z.object({
    ...taxHeaderSchema,
    customerId: z.string().min(1).max(40), warehouseId: z.string().min(1).max(40), contractId: optId,
    blNo: optStr(60), vessel: optStr(100), customsDeclNo: optStr(60), destPort: optStr(100), etd: optDate, eta: optDate,
  }),
  lineSchema: sourcedLineSchema,
  title: (d) => `发货 ${d.destPort ?? ''} ${d.blNo ? `B/L ${d.blNo}` : ''}`.trim(),
  validate: async (db, d) => {
    await checkSourceRemaining(db, d, 'salesContractLine', 'shippedQty');
    // 审批时先锁库存再校验,防止两张发货单并发审批都通过校验后超发
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId: String(d.warehouseId) })));
    // 同一物料可能分多行,汇总后再与库存比较
    const need = new Map<string, Prisma.Decimal>();
    for (const l of d.lines ?? []) need.set(String(l.itemId), (need.get(String(l.itemId)) ?? D(0)).add(D(l.qty)));
    for (const [itemId, qty] of need) {
      const available = await stockOf(db, itemId, String(d.warehouseId));
      if (qty.gt(available)) throw new BizException('trade.stockShort', 400, { item: await itemName(db, itemId), available: available.toString(), need: qty.toString() });
    }
    // 客户信用额度:在途应收 + 本单 > 额度则拒绝
    await assertCredit(db, d);
  },
  onApproved: async (db, d) => {
    const warehouseId = String(d.warehouseId);
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
    for (const l of d.lines ?? []) {
      // 出库成本按移动加权平均(stock-cost.ts);同一物料多行时逐行扣减,后一行用扣减后的结存
      const qty = D(l.qty);
      const cost = await issueCost(db, String(l.itemId), warehouseId, qty);
      await db.stockMove.create({
        data: {
          itemId: String(l.itemId), warehouseId, qty: qty.neg(), amount: cost.neg(), unitCost: unitCostOf(cost, qty),
          docType: 'delivery_note', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
        },
      });
      if (l.sourceLine) await db.salesContractLine.update({ where: { id: String(l.sourceLine) }, data: { shippedQty: { increment: D(l.qty) } } });
      await allocate(db, { warehouseId, itemId: String(l.itemId), qty, outDocType: 'delivery_note', outDocId: d.id, outDocNo: String(d.docNo), outLineId: l.id });
    }
  },
  progress: (d) => [{ labelZh: '开票进度', labelEn: 'Invoiced', done: num(d.invoicedAmount), total: num(d.totalAmount) }],
  pushTo: [
    invoicePush('delivery_note'),
    {
      target: 'sales_return', labelZh: '生成销售退货单', labelEn: 'Create Sales Return',
      map: (d) => ({
        header: { customerId: d.customerId, warehouseId: d.warehouseId, deliveryId: d.id, taxInclusive: d.taxInclusive },
        lines: remainingLines(d.lines, 'returnedQty'),
      }),
    },
    {
      target: 'export_refund', labelZh: '出口退税申报', labelEn: 'Export VAT Refund Declaration',
      // 带出本发货单可申报的物料行;发货单没有报关单号或已全部申报时拒绝
      map: async (d, db) => ({
        header: { period: d.docDate instanceof Date ? d.docDate.toISOString().slice(0, 7) : String(d.docDate).slice(0, 7) },
        lines: await refundLinesOfDelivery(db, d.id),
      }),
    },
  ],
  stages: [POD_STAGE], attachmentTypes: [ATT.shipping, ATT.customs, ATT.pod],
  app: { category: 'trade', icon: 'GlobalOutlined', color: '#2f54eb', sort: 5 },
  launchGroup: { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' },
};

// ---------------- 收款单 / 付款单 ----------------

/**
 * 收付款单可关联的来源单据:金额上限字段 / 已执行字段
 * 销售合同按合同额收款;业主计量单、对下结算单按扣质保金后的净额收付
 */
const FUND_SOURCES: Record<string, { model: 'contractApproval' | 'salesContract' | 'purchaseOrder' | 'ownerMeasurement' | 'subSettlement' | 'depositPayment' | 'retentionRelease' | 'laborTimesheet' | 'equipmentUsage' | 'commissionSettlement' | 'exportRefund'; cap: string; done: string; kind?: 'receipt' | 'payment'; needApproved?: boolean; fixed?: Record<string, string> }> = {
  sales_contract: { model: 'salesContract', cap: 'totalAmount', done: 'receivedAmount' },
  owner_measurement: { model: 'ownerMeasurement', cap: 'netAmount', done: 'receivedAmount' },
  purchase_order: { model: 'purchaseOrder', cap: 'totalAmount', done: 'paidAmount' },
  sub_settlement: { model: 'subSettlement', cap: 'netAmount', done: 'paidAmount' },
  // 保证金退回:只能做收款
  deposit_payment: { model: 'depositPayment', cap: 'totalAmount', done: 'refundedAmount', kind: 'receipt' },
  // 质保金退还单(工程收尾):对上收回业主质保金只能做收款,对下退还分包质保金只能做付款;退还单须已审批
  retention_release: { model: 'retentionRelease', cap: 'totalAmount', done: 'settledAmount', kind: 'receipt', needApproved: true, fixed: { contractKind: 'main' } },
  sub_retention_release: { model: 'retentionRelease', cap: 'totalAmount', done: 'settledAmount', kind: 'payment', needApproved: true, fixed: { contractKind: 'sub' } },
  // 劳务用工结算单 / 设备使用记录(工程资源):只能做付款,须已审批;设备使用记录只有租赁设备行产生应付,付款上限取租赁应付金额
  labor_timesheet: { model: 'laborTimesheet', cap: 'totalAmount', done: 'settledAmount', kind: 'payment', needApproved: true },
  equipment_usage: { model: 'equipmentUsage', cap: 'rentAmount', done: 'settledAmount', kind: 'payment', needApproved: true },
  // 佣金结算单(贸易):只能做付款,须已审批;出口退税申报单:只能做收款(税务机关退税款),须已审批
  commission_settlement: { model: 'commissionSettlement', cap: 'totalAmount', done: 'settledAmount', kind: 'payment', needApproved: true },
  export_refund: { model: 'exportRefund', cap: 'totalAmount', done: 'receivedAmount', kind: 'receipt', needApproved: true },
  // 合同审批单(合同商法,直进财务的合同):收入合同只能收款、支出合同只能付款;上限为现行合同额(含补充合同),超额规则见 contractOver
  // 生效中与已停止(办理终止结算差额)都可以,状态在 contractOver 里判断
  contract_approval: { model: 'contractApproval', cap: 'currentAmount', done: 'settledAmount' },
};

/**
 * 合同收付超额(ARCHITECTURE §20):少收少付不管;收款超额照收(超出部分由财务预警「合同超收」跟进);
 * 付款超额:超出部分在容差内(现行合同额 × 容差比例,且不超过上限金额)须填超额说明,超出容差须先发补充合同
 */
async function contractOver(db: Prisma.TransactionClient, kind: 'receipt' | 'payment', d: DocRecord, src: Record<string, unknown>, left: Prisma.Decimal) {
  if (!['approved', 'terminated'].includes(String(src.status))) throw new BizException('trade.fundSourceNotApproved');
  if (src.financeMode !== 'direct') throw new BizException('contract.notDirect');
  const normal = src.incomeExpense === 'income' ? 'receipt' : 'payment';
  // 已停止:只能按终止结算差额收付——还欠的按原方向收付(不超过差额),多收付的反方向退回(不超过多出部分),不适用容差
  if (src.status === 'terminated') {
    const max = kind === normal ? Prisma.Decimal.max(left, 0) : Prisma.Decimal.max(left.neg(), 0);
    if (D(d.totalAmount).gt(max)) throw new BizException('contract.overStop', 400, { max: max.toFixed(2) });
    return;
  }
  if (normal !== kind) throw new BizException('trade.fundSourceKind');
  const over = D(d.totalAmount).sub(left);
  if (kind === 'receipt' || over.lte(0)) return;
  const saved = ((await db.setting.findUnique({ where: { key: 'finance' } }))?.value ?? {}) as { contractOverpay?: { percent?: number; maxAmount?: number | null } };
  const pct = saved.contractOverpay?.percent ?? 1;
  const cap = saved.contractOverpay?.maxAmount ?? null;
  let tol = D(src.currentAmount).mul(pct).div(100).toDecimalPlaces(2);
  if (cap !== null && tol.gt(cap)) tol = D(cap);
  if (over.gt(tol)) throw new BizException('contract.overPay', 400, { left: left.toFixed(2), over: over.toFixed(2), tol: tol.toFixed(2) });
  if (!String(d.overReason ?? '').trim()) throw new BizException('validation.failed', 400, undefined, [{ path: 'overReason', message: `付款超出合同未付余额 ${over.toFixed(2)}(在容差 ${tol.toFixed(2)} 内),请填写超额说明` }]);
}

type Finder = { findUnique(a: object): Promise<Record<string, unknown> | null>; update(a: object): Promise<unknown> };

function fundBill(kind: 'receipt' | 'payment'): DocDef {
  const isReceipt = kind === 'receipt';
  return {
    code: kind, nameZh: isReceipt ? '收款单' : '付款单', nameEn: isReceipt ? 'Receipt' : 'Payment',
    prefix: isReceipt ? 'RC' : 'PY', perm: `trade:${kind}`, model: 'fundBill', fixed: { docType: kind }, sections: SECTIONS,
    amountFromHeader: true,
    fields: [
      { key: 'partnerId', labelZh: isReceipt ? '付款方' : '收款方', labelEn: isReceipt ? 'Payer' : 'Payee', type: 'ref', ref: 'partner', refFilter: isReceipt ? { kind: 'customer' } : undefined, required: true, section: 'basic', list: true },
      { key: 'sourceId', labelZh: '来源单据', labelEn: 'Source Document', type: 'ref', ref: 'doc:@sourceType', readonly: true, section: 'basic' },
      ...(isReceipt ? [] : [{ key: 'overReason', labelZh: '超额说明', labelEn: 'Over-payment Reason', type: 'text' as const, section: 'basic', span: 12, hintZh: '付款超出合同未付余额(在容差内)时必填', hintEn: 'Required when paying more than the contract balance (within tolerance)' }]),
      { key: 'method', labelZh: '结算方式', labelEn: 'Method', type: 'select', options: PAY_METHODS, section: 'biz', list: true },
      { key: 'bankAccountId', labelZh: isReceipt ? '收款账户' : '付款账户', labelEn: isReceipt ? 'Receiving Account' : 'Paying Account', type: 'ref', ref: 'bankAccount', section: 'biz', span: 12 },
      {
        key: 'whtCode', labelZh: isReceipt ? '被扣缴预提税(WHT)' : '代扣预提税(WHT)', labelEn: isReceipt ? 'WHT Deducted by Customer' : 'WHT Withheld', type: 'ref', ref: 'taxCode',
        refFilter: { kind: isReceipt ? 'wht_receivable' : 'wht_payable' }, section: 'biz',
      },
      { key: 'whtAmount', labelZh: isReceipt ? '预提税额(银行实收 = 金额 − 预提税)' : '预提税额(银行实付 = 金额 − 预提税)', labelEn: isReceipt ? 'WHT (bank receives amount − WHT)' : 'WHT (bank pays amount − WHT)', type: 'money', readonly: true, section: 'biz' },
    ],
    headerSchema: z.object({
      partnerId: z.string().min(1).max(40),
      sourceType: z.enum(Object.keys(FUND_SOURCES) as [string, ...string[]]).nullish().transform((v) => v || null),
      sourceId: optId, method: optStr(20), bankAccountId: optId, whtCode: optStr(40),
      ...(isReceipt ? {} : { overReason: optStr(500) }),
    }),
    title: () => (isReceipt ? '收款' : '付款'),
    // 预提税额 = 金额 × 税率(收款:客户代扣,取得抵税凭证;付款:我方代扣,需向税局缴纳)
    computeHeader: async (db, h, total) => {
      if (!h.whtCode) return { whtAmount: 0 };
      const tc = await db.taxCode.findUnique({ where: { code: String(h.whtCode) } });
      return { whtAmount: tc ? total.mul(tc.rate).div(100).toDecimalPlaces(2) : 0 };
    },
    validate: async (db, d) => {
      if (d.whtCode) {
        // 预提税码须启用、方向对,且在单据日期有效(共享校验)
        await assertTaxCodeUsable(db, String(d.whtCode), isReceipt ? 'wht_receivable' : 'wht_payable', dayOf(d.docDate));
      }
      if (d.bankAccountId) {
        const bank = await db.bankAccount.findUnique({ where: { id: String(d.bankAccountId) } });
        if (!bank || !bank.isActive) throw new BizException('common.notFound', 404);
        if (bank.currency !== d.currency) throw new BizException('finance.bankCurrency', 400, { bank: bank.currency, doc: String(d.currency) });
      }
      const cfg = d.sourceType ? FUND_SOURCES[String(d.sourceType)] : undefined;
      if (!cfg || !d.sourceId) return;
      if (cfg.kind && cfg.kind !== kind) throw new BizException('trade.fundSourceKind');
      await lockRow(db, cfg.model, String(d.sourceId));
      const src = await (db[cfg.model] as unknown as Finder).findUnique({ where: { id: String(d.sourceId) } });
      if (!src) return;
      if (cfg.needApproved && src.status !== 'approved') throw new BizException('trade.fundSourceNotApproved');
      if (Object.entries(cfg.fixed ?? {}).some(([k, v]) => src[k] !== v)) throw new BizException('trade.fundSourceKind');
      if (src.currency !== d.currency) throw new BizException('trade.currencyMismatch', 400, { currency: src.currency });
      const left = D(src[cfg.cap]).sub(D(src[cfg.done]));
      if (cfg.model === 'contractApproval') return contractOver(db, kind, d, src, left);
      if (D(d.totalAmount).gt(left)) throw new BizException('trade.overAmount', 400, { left: left.toString() });
    },
    onApproved: async (db, d) => {
      const cfg = d.sourceType ? FUND_SOURCES[String(d.sourceType)] : undefined;
      if (!cfg || !d.sourceId) return;
      // 合同反方向的收付(已停止合同的退款)冲减已收付
      let refund = false;
      if (cfg.model === 'contractApproval') {
        const c = await db.contractApproval.findUnique({ where: { id: String(d.sourceId) }, select: { incomeExpense: true } });
        refund = (c?.incomeExpense === 'income' ? 'receipt' : 'payment') !== kind;
      }
      await (db[cfg.model] as unknown as Finder).update({ where: { id: String(d.sourceId) }, data: { [cfg.done]: refund ? { decrement: D(d.totalAmount) } : { increment: D(d.totalAmount) } } });
    },
    stages: [isReceipt ? RECEIVE_FUND_STAGE : PAY_STAGE], attachmentTypes: PAY_ATTACHMENTS, postOn: 'paid',
    app: { category: 'trade', icon: 'TransactionOutlined', color: isReceipt ? '#52c41a' : '#f5222d', sort: isReceipt ? 6 : 7 },
    launchGroup: { code: 'finance', nameZh: '财务部', nameEn: 'Finance', color: '#13c2c2' },
  };
}

export const receipt = fundBill('receipt');
export const payment = fundBill('payment');

export const TRADE_DEFS = [quotation, salesContract, purchaseRequisition, purchaseInquiry, purchaseOrder, goodsReceipt, deliveryNote, receipt, payment];
