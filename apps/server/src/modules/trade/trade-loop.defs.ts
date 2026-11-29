// ============================================================
// 贸易闭环单据:销售退货、采购退货、盘点、调拨、到岸费用分摊(通用单据引擎配置)
// 过账规则(审批通过时、在审批事务内执行,失败整体回滚;库存口径见 stock-cost.ts 移动加权平均):
//   销售退货单:按原发货出库成本入库,回写发货单已退数量,销售合同已发货数量减回,批次退回原出库批次
//   采购退货单:按原入库成本出库,回写入库单已退数量,采购订单已入库数量减回,从原入库批次扣
//   盘点单:审批时点重取账面数,盘盈入库 / 盘亏出库(先进先出扣批次)
//   调拨单:调出仓按移动加权成本出库,调入仓同金额入库
//   到岸费用分摊单:费用分摊到入库货物成本(库存有结存抬高单价,货已卖完直接进销售成本)
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { lockRow } from '../../core/row-lock';
import { differentCompanies, warehouseCompany } from '../../core/books';
import { DocDef, DocRecord, FieldMeta } from '../docengine/doc-def';
import { D, itemName, optId, optStr, SECTIONS, stockOf, TAX_HEADER_FIELDS, taxHeaderSchema, taxLineColumns } from './trade.defs';
import { allocate, allocateFromReceiptLine, returnToBatches } from './stock-batches';
import { issueCost, lockStock, stockBalance, unitCostOf } from './stock-cost';

/** 调拨单审批通过 / 撤销时的扩展钩子(如零售:按调拨回写门店要货单);签名与原 applyRequisitionTransfer 一致 */
type TransferHook = (db: Prisma.TransactionClient, d: DocRecord, write: boolean) => Promise<void>;
const transferHooks: TransferHook[] = [];
export function registerTransferHook(fn: TransferHook) { transferHooks.push(fn); }

