// ============================================================
// 贸易业务单据定义(通用单据引擎配置)
// 业务链:销售合同 → 采购订单 → 入库单;销售合同 → 发货单(含报关);合同 → 收款单;订单 → 付款单
// 过账规则(审批通过时、在审批事务内执行,失败整体回滚):
//   入库单:库存 +,采购订单行已入库 +
//   发货单:校验库存 → 库存 −,销售合同行已发货 +
//   收款单:销售合同已收款 +      付款单:采购订单已付款 +
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { DocDef, DocRecord, FieldMeta, SectionMeta } from '../docengine/doc-def';
import { assertProjectActive, assignContractCode, CONTRACT_CODE_FIELD } from '../engineering/contract-code';
import { issueCost, lockStock, stockBalance, unitCostOf } from './stock-cost';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const num = (v: unknown) => Number(v ?? 0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);

// ---------------- 公共片段 ----------------

const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '业务信息', titleEn: 'Business Information' },
];
const SHIP_SECTIONS: SectionMeta[] = [...SECTIONS, { key: 'ship', titleZh: '物流与报关', titleEn: 'Logistics & Customs' }];

const INCOTERMS = ['EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DDP'].map((v) => ({ value: v, labelZh: v, labelEn: v }));
const PAY_METHODS = [
  { value: 'TT', labelZh: '电汇 T/T', labelEn: 'T/T' },
  { value: 'LC', labelZh: '信用证 L/C', labelEn: 'L/C' },
  { value: 'DP', labelZh: '付款交单 D/P', labelEn: 'D/P' },
  { value: 'CASH', labelZh: '现金', labelEn: 'Cash' },
];

