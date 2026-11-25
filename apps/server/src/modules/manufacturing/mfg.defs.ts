// ============================================================
// 制造业行业包单据(通用单据引擎配置)
// 业务链:
//   物料清单 BOM(审批后生效,同一产品取最近审批的一版)
//   生产工单 MO(必挂项目,保存时按 BOM 展开用料)──下推──▶ 生产领料单(出库,成本进在制品)
//                                                  └──下推──▶ 完工入库单(产品入库,结转完工成本)
//   缺料分析 /mfg/mrp:未完工工单的未领用料 − 库存 − 在途采购 − 已申请未下单 = 缺料,按项目一键生成采购申请草稿(mfg.module.ts)
// 成本口径(本位币):
//   在制品(材料)= 工单累计领料成本 − 已随完工结转的材料成本
//   完工材料成本 = 在制品 × 本次数量 ÷ 剩余未完工数量;最后一批(本次 = 剩余)取剩余全部,不留尾差
//   人工、制造费用由成本会计在完工入库单上填本次结转额(工资表挂制造项目记直接人工 5001.02,车间费用归集在制造费用 5101)
// ponytail: 工单用料严格取 BOM(换料要出新版 BOM),领料不得超工单需用量、完工不得超计划产量;
//           超领申请、生产退料、按工时自动分摊人工与制造费用以后再加
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { companyCurrency, deptCurrency } from '../../core/books';
import { currentCompanyId } from '../../core/request-context';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, ReviewFact, SectionMeta } from '../docengine/doc-def';
import { assertProjectActive } from '../engineering/contract-code';
import { issueCost, lockStock, stockBalance, unitCostOf } from '../trade/stock-cost';
import { allocate, returnToBatches } from '../trade/stock-batches';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const num = (v: unknown) => Number(v ?? 0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);

export const MFG_INDUSTRY = 'manufacturing';
export const MFG_GROUP = { code: 'manufacturing', nameZh: '生产制造部', nameEn: 'Manufacturing', color: '#2f54eb' };
export const mfgApp = (icon: string, sort: number) => ({ category: 'manufacturing', icon, color: '#2f54eb', sort });
export const MFG_SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '数量与成本', titleEn: 'Quantity & Cost' },
];

async function itemName(db: Prisma.TransactionClient, id: string) {
  return (await db.item.findUnique({ where: { id }, select: { nameZh: true } }))?.nameZh ?? id;
}

/** 生产单据一律记本位币(成本按移动加权平均是本位币;本位币 = 单据所属公司的本位币) */
async function assertBaseCurrency(db: Prisma.TransactionClient, d: DocRecord) {
  const baseCode = d.deptId ? await deptCurrency(db, String(d.deptId)) : await companyCurrency(db, currentCompanyId());
  if (d.currency !== baseCode) throw new BizException('eng.miCurrency', 400, { currency: baseCode });
}

/** 产品当前生效的 BOM:最近审批(单据日期、单号最大)的一版 */
export async function currentBom(db: Prisma.TransactionClient, productId: string) {
  return db.bom.findFirst({
    where: { productId, status: 'approved' }, orderBy: [{ docDate: 'desc' }, { docNo: 'desc' }], include: { lines: { orderBy: { seq: 'asc' } } },
  });
}

/** 单位产品用量(含损耗)= 明细用量 ÷ 基准数量 × (1 + 损耗率) */
export function unitQtyOf(line: { qty: Prisma.Decimal; lossRate: Prisma.Decimal }, baseQty: Prisma.Decimal) {
  return line.qty.div(baseQty.gt(0) ? baseQty : D(1)).mul(D(1).add(line.lossRate.div(100))).toDecimalPlaces(6);
}

/** 加锁读工单并校验:已审批、属于本单项目 */
export async function lockOrder(db: Prisma.TransactionClient, d: DocRecord) {
  if (!d.orderId) throw new BizException('mfg.moRequired');
  await lockRow(db, 'productionOrder', String(d.orderId));
  const mo = await db.productionOrder.findUnique({ where: { id: String(d.orderId) }, include: { lines: true } });
  if (!mo || mo.status !== 'approved') throw new BizException('mfg.moNotApproved');
  if (mo.projectId !== d.projectId) throw new BizException('doc.badSource');
  return mo;
}

// ---------------- 物料清单 BOM ----------------