const TRADE_GROUP = { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' };
const DEC0 = new Prisma.Decimal(0);

// ---------------- 退货单公共片段 ----------------

/** 退货单的税表头:含税方式必须与来源一致,界面只读 */
const RETURN_TAX_HEADER: FieldMeta[] = TAX_HEADER_FIELDS.map((f) => (f.key === 'taxInclusive' ? { ...f, readonly: true } : f));

function returnLineColumns(side: 'sales' | 'purchase', qtyZh: string, qtyEn: string): FieldMeta[] {
  return [
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', required: true, readonly: true, width: 220 },
    { key: 'qty', labelZh: qtyZh, labelEn: qtyEn, type: 'number', required: true, width: 110, precision: 3 },
    { key: 'price', labelZh: '原单价', labelEn: 'Original Price', type: 'number', readonly: true, width: 120, precision: 4 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 130 },
    ...taxLineColumns(side).map((c) => (c.key === 'taxCode' ? { ...c, readonly: true } : c)),
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ];
}

const returnHeaderSchema = {
  ...taxHeaderSchema,
  warehouseId: z.string().min(1).max(40),
  reason: z.string().trim().min(1).max(200),
};
const returnLineSchema = z.object({
  sourceLine: z.string().min(1).max(40),
  itemId: z.string().min(1).max(40),
  qty: z.coerce.number().positive().max(1e9),
  price: z.coerce.number().min(0).max(1e9),
  taxCode: optStr(40),
  remark: optStr(200),
});

interface SourceLine { id: string; itemId: string; qty: Prisma.Decimal; price: Prisma.Decimal; taxCode: string | null; returnedQty: Prisma.Decimal }

/**
 * 退货单对来源单据的校验(销售退货对发货单、采购退货对入库单):
 * 来源已审批、对方一致、含税方式一致;每行属于来源单据、物料 / 单价 / 税码与原行一致;数量 ≤ 原数量 − 已退数量
 * 先锁来源行再读已退数量,防止两张退货单并发审批都通过
 */
async function checkReturn(
  db: Prisma.TransactionClient, d: DocRecord, lineModel: 'deliveryNoteLine' | 'goodsReceiptLine',
  load: () => Promise<{ status: string; partyOk: boolean; taxInclusive: boolean; lines: SourceLine[] } | null>,
) {
  const ids = [...new Set((d.lines ?? []).map((l) => String(l.sourceLine ?? '')))].sort();
  if (ids.some((x) => !x)) throw new BizException('trade.returnSource');
  for (const id of ids) await lockRow(db, lineModel, id);
  const src = await load();
  if (!src || src.status !== 'approved' || !src.partyOk || src.taxInclusive !== Boolean(d.taxInclusive)) throw new BizException('trade.returnSource');
  const want = new Map<string, Prisma.Decimal>();
  for (const l of d.lines ?? []) {
    const s = src.lines.find((x) => x.id === l.sourceLine);
    if (!s || s.itemId !== l.itemId || !s.price.equals(D(l.price)) || (s.taxCode && s.taxCode !== (l.taxCode ?? null))) throw new BizException('trade.returnSource');
    want.set(s.id, (want.get(s.id) ?? D(0)).add(D(l.qty)));
  }
  for (const [lineId, qty] of want) {
    const s = src.lines.find((x) => x.id === lineId)!;
    const left = s.qty.sub(s.returnedQty);
    if (qty.gt(left)) throw new BizException('trade.overQty', 400, { item: await itemName(db, s.itemId), left: left.toString() });
  }
}

// ---------------- 销售退货单 ----------------

export const salesReturn: DocDef = {
  code: 'sales_return', nameZh: '销售退货单', nameEn: 'Sales Return', prefix: 'SR', perm: 'trade:sr',
  model: 'salesReturn', lineModel: 'salesReturnLine', sections: SECTIONS,
  fields: [
    { key: 'customerId', labelZh: '客户', labelEn: 'Customer', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, readonly: true, section: 'basic', list: true },
    { key: 'warehouseId', labelZh: '退回仓库', labelEn: 'Return Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', list: true },
    { key: 'deliveryId', labelZh: '来源发货单', labelEn: 'Source Delivery Note', type: 'ref', ref: 'doc:delivery_note', readonly: true, section: 'basic', list: true },
    { key: 'reason', labelZh: '退货原因', labelEn: 'Reason', type: 'text', required: true, section: 'biz', span: 12, list: true },
    ...RETURN_TAX_HEADER,
  ],
  tax: { side: 'sales' },
  lineColumns: returnLineColumns('sales', '退货数量', 'Return Qty'),
  headerSchema: z.object({ ...returnHeaderSchema, customerId: z.string().min(1).max(40), deliveryId: z.string().min(1).max(40) }),
  lineSchema: returnLineSchema,
  title: (d) => `销售退货 ${d.reason ?? ''}`.trim(),
  validate: async (db, d) => {
    await checkReturn(db, d, 'deliveryNoteLine', async () => {
      const dn = await db.deliveryNote.findUnique({ where: { id: String(d.deliveryId) }, include: { lines: true } });
      return dn && { status: dn.status, partyOk: dn.customerId === d.customerId, taxInclusive: dn.taxInclusive, lines: dn.lines };
    });
    if (!(await db.warehouse.findUnique({ where: { id: String(d.warehouseId) }, select: { id: true } }))) throw new BizException('common.notFound', 404);
  },
  /**
   * 审批通过:按该发货单该物料出库时的单位成本(发货单库存流水合计成本 / 合计数量)入库,
   * 回写发货单已退数量、销售合同已发货数量,批次退回原出库批次
   * ponytail: 批次只追溯到入库单行,退回的货若原出库没有批次记录(启用批次追溯前的历史出库)则不记批次,账面库存不受影响
   */
  onApproved: async (db, d) => {
    const warehouseId = String(d.warehouseId);
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
    const dn = await db.deliveryNote.findUniqueOrThrow({ where: { id: String(d.deliveryId) }, include: { lines: true } });
    const outMoves = await db.stockMove.findMany({ where: { docType: 'delivery_note', docId: dn.id } });
    for (const l of d.lines ?? []) {
      const src = dn.lines.find((x) => x.id === l.sourceLine)!;
      const moves = outMoves.filter((m) => m.itemId === l.itemId);
      const outQty = moves.reduce((s, m) => s.add(m.qty.neg()), D(0));
      const outCost = moves.reduce((s, m) => s.add(m.amount.neg()), D(0));
      const qty = D(l.qty);
      const cost = outQty.gt(0) ? outCost.mul(qty).div(outQty).toDecimalPlaces(2) : D(0);
      await db.stockMove.create({
        data: {
          itemId: String(l.itemId), warehouseId, qty, amount: cost, unitCost: unitCostOf(cost, qty),
          docType: 'sales_return', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
        },
      });
      await db.deliveryNoteLine.update({ where: { id: src.id }, data: { returnedQty: { increment: qty } } });
      if (src.sourceLine) await db.salesContractLine.update({ where: { id: src.sourceLine }, data: { shippedQty: { decrement: qty } } });
      await returnToBatches(db, src.id, qty);
    }
  },
  app: { category: 'trade', icon: 'RollbackOutlined', color: '#eb2f96', sort: 5.5 },
  launchGroup: TRADE_GROUP,
};

// ---------------- 采购退货单 ----------------

export const purchaseReturn: DocDef = {
  code: 'purchase_return', nameZh: '采购退货单', nameEn: 'Purchase Return', prefix: 'PT', perm: 'trade:pt',
  model: 'purchaseReturn', lineModel: 'purchaseReturnLine', sections: SECTIONS,
  fields: [
    { key: 'supplierId', labelZh: '供应商', labelEn: 'Supplier', type: 'ref', ref: 'partner', refFilter: { kind: 'supplier' }, required: true, readonly: true, section: 'basic', list: true },
    { key: 'warehouseId', labelZh: '出库仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', required: true, readonly: true, section: 'basic', list: true },
    { key: 'receiptId', labelZh: '来源入库单', labelEn: 'Source Goods Receipt', type: 'ref', ref: 'doc:goods_receipt', readonly: true, section: 'basic', list: true },
    { key: 'reason', labelZh: '退货原因', labelEn: 'Reason', type: 'text', required: true, section: 'biz', span: 12, list: true },
    ...RETURN_TAX_HEADER,
  ],
  tax: { side: 'purchase' },
  lineColumns: returnLineColumns('purchase', '退货数量', 'Return Qty'),
  headerSchema: z.object({ ...returnHeaderSchema, supplierId: z.string().min(1).max(40), receiptId: z.string().min(1).max(40) }),
  lineSchema: returnLineSchema,
  title: (d) => `采购退货 ${d.reason ?? ''}`.trim(),
  validate: async (db, d) => {
    await checkReturn(db, d, 'goodsReceiptLine', async () => {
      const gr = await db.goodsReceipt.findUnique({ where: { id: String(d.receiptId) }, include: { lines: true } });
      // 采购退货从原入库仓出库,仓库必须与入库单一致
      return gr && { status: gr.status, partyOk: gr.supplierId === d.supplierId && gr.warehouseId === d.warehouseId, taxInclusive: gr.taxInclusive, lines: gr.lines };
    });
    // 先锁库存再校验,与发货单同口径(审批时再校验一次,防止并发出库后库存不够)
    const warehouseId = String(d.warehouseId);
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
    const need = new Map<string, Prisma.Decimal>();
    for (const l of d.lines ?? []) need.set(String(l.itemId), (need.get(String(l.itemId)) ?? D(0)).add(D(l.qty)));
    for (const [itemId, qty] of need) {
      const available = await stockOf(db, itemId, warehouseId);
      if (qty.gt(available)) throw new BizException('trade.stockShort', 400, { item: await itemName(db, itemId), available: available.toString(), need: qty.toString() });
    }
  },
  /**
   * 审批通过:按原入库成本出库(金额 = 原入库行不含税金额折本位币 ÷ 数量 × 退货数),回写入库单已退数量、采购订单已入库数量,从原入库批次扣
   * ponytail: 按原价出库会让剩余库存的移动平均单价变化,这是有意的,保证库存科目与库存台账一致(入库时记的就是这个成本);
   *           退货单价与原价相同,凭证贷方库存商品取退货单不含税金额,汇率不同时与台账有汇兑差,暂不拆
   */
  onApproved: async (db, d) => {
    const warehouseId = String(d.warehouseId);
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
    const gr = await db.goodsReceipt.findUniqueOrThrow({ where: { id: String(d.receiptId) }, include: { lines: true } });
    for (const l of d.lines ?? []) {
      const src = gr.lines.find((x) => x.id === l.sourceLine)!;
      const qty = D(l.qty);
      const cost = src.qty.gt(0) ? src.netAmount.mul(gr.rate).mul(qty).div(src.qty).toDecimalPlaces(2) : D(0);
      await db.stockMove.create({
        data: {
          itemId: String(l.itemId), warehouseId, qty: qty.neg(), amount: cost.neg(), unitCost: unitCostOf(cost, qty),
          docType: 'purchase_return', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
        },
      });
      await db.goodsReceiptLine.update({ where: { id: src.id }, data: { returnedQty: { increment: qty } } });
      if (src.sourceLine) await db.purchaseOrderLine.update({ where: { id: src.sourceLine }, data: { receivedQty: { decrement: qty } } });
      await allocateFromReceiptLine(db, { warehouseId, itemId: String(l.itemId), qty, outDocType: 'purchase_return', outDocId: d.id, outDocNo: String(d.docNo), outLineId: l.id }, src.id);
    }
  },
  app: { category: 'trade', icon: 'RollbackOutlined', color: '#722ed1', sort: 4.5 },
  launchGroup: TRADE_GROUP,
};

// ---------------- 盘点单 ----------------

/** 结存单价:移动加权平均;结存单价为 0(无库存 / 零成本)时取该物料最近一次入库单价,再没有就 0 */
async function countUnitCost(db: Prisma.TransactionClient, itemId: string, bal: { qty: Prisma.Decimal; amount: Prisma.Decimal }) {
  if (bal.qty.gt(0) && bal.amount.gt(0)) return bal.amount.div(bal.qty).toDecimalPlaces(4);
  const last = await db.goodsReceiptLine.findFirst({
    where: { itemId, qty: { gt: 0 }, doc: { status: 'approved' } },
    orderBy: [{ doc: { docDate: 'desc' } }, { doc: { docNo: 'desc' } }],
    select: { qty: true, netAmount: true, doc: { select: { rate: true } } },
  });
  return last ? last.netAmount.mul(last.doc.rate).div(last.qty).toDecimalPlaces(4) : D(0);
}

export const stockCount: DocDef = {
  code: 'stock_count', nameZh: '盘点单', nameEn: 'Stock Count', prefix: 'PD', perm: 'trade:pd',
  model: 'stockCount', lineModel: 'stockCountLine', sections: SECTIONS, plainLines: true,
  fields: [
    { key: 'warehouseId', labelZh: '盘点仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', list: true },
    // 库存商品按项目辅助核算:项目仓盘点填所属项目,凭证带上,财务审核时不用再补
    { key: 'projectId', labelZh: '所属项目', labelEn: 'Project', type: 'ref', ref: 'project', section: 'basic', list: true },
    { key: 'gainAmount', labelZh: '盘盈金额', labelEn: 'Gain Amount', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'lossAmount', labelZh: '盘亏金额', labelEn: 'Loss Amount', type: 'money', readonly: true, section: 'biz', list: true },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'bookQty', labelZh: '账面数', labelEn: 'Book Qty', type: 'number', readonly: true, width: 110, precision: 3 },
    { key: 'countQty', labelZh: '实盘数', labelEn: 'Counted Qty', type: 'number', required: true, width: 110, precision: 3 },
    { key: 'diffQty', labelZh: '差异数', labelEn: 'Difference', type: 'number', readonly: true, width: 110, precision: 3 },
    { key: 'unitCost', labelZh: '结存单价', labelEn: 'Unit Cost', type: 'number', readonly: true, width: 120, precision: 4 },
    { key: 'diffAmount', labelZh: '差异金额', labelEn: 'Diff. Amount', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '差异原因', labelEn: 'Reason', type: 'text', width: 200 },
  ],
  headerSchema: z.object({ warehouseId: z.string().min(1).max(40), projectId: z.string().max(40).nullish().transform((v) => v || null) }),
  lineSchema: z.object({
    itemId: z.string().min(1).max(40),
    countQty: z.coerce.number().min(0).max(1e9),
    remark: optStr(200),
  }),
  title: () => '库存盘点',
  /** 保存时按当前库存台账填账面数、结存单价与差异(审批时点会按届时账面数重算,见 onApproved) */
  computeLines: async (db, h, lines) => {
    const warehouseId = h.warehouseId ? String(h.warehouseId) : null;
    const out: Record<string, unknown>[] = [];
    for (const l of lines) {
      const countQty = D(l.countQty).toDecimalPlaces(3);
      if (!warehouseId) { out.push({ ...l, bookQty: DEC0, diffQty: DEC0, unitCost: DEC0, diffAmount: DEC0 }); continue; }
      const bal = await stockBalance(db, String(l.itemId), warehouseId);
      const unitCost = await countUnitCost(db, String(l.itemId), bal);
      const diffQty = countQty.sub(bal.qty);
      out.push({ ...l, bookQty: bal.qty, diffQty, unitCost, diffAmount: diffQty.mul(unitCost).toDecimalPlaces(2) });
    }
    return out;
  },
  computeHeader: async (_db, _h, _total, lines) => {
    const gain = lines.reduce((s, l) => (D(l.diffAmount).gt(0) ? s.add(D(l.diffAmount)) : s), D(0));
    const loss = lines.reduce((s, l) => (D(l.diffAmount).lt(0) ? s.add(D(l.diffAmount).neg()) : s), D(0));
    // 单据金额 = 盘盈 + 盘亏(绝对值),供列表与审批条件使用
    return { gainAmount: gain, lossAmount: loss, totalAmount: gain.add(loss) };
  },
  validate: async (db, d) => {
    const seen = new Set<string>();
    for (const l of d.lines ?? []) {
      if (seen.has(String(l.itemId))) throw new BizException('trade.countDup', 400, { item: await itemName(db, l.itemId) });
      seen.add(String(l.itemId));
    }
  },
  /**
   * 审批通过:重新取当前账面数重算差异(盘点到审批之间可能有出入库,以审批时点为准,并把重算结果写回明细);
   * 盘盈按结存单价入库,盘亏按移动加权成本出库(先进先出扣批次)
   * ponytail: 盘盈的货没有入库单行,不记批次(批次只来自入库单);账面与批次合计的差额由批次追溯的历史补记逻辑吸收
   */
  onApproved: async (db, d) => {
    const warehouseId = String(d.warehouseId);
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
    let gain = D(0);
    let loss = D(0);
    for (const l of d.lines ?? []) {
      const itemId = String(l.itemId);
      const bal = await stockBalance(db, itemId, warehouseId);
      const unitCost = await countUnitCost(db, itemId, bal);
      const diffQty = D(l.countQty).sub(bal.qty);
      let diffAmount = D(0);
      if (diffQty.gt(0)) {
        diffAmount = diffQty.mul(unitCost).toDecimalPlaces(2);
        gain = gain.add(diffAmount);
        await db.stockMove.create({
          data: { itemId, warehouseId, qty: diffQty, amount: diffAmount, unitCost, docType: 'stock_count', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date },
        });
      } else if (diffQty.lt(0)) {
        const out = diffQty.neg();
        const cost = await issueCost(db, itemId, warehouseId, out);
        diffAmount = cost.neg();
        loss = loss.add(cost);
        await db.stockMove.create({
          data: { itemId, warehouseId, qty: diffQty, amount: cost.neg(), unitCost: unitCostOf(cost, out), docType: 'stock_count', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date },
        });
        await allocate(db, { warehouseId, itemId, qty: out, outDocType: 'stock_count', outDocId: d.id, outDocNo: String(d.docNo), outLineId: l.id });
      }
      await db.stockCountLine.update({ where: { id: l.id }, data: { bookQty: bal.qty, diffQty, unitCost, diffAmount } });
    }
    const total = gain.add(loss);
    await db.stockCount.update({ where: { id: d.id }, data: { gainAmount: gain, lossAmount: loss, totalAmount: total, baseAmount: total.mul(D(d.rate)).toDecimalPlaces(2) } });
  },
  app: { category: 'trade', icon: 'AuditOutlined', color: '#13c2c2', sort: 4.7 },
  launchGroup: TRADE_GROUP,
};

