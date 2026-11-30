// ============================================================
// 零售行业包(零售 / 餐饮共用,建在门店运营底座之上)
//   调价单 TJ:审批通过写价格表(标价,可带会员价),指定生效日;可只对某个门店
//   促销单 CX:起止日期内的促销价(或折扣率),审批通过写价格表;促销期内优先于标价
//   门店要货单 YH:按门店商品上下限自动建议要货量,审批后下推调拨单(配送仓 → 门店仓),调拨审批回写已配送
//   取价 priceOf:促销优先 → 门店专属优先 → 生效日最近 → 后审批的优先;日结单单价填 0 时按它带出,并记下标价算让利
// ponytail: 促销只支持单品特价 / 折扣(满减、买赠、组合价以后在收银台对接时再做);促销不能提前终止(要终止就再发一张调价或促销覆盖)
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { bizToday } from '../../core/biz-date';
import { differentCompanies, warehouseCompany } from '../../core/books';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, ReviewFact, SectionMeta } from '../docengine/doc-def';
import { registerSettlementFacts, registerStorePriceResolver } from '../store/price-hooks';
import { stockBalance } from '../trade/stock-cost';
import { registerExtraFields } from '../trade/trade-hooks';
import { registerTransferHook } from '../trade/trade-loop.defs';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);
const num = (v: unknown) => Number(v ?? 0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDate = isoDate.nullish().transform((v) => v || null);
const optNum = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(1e12).nullable());

const RETAIL_GROUP = { code: 'retail', nameZh: '零售业务', nameEn: 'Retail', color: '#fa541c' };
const app = (icon: string, sort: number) => ({ category: 'retail', icon, color: '#fa541c', sort });
const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '说明', titleEn: 'Details' },
];
const day = (v: unknown) => (v instanceof Date ? v : new Date(`${String(v).slice(0, 10)}T00:00:00.000Z`));

async function itemName(db: Prisma.TransactionClient, id: string) {
  return (await db.item.findUnique({ where: { id }, select: { nameZh: true } }))?.nameZh ?? id;
}

/**
 * 某门店某日的现行价格:促销(起止日内)优先于标价;同类里门店专属优先于全部门店;再按生效日最近、后写入的优先。
 * excludeDocId:算调价单 / 促销单的「原价」时排除本单自己写入的价格
 */
export async function priceOf(db: Prisma.TransactionClient, storeId: string | null, itemId: string, at: Date, excludeDocId?: string) {
  const rows = await db.itemPrice.findMany({
    where: {
      itemId, startDate: { lte: at }, OR: [{ endDate: null }, { endDate: { gte: at } }],
      ...(storeId ? { AND: [{ OR: [{ storeId }, { storeId: null }] }] } : { storeId: null }),
      ...(excludeDocId ? { docId: { not: excludeDocId } } : {}),
    },
    orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
  });
  const pick = (kind: string) => rows.filter((r) => r.kind === kind).sort((a, b) => Number(!!b.storeId) - Number(!!a.storeId))[0];
  const promo = pick('promo');
  const list = pick('list');
  return { list: list ?? null, promo: promo ?? null, price: promo?.price ?? list?.price ?? null, isPromo: !!promo };
}

// ---------------- 调价单 ----------------