export const bom: DocDef = {
  code: 'bom', nameZh: '物料清单', nameEn: 'Bill of Materials', prefix: 'BM', perm: 'mfg:bom',
  // 餐饮的菜品配方同样用 BOM(日结按配方扣原料)
  model: 'bom', lineModel: 'bomLine', sections: MFG_SECTIONS, industry: [MFG_INDUSTRY, 'catering', 'hospitality'],
  amountLabel: { zh: '参考材料成本', en: 'Reference Material Cost' },
  linesTitle: { titleZh: '用料明细(用量 = 生产「基准数量」个产品所需)', titleEn: 'Components (qty per base quantity of product)' },
  fields: [
    { key: 'productId', labelZh: '产品', labelEn: 'Product', type: 'ref', ref: 'item', required: true, section: 'basic', span: 12, list: true },
    { key: 'version', labelZh: '版本号', labelEn: 'Version', type: 'text', required: true, section: 'basic', list: true },
    { key: 'baseQty', labelZh: '基准数量', labelEn: 'Base Quantity', type: 'number', required: true, section: 'basic', precision: 3 },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Component', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'qty', labelZh: '用量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 4, aliases: ['数量', '单耗', 'Quantity'] },
    { key: 'lossRate', labelZh: '损耗率(%)', labelEn: 'Loss (%)', type: 'number', width: 100, precision: 2, aliases: ['损耗', 'Scrap', 'Loss'] },
    { key: 'price', labelZh: '参考单价', labelEn: 'Ref. Price', type: 'number', width: 120, precision: 4, aliases: ['单价', 'Price'] },
    { key: 'amount', labelZh: '参考金额', labelEn: 'Ref. Amount', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({
    productId: z.string().min(1).max(40), version: z.string().trim().min(1).max(30), baseQty: z.coerce.number().positive().max(1e9).default(1),
  }),
  lineSchema: z.object({
    itemId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9), lossRate: z.coerce.number().min(0).max(100).default(0),
    price: z.coerce.number().min(0).max(1e9).default(0), remark: optStr(200),
  }),
  defaults: () => ({ baseQty: 1, version: 'V1.0' }),
  title: (d) => `BOM ${d.version ?? ''}`.trim(),
  /** 产品不能出现在自己的用料里;同一物料不重复;同一产品版本号不重复(作废的除外) */
  validate: async (db, d) => {
    const seen = new Set<string>();
    for (const l of d.lines ?? []) {
      const id = String(l.itemId);
      if (id === d.productId) throw new BizException('mfg.bomSelf');
      if (seen.has(id)) throw new BizException('mfg.bomDupItem', 400, { item: await itemName(db, id) });
      seen.add(id);
    }
    const dup = await db.bom.findFirst({
      where: { productId: String(d.productId), version: String(d.version), id: { not: d.id }, status: { in: ['approving', 'approved'] } }, select: { docNo: true },
    });
    if (dup) throw new BizException('mfg.bomDupVersion', 400, { version: String(d.version), docNo: dup.docNo });
  },
  app: mfgApp('PartitionOutlined', 1),
  launchGroup: MFG_GROUP,
};

// ---------------- 生产工单 MO ----------------