// ---------------- 调拨单 ----------------

export const stockTransfer: DocDef = {
  code: 'stock_transfer', nameZh: '调拨单', nameEn: 'Stock Transfer', prefix: 'DB', perm: 'trade:tr',
  model: 'stockTransfer', lineModel: 'stockTransferLine', sections: SECTIONS,
  fields: [
    { key: 'fromWarehouseId', labelZh: '调出仓库', labelEn: 'From Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', list: true },
    { key: 'toWarehouseId', labelZh: '调入仓库', labelEn: 'To Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', list: true },
    { key: 'requisitionId', labelZh: '来源门店要货单', labelEn: 'Source Store Requisition', type: 'ref', ref: 'doc:store_requisition', readonly: true, section: 'basic' },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'qty', labelZh: '调拨数量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 3 },
    { key: 'price', labelZh: '结存单价', labelEn: 'Unit Cost', type: 'number', readonly: true, width: 120, precision: 4 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 200 },
  ],
  headerSchema: z.object({ fromWarehouseId: z.string().min(1).max(40), toWarehouseId: z.string().min(1).max(40), requisitionId: optId }),
  lineSchema: z.object({
    sourceLine: optId,
    itemId: z.string().min(1).max(40),
    qty: z.coerce.number().positive().max(1e9),
    price: z.coerce.number().min(0).max(1e9).default(0),
    remark: optStr(200),
  }),
  title: () => '库存调拨',
  /** 单价取调出仓当前结存单价(仅用于展示与估值,实际调拨金额在审批时按移动加权成本确定) */
  computeLines: async (db, h, lines) => {
    if (!h.fromWarehouseId) return lines;
    const out: Record<string, unknown>[] = [];
    for (const l of lines) {
      const bal = await stockBalance(db, String(l.itemId), String(h.fromWarehouseId));
      out.push({ ...l, price: bal.qty.gt(0) && bal.amount.gt(0) ? bal.amount.div(bal.qty).toDecimalPlaces(4) : DEC0 });
    }
    return out;
  },
  validate: async (db, d) => {
    if (d.fromWarehouseId === d.toWarehouseId) throw new BizException('trade.transferSame');
    // 不同公司(法人)的仓库之间不能直接调拨:库存是各公司的资产,跨公司要走内部购销(销售合同 / 采购订单)
    if (differentCompanies(await warehouseCompany(db, String(d.fromWarehouseId)), await warehouseCompany(db, String(d.toWarehouseId)))) throw new BizException('trade.transferCrossCompany');
    // 由门店要货单下推的:来源行与累计配送量校验
    for (const h of transferHooks) await h(db, d, false);
    const from = String(d.fromWarehouseId);
    await lockStock(db, (d.lines ?? []).flatMap((l) => [{ itemId: String(l.itemId), warehouseId: from }, { itemId: String(l.itemId), warehouseId: String(d.toWarehouseId) }]));
    const need = new Map<string, Prisma.Decimal>();
    for (const l of d.lines ?? []) need.set(String(l.itemId), (need.get(String(l.itemId)) ?? D(0)).add(D(l.qty)));
    for (const [itemId, qty] of need) {
      const available = await stockOf(db, itemId, from);
      if (qty.gt(available)) throw new BizException('trade.stockShort', 400, { item: await itemName(db, itemId), available: available.toString(), need: qty.toString() });
    }
  },
  /**
   * 审批通过:调出仓按移动加权成本出库(负),调入仓同金额入库(正),不生成凭证
   * 同一公司内部移库不记账;跨公司调拨在 validate 里拦截(要走内部购销)。
   * ponytail: 跨公司调拨的内部往来(1199)自动记账以后再做,做之前一直拦截。
   *           调入仓不新建批次(批次只来自入库单行),调出仓按先进先出扣批次
   */
  onApproved: async (db, d) => {
    for (const h of transferHooks) await h(db, d, true);
    const from = String(d.fromWarehouseId);
    const to = String(d.toWarehouseId);
    await lockStock(db, (d.lines ?? []).flatMap((l) => [{ itemId: String(l.itemId), warehouseId: from }, { itemId: String(l.itemId), warehouseId: to }]));
    for (const l of d.lines ?? []) {
      const itemId = String(l.itemId);
      const qty = D(l.qty);
      const cost = await issueCost(db, itemId, from, qty);
      const unitCost = unitCostOf(cost, qty);
      const base = { itemId, docType: 'stock_transfer', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date, unitCost };
      await db.stockMove.create({ data: { ...base, warehouseId: from, qty: qty.neg(), amount: cost.neg() } });
      await db.stockMove.create({ data: { ...base, warehouseId: to, qty, amount: cost } });
      await allocate(db, { warehouseId: from, itemId, qty, outDocType: 'stock_transfer', outDocId: d.id, outDocNo: String(d.docNo), outLineId: l.id });
    }
  },
  app: { category: 'trade', icon: 'SwapOutlined', color: '#2f54eb', sort: 4.6 },
  launchGroup: TRADE_GROUP,
};