export const priceChange: DocDef = {
  code: 'price_change', nameZh: '调价单', nameEn: 'Price Change', prefix: 'TJ', perm: 'retail:tj',
  model: 'priceChange', lineModel: 'priceChangeLine', sections: SECTIONS, module: 'retail', plainLines: true,
  linesTitle: { titleZh: '调价明细(原价按生效日的现行标价带出)', titleEn: 'Prices (current price on the effective date shown)' },
  fields: [
    { key: 'storeId', labelZh: '门店(留空 = 全部门店)', labelEn: 'Store (blank = all stores)', type: 'ref', ref: 'store', section: 'basic', span: 12, list: true },
    { key: 'effectiveDate', labelZh: '生效日期', labelEn: 'Effective Date', type: 'date', required: true, section: 'basic', list: true },
    { key: 'reason', labelZh: '调价原因', labelEn: 'Reason', type: 'text', required: true, section: 'biz', span: 24, list: true },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '商品', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'oldPrice', labelZh: '原标价', labelEn: 'Current Price', type: 'number', readonly: true, width: 110, precision: 4 },
    { key: 'newPrice', labelZh: '新标价', labelEn: 'New Price', type: 'number', required: true, width: 110, precision: 4, aliases: ['新价', '售价', 'Price'] },
    { key: 'memberPrice', labelZh: '会员价', labelEn: 'Member Price', type: 'number', width: 110, precision: 4 },
    { key: 'changePct', labelZh: '调幅 %', labelEn: 'Change %', type: 'number', readonly: true, width: 90, precision: 2 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({ storeId: optId, effectiveDate: isoDate, reason: z.string().trim().min(1).max(200) }),
  lineSchema: z.object({
    itemId: z.string().min(1).max(40), newPrice: z.coerce.number().min(0).max(1e12), memberPrice: optNum, remark: optStr(200),
  }),
  defaults: () => ({ effectiveDate: bizToday() }),
  /** 原价 = 生效日现行标价(不含促销);调幅 = (新 − 原)÷ 原 */
  computeLines: async (db, h, lines) => {
    const at = day(h.effectiveDate ?? bizToday());
    const out: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    for (const [i, l] of lines.entries()) {
      if (seen.has(String(l.itemId))) throw new BizException('retail.dupItem', 400, { item: await itemName(db, String(l.itemId)) });
      seen.add(String(l.itemId));
      const cur = (await priceOf(db, (h.storeId as string) || null, String(l.itemId), at)).list?.price ?? null;
      const pct = cur && cur.gt(0) ? D(l.newPrice).sub(cur).div(cur).mul(100).toDecimalPlaces(2) : null;
      out.push({ ...l, seq: i + 1, oldPrice: cur, changePct: pct });
    }
    return out;
  },
  title: (d) => `调价 ${d.reason ?? ''}`.trim(),
  validate: async (db, d) => {
    if (d.storeId) {
      const s = await db.store.findUnique({ where: { id: String(d.storeId) }, select: { isActive: true } });
      if (!s?.isActive) throw new BizException('store.storeInvalid');
    }
    if (!(d.lines ?? []).length) throw new BizException('doc.noLines');
  },
  /** 审批通过:写价格表(标价,从生效日起) */
  onApproved: async (db, d) => {
    for (const l of d.lines ?? []) {
      await db.itemPrice.create({
        data: {
          itemId: String(l.itemId), storeId: (d.storeId as string) || null, kind: 'list', price: D(l.newPrice), memberPrice: l.memberPrice === null || l.memberPrice === undefined ? null : D(l.memberPrice),
          currency: String(d.currency), startDate: day(d.effectiveDate), endDate: null, docType: 'price_change', docId: d.id, docNo: String(d.docNo),
        },
      });
    }
  },
  app: app('TagsOutlined', 1),
  launchGroup: RETAIL_GROUP,
};

// ---------------- 促销单 ----------------

export const promotion: DocDef = {
  code: 'promotion', nameZh: '促销单', nameEn: 'Promotion', prefix: 'CX', perm: 'retail:cx',
  model: 'promotion', lineModel: 'promotionLine', sections: SECTIONS, module: 'retail', plainLines: true,
  linesTitle: { titleZh: '促销商品(促销价留空时按折扣率计算;促销价 0 = 赠品)', titleEn: 'Items (blank promo price = list price × (1 − discount); 0 = free gift)' },
  fields: [
    { key: 'promoName', labelZh: '促销名称', labelEn: 'Promotion', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'storeId', labelZh: '门店(留空 = 全部门店)', labelEn: 'Store (blank = all stores)', type: 'ref', ref: 'store', section: 'basic', span: 12, list: true },
    { key: 'startDate', labelZh: '开始日期', labelEn: 'Start', type: 'date', required: true, section: 'basic', list: true },
    { key: 'endDate', labelZh: '结束日期', labelEn: 'End', type: 'date', required: true, section: 'basic', list: true },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '商品', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'listPrice', labelZh: '标价', labelEn: 'List Price', type: 'number', readonly: true, width: 110, precision: 4 },
    { key: 'discountPct', labelZh: '折扣率 %(让利)', labelEn: 'Discount %', type: 'number', width: 110, precision: 2 },
    { key: 'promoPrice', labelZh: '促销价', labelEn: 'Promo Price', type: 'number', width: 110, precision: 4 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({ promoName: z.string().trim().min(1).max(100), storeId: optId, startDate: isoDate, endDate: isoDate }),
  lineSchema: z.object({
    itemId: z.string().min(1).max(40), discountPct: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(100).nullable()),
    promoPrice: optNum, remark: optStr(200),
  }),
  defaults: () => ({ startDate: bizToday(), endDate: bizToday() }),
  /** 标价 = 开始日现行标价;促销价留空按折扣率算;促销价不能高于标价 */
  computeLines: async (db, h, lines) => {
    const at = day(h.startDate ?? bizToday());
    const out: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    for (const [i, l] of lines.entries()) {
      const name = await itemName(db, String(l.itemId));
      if (seen.has(String(l.itemId))) throw new BizException('retail.dupItem', 400, { item: name });
      seen.add(String(l.itemId));
      const list = (await priceOf(db, (h.storeId as string) || null, String(l.itemId), at)).list?.price ?? null;
      let promo = l.promoPrice === null || l.promoPrice === undefined ? null : D(l.promoPrice);
      if (promo === null) {
        if (l.discountPct === null || l.discountPct === undefined || !list) throw new BizException('retail.promoPrice', 400, { item: name });
        promo = list.mul(D(100).sub(D(l.discountPct))).div(100).toDecimalPlaces(2);
      }
      if (list && promo.gt(list)) throw new BizException('retail.promoHigher', 400, { item: name, list: list.toString() });
      const pct = l.discountPct ?? (list && list.gt(0) ? list.sub(promo).div(list).mul(100).toDecimalPlaces(2) : null);
      out.push({ ...l, seq: i + 1, listPrice: list, promoPrice: promo, discountPct: pct });
    }
    return out;
  },
  title: (d) => `促销 ${d.promoName ?? ''}`.trim(),
  validate: async (db, d) => {
    if (day(d.endDate).getTime() < day(d.startDate).getTime()) throw new BizException('retail.promoDates');
    if (d.storeId) {
      const s = await db.store.findUnique({ where: { id: String(d.storeId) }, select: { isActive: true } });
      if (!s?.isActive) throw new BizException('store.storeInvalid');
    }
    if (!(d.lines ?? []).length) throw new BizException('doc.noLines');
  },
  /** 审批通过:写价格表(促销价,起止日) */
  onApproved: async (db, d) => {
    for (const l of d.lines ?? []) {
      await db.itemPrice.create({
        data: {
          itemId: String(l.itemId), storeId: (d.storeId as string) || null, kind: 'promo', price: D(l.promoPrice), currency: String(d.currency),
          startDate: day(d.startDate), endDate: day(d.endDate), docType: 'promotion', docId: d.id, docNo: String(d.docNo),
        },
      });
    }
  },
  app: app('GiftOutlined', 2),
  launchGroup: RETAIL_GROUP,
};

// ---------------- 门店要货单 ----------------

/** 在途:本门店审批中 / 已审批要货单未配送的量 */
async function inTransit(db: Prisma.TransactionClient, storeId: string, itemId: string, excludeDocId?: string) {
  const rows = await db.storeRequisitionLine.findMany({
    where: { itemId, doc: { storeId, status: { in: ['approving', 'approved'] }, ...(excludeDocId ? { id: { not: excludeDocId } } : {}) } },
    select: { qty: true, transferredQty: true },
  });
  return rows.reduce((s, r) => s.add(Prisma.Decimal.max(ZERO, r.qty.sub(r.transferredQty))), ZERO);
}

export const storeRequisition: DocDef = {
  code: 'store_requisition', nameZh: '门店要货单', nameEn: 'Store Requisition', prefix: 'YH', perm: 'retail:yh',
  model: 'storeRequisition', lineModel: 'storeRequisitionLine', sections: SECTIONS, module: 'retail', plainLines: true, linesOptional: true,
  linesTitle: { titleZh: '要货明细(留空保存时按门店商品上下限自动生成:低于下限的补到上限)', titleEn: 'Items (leave empty to generate from min / max levels)' },
  fields: [
    { key: 'storeId', labelZh: '门店', labelEn: 'Store', type: 'ref', ref: 'store', required: true, section: 'basic', span: 12, list: true },
    { key: 'fromWarehouseId', labelZh: '配送仓', labelEn: 'Supplying Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', list: true },
    { key: 'toWarehouseId', labelZh: '门店仓', labelEn: 'Store Warehouse', type: 'ref', ref: 'warehouse', readonly: true, section: 'basic' },
    { key: 'needDate', labelZh: '需要日期', labelEn: 'Need Date', type: 'date', section: 'basic', list: true },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '商品', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'stockQty', labelZh: '门店现存', labelEn: 'On Hand', type: 'number', readonly: true, width: 100, precision: 3 },
    { key: 'suggestQty', labelZh: '建议量', labelEn: 'Suggested', type: 'number', readonly: true, width: 100, precision: 3 },
    { key: 'qty', labelZh: '要货量', labelEn: 'Qty', type: 'number', required: true, width: 100, precision: 3 },
    { key: 'transferredQty', labelZh: '已配送', labelEn: 'Delivered', type: 'number', readonly: true, width: 100, precision: 3 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({ storeId: z.string().min(1).max(40), fromWarehouseId: z.string().min(1).max(40), needDate: optDate }),
  lineSchema: z.object({ itemId: z.string().min(1).max(40), qty: z.coerce.number().min(0).max(1e9).nullish(), remark: optStr(200) }),
  computeHeader: async (db, h) => {
    const s = h.storeId ? await db.store.findUnique({ where: { id: String(h.storeId) }, select: { warehouseId: true } }) : null;
    return { toWarehouseId: s?.warehouseId ?? '' };
  },
  /**
   * 明细为空:按门店商品上下限,现存 + 在途 < 下限的,建议补到上限;有明细:带出现存与建议量(要货量没填时 = 建议量)
   * 要货量为 0 的行剔除
   */
  computeLines: async (db, h, lines) => {
    const store = h.storeId ? await db.store.findUnique({ where: { id: String(h.storeId) } }) : null;
    if (!store?.warehouseId) return lines;
    const wh = store.warehouseId;
    const levels = await db.storeStockLevel.findMany({ where: { storeId: store.id, isActive: true } });
    const rows = lines.length ? lines : levels.map((lv) => ({ itemId: lv.itemId, qty: null, remark: null }));
    const out: Record<string, unknown>[] = [];
    for (const l of rows) {
      const itemId = String(l.itemId);
      const stock = (await stockBalance(db, itemId, wh)).qty;
      const lv = levels.find((x) => x.itemId === itemId);
      const pending = await inTransit(db, store.id, itemId);
      const suggest = lv && stock.add(pending).lt(lv.minQty) ? Prisma.Decimal.max(ZERO, lv.maxQty.sub(stock).sub(pending)) : ZERO;
      const qty = l.qty === null || l.qty === undefined ? suggest : D(l.qty);
      if (qty.gt(0)) out.push({ ...l, seq: out.length + 1, stockQty: stock, suggestQty: suggest, qty });
    }
    return out;
  },
  title: (d) => `门店要货 ${d.docNo ?? ''}`.trim(),
  validate: async (db, d) => {
    const s = await db.store.findUnique({ where: { id: String(d.storeId) } });
    if (!s?.isActive) throw new BizException('store.storeInvalid');
    if (!s.warehouseId) throw new BizException('store.noWarehouse');
    if (s.warehouseId === d.fromWarehouseId) throw new BizException('trade.transferSame');
    if (d.fromWarehouseId && differentCompanies(await warehouseCompany(db, String(d.fromWarehouseId)), await warehouseCompany(db, s.warehouseId))) throw new BizException('trade.transferCrossCompany');
    if (!(d.lines ?? []).length) throw new BizException('retail.noNeed');
  },
  progress: (d) => [{
    labelZh: '已配送', labelEn: 'Delivered',
    done: (d.lines ?? []).reduce((s, l) => s + Math.min(num(l.transferredQty), num(l.qty)), 0), total: (d.lines ?? []).reduce((s, l) => s + num(l.qty), 0),
  }],
  pushTo: [{
    target: 'stock_transfer', labelZh: '生成调拨单', labelEn: 'Create Stock Transfer',
    map: (d) => ({
      header: { fromWarehouseId: d.fromWarehouseId, toWarehouseId: d.toWarehouseId, requisitionId: d.id },
      lines: (d.lines ?? []).map((l) => ({ sourceLine: l.id, itemId: l.itemId, qty: Number((num(l.qty) - num(l.transferredQty)).toFixed(3)), price: 0 })).filter((l) => l.qty > 0),
    }),
  }],
  app: app('InboxOutlined', 3),
  launchGroup: RETAIL_GROUP,
};

/** 调拨单关联要货单:来源行须属于该要货单、物料一致,累计不超过要货量(调拨审批时调用,回写已配送) */
export async function applyRequisitionTransfer(db: Prisma.TransactionClient, d: DocRecord, write: boolean) {
  if (!d.requisitionId) return;
  const req = await db.storeRequisition.findUnique({ where: { id: String(d.requisitionId) }, include: { lines: true } });
  if (!req || req.status !== 'approved' || req.fromWarehouseId !== d.fromWarehouseId || req.toWarehouseId !== d.toWarehouseId) throw new BizException('doc.badSource');
  for (const l of d.lines ?? []) {
    if (!l.sourceLine) continue;
    const src = req.lines.find((x) => x.id === l.sourceLine);
    if (!src || src.itemId !== l.itemId) throw new BizException('doc.badSource');
    await lockRow(db, 'storeRequisitionLine', src.id);
    const fresh = await db.storeRequisitionLine.findUniqueOrThrow({ where: { id: src.id } });
    const left = fresh.qty.sub(fresh.transferredQty);
    if (D(l.qty).gt(left)) throw new BizException('trade.overQty', 400, { item: await itemName(db, src.itemId), left: left.toString() });
    if (write) await db.storeRequisitionLine.update({ where: { id: src.id }, data: { transferredQty: { increment: D(l.qty) } } });
  }
}

// 调拨单审批时回写门店要货单(trade 不再直接依赖 retail,由零售自己挂钩子)
registerTransferHook(applyRequisitionTransfer);
// 调拨单上的「来源门店要货单」字段(表头列 requisitionId 在调拨单表里,由零售追加字段与校验)
registerExtraFields('stock_transfer', [
  { key: 'requisitionId', labelZh: '来源门店要货单', labelEn: 'Source Store Requisition', type: 'ref', ref: 'doc:store_requisition', readonly: true, section: 'basic' },
], { requisitionId: optId });

export const RETAIL_DEFS: DocDef[] = [priceChange, promotion, storeRequisition];

// ---------------- 审核核对 ----------------

export const RETAIL_REVIEW: Record<string, (db: Prisma.TransactionClient, d: DocRecord) => Promise<ReviewFact[]>> = {
  /** 调价:降价 / 涨价幅度超过 30% 的标黄 */
  price_change: async (db, d) => {
    const big = (d.lines ?? []).filter((l) => l.changePct !== null && l.changePct !== undefined && Math.abs(num(l.changePct)) > 30);
    if (!big.length) return [{ level: 'ok', zh: '调幅均在 30% 以内', en: 'All changes within 30%' }];
    const names = await Promise.all(big.slice(0, 5).map(async (l) => `${await itemName(db, String(l.itemId))} ${num(l.changePct) > 0 ? '+' : ''}${num(l.changePct)}%`));
    return [{ level: 'warn', zh: `调幅超过 30%:${names.join('、')}`, en: `Changes above 30%: ${names.join(', ')}` }];
  },
  /** 促销:与已有促销期重叠的商品标黄 */
  promotion: async (db, d) => {
    const items = (d.lines ?? []).map((l) => String(l.itemId));
    const overlap = await db.itemPrice.findMany({
      where: {
        itemId: { in: items }, kind: 'promo', docId: { not: d.id }, startDate: { lte: day(d.endDate) }, endDate: { gte: day(d.startDate) },
        ...(d.storeId ? { OR: [{ storeId: String(d.storeId) }, { storeId: null }] } : {}),
      },
      select: { itemId: true, docNo: true },
    });
    if (!overlap.length) return [{ level: 'ok', zh: '与已生效的促销没有时间重叠', en: 'No overlap with existing promotions' }];
    const names = await Promise.all(overlap.slice(0, 5).map(async (o) => `${await itemName(db, o.itemId)}(${o.docNo})`));
    return [{ level: 'warn', zh: `与已有促销重叠,重叠期间以后审批的为准:${names.join('、')}`, en: `Overlaps existing promotions: ${names.join(', ')}` }];
  },
};

/** 日结单的价格核对(并入门店底座的审核核对):低于标价且不在促销里的商品标黄,给出让利金额 */
export async function settlementPriceFacts(db: Prisma.TransactionClient, d: DocRecord): Promise<ReviewFact[]> {
  const below = (d.lines ?? []).filter((l) => l.listPrice !== null && l.listPrice !== undefined && !l.promo && D(l.price).lt(D(l.listPrice)));
  if (!below.length) return [];
  const give = below.reduce((s, l) => s.add(D(l.listPrice).sub(D(l.price)).mul(D(l.qty))), ZERO).toDecimalPlaces(2);
  const names = await Promise.all(below.slice(0, 5).map(async (l) => `${await itemName(db, String(l.itemId))} 售 ${num(l.price)} / 标 ${num(l.listPrice)}`));
  return [{ level: 'warn', money: true, zh: `低于价格表售卖(非促销):${names.join('、')},合计让利 ${give.toFixed(2)}`, en: `Sold below list price (no promotion), discount ${give.toFixed(2)}` }];
}

// 把取价与日结价格核对注册给门店底座(门店不反向依赖零售)
registerStorePriceResolver(priceOf);
registerSettlementFacts(settlementPriceFacts);