export const productionOrder: DocDef = {
  code: 'production_order', nameZh: '生产工单', nameEn: 'Production Order', prefix: 'MO', perm: 'mfg:mo',
  model: 'productionOrder', lineModel: 'productionOrderLine', sections: MFG_SECTIONS, industry: MFG_INDUSTRY, linesOptional: true, lineEdit: 'none',
  amountLabel: { zh: '预计材料成本', en: 'Estimated Material Cost' },
  linesTitle: { titleZh: '用料(保存时按产品当前生效的 BOM 自动展开)', titleEn: 'Materials (expanded from the current BOM on save)' },
  fields: [
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'productId', labelZh: '产品', labelEn: 'Product', type: 'ref', ref: 'item', required: true, section: 'basic', span: 12, list: true },
    { key: 'qty', labelZh: '计划产量', labelEn: 'Planned Qty', type: 'number', required: true, section: 'basic', precision: 3, list: true },
    {
      key: 'mode', labelZh: '生产方式', labelEn: 'Production Mode', type: 'select', required: true, section: 'basic', list: true,
      options: [{ value: 'make', labelZh: '自制', labelEn: 'In-house' }, { value: 'subcontract', labelZh: '委外加工', labelEn: 'Subcontract' }],
    },
    { key: 'supplierId', labelZh: '加工商', labelEn: 'Subcontractor', type: 'ref', ref: 'partner', refFilter: { kind: 'supplier' }, section: 'basic', span: 12, showWhen: { field: 'mode', equals: 'subcontract' }, requiredWhenShown: true },
    { key: 'processPrice', labelZh: '加工单价(不含材料)', labelEn: 'Processing Price (excl. materials)', type: 'number', section: 'basic', precision: 4, showWhen: { field: 'mode', equals: 'subcontract' }, requiredWhenShown: true },
    { key: 'warehouseId', labelZh: '完工入库仓库', labelEn: 'Finished Goods Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic' },
    { key: 'planStart', labelZh: '计划开工', labelEn: 'Planned Start', type: 'date', section: 'basic', list: true },
    { key: 'planEnd', labelZh: '计划完工', labelEn: 'Planned Finish', type: 'date', section: 'basic' },
    { key: 'bomId', labelZh: 'BOM', labelEn: 'BOM', type: 'ref', ref: 'doc:bom', readonly: true, section: 'biz' },
    { key: 'completedQty', labelZh: '已完工入库', labelEn: 'Completed Qty', type: 'number', readonly: true, section: 'biz', precision: 3, list: true },
    { key: 'materialCost', labelZh: '累计领料成本', labelEn: 'Material Issued', type: 'money', readonly: true, section: 'biz' },
    { key: 'transferredCost', labelZh: '已结转完工(材料)', labelEn: 'Transferred to FG (materials)', type: 'money', readonly: true, section: 'biz' },
    { key: 'labourCost', labelZh: '已分摊人工', labelEn: 'Labour Allocated', type: 'money', readonly: true, section: 'biz' },
    { key: 'overheadCost', labelZh: '已分摊制造费用', labelEn: 'Overhead Allocated', type: 'money', readonly: true, section: 'biz' },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Material', type: 'ref', ref: 'item', readonly: true, width: 220 },
    { key: 'unitQty', labelZh: '单位用量(含损耗)', labelEn: 'Per Unit (incl. loss)', type: 'number', readonly: true, width: 140, precision: 6 },
    { key: 'qty', labelZh: '需用量', labelEn: 'Required', type: 'number', readonly: true, width: 110, precision: 3 },
    { key: 'issuedQty', labelZh: '已领用', labelEn: 'Issued', type: 'number', readonly: true, width: 110, precision: 3 },
    { key: 'price', labelZh: '参考单价', labelEn: 'Ref. Price', type: 'number', readonly: true, width: 110, precision: 4 },
    { key: 'amount', labelZh: '预计金额', labelEn: 'Est. Amount', type: 'money', readonly: true, width: 130 },
  ],
  headerSchema: z.object({
    projectId: z.string().min(1).max(40), productId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9),
    warehouseId: z.string().min(1).max(40), planStart: optDate, planEnd: optDate,
    mode: z.enum(['make', 'subcontract']).default('make'), supplierId: optId, processPrice: z.coerce.number().min(0).max(1e9).nullish().transform((v) => v ?? 0),
  }),
  // 用料只由 BOM 展开,不接受前端传入的用量;这里只是让明细能通过校验,computeLines 会整体重算
  lineSchema: z.object({ itemId: z.string().max(40).optional() }).passthrough(),
  /** 用料 = 产品当前 BOM 展开:需用量 = 单位用量(含损耗)× 计划产量,四舍五入到 0.001 */
  computeLines: async (db, h) => {
    if (!h.productId) return [];
    const b = await currentBom(db, String(h.productId));
    if (!b) throw new BizException('mfg.noBom', 400, { item: await itemName(db, String(h.productId)) });
    const qty = D(h.qty);
    return b.lines.map((l, i) => {
      const unitQty = unitQtyOf(l, b.baseQty);
      return { seq: i + 1, itemId: l.itemId, unitQty, qty: unitQty.mul(qty).toDecimalPlaces(3), issuedQty: 0, price: l.price };
    });
  },
  computeHeader: async (db, h) => {
    const b = h.productId ? await currentBom(db, String(h.productId)) : null;
    // 自制工单不留加工商与加工单价
    return { bomId: b?.id ?? null, ...(h.mode === 'subcontract' ? {} : { supplierId: null, processPrice: 0 }) };
  },
  title: (d) => `生产工单 ${d.docNo ?? ''}`.trim(),
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    await assertBaseCurrency(db, d);
    if (!d.bomId) throw new BizException('mfg.noBom', 400, { item: await itemName(db, String(d.productId)) });
    if (d.mode === 'subcontract') {
      const sup = d.supplierId ? await db.partner.findUnique({ where: { id: String(d.supplierId) }, select: { isActive: true, kinds: true } }) : null;
      if (!sup || !sup.isActive || !sup.kinds.includes('supplier') || !D(d.processPrice).gt(0)) throw new BizException('mfg.subcontractInfo');
    }
    // 读库后是 Date、保存时是字符串,统一按时间戳比较
    if (d.planStart && d.planEnd && new Date(d.planEnd as string).getTime() < new Date(d.planStart as string).getTime()) throw new BizException('mfg.badPlanDate');
  },
  progress: (d) => [
    { labelZh: '完工入库', labelEn: 'Completed', done: num(d.completedQty), total: num(d.qty) },
    {
      labelZh: '领料(按需用量)', labelEn: 'Materials issued',
      done: (d.lines ?? []).reduce((s, l) => s + Math.min(num(l.issuedQty), num(l.qty)), 0),
      total: (d.lines ?? []).reduce((s, l) => s + num(l.qty), 0),
    },
  ],
  pushTo: [
    {
      target: 'production_issue', labelZh: '生产领料', labelEn: 'Issue Materials',
      // 带出全部用料行:未领足的默认填剩余量,已领足的为 0(需要超领时直接填数量,并填超领原因);数量为 0 的行保存时剔除
      map: (d) => ({
        header: { orderId: d.id, projectId: d.projectId, warehouseId: null },
        lines: num(d.completedQty) >= num(d.qty) ? [] : (d.lines ?? [])
          .map((l) => ({ sourceLine: l.id, itemId: l.itemId, qty: Math.max(0, Number((num(l.qty) - num(l.issuedQty)).toFixed(3))), price: 0 })),
      }),
    },
    {
      // 报工:带一行空白工序,填工序 / 人员 / 工时
      target: 'work_report', labelZh: '报工', labelEn: 'Report Hours',
      map: (d) => ({ header: { orderId: d.id, projectId: d.projectId }, lines: [{ operation: '', workerId: null, hours: null, doneQty: null }] }),
    },
    {
      target: 'production_receipt', labelZh: '完工入库', labelEn: 'Receive Finished Goods',
      map: (d) => {
        const left = Number((num(d.qty) - num(d.completedQty)).toFixed(3));
        return {
          header: { orderId: d.id, projectId: d.projectId, warehouseId: d.warehouseId },
          lines: left > 0 ? [{ itemId: d.productId, qty: left, price: 0 }] : [],
        };
      },
    },
  ],
  defaults: () => ({ qty: 1, mode: 'make' }),
  app: mfgApp('ToolOutlined', 2),
  launchGroup: MFG_GROUP,
};