// ---------------- 到岸费用分摊单 ----------------

const COST_TYPES = [
  { value: 'freight', labelZh: '运费', labelEn: 'Freight' },
  { value: 'duty', labelZh: '关税', labelEn: 'Customs Duty' },
  { value: 'clearance', labelZh: '清关杂费', labelEn: 'Clearance Charges' },
  { value: 'insurance', labelZh: '保险', labelEn: 'Insurance' },
  { value: 'other', labelZh: '其他', labelEn: 'Other' },
];
const ALLOC_BY = [
  { value: 'amount', labelZh: '按货值', labelEn: 'By Value' },
  { value: 'qty', labelZh: '按数量', labelEn: 'By Quantity' },
];

export const landedCost: DocDef = {
  code: 'landed_cost', nameZh: '到岸费用分摊单', nameEn: 'Landed Cost Allocation', prefix: 'LC', perm: 'trade:lc',
  model: 'landedCost', lineModel: 'landedCostLine', sections: SECTIONS, amountFromHeader: true, plainLines: true,
  amountLabel: { zh: '费用金额', en: 'Cost Amount' },
  fields: [
    { key: 'partnerId', labelZh: '费用方', labelEn: 'Cost Payee', type: 'ref', ref: 'partner', required: true, section: 'basic', list: true },
    { key: 'costType', labelZh: '费用类型', labelEn: 'Cost Type', type: 'select', options: COST_TYPES, required: true, section: 'basic', list: true },
    { key: 'allocBy', labelZh: '分摊方式', labelEn: 'Allocation Basis', type: 'select', options: ALLOC_BY, required: true, section: 'biz', list: true },
  ],
  lineColumns: [
    // 下推时自动带出;手工加行时填入库单号(如 GR202611240001)并选物料,服务端据此定位入库行
    { key: 'receiptNo', labelZh: '入库单号', labelEn: 'Goods Receipt No.', type: 'text', required: true, width: 170 },
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'warehouseId', labelZh: '仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', readonly: true, width: 140 },
    { key: 'qty', labelZh: '入库数量', labelEn: 'Qty', type: 'number', readonly: true, width: 110, precision: 3 },
    { key: 'goodsValue', labelZh: '货值(不含税,本位币)', labelEn: 'Goods Value (base)', type: 'money', readonly: true, width: 150 },
    { key: 'allocAmount', labelZh: '分摊费用(本位币)', labelEn: 'Allocated (base)', type: 'money', readonly: true, width: 150 },
    { key: 'toCogs', labelZh: '进销售成本', labelEn: 'To COGS', type: 'boolean', readonly: true, width: 100 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({
    partnerId: z.string().min(1).max(40),
    costType: z.enum(['freight', 'duty', 'clearance', 'insurance', 'other']),
    allocBy: z.enum(['amount', 'qty']).default('amount'),
  }),
  // 明细只需指明入库单行(下推带出 sourceLine;手工加行可只给入库单 + 物料),其余列由服务端按入库单行带出,不信任前端
  lineSchema: z.object({
    sourceLine: optId,
    receiptId: optId,
    receiptNo: z.string().trim().max(40).nullish().transform((v) => v || null),
    itemId: z.string().min(1).max(40),
    remark: optStr(200),
  }).refine((l) => l.receiptId || l.receiptNo, { message: 'receiptNo required', path: ['receiptNo'] }),
  title: (d) => `到岸费用 ${COST_TYPES.find((c) => c.value === d.costType)?.labelZh ?? ''}`.trim(),
  defaults: () => ({ costType: 'freight', allocBy: 'amount' }),
  /**
   * 解析每行对应的入库单行(取其数量、仓库、不含税货值折本位币),再把「费用金额 × 汇率」按货值 / 数量比例分到各行,尾差放最后一行
   * 引擎对手工加的 sourceLine 会清空(只认下推带出的),所以这里也支持用「入库单 + 物料」定位入库行
   */
  computeLines: async (db, h, lines) => {
    const resolved: Record<string, unknown>[] = [];
    const used = new Set<string>();
    for (const l of lines) {
      // 下推的行带入库单 id;手工加的行只有入库单号
      const gr = l.receiptId
        ? await db.goodsReceipt.findUnique({ where: { id: String(l.receiptId) }, include: { lines: { orderBy: { seq: 'asc' } } } })
        : await db.goodsReceipt.findUnique({ where: { docNo: String(l.receiptNo) }, include: { lines: { orderBy: { seq: 'asc' } } } });
      const cand = gr?.lines.filter((x) => x.itemId === l.itemId && !used.has(x.id)) ?? [];
      const src = (l.sourceLine ? cand.find((x) => x.id === l.sourceLine) : undefined) ?? cand[0];
      if (!gr || !src) throw new BizException('trade.lcSource');
      used.add(src.id);
      resolved.push({
        ...l, sourceLine: src.id, receiptId: gr.id, receiptNo: gr.docNo, warehouseId: gr.warehouseId, qty: src.qty,
        goodsValue: src.netAmount.mul(gr.rate).toDecimalPlaces(2), allocAmount: DEC0, toCogs: false,
      });
    }
    const total = D(h.totalAmount).mul(D(h.rate)).toDecimalPlaces(2);
    const byQty = h.allocBy === 'qty';
    const weight = (l: Record<string, unknown>) => D(byQty ? l.qty : l.goodsValue);
    let sum = resolved.reduce((s, l) => s.add(weight(l)), D(0));
    // 权重合计为 0(如货值全为 0)时退化为平均分摊
    const w = (l: Record<string, unknown>) => (sum.gt(0) ? weight(l) : D(1));
    if (!sum.gt(0)) sum = D(resolved.length);
    let left = total;
    return resolved.map((l, i) => {
      const alloc = i === resolved.length - 1 ? left : total.mul(w(l)).div(sum).toDecimalPlaces(2);
      left = left.sub(alloc);
      return { ...l, allocAmount: alloc };
    });
  },
  validate: async (db, d) => {
    if (!D(d.totalAmount).gt(0)) throw new BizException('trade.lcTotal');
    const seen = new Set<string>();
    for (const l of d.lines ?? []) {
      const key = String(l.sourceLine);
      const gr = await db.goodsReceipt.findUnique({ where: { id: String(l.receiptId) }, include: { lines: { where: { id: key } } } });
      const src = gr?.lines[0];
      if (!gr || gr.status !== 'approved' || !src || src.itemId !== l.itemId || gr.warehouseId !== l.warehouseId || seen.has(key)) throw new BizException('trade.lcSource');
      seen.add(key);
    }
  },
  /**
   * 审批通过:每行若该物料 + 仓库当前结存数量 > 0,写一笔数量 0、金额 = 分摊费用的库存流水,移动加权单价自然抬高;
   * 结存数量 = 0(货已卖完)则标记 toCogs,不写库存流水,凭证直接记销售成本
   */
  onApproved: async (db, d) => {
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId: String(l.warehouseId) })));
    for (const l of d.lines ?? []) {
      const bal = await stockBalance(db, String(l.itemId), String(l.warehouseId));
      if (bal.qty.gt(0)) {
        await db.stockMove.create({
          data: {
            itemId: String(l.itemId), warehouseId: String(l.warehouseId), qty: D(0), amount: D(l.allocAmount), unitCost: D(0),
            docType: 'landed_cost', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
          },
        });
      } else {
        await db.landedCostLine.update({ where: { id: l.id }, data: { toCogs: true } });
      }
    }
  },
  app: { category: 'trade', icon: 'CarOutlined', color: '#fa8c16', sort: 4.8 },
  launchGroup: TRADE_GROUP,
};

export const TRADE_LOOP_DEFS = [salesReturn, purchaseReturn, stockCount, stockTransfer, landedCost];
