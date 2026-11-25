// ============================================================
// 餐饮行业包(餐厅 / 食堂 / 中央厨房;酒店的餐饮部同样可用),建在门店运营底座之上
//   菜品配方:沿用物料清单 BOM(产品 = 菜品,用料 = 食材 / 半成品,含损耗率);门店「按配方扣原料」时日结单按配方扣库存(理论耗用)
//   中央厨房加工单 JG:按配方把原料加工成半成品 / 成品,同一仓库原料出、产出入,成本 = 耗用原料的移动加权成本;
//     配送到门店用零售包的门店要货单 → 调拨单
//   厨房领用单 LY:食堂 / 门店从仓库领用食材(团餐耗用、厨房日常耗用、报损),记主营业务成本
//   团餐结算单 TC:按日期 × 餐别 × 份数 × 餐标与客户结算,单价填 0 按「团餐餐标」带出;同一客户同一天同一餐别不能重复结算
// 凭证见 finance/posting.ts kitchen_issue / group_meal;加工单是库存内部转换,不出凭证
// 菜品成本卡与菜单分析、理论与实际用料差异见 catering.module.ts
// ponytail: 加工按配方理论用量出料,实际出成率差异靠盘点体现;团餐的食材按领用记成本,不按配方算理论耗用
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { DocDef, DocRecord, ReviewFact, SectionMeta } from '../docengine/doc-def';
import { currentBom, unitQtyOf } from '../manufacturing/mfg.defs';
import { allocate } from '../trade/stock-batches';
import { issueCost, lockStock, stockBalance, unitCostOf } from '../trade/stock-cost';
import { TAX_HEADER_FIELDS, taxLineColumns } from '../trade/trade.defs';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const day = (v: unknown) => (v instanceof Date ? v : new Date(`${String(v).slice(0, 10)}T00:00:00.000Z`));
const iso = (v: unknown) => day(v).toISOString().slice(0, 10);

/** 餐饮包开放的行业(酒店的餐饮部同样用) */
export const CATERING_INDUSTRIES = ['catering', 'hospitality'];
const GROUP = { code: 'catering', nameZh: '餐饮业务', nameEn: 'Catering', color: '#eb2f96' };
const app = (icon: string, sort: number) => ({ category: 'catering', icon, color: '#eb2f96', sort });
const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '金额与说明', titleEn: 'Amounts' },
];
const LIVE = ['approving', 'approved'];

export const MEAL_TYPES = [
  { value: 'breakfast', labelZh: '早餐', labelEn: 'Breakfast' },
  { value: 'lunch', labelZh: '午餐', labelEn: 'Lunch' },
  { value: 'dinner', labelZh: '晚餐', labelEn: 'Dinner' },
  { value: 'supper', labelZh: '夜宵', labelEn: 'Supper' },
  { value: 'other', labelZh: '其他', labelEn: 'Other' },
];
export const MEAL_TYPE_VALUES = ['breakfast', 'lunch', 'dinner', 'supper', 'other'] as const;
const mealName = (v: unknown) => MEAL_TYPES.find((m) => m.value === v)?.labelZh ?? String(v);

async function itemName(db: Prisma.TransactionClient, id: string) {
  return (await db.item.findUnique({ where: { id }, select: { nameZh: true } }))?.nameZh ?? id;
}

async function activeStore(db: Prisma.TransactionClient, storeId: unknown) {
  const s = storeId ? await db.store.findUnique({ where: { id: String(storeId) } }) : null;
  if (!s || !s.isActive) throw new BizException('store.storeInvalid');
  return s;
}

async function activeWarehouse(db: Prisma.TransactionClient, id: unknown) {
  const w = id ? await db.warehouse.findUnique({ where: { id: String(id) }, select: { isActive: true } }) : null;
  if (!w?.isActive) throw new BizException('catering.warehouseInvalid');
}