/** 标准明细:物料 / 数量 / 单价 / 金额(+ 执行量列) */
function itemLines(extra: FieldMeta[] = []): FieldMeta[] {
  return [
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'qty', labelZh: '数量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 3 },
    { key: 'price', labelZh: '单价', labelEn: 'Unit Price', type: 'number', required: true, width: 120, precision: 4 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 130 },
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
/** 入库/发货明细:多一个来源行(采购订单行 / 销售合同行),用于执行量回写 */
const sourcedLineSchema = lineSchema.extend({ sourceLine: optId });

/** 剩余数量的明细(下推用) */
function remainingLines(lines: DocRecord['lines'], doneField: string, keepPrice = true) {
  return (lines ?? [])
    .map((l) => ({ itemId: l.itemId, qty: num(l.qty) - num(l[doneField]), price: keepPrice ? num(l.price) : 0, sourceLine: l.id, remark: l.remark }))
    .filter((l) => l.qty > 0);
}

async function itemName(db: Prisma.TransactionClient, itemId: unknown) {
  return (await db.item.findUnique({ where: { id: String(itemId) } }))?.nameZh ?? String(itemId);
}

/** 校验来源单据行剩余量(入库对采购订单、发货对销售合同) */
async function checkSourceRemaining(
  db: Prisma.TransactionClient, doc: DocRecord,
  sourceModel: 'purchaseOrderLine' | 'salesContractLine', doneField: 'receivedQty' | 'shippedQty',
) {
  const want = new Map<string, Prisma.Decimal>();
  for (const l of doc.lines ?? []) if (l.sourceLine) want.set(String(l.sourceLine), (want.get(String(l.sourceLine)) ?? D(0)).add(D(l.qty)));
  for (const [lineId, qty] of want) {
    const src = await (db[sourceModel] as unknown as { findUnique(a: object): Promise<Record<string, unknown> | null> }).findUnique({ where: { id: lineId } });
    if (!src) continue;
    const left = D(src.qty).sub(D(src[doneField]));
    if (qty.gt(left)) throw new BizException('trade.overQty', 400, { item: await itemName(db, src.itemId), left: left.toString() });
  }
}

async function stockOf(db: Prisma.TransactionClient, itemId: string, warehouseId: string) {
  return (await stockBalance(db, itemId, warehouseId)).qty;
}

// ---------------- 销售合同 ----------------

export const salesContract: DocDef = {
  code: 'sales_contract', nameZh: '销售合同', nameEn: 'Sales Contract', prefix: 'SC', perm: 'trade:sc',
  model: 'salesContract', lineModel: 'salesContractLine', sections: SECTIONS,
  validate: (db, d) => assertProjectActive(db, d.projectId),
  onApproved: (db, d) => assignContractCode(db, 'salesContract', d),
  fields: [
    CONTRACT_CODE_FIELD,
    { key: 'customerId', labelZh: '客户', labelEn: 'Customer', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', list: true },
    { key: 'contractNo', labelZh: '客户合同号', labelEn: 'Customer Contract No.', type: 'text', section: 'basic', list: true },
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, section: 'basic' },
    { key: 'incoterm', labelZh: '贸易术语', labelEn: 'Incoterm', type: 'select', options: INCOTERMS, section: 'biz' },
    { key: 'paymentTerm', labelZh: '付款条件', labelEn: 'Payment Terms', type: 'text', section: 'biz', span: 12 },
    { key: 'destPort', labelZh: '目的港', labelEn: 'Destination Port', type: 'text', section: 'biz' },
    { key: 'deliveryDate', labelZh: '交货期', labelEn: 'Delivery Date', type: 'date', section: 'biz', list: true },
    { key: 'receivedAmount', labelZh: '已收款', labelEn: 'Received', type: 'money', readonly: true, section: 'biz' },
  ],
  lineColumns: itemLines([{ key: 'shippedQty', labelZh: '已发货', labelEn: 'Shipped', type: 'number', readonly: true, width: 100, precision: 3 }]),
  headerSchema: z.object({
    customerId: z.string().min(1).max(40), contractNo: optStr(60), projectId: z.string().min(1).max(40), incoterm: optStr(10),
    paymentTerm: optStr(200), destPort: optStr(100), deliveryDate: optDate,
  }),
  lineSchema,
  title: (d) => `${d.contractNo ?? ''} ${d.destPort ? `→ ${d.destPort}` : ''}`.trim() || '销售合同',
  defaults: () => ({ currency: 'USD', incoterm: 'FOB' }),
  progress: (d) => [
    // 不同物料单位不同(吨/袋),数量不能直接相加,按金额折算进度
    { labelZh: '发货进度(金额)', labelEn: 'Shipped (value)', done: (d.lines ?? []).reduce((s, l) => s + num(l.shippedQty) * num(l.price), 0), total: num(d.totalAmount) },
    { labelZh: '收款进度', labelEn: 'Received', done: num(d.receivedAmount), total: num(d.totalAmount) },
  ],
  pushTo: [
    {
      target: 'purchase_order', labelZh: '生成采购订单', labelEn: 'Create Purchase Order',
      map: (d) => ({
        header: { contractId: d.id, projectId: d.projectId, currency: 'CNY', supplierId: null },
        lines: (d.lines ?? []).map((l) => ({ itemId: l.itemId, qty: num(l.qty), price: 0, remark: l.remark })),
      }),
    },
    {
      target: 'delivery_note', labelZh: '生成发货单', labelEn: 'Create Delivery Note',
      map: (d) => ({ header: { contractId: d.id, customerId: d.customerId, destPort: d.destPort }, lines: remainingLines(d.lines, 'shippedQty') }),
    },
    {
      target: 'receipt', labelZh: '生成收款单', labelEn: 'Create Receipt',
      map: (d) => ({
        header: { partnerId: d.customerId, sourceType: 'sales_contract', sourceId: d.id, totalAmount: num(d.totalAmount) - num(d.receivedAmount) },
        lines: [],
      }),
    },
  ],
  app: { category: 'trade', icon: 'FileProtectOutlined', color: '#13c2c2', sort: 2 },
  launchGroup: { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' },
};

// ---------------- 采购订单 ----------------

export const purchaseOrder: DocDef = {
  code: 'purchase_order', nameZh: '采购订单', nameEn: 'Purchase Order', prefix: 'PO', perm: 'trade:po',
  model: 'purchaseOrder', lineModel: 'purchaseOrderLine', sections: SECTIONS,
  validate: (db, d) => assertProjectActive(db, d.projectId),
  onApproved: (db, d) => assignContractCode(db, 'purchaseOrder', d),
  fields: [
    CONTRACT_CODE_FIELD,
    { key: 'supplierId', labelZh: '供应商', labelEn: 'Supplier', type: 'ref', ref: 'partner', refFilter: { kind: 'supplier' }, required: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, section: 'basic' },
    { key: 'contractId', labelZh: '来源销售合同', labelEn: 'Source Contract', type: 'ref', ref: 'doc:sales_contract', readonly: true, section: 'basic' },
    { key: 'deliveryDate', labelZh: '要求到货', labelEn: 'Required Date', type: 'date', section: 'biz', list: true },
    { key: 'paymentTerm', labelZh: '付款条件', labelEn: 'Payment Terms', type: 'text', section: 'biz', span: 12 },
    { key: 'paidAmount', labelZh: '已付款', labelEn: 'Paid', type: 'money', readonly: true, section: 'biz' },
  ],
  lineColumns: itemLines([{ key: 'receivedQty', labelZh: '已入库', labelEn: 'Received', type: 'number', readonly: true, width: 100, precision: 3 }]),
  headerSchema: z.object({
    supplierId: z.string().min(1).max(40), projectId: z.string().min(1).max(40), contractId: optId, deliveryDate: optDate, paymentTerm: optStr(200),
  }),
  lineSchema,
  title: (d) => `采购 ${d.paymentTerm ?? ''}`.trim(),
  progress: (d) => [
    { labelZh: '入库进度(金额)', labelEn: 'Received (value)', done: (d.lines ?? []).reduce((s, l) => s + num(l.receivedQty) * num(l.price), 0), total: num(d.totalAmount) },
    { labelZh: '付款进度', labelEn: 'Paid', done: num(d.paidAmount), total: num(d.totalAmount) },
  ],
  pushTo: [
    {
      target: 'goods_receipt', labelZh: '生成入库单', labelEn: 'Create Goods Receipt',
      map: (d) => ({ header: { orderId: d.id, supplierId: d.supplierId }, lines: remainingLines(d.lines, 'receivedQty') }),
    },
    {
      target: 'payment', labelZh: '生成付款单', labelEn: 'Create Payment',
      map: (d) => ({
        header: { partnerId: d.supplierId, sourceType: 'purchase_order', sourceId: d.id, totalAmount: num(d.totalAmount) - num(d.paidAmount) },
        lines: [],
      }),
    },
  ],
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
  ],
  lineColumns: itemLines(),
  headerSchema: z.object({ warehouseId: z.string().min(1).max(40), supplierId: optId, orderId: optId }),
  lineSchema: sourcedLineSchema,
  title: () => '采购入库',
  validate: (db, d) => checkSourceRemaining(db, d, 'purchaseOrderLine', 'receivedQty'),
  onApproved: async (db, d) => {
    const warehouseId = String(d.warehouseId);
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
    for (const l of d.lines ?? []) {
      // 入库成本 = 明细金额折本位币
      const amount = D(l.amount).mul(D(d.rate)).toDecimalPlaces(2);
      await db.stockMove.create({
        data: {
          itemId: String(l.itemId), warehouseId, qty: D(l.qty), amount, unitCost: unitCostOf(amount, D(l.qty)),
          docType: 'goods_receipt', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
        },
      });
      if (l.sourceLine) await db.purchaseOrderLine.update({ where: { id: String(l.sourceLine) }, data: { receivedQty: { increment: D(l.qty) } } });
    }
  },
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
    { key: 'etd', labelZh: '预计开船', labelEn: 'ETD', type: 'date', section: 'ship', list: true },
  ],
  lineColumns: itemLines(),
  headerSchema: z.object({
    customerId: z.string().min(1).max(40), warehouseId: z.string().min(1).max(40), contractId: optId,
    blNo: optStr(60), vessel: optStr(100), customsDeclNo: optStr(60), destPort: optStr(100), etd: optDate,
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
    }
  },
  app: { category: 'trade', icon: 'GlobalOutlined', color: '#2f54eb', sort: 5 },
  launchGroup: { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' },
};

// ---------------- 收款单 / 付款单 ----------------

/**
 * 收付款单可关联的来源单据:金额上限字段 / 已执行字段
 * 销售合同按合同额收款;业主计量单、对下结算单按扣质保金后的净额收付
 */
const FUND_SOURCES: Record<string, { model: 'salesContract' | 'purchaseOrder' | 'ownerMeasurement' | 'subSettlement'; cap: string; done: string }> = {
  sales_contract: { model: 'salesContract', cap: 'totalAmount', done: 'receivedAmount' },
  owner_measurement: { model: 'ownerMeasurement', cap: 'netAmount', done: 'receivedAmount' },
  purchase_order: { model: 'purchaseOrder', cap: 'totalAmount', done: 'paidAmount' },
  sub_settlement: { model: 'subSettlement', cap: 'netAmount', done: 'paidAmount' },
};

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
      { key: 'method', labelZh: '结算方式', labelEn: 'Method', type: 'select', options: PAY_METHODS, section: 'biz', list: true },
      { key: 'bankAccount', labelZh: '银行账户', labelEn: 'Bank Account', type: 'text', section: 'biz', span: 12 },
    ],
    headerSchema: z.object({
      partnerId: z.string().min(1).max(40),
      sourceType: z.enum(Object.keys(FUND_SOURCES) as [string, ...string[]]).nullish().transform((v) => v || null),
      sourceId: optId, method: optStr(20), bankAccount: optStr(100),
    }),
    title: () => (isReceipt ? '收款' : '付款'),
    validate: async (db, d) => {
      const cfg = d.sourceType ? FUND_SOURCES[String(d.sourceType)] : undefined;
      if (!cfg || !d.sourceId) return;
      const src = await (db[cfg.model] as unknown as Finder).findUnique({ where: { id: String(d.sourceId) } });
      if (!src) return;
      if (src.currency !== d.currency) throw new BizException('trade.currencyMismatch', 400, { currency: src.currency });
      const left = D(src[cfg.cap]).sub(D(src[cfg.done]));
      if (D(d.totalAmount).gt(left)) throw new BizException('trade.overAmount', 400, { left: left.toString() });
    },
    onApproved: async (db, d) => {
      const cfg = d.sourceType ? FUND_SOURCES[String(d.sourceType)] : undefined;
      if (!cfg || !d.sourceId) return;
      await (db[cfg.model] as unknown as Finder).update({ where: { id: String(d.sourceId) }, data: { [cfg.done]: { increment: D(d.totalAmount) } } });
    },
    app: { category: 'trade', icon: 'TransactionOutlined', color: isReceipt ? '#52c41a' : '#f5222d', sort: isReceipt ? 6 : 7 },
    launchGroup: { code: 'finance', nameZh: '财务部', nameEn: 'Finance', color: '#13c2c2' },
  };
}

export const receipt = fundBill('receipt');
export const payment = fundBill('payment');

export const TRADE_DEFS = [salesContract, purchaseOrder, goodsReceipt, deliveryNote, receipt, payment];