// ---------------- 生产领料单 ----------------

/** 本单各工单用料行的超领情况:累计领用(已领 + 本次)超出需用量的部分 */
async function overIssues(db: Prisma.TransactionClient, d: DocRecord, mo: { lines: { id: string; itemId: string; qty: Prisma.Decimal; issuedQty: Prisma.Decimal }[] }) {
  const want = new Map<string, Prisma.Decimal>();
  for (const l of d.lines ?? []) want.set(String(l.sourceLine), (want.get(String(l.sourceLine)) ?? D(0)).add(D(l.qty)));
  const out: { item: string; over: Prisma.Decimal; left: Prisma.Decimal }[] = [];
  for (const [lineId, qty] of want) {
    const src = mo.lines.find((x) => x.id === lineId);
    if (!src) continue;
    // 审批通过后已领用已含本单,按「审批前」口径算
    const before = d.status === 'approved' ? src.issuedQty.sub(qty) : src.issuedQty;
    const left = Prisma.Decimal.max(D(0), src.qty.sub(before));
    if (qty.gt(left)) out.push({ item: await itemName(db, src.itemId), over: qty.sub(left), left });
  }
  return out;
}

/** 领料限额:每个工单用料行累计领用不超过需用量,超领须填超领原因;同时校验仓库结存 */
async function checkIssue(db: Prisma.TransactionClient, d: DocRecord) {
  const mo = await lockOrder(db, d);
  if (mo.completedQty.gte(mo.qty)) throw new BizException('mfg.moDone', 400, { docNo: mo.docNo });
  const want = new Map<string, Prisma.Decimal>();
  for (const l of d.lines ?? []) {
    const src = mo.lines.find((x) => x.id === l.sourceLine);
    if (!src || src.itemId !== l.itemId) throw new BizException('doc.badSource');
    want.set(src.id, (want.get(src.id) ?? D(0)).add(D(l.qty)));
  }
  const over = await overIssues(db, d, mo);
  if (over.length && !String(d.overReason ?? '').trim()) throw new BizException('mfg.overIssue', 400, { item: over[0].item, left: over[0].left.toString() });
  const warehouseId = String(d.warehouseId);
  await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
  const byItem = new Map<string, Prisma.Decimal>();
  for (const l of d.lines ?? []) byItem.set(String(l.itemId), (byItem.get(String(l.itemId)) ?? D(0)).add(D(l.qty)));
  for (const [itemId, qty] of byItem) {
    const available = (await stockBalance(db, itemId, warehouseId)).qty;
    if (qty.gt(available)) throw new BizException('trade.stockShort', 400, { item: await itemName(db, itemId), available: available.toString(), need: qty.toString() });
  }
  return mo;
}