/** 物料不能是服务项目 */
async function stockItem(db: Prisma.TransactionClient, id: string) {
  const it = await db.item.findUnique({ where: { id }, select: { isActive: true, isService: true, nameZh: true } });
  if (!it || !it.isActive || it.isService) throw new BizException('catering.itemInvalid', 400, { item: it?.nameZh ?? id });
}

// ---------------- 中央厨房加工单 ----------------

/**
 * 按行顺序模拟出入库:每行按配方耗用原料(须够),再把产出加进可用量(后面的行可以用前面行加工出的半成品)。
 * write = true 时真实出入库,回写行成本与单据成本
 */
async function runProduction(db: Prisma.TransactionClient, d: DocRecord, write: boolean) {
  const wh = String(d.warehouseId);
  const lines = d.lines ?? [];
  const plans: { line: (typeof lines)[number]; parts: { itemId: string; qty: Prisma.Decimal }[] }[] = [];
  for (const l of lines) {
    await stockItem(db, String(l.itemId));
    const bom = await currentBom(db, String(l.itemId));
    if (!bom) throw new BizException('catering.noRecipe', 400, { item: await itemName(db, String(l.itemId)) });
    plans.push({ line: l, parts: bom.lines.map((b) => ({ itemId: b.itemId, qty: unitQtyOf(b, bom.baseQty).mul(D(l.qty)).toDecimalPlaces(3) })).filter((p) => p.qty.gt(0)) });
  }
  const ids = [...new Set(plans.flatMap((p) => [...p.parts.map((x) => x.itemId), String(p.line.itemId)]))];
  await lockStock(db, ids.map((itemId) => ({ itemId, warehouseId: wh })));
  const avail = new Map<string, Prisma.Decimal>();
  const have = async (id: string) => avail.get(id) ?? (await stockBalance(db, id, wh)).qty;
  let total = ZERO;
  for (const { line, parts } of plans) {
    let cost = ZERO;
    for (const p of parts) {
      const left = await have(p.itemId);
      if (p.qty.gt(left)) throw new BizException('trade.stockShort', 400, { item: await itemName(db, p.itemId), available: left.toString(), need: p.qty.toString() });
      avail.set(p.itemId, left.sub(p.qty));
      if (!write) continue;
      const c = await issueCost(db, p.itemId, wh, p.qty);
      await db.stockMove.create({
        data: { itemId: p.itemId, warehouseId: wh, qty: p.qty.neg(), amount: c.neg(), unitCost: unitCostOf(c, p.qty), docType: 'kitchen_production', docId: d.id, docNo: String(d.docNo), moveDate: d.docDate as Date },
      });
      await allocate(db, { warehouseId: wh, itemId: p.itemId, qty: p.qty, outDocType: 'kitchen_production', outDocId: d.id, outDocNo: String(d.docNo), outLineId: line.id });
      cost = cost.add(c);
    }
    const out = String(line.itemId);
    const qty = D(line.qty);
    avail.set(out, (await have(out)).add(qty));
    if (!write) continue;
    await db.stockMove.create({
      data: { itemId: out, warehouseId: wh, qty, amount: cost, unitCost: unitCostOf(cost, qty), docType: 'kitchen_production', docId: d.id, docNo: String(d.docNo), moveDate: d.docDate as Date },
    });
    await db.kitchenProductionLine.update({ where: { id: line.id }, data: { costAmount: cost, unitCost: qty.gt(0) ? cost.div(qty).toDecimalPlaces(6) : ZERO } });
    total = total.add(cost);
  }
  if (write) await db.kitchenProduction.update({ where: { id: d.id }, data: { costAmount: total } });
}