export const productionIssue: DocDef = {
  code: 'production_issue', nameZh: '生产领料单', nameEn: 'Production Issue', prefix: 'LL', perm: 'mfg:ll',
  model: 'productionIssue', lineModel: 'productionIssueLine', sections: MFG_SECTIONS, industry: MFG_INDUSTRY, lineEdit: 'removeOnly',
  amountLabel: { zh: '出库成本(审批后)', en: 'Issue Cost (on approval)' },
  fields: [
    { key: 'orderId', labelZh: '生产工单', labelEn: 'Production Order', type: 'ref', ref: 'doc:production_order', required: true, readonly: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic', list: true },
    { key: 'warehouseId', labelZh: '发料仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', list: true },
    { key: 'receiverId', labelZh: '领料人', labelEn: 'Received By', type: 'ref', ref: 'user', section: 'basic' },
    { key: 'overReason', labelZh: '超领原因(超出工单需用量时必填)', labelEn: 'Over-issue Reason (required when exceeding the requirement)', type: 'text', section: 'biz', span: 24 },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Material', type: 'ref', ref: 'item', required: true, readonly: true, width: 220 },
    { key: 'qty', labelZh: '领用数量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 3 },
    { key: 'returnedQty', labelZh: '已退料', labelEn: 'Returned', type: 'number', readonly: true, width: 100, precision: 3 },
    { key: 'price', labelZh: '出库单价(审批后)', labelEn: 'Unit Cost (on approval)', type: 'number', readonly: true, width: 130, precision: 4 },
    { key: 'amount', labelZh: '出库成本', labelEn: 'Cost', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({
    orderId: z.string().min(1).max(40), projectId: z.string().min(1).max(40), warehouseId: z.string().min(1).max(40), receiverId: optId,
    overReason: optStr(500),
  }),
  // 单价不由填单人决定,审批通过时按移动加权平均回写;下推带出的 0 数量行(已领足、没打算超领)保存时剔除
  dropZeroQty: true,
  lineSchema: z.object({
    sourceLine: z.string().min(1).max(40), itemId: z.string().min(1).max(40), qty: z.coerce.number().min(0).max(1e9),
    price: z.unknown().optional().transform(() => 0), remark: optStr(200),
  }),
  defaults: (u) => ({ receiverId: u.id }),
  title: (d) => `生产领料 ${d.docNo ?? ''}`.trim(),
  validate: async (db, d) => {
    await assertBaseCurrency(db, d);
    await checkIssue(db, d);
  },
  /** 审批通过:逐行出库(移动加权平均),回写单价与成本;工单用料行已领用 +、工单累计领料成本 + */
  onApproved: async (db, d) => {
    const mo = await checkIssue(db, d);
    const warehouseId = String(d.warehouseId);
    let total = D(0);
    for (const l of d.lines ?? []) {
      const qty = D(l.qty);
      const cost = await issueCost(db, String(l.itemId), warehouseId, qty);
      const unit = unitCostOf(cost, qty);
      await db.stockMove.create({
        data: {
          itemId: String(l.itemId), warehouseId, qty: qty.neg(), amount: cost.neg(), unitCost: unit,
          docType: 'production_issue', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
        },
      });
      await db.productionIssueLine.update({ where: { id: l.id }, data: { price: unit, amount: cost } });
      await db.productionOrderLine.update({ where: { id: String(l.sourceLine) }, data: { issuedQty: { increment: qty } } });
      await allocate(db, { warehouseId, itemId: String(l.itemId), qty, outDocType: 'production_issue', outDocId: d.id, outDocNo: String(d.docNo), outLineId: l.id });
      total = total.add(cost);
    }
    await db.productionIssue.update({ where: { id: d.id }, data: { totalAmount: total, baseAmount: total } });
    await db.productionOrder.update({ where: { id: mo.id }, data: { materialCost: { increment: total } } });
  },
  pushTo: [{
    target: 'production_return', labelZh: '生产退料', labelEn: 'Return Materials',
    map: (d) => ({
      header: { issueId: d.id, orderId: d.orderId, projectId: d.projectId, warehouseId: d.warehouseId },
      lines: (d.lines ?? [])
        .map((l) => ({ sourceLine: l.id, itemId: l.itemId, qty: Number((num(l.qty) - num(l.returnedQty)).toFixed(3)), price: num(l.price) }))
        .filter((l) => l.qty > 0),
    }),
  }],
  app: mfgApp('ExportOutlined', 3),
  launchGroup: MFG_GROUP,
};

// ---------------- 生产退料单 ----------------

/**
 * 退料校验:来源领料单已审批且与本单同工单同仓库;退料不超过该行未退数量、单价等于原出库单价;
 * 工单已全部完工不能退(在制品已结转完);退回成本不能超过工单剩余在制品(累计领料 − 已结转)
 */
async function checkReturn(db: Prisma.TransactionClient, d: DocRecord) {
  const mo = await lockOrder(db, d);
  const iss = await db.productionIssue.findUnique({ where: { id: String(d.issueId) }, include: { lines: true } });
  if (!iss || iss.status !== 'approved' || iss.orderId !== mo.id || iss.warehouseId !== d.warehouseId) throw new BizException('mfg.returnSource');
  if (mo.completedQty.gte(mo.qty)) throw new BizException('mfg.returnDone', 400, { docNo: mo.docNo });
  const want = new Map<string, Prisma.Decimal>();
  let amount = D(0);
  for (const l of d.lines ?? []) {
    const src = iss.lines.find((x) => x.id === l.sourceLine);
    if (!src || src.itemId !== l.itemId || !src.price.equals(D(l.price))) throw new BizException('mfg.returnSource');
    want.set(src.id, (want.get(src.id) ?? D(0)).add(D(l.qty)));
    amount = amount.add(D(l.qty).mul(src.price).toDecimalPlaces(2));
  }
  for (const [lineId, qty] of want) {
    const src = iss.lines.find((x) => x.id === lineId)!;
    await lockRow(db, 'productionIssueLine', lineId);
    const fresh = await db.productionIssueLine.findUnique({ where: { id: lineId }, select: { returnedQty: true } });
    const before = d.status === 'approved' ? fresh!.returnedQty.sub(qty) : fresh!.returnedQty;
    const left = src.qty.sub(before);
    if (qty.gt(left)) throw new BizException('trade.overQty', 400, { item: await itemName(db, src.itemId), left: left.toString() });
  }
  const wip = mo.materialCost.sub(mo.transferredCost);
  if (d.status !== 'approved' && amount.gt(wip)) throw new BizException('mfg.returnOverWip', 400, { wip: wip.toString() });
  return { mo, iss };
}

export const productionReturn: DocDef = {
  code: 'production_return', nameZh: '生产退料单', nameEn: 'Production Return', prefix: 'TL', perm: 'mfg:tl',
  model: 'productionReturn', lineModel: 'productionReturnLine', sections: MFG_SECTIONS, industry: MFG_INDUSTRY, lineEdit: 'removeOnly',
  amountLabel: { zh: '冲减在制品成本', en: 'WIP Cost Reversed' },
  fields: [
    { key: 'issueId', labelZh: '来源领料单', labelEn: 'Source Issue', type: 'ref', ref: 'doc:production_issue', required: true, readonly: true, section: 'basic', list: true },
    { key: 'orderId', labelZh: '生产工单', labelEn: 'Production Order', type: 'ref', ref: 'doc:production_order', required: true, readonly: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic' },
    { key: 'warehouseId', labelZh: '退回仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', required: true, readonly: true, section: 'basic' },
    { key: 'reason', labelZh: '退料原因', labelEn: 'Reason', type: 'text', required: true, section: 'biz', span: 24, list: true },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Material', type: 'ref', ref: 'item', required: true, readonly: true, width: 220 },
    { key: 'qty', labelZh: '退料数量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 3 },
    { key: 'price', labelZh: '原出库单价', labelEn: 'Issue Cost', type: 'number', readonly: true, width: 130, precision: 4 },
    { key: 'amount', labelZh: '冲减成本', labelEn: 'Cost Reversed', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({
    issueId: z.string().min(1).max(40), orderId: z.string().min(1).max(40), projectId: z.string().min(1).max(40),
    warehouseId: z.string().min(1).max(40), reason: z.string().trim().min(1).max(200),
  }),
  lineSchema: z.object({
    sourceLine: z.string().min(1).max(40), itemId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9),
    price: z.coerce.number().min(0).max(1e9), remark: optStr(200),
  }),
  title: (d) => `生产退料 ${d.reason ?? ''}`.trim(),
  validate: async (db, d) => {
    await assertBaseCurrency(db, d);
    await checkReturn(db, d);
  },
  /** 审批通过:按原出库单价入库;回写领料单已退料;工单用料行已领用 −、累计领料成本 −(在制品减少) */
  onApproved: async (db, d) => {
    const { mo } = await checkReturn(db, d);
    const warehouseId = String(d.warehouseId);
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
    let total = D(0);
    for (const l of d.lines ?? []) {
      const qty = D(l.qty);
      await db.stockMove.create({
        data: {
          itemId: String(l.itemId), warehouseId, qty, amount: D(l.amount), unitCost: D(l.price),
          docType: 'production_return', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
        },
      });
      const src = await db.productionIssueLine.update({ where: { id: String(l.sourceLine) }, data: { returnedQty: { increment: qty } } });
      await db.productionOrderLine.update({ where: { id: src.sourceLine }, data: { issuedQty: { decrement: qty } } });
      await returnToBatches(db, String(l.sourceLine), qty);
      total = total.add(D(l.amount));
    }
    await db.productionOrder.update({ where: { id: mo.id }, data: { materialCost: { decrement: total } } });
  },
  app: mfgApp('RollbackOutlined', 4),
  launchGroup: MFG_GROUP,
};

// ---------------- 完工入库单 ----------------

type MoCost = {
  qty: Prisma.Decimal; completedQty: Prisma.Decimal; materialCost: Prisma.Decimal; transferredCost: Prisma.Decimal;
  labourCost: Prisma.Decimal; transferredLabour: Prisma.Decimal; overheadCost: Prisma.Decimal; transferredOverhead: Prisma.Decimal;
  mode: string; processPrice: Prisma.Decimal;
};

/** 剩余在制品按数量比例结转:剩余 × 本次 ÷ 剩余数量;本次 = 剩余时取剩余全部,不留尾差 */
function prorate(total: Prisma.Decimal, done: Prisma.Decimal, leftQty: Prisma.Decimal, qty: Prisma.Decimal) {
  const wip = total.sub(done);
  if (leftQty.lte(0) || wip.lte(0)) return D(0);
  if (qty.gte(leftQty)) return wip;
  return wip.mul(qty).div(leftQty).toDecimalPlaces(2);
}

/**
 * 本次完工成本:材料、人工、制造费用都按工单剩余在制品比例结转;委外工单另加加工费 = 数量 × 加工单价
 * (委外工单不报工、不参与分摊,人工与制造费用为 0)
 */
export function completionCost(mo: MoCost, qty: Prisma.Decimal) {
  const leftQty = mo.qty.sub(mo.completedQty);
  const material = prorate(mo.materialCost, mo.transferredCost, leftQty, qty);
  const labour = prorate(mo.labourCost, mo.transferredLabour, leftQty, qty);
  const overhead = prorate(mo.overheadCost, mo.transferredOverhead, leftQty, qty);
  const fee = mo.mode === 'subcontract' ? qty.mul(mo.processPrice).toDecimalPlaces(2) : D(0);
  return { material, labour, overhead, fee, total: material.add(labour).add(overhead).add(fee) };
}

async function checkReceipt(db: Prisma.TransactionClient, d: DocRecord) {
  const mo = await lockOrder(db, d);
  const lines = d.lines ?? [];
  if (lines.length !== 1 || lines[0].itemId !== mo.productId) throw new BizException('mfg.receiptLine');
  const left = mo.qty.sub(mo.completedQty);
  if (D(lines[0].qty).gt(left)) throw new BizException('mfg.overComplete', 400, { docNo: mo.docNo, left: left.toString() });
  return mo;
}

export const productionReceipt: DocDef = {
  code: 'production_receipt', nameZh: '完工入库单', nameEn: 'Production Receipt', prefix: 'WG', perm: 'mfg:wg',
  model: 'productionReceipt', lineModel: 'productionReceiptLine', sections: MFG_SECTIONS, industry: MFG_INDUSTRY, lineEdit: 'none',
  amountLabel: { zh: '完工成本(审批后)', en: 'Finished Goods Cost (on approval)' },
  linesTitle: { titleZh: '完工产品', titleEn: 'Finished Product' },
  fields: [
    { key: 'orderId', labelZh: '生产工单', labelEn: 'Production Order', type: 'ref', ref: 'doc:production_order', required: true, readonly: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic', list: true },
    { key: 'warehouseId', labelZh: '入库仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', list: true },
    { key: 'materialCost', labelZh: '结转材料(审批后)', labelEn: 'Materials (on approval)', type: 'money', readonly: true, section: 'biz' },
    { key: 'labourCost', labelZh: '结转直接人工(审批后)', labelEn: 'Direct Labour (on approval)', type: 'money', readonly: true, section: 'biz' },
    { key: 'overheadCost', labelZh: '结转制造费用(审批后)', labelEn: 'Overhead (on approval)', type: 'money', readonly: true, section: 'biz' },
    { key: 'processFee', labelZh: '委外加工费(审批后)', labelEn: 'Processing Fee (on approval)', type: 'money', readonly: true, section: 'biz' },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '产品', labelEn: 'Product', type: 'ref', ref: 'item', required: true, readonly: true, width: 220 },
    { key: 'qty', labelZh: '完工数量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 3 },
    { key: 'price', labelZh: '单位成本(审批后)', labelEn: 'Unit Cost (on approval)', type: 'number', readonly: true, width: 130, precision: 4 },
    { key: 'amount', labelZh: '完工成本', labelEn: 'Cost', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({
    orderId: z.string().min(1).max(40), projectId: z.string().min(1).max(40), warehouseId: z.string().min(1).max(40),
  }),
  lineSchema: z.object({
    itemId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9), price: z.unknown().optional().transform(() => 0), remark: optStr(200),
  }),
  title: (d) => `完工入库 ${d.docNo ?? ''}`.trim(),
  validate: async (db, d) => {
    await assertBaseCurrency(db, d);
    await checkReceipt(db, d);
  },
  /**
   * 审批通过:材料 / 人工 / 制造费用按剩余在制品比例结转(委外另加加工费)= 完工成本;产品按完工成本入库(移动加权平均);
   * 回写工单已完工数量与各项已结转成本
   */
  onApproved: async (db, d) => {
    const mo = await checkReceipt(db, d);
    const line = d.lines![0];
    const qty = D(line.qty);
    const c = completionCost(mo, qty);
    const total = c.total;
    const unit = unitCostOf(total, qty);
    const warehouseId = String(d.warehouseId);
    await lockStock(db, [{ itemId: mo.productId, warehouseId }]);
    await db.stockMove.create({
      data: {
        itemId: mo.productId, warehouseId, qty, amount: total, unitCost: unit,
        docType: 'production_receipt', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
      },
    });
    await db.productionReceiptLine.update({ where: { id: line.id }, data: { price: unit, amount: total } });
    await db.productionReceipt.update({
      where: { id: d.id },
      data: { materialCost: c.material, labourCost: c.labour, overheadCost: c.overhead, processFee: c.fee, totalAmount: total, baseAmount: total },
    });
    await db.productionOrder.update({
      where: { id: mo.id },
      data: { completedQty: { increment: qty }, transferredCost: { increment: c.material }, transferredLabour: { increment: c.labour }, transferredOverhead: { increment: c.overhead } },
    });
  },
  app: mfgApp('ImportOutlined', 4),
  launchGroup: MFG_GROUP,
};

// ---------------- 审核时的系统核对 ----------------

const fmt = (v: Prisma.Decimal | number) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 });

export const MFG_REVIEW: Record<string, (db: Prisma.TransactionClient, d: DocRecord) => Promise<ReviewFact[]>> = {
  /** 领料:超领的物料与数量(红),附超领原因;没有超领给绿 */
  production_issue: async (db, d) => {
    const mo = d.orderId ? await db.productionOrder.findUnique({ where: { id: String(d.orderId) }, include: { lines: true } }) : null;
    if (!mo) return [];
    const over = await overIssues(db, d, mo);
    if (!over.length) return [{ level: 'ok', zh: `领用数量均在工单 ${mo.docNo} 需用量以内`, en: `All quantities are within the requirement of order ${mo.docNo}` }];
    const list = over.map((o) => `${o.item} 超 ${fmt(o.over)}`).join(';');
    return [{ level: 'risk', zh: `超领:${list}。原因:${d.overReason ?? '未填'}`, en: `Over-issue: ${list}. Reason: ${d.overReason ?? '-'}` }];
  },
  /** 工单:BOM 版本、各物料库存够不够(不够的黄) */
  production_order: async (db, d) => {
    const out: ReviewFact[] = [];
    const b = d.bomId ? await db.bom.findUnique({ where: { id: String(d.bomId) }, select: { docNo: true, version: true } }) : null;
    if (b) out.push({ level: 'ok', zh: `用料按 BOM ${b.docNo}(${b.version})展开`, en: `Materials expanded from BOM ${b.docNo} (${b.version})` });
    const short: string[] = [];
    for (const l of d.lines ?? []) {
      const agg = await db.stockMove.aggregate({ where: { itemId: String(l.itemId) }, _sum: { qty: true } });
      const have = D(agg._sum.qty);
      const need = D(l.qty).sub(D(l.issuedQty));
      if (need.gt(have)) short.push(`${await itemName(db, String(l.itemId))} 缺 ${fmt(need.sub(have))}`);
    }
    out.push(short.length
      ? { level: 'warn', zh: `库存不足:${short.join(';')}(可在缺料分析里一键生成采购申请)`, en: `Short of stock: ${short.join('; ')} (use the shortage analysis to raise requisitions)` }
      : { level: 'ok', zh: '各物料现有库存足够本工单领用', en: 'Stock covers all materials of this order' });
    return out;
  },
  /** 完工入库:工单还没领料(红)、领料不足完工比例(黄)、本次将结转的材料成本 */
  production_receipt: async (db, d) => {
    const mo = d.orderId ? await db.productionOrder.findUnique({ where: { id: String(d.orderId) }, include: { lines: true } }) : null;
    const line = d.lines?.[0];
    if (!mo || !line) return [];
    const out: ReviewFact[] = [];
    const qty = D(line.qty);
    if (mo.materialCost.lte(0)) out.push({ level: 'risk', zh: `工单 ${mo.docNo} 还没有领料,完工成本将只有人工与制造费用`, en: `Order ${mo.docNo} has no materials issued; the cost will only include labour and overhead` });
    const doneAfter = mo.completedQty.add(qty);
    const lacking = mo.lines.filter((l) => l.issuedQty.lt(l.unitQty.mul(doneAfter).toDecimalPlaces(3)));
    if (mo.materialCost.gt(0) && lacking.length) {
      const names = await Promise.all(lacking.slice(0, 5).map((l) => itemName(db, l.itemId)));
      out.push({ level: 'warn', zh: `累计完工 ${fmt(doneAfter)} 所需的用料尚未领足:${names.join('、')}`, en: `Materials for ${fmt(doneAfter)} completed units are not fully issued: ${names.join(', ')}` });
    }
    if (d.status !== 'approved') {
      const c = completionCost(mo, qty);
      const fee = c.fee.gt(0) ? `、委外加工费 ${fmt(c.fee)}` : '';
      out.push({
        level: 'ok', money: true,
        zh: `本次预计结转材料 ${fmt(c.material)}、人工 ${fmt(c.labour)}、制造费用 ${fmt(c.overhead)}${fee},合计 ${fmt(c.total)}(剩余在制品按数量比例)`,
        en: `Estimated transfer: materials ${fmt(c.material)}, labour ${fmt(c.labour)}, overhead ${fmt(c.overhead)}${c.fee.gt(0) ? `, processing fee ${fmt(c.fee)}` : ''}, total ${fmt(c.total)}`,
      });
    }
    return out;
  },
};

export const MFG_DEFS: DocDef[] = [bom, productionOrder, productionIssue, productionReturn, productionReceipt];