export const kitchenProduction: DocDef = {
  code: 'kitchen_production', nameZh: '中央厨房加工单', nameEn: 'Kitchen Production', prefix: 'JG', perm: 'catering:jg',
  model: 'kitchenProduction', lineModel: 'kitchenProductionLine', sections: SECTIONS, industry: CATERING_INDUSTRIES, plainLines: true,
  linesTitle: { titleZh: '加工产出(按配方扣原料;后面的行可以用前面行加工出的半成品)', titleEn: 'Output (ingredients deducted by recipe, in line order)' },
  fields: [
    { key: 'warehouseId', labelZh: '厨房仓库', labelEn: 'Kitchen Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', span: 12, list: true },
    { key: 'costAmount', labelZh: '加工成本(审批后,本位币)', labelEn: 'Production Cost (base, on approval)', type: 'money', readonly: true, section: 'biz', list: true },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '产出品(须有配方)', labelEn: 'Output (with recipe)', type: 'ref', ref: 'item', required: true, width: 240 },
    { key: 'qty', labelZh: '产出数量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 3, aliases: ['数量', 'Qty'] },
    { key: 'bomNo', labelZh: '配方', labelEn: 'Recipe', type: 'text', readonly: true, width: 150 },
    { key: 'unitCost', labelZh: '单位成本', labelEn: 'Unit Cost', type: 'number', readonly: true, width: 110, precision: 4 },
    { key: 'costAmount', labelZh: '成本', labelEn: 'Cost', type: 'money', readonly: true, width: 120 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({ warehouseId: z.string().min(1).max(40) }),
  lineSchema: z.object({ itemId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9), remark: optStr(200) }),
  computeLines: async (db, _h, lines) => {
    const out: Record<string, unknown>[] = [];
    for (const l of lines) out.push({ ...l, bomNo: (await currentBom(db, String(l.itemId)))?.docNo ?? null });
    return out;
  },
  title: (d) => `中央厨房加工 ${d.docNo ?? ''}`.trim(),
  validate: async (db, d) => {
    await activeWarehouse(db, d.warehouseId);
    if (!(d.lines ?? []).length) throw new BizException('doc.noLines');
    await runProduction(db, d, false);
  },
  onApproved: (db, d) => runProduction(db, d, true),
  app: app('FireOutlined', 1),
  launchGroup: GROUP,
};

// ---------------- 厨房领用单 ----------------

const ISSUE_PURPOSES = [
  { value: 'group_meal', labelZh: '团餐耗用', labelEn: 'Group meals' },
  { value: 'kitchen', labelZh: '厨房日常耗用', labelEn: 'Kitchen use' },
  { value: 'waste', labelZh: '报损', labelEn: 'Waste' },
];

/** 领用:按物料汇总校验库存(加锁);write = true 时出库,回写行成本与单据成本 */
async function runIssue(db: Prisma.TransactionClient, d: DocRecord, write: boolean) {
  const wh = String(d.warehouseId);
  const need = new Map<string, Prisma.Decimal>();
  for (const l of d.lines ?? []) {
    await stockItem(db, String(l.itemId));
    need.set(String(l.itemId), (need.get(String(l.itemId)) ?? ZERO).add(D(l.qty)));
  }
  await lockStock(db, [...need.keys()].map((itemId) => ({ itemId, warehouseId: wh })));
  for (const [itemId, qty] of need) {
    const have = (await stockBalance(db, itemId, wh)).qty;
    if (qty.gt(have)) throw new BizException('trade.stockShort', 400, { item: await itemName(db, itemId), available: have.toString(), need: qty.toString() });
  }
  if (!write) return;
  let total = ZERO;
  for (const l of d.lines ?? []) {
    const qty = D(l.qty);
    const c = await issueCost(db, String(l.itemId), wh, qty);
    await db.stockMove.create({
      data: { itemId: String(l.itemId), warehouseId: wh, qty: qty.neg(), amount: c.neg(), unitCost: unitCostOf(c, qty), docType: 'kitchen_issue', docId: d.id, docNo: String(d.docNo), moveDate: d.docDate as Date },
    });
    await allocate(db, { warehouseId: wh, itemId: String(l.itemId), qty, outDocType: 'kitchen_issue', outDocId: d.id, outDocNo: String(d.docNo), outLineId: l.id });
    await db.kitchenIssueLine.update({ where: { id: l.id }, data: { costAmount: c } });
    total = total.add(c);
  }
  await db.kitchenIssue.update({ where: { id: d.id }, data: { costAmount: total } });
}

export const kitchenIssue: DocDef = {
  code: 'kitchen_issue', nameZh: '厨房领用单', nameEn: 'Kitchen Issue', prefix: 'LY', perm: 'catering:ly',
  model: 'kitchenIssue', lineModel: 'kitchenIssueLine', sections: SECTIONS, industry: CATERING_INDUSTRIES, plainLines: true,
  linesTitle: { titleZh: '领用食材', titleEn: 'Ingredients Issued' },
  fields: [
    { key: 'storeId', labelZh: '门店 / 食堂', labelEn: 'Store / Canteen', type: 'ref', ref: 'store', required: true, section: 'basic', span: 12, list: true },
    { key: 'purpose', labelZh: '用途', labelEn: 'Purpose', type: 'select', options: ISSUE_PURPOSES, required: true, section: 'basic', list: true },
    { key: 'warehouseId', labelZh: '领用仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', readonly: true, section: 'basic' },
    { key: 'projectId', labelZh: '经营项目', labelEn: 'Operating Project', type: 'ref', ref: 'project', readonly: true, section: 'basic' },
    { key: 'costAmount', labelZh: '领用成本(审批后,本位币)', labelEn: 'Cost (base, on approval)', type: 'money', readonly: true, section: 'biz', list: true },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '食材', labelEn: 'Ingredient', type: 'ref', ref: 'item', required: true, width: 240, aliases: ['物料', '品名', 'Item'] },
    { key: 'qty', labelZh: '数量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 3, aliases: ['数量', 'Qty'] },
    { key: 'costAmount', labelZh: '成本', labelEn: 'Cost', type: 'money', readonly: true, width: 120 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({ storeId: z.string().min(1).max(40), purpose: z.enum(['group_meal', 'kitchen', 'waste']) }),
  lineSchema: z.object({ itemId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9), remark: optStr(200) }),
  defaults: () => ({ purpose: 'group_meal' }),
  computeHeader: async (db, h) => {
    const s = h.storeId ? await db.store.findUnique({ where: { id: String(h.storeId) } }) : null;
    return { warehouseId: s?.warehouseId ?? null, projectId: s?.projectId ?? '' };
  },
  title: (d) => `厨房领用 ${ISSUE_PURPOSES.find((p) => p.value === d.purpose)?.labelZh ?? ''}`.trim(),
  validate: async (db, d) => {
    const s = await activeStore(db, d.storeId);
    if (!s.warehouseId) throw new BizException('store.noWarehouse');
    if (!(d.lines ?? []).length) throw new BizException('doc.noLines');
    await runIssue(db, d, false);
  },
  onApproved: (db, d) => runIssue(db, d, true),
  app: app('ExportOutlined', 2),
  launchGroup: GROUP,
};

// ---------------- 团餐结算单 ----------------

/** 餐标:客户 + 餐别 + 币种 + 日期在有效期内;指定食堂的优先,再按生效日最近、后建的优先 */
export async function mealRateOf(db: Prisma.TransactionClient, q: { customerId: string; storeId?: string | null; mealType: string; currency: string; at: Date }) {
  const rows = await db.mealRate.findMany({
    where: {
      isActive: true, customerId: q.customerId, mealType: q.mealType, currency: q.currency, startDate: { lte: q.at },
      AND: [{ OR: [{ endDate: null }, { endDate: { gte: q.at } }] }, { OR: [{ storeId: null }, ...(q.storeId ? [{ storeId: q.storeId }] : [])] }],
    },
  });
  rows.sort((a, b) => Number(!!b.storeId) - Number(!!a.storeId) || b.startDate.getTime() - a.startDate.getTime() || b.createdAt.getTime() - a.createdAt.getTime());
  return rows[0] ?? null;
}

export const groupMeal: DocDef = {
  code: 'group_meal', nameZh: '团餐结算单', nameEn: 'Group Meal Billing', prefix: 'TC', perm: 'catering:tc',
  model: 'groupMeal', lineModel: 'groupMealLine', sections: SECTIONS, industry: CATERING_INDUSTRIES,
  tax: { side: 'sales' },
  amountLabel: { zh: '结算金额(含税)', en: 'Amount (incl. tax)' },
  linesTitle: { titleZh: '用餐明细(按日期 × 餐别;单价填 0 按团餐餐标带出,可从报餐 Excel 导入)', titleEn: 'Meals by date × meal (price 0 = agreed rate; Excel import supported)' },
  fields: [
    { key: 'storeId', labelZh: '食堂', labelEn: 'Canteen', type: 'ref', ref: 'store', required: true, section: 'basic', span: 12, list: true },
    { key: 'customerId', labelZh: '客户(用餐单位)', labelEn: 'Customer', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', span: 12, list: true },
    { key: 'periodFrom', labelZh: '结算期间从', labelEn: 'Period From', type: 'date', required: true, section: 'basic', list: true },
    { key: 'periodTo', labelZh: '至', labelEn: 'To', type: 'date', required: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '经营项目', labelEn: 'Operating Project', type: 'ref', ref: 'project', readonly: true, section: 'basic' },
    ...TAX_HEADER_FIELDS,
  ],
  lineColumns: [
    { key: 'mealDate', labelZh: '日期', labelEn: 'Date', type: 'date', required: true, width: 130, aliases: ['用餐日期', 'Date'] },
    { key: 'mealType', labelZh: '餐别', labelEn: 'Meal', type: 'select', options: MEAL_TYPES, required: true, width: 100, aliases: ['餐次', 'Meal'] },
    { key: 'qty', labelZh: '份数', labelEn: 'Servings', type: 'number', required: true, width: 100, precision: 0, aliases: ['人数', '份数', '人次', 'Qty'] },
    { key: 'price', labelZh: '单价', labelEn: 'Price', type: 'number', required: true, width: 110, precision: 4, aliases: ['餐标', 'Price'] },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 120 },
    ...taxLineColumns('sales'),
    { key: 'ratePrice', labelZh: '餐标', labelEn: 'Agreed Rate', type: 'number', readonly: true, width: 100, precision: 4 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({
    storeId: z.string().min(1).max(40), customerId: z.string().min(1).max(40), periodFrom: isoDate, periodTo: isoDate, taxInclusive: z.coerce.boolean().default(true),
  }),
  lineSchema: z.object({
    mealDate: isoDate, mealType: z.enum(MEAL_TYPE_VALUES), qty: z.coerce.number().positive().max(1e7), price: z.coerce.number().min(0).max(1e9),
    taxCode: optStr(40), remark: optStr(200),
  }),
  defaults: () => ({ taxInclusive: true }),
  computeLine: (l) => ({ mealDate: day(l.mealDate), qty: l.qty, price: l.price }),
  /** 带出餐标;单价填 0 的按餐标补上 */
  computeLines: async (db, h, lines) => {
    const out: Record<string, unknown>[] = [];
    for (const l of lines) {
      const r = h.customerId ? await mealRateOf(db, { customerId: String(h.customerId), storeId: h.storeId ? String(h.storeId) : null, mealType: String(l.mealType), currency: String(h.currency), at: day(l.mealDate) }) : null;
      out.push({ ...l, ratePrice: r?.price ?? null, price: D(l.price).isZero() && r ? r.price : l.price });
    }
    return out;
  },
  computeHeader: async (db, h) => {
    const s = h.storeId ? await db.store.findUnique({ where: { id: String(h.storeId) } }) : null;
    return { projectId: s?.projectId ?? '' };
  },
  title: (d) => `团餐结算 ${d.periodFrom ? iso(d.periodFrom) : ''} ~ ${d.periodTo ? iso(d.periodTo) : ''}`,
  validate: async (db, d) => {
    await activeStore(db, d.storeId);
    const c = await db.partner.findUnique({ where: { id: String(d.customerId) }, select: { isActive: true, kinds: true } });
    if (!c || !c.isActive || !c.kinds.includes('customer')) throw new BizException('catering.customerInvalid');
    const from = day(d.periodFrom);
    const to = day(d.periodTo);
    if (to < from) throw new BizException('catering.periodOrder');
    const seen = new Set<string>();
    for (const l of d.lines ?? []) {
      const dt = day(l.mealDate);
      if (dt < from || dt > to) throw new BizException('catering.outOfPeriod', 400, { row: l.seq as number });
      if (D(l.price).lte(0)) throw new BizException('catering.noMealRate', 400, { row: l.seq as number });
      const key = `${iso(dt)}|${l.mealType}`;
      if (seen.has(key)) throw new BizException('catering.dupMealLine', 400, { date: iso(dt), meal: mealName(l.mealType) });
      seen.add(key);
    }
    // 同一客户、同一食堂、同一天同一餐别不能在两张结算单里重复结算
    const dup = await db.groupMealLine.findFirst({
      where: {
        doc: { customerId: String(d.customerId), storeId: String(d.storeId), status: { in: LIVE }, id: { not: d.id } },
        OR: (d.lines ?? []).map((l) => ({ mealDate: day(l.mealDate), mealType: String(l.mealType) })),
      },
      select: { mealDate: true, mealType: true, doc: { select: { docNo: true } } },
    });
    if (dup) throw new BizException('catering.dupMeal', 400, { date: iso(dup.mealDate), meal: mealName(dup.mealType), docNo: dup.doc.docNo });
  },
  app: app('TeamOutlined', 3),
  launchGroup: GROUP,
};

export const CATERING_DEFS: DocDef[] = [kitchenProduction, kitchenIssue, groupMeal];

// ---------------- 审核核对 ----------------

export const CATERING_REVIEW: Record<string, (db: Prisma.TransactionClient, d: DocRecord) => Promise<ReviewFact[]>> = {
  /** 团餐:份数汇总、低于餐标的行 */
  group_meal: async (_db, d) => {
    const out: ReviewFact[] = [];
    const by = new Map<string, number>();
    for (const l of d.lines ?? []) by.set(String(l.mealType), (by.get(String(l.mealType)) ?? 0) + Number(l.qty ?? 0));
    if (by.size) out.push({ level: 'ok', zh: `本期份数:${[...by].map(([k, v]) => `${mealName(k)} ${v}`).join('、')}`, en: `Servings: ${[...by].map(([k, v]) => `${k} ${v}`).join(', ')}` });
    const below = (d.lines ?? []).filter((l) => l.ratePrice !== null && l.ratePrice !== undefined && D(l.price).lt(D(l.ratePrice)));
    if (below.length) {
      const short = below.reduce((s, l) => s.add(D(l.ratePrice).sub(D(l.price)).mul(D(l.qty))), ZERO).toDecimalPlaces(2);
      out.push({ level: 'warn', money: true, zh: `${below.length} 行单价低于餐标,合计少收 ${short.toFixed(2)}`, en: `${below.length} line(s) below the agreed rate, short by ${short.toFixed(2)}` });
    }
    return out;
  },
  /** 领用:报损提示 */
  kitchen_issue: async (_db, d) => (d.purpose === 'waste' ? [{ level: 'warn', zh: '本单为报损,请核对报损原因与照片', en: 'This is a waste write-off; check the reason and photos' }] : []),
};
