// ============================================================
// 门店运营底座(零售 / 餐饮 / 酒店 / 运输共用)
//   销售日结单 RJ:门店一天(或一个班次)的销售汇总,明细手工录入或 Excel 导入(收银 / 前台系统导出),下方按收款渠道填金额;
//     审批通过:按门店设置扣库存(按商品 / 按配方 BOM / 不扣;服务项目不扣),回写销售成本;会员储值消费扣会员余额
//     凭证见 finance/posting.ts daily_settlement
//   会员储值单 CZ:按收款渠道收钱,本金 + 赠送记入会员余额
// 收银台 / 前台系统以后对接时,只需把数据写成日结单(接口或导入),后面的库存、凭证、对账不变
// ponytail: 库存不够时拦截审批(不允许负库存),请先办入库 / 调拨 / 盘点;日结单不按单张小票保存;会员退卡、积分以后再加
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, ReviewFact, SectionMeta } from '../docengine/doc-def';
import { currentBom, unitQtyOf } from '../manufacturing/mfg.defs';
import { allocate } from '../trade/stock-batches';
import { issueCost, lockStock, stockBalance, unitCostOf } from '../trade/stock-cost';
import { TAX_HEADER_FIELDS, taxLineColumns } from '../trade/trade.defs';
import { priceOf, settlementPriceFacts } from '../retail/retail.defs';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);

/** 底座对这四个行业开放(与前端 nav.tsx 的「门店运营」板块一致) */
export const STORE_INDUSTRIES = ['retail', 'catering', 'hospitality', 'logistics'];
const STORE_GROUP = { code: 'store', nameZh: '门店运营', nameEn: 'Store Operations', color: '#13c2c2' };
const app = (icon: string, sort: number) => ({ category: 'store', icon, color: '#13c2c2', sort });
const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '金额', titleEn: 'Amounts' },
  { key: 'pay', titleZh: '收款渠道(合计须等于日结金额)', titleEn: 'Payments (must equal the total)', afterLines: true },
];
/** 记清算科目的渠道类型;credit 挂账记应收,prepaid 冲会员储值 */
export const CLEARING_KINDS = ['cash', 'card', 'transfer', 'mobile'];

const paymentSchema = z.array(z.object({
  channelId: z.string().min(1).max(40),
  amount: z.coerce.number().positive().max(1e12),
  partnerId: optId,
  memberId: optId,
  ref: optStr(60),
})).max(50).default([]);
export type PaymentRow = z.infer<typeof paymentSchema>[number];

async function activeStore(db: Prisma.TransactionClient, storeId: unknown) {
  const s = storeId ? await db.store.findUnique({ where: { id: String(storeId) } }) : null;
  if (!s || !s.isActive) throw new BizException('store.storeInvalid');
  return s;
}

/** 收款渠道:须启用;记清算科目的渠道要配好科目 */
async function channelOf(db: Prisma.TransactionClient, id: string) {
  const c = await db.paymentChannel.findUnique({ where: { id } });
  if (!c || !c.isActive) throw new BizException('store.channelInvalid');
  if (CLEARING_KINDS.includes(c.kind) && !c.accountCode) throw new BizException('store.channelAccount', 400, { name: c.nameZh });
  return c;
}

/** 新建默认门店:本人部门正好只有一家启用门店时带出 */
async function myStore(db: Prisma.TransactionClient, deptId: string | null | undefined) {
  if (!deptId) return {};
  const list = await db.store.findMany({ where: { deptId, isActive: true }, select: { id: true }, take: 2 });
  return list.length === 1 ? { storeId: list[0].id } : {};
}

async function itemName(db: Prisma.TransactionClient, id: string) {
  return (await db.item.findUnique({ where: { id }, select: { nameZh: true } }))?.nameZh ?? id;
}

/**
 * 扣库存计划:每行 → 要出库的 [物料, 数量];服务项目不扣;按配方的门店,有已审批 BOM 的商品扣 BOM 用料(单位用量含损耗 × 销量),
 * 没有 BOM 的照常扣商品本身
 */
async function consumePlan(db: Prisma.TransactionClient, consume: string, lines: DocRecord['lines']) {
  const plan: { lineId: string; itemId: string; qty: Prisma.Decimal }[] = [];
  if (consume === 'none') return plan;
  for (const l of lines ?? []) {
    const item = await db.item.findUnique({ where: { id: String(l.itemId) }, select: { isService: true } });
    if (!item || item.isService) continue;
    const bom = consume === 'recipe' ? await currentBom(db, String(l.itemId)) : null;
    if (bom) {
      for (const b of bom.lines) plan.push({ lineId: l.id, itemId: b.itemId, qty: unitQtyOf(b, bom.baseQty).mul(D(l.qty)).toDecimalPlaces(3) });
    } else {
      plan.push({ lineId: l.id, itemId: String(l.itemId), qty: D(l.qty) });
    }
  }
  return plan.filter((p) => p.qty.gt(0));
}

/** 按物料汇总的库存缺口(锁库存后读) */
async function stockShortages(db: Prisma.TransactionClient, warehouseId: string, plan: { itemId: string; qty: Prisma.Decimal }[], lock: boolean) {
  const need = new Map<string, Prisma.Decimal>();
  for (const p of plan) need.set(p.itemId, (need.get(p.itemId) ?? ZERO).add(p.qty));
  if (lock) await lockStock(db, [...need.keys()].map((itemId) => ({ itemId, warehouseId })));
  const out: { itemId: string; need: Prisma.Decimal; have: Prisma.Decimal }[] = [];
  for (const [itemId, qty] of need) {
    const have = (await stockBalance(db, itemId, warehouseId)).qty;
    if (qty.gt(have)) out.push({ itemId, need: qty, have });
  }
  return out;
}

/** 会员储值消费:按会员汇总 */
function memberUses(payments: PaymentRow[], kinds: Map<string, string>) {
  const m = new Map<string, Prisma.Decimal>();
  for (const p of payments) if (kinds.get(p.channelId) === 'prepaid' && p.memberId) m.set(p.memberId, (m.get(p.memberId) ?? ZERO).add(D(p.amount)));
  return m;
}

/** 收款校验:渠道有效、挂账有客户、储值有会员且币种一致、合计 = 日结金额;返回渠道类型表 */
async function checkPayments(db: Prisma.TransactionClient, d: DocRecord) {
  const payments = (Array.isArray(d.payments) ? d.payments : []) as PaymentRow[];
  if (!payments.length) throw new BizException('store.noPayments');
  const kinds = new Map<string, string>();
  let sum = ZERO;
  for (const p of payments) {
    const c = await channelOf(db, p.channelId);
    kinds.set(c.id, c.kind);
    sum = sum.add(D(p.amount).toDecimalPlaces(2));
    if (c.kind === 'credit') {
      const partner = p.partnerId ? await db.partner.findUnique({ where: { id: p.partnerId }, select: { isActive: true, kinds: true } }) : null;
      if (!partner || !partner.isActive || !partner.kinds.includes('customer')) throw new BizException('store.creditPartner', 400, { name: c.nameZh });
    }
    if (c.kind === 'prepaid') {
      const m = p.memberId ? await db.member.findUnique({ where: { id: p.memberId }, select: { isActive: true, currency: true } }) : null;
      if (!m || !m.isActive) throw new BizException('store.memberInvalid');
      if (m.currency !== d.currency) throw new BizException('store.memberCurrency', 400, { currency: m.currency });
    }
  }
  if (!sum.equals(D(d.totalAmount).toDecimalPlaces(2))) throw new BizException('store.paymentsMismatch', 400, { paid: sum.toFixed(2), total: D(d.totalAmount).toFixed(2) });
  return { payments, kinds };
}

/** 会员余额:加锁后校验够扣,够则扣减并记流水(apply = false 时只校验) */
async function applyMembers(db: Prisma.TransactionClient, d: DocRecord, uses: Map<string, Prisma.Decimal>, apply: boolean) {
  for (const [memberId, amt] of [...uses].sort(([a], [b]) => a.localeCompare(b))) {
    await lockRow(db, 'member', memberId);
    const m = await db.member.findUniqueOrThrow({ where: { id: memberId } });
    if (amt.gt(m.balance)) throw new BizException('store.memberBalance', 400, { name: m.nameZh, balance: m.balance.toFixed(2), need: amt.toFixed(2) });
    if (!apply) continue;
    const balance = m.balance.sub(amt);
    await db.member.update({ where: { id: memberId }, data: { balance } });
    await db.memberTxn.create({ data: { memberId, docType: 'daily_settlement', docId: d.id, docNo: String(d.docNo), date: d.docDate as Date, amount: amt.neg(), balance } });
  }
}

// ---------------- 销售日结单 ----------------

export const dailySettlement: DocDef = {
  code: 'daily_settlement', nameZh: '销售日结单', nameEn: 'Daily Sales Settlement', prefix: 'RJ', perm: 'store:rj',
  model: 'dailySettlement', lineModel: 'dailySettlementLine', sections: SECTIONS, industry: STORE_INDUSTRIES,
  amountLabel: { zh: '日结金额(含税)', en: 'Total (incl. tax)' },
  linesTitle: { titleZh: '销售明细(可从收银 / 前台系统导出的 Excel 导入)', titleEn: 'Sales (import the Excel exported from the POS / front desk)' },
  tax: { side: 'sales' },
  fields: [
    { key: 'storeId', labelZh: '门店', labelEn: 'Store', type: 'ref', ref: 'store', required: true, section: 'basic', span: 12, list: true },
    { key: 'shift', labelZh: '班次', labelEn: 'Shift', type: 'text', section: 'basic', list: true },
    { key: 'warehouseId', labelZh: '扣库存仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', readonly: true, section: 'basic' },
    { key: 'projectId', labelZh: '经营项目', labelEn: 'Operating Project', type: 'ref', ref: 'project', readonly: true, section: 'basic' },
    ...TAX_HEADER_FIELDS,
    { key: 'costAmount', labelZh: '销售成本(审批后)', labelEn: 'Cost of Sales (on approval)', type: 'money', readonly: true, section: 'biz' },
    { key: 'payments', labelZh: '收款渠道', labelEn: 'Payments', type: 'json', section: 'pay', span: 24 },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '商品 / 服务', labelEn: 'Item / Service', type: 'ref', ref: 'item', required: true, width: 220, aliases: ['商品', '品名', '菜品', '物料', 'Item', 'Product'] },
    { key: 'qty', labelZh: '销量', labelEn: 'Qty', type: 'number', required: true, width: 100, precision: 3, aliases: ['数量', '销售数量', 'Qty', 'Quantity'] },
    { key: 'price', labelZh: '单价', labelEn: 'Price', type: 'number', required: true, width: 110, precision: 4, aliases: ['售价', '单价', 'Price'] },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 120 },
    ...taxLineColumns('sales'),
    { key: 'listPrice', labelZh: '标价(价格表)', labelEn: 'List Price', type: 'number', readonly: true, width: 110, precision: 4 },
    { key: 'costAmount', labelZh: '成本(审批后)', labelEn: 'Cost', type: 'money', readonly: true, width: 110 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({
    storeId: z.string().min(1).max(40), shift: optStr(30), taxInclusive: z.coerce.boolean().default(true), payments: paymentSchema,
  }),
  lineSchema: z.object({
    itemId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9), price: z.coerce.number().min(0).max(1e9), taxCode: optStr(40), remark: optStr(200),
  }),
  defaults: () => ({ taxInclusive: true, payments: [] }),
  loadDefaults: (db, u) => myStore(db, u.deptId),
  /** 每行带出营业日的价格表价(含促销价)记为标价;单价填 0 的按它带出(促销价 0 = 赠品) */
  computeLines: async (db, h, lines) => {
    const at = new Date(`${String(h.docDate).slice(0, 10)}T00:00:00.000Z`);
    const out: Record<string, unknown>[] = [];
    for (const l of lines) {
      const p = await priceOf(db, h.storeId ? String(h.storeId) : null, String(l.itemId), at);
      const price = D(l.price).isZero() && p.price ? p.price : l.price;
      out.push({ ...l, price, listPrice: p.price, promo: p.isPromo });
    }
    return out;
  },
  /** 仓库、经营项目取门店设置 */
  computeHeader: async (db, h) => {
    const s = h.storeId ? await db.store.findUnique({ where: { id: String(h.storeId) } }) : null;
    return { warehouseId: s?.warehouseId ?? null, projectId: s?.projectId ?? '' };
  },
  title: (d) => `日结 ${d.shift ?? ''}`.trim(),
  validate: async (db, d) => {
    const store = await activeStore(db, d.storeId);
    const { payments, kinds } = await checkPayments(db, d);
    await applyMembers(db, d, memberUses(payments, kinds), false);
    if (store.consume !== 'none') {
      if (!store.warehouseId) throw new BizException('store.noWarehouse');
      const short = await stockShortages(db, store.warehouseId, await consumePlan(db, store.consume, d.lines), true);
      if (short.length) throw new BizException('trade.stockShort', 400, { item: await itemName(db, short[0].itemId), available: short[0].have.toString(), need: short[0].need.toString() });
    }
  },
  /** 审批通过:扣库存(移动加权平均)、回写行成本与单据销售成本;会员储值消费扣余额并记流水 */
  onApproved: async (db, d) => {
    const store = await activeStore(db, d.storeId);
    const { payments, kinds } = await checkPayments(db, d);
    await applyMembers(db, d, memberUses(payments, kinds), true);
    if (store.consume === 'none' || !store.warehouseId) return;
    const warehouseId = store.warehouseId;
    const plan = await consumePlan(db, store.consume, d.lines);
    const short = await stockShortages(db, warehouseId, plan, true);
    if (short.length) throw new BizException('trade.stockShort', 400, { item: await itemName(db, short[0].itemId), available: short[0].have.toString(), need: short[0].need.toString() });
    const lineCost = new Map<string, Prisma.Decimal>();
    let total = ZERO;
    for (const p of plan) {
      const cost = await issueCost(db, p.itemId, warehouseId, p.qty);
      await db.stockMove.create({
        data: {
          itemId: p.itemId, warehouseId, qty: p.qty.neg(), amount: cost.neg(), unitCost: unitCostOf(cost, p.qty),
          docType: 'daily_settlement', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
        },
      });
      await allocate(db, { warehouseId, itemId: p.itemId, qty: p.qty, outDocType: 'daily_settlement', outDocId: d.id, outDocNo: String(d.docNo), outLineId: p.lineId });
      lineCost.set(p.lineId, (lineCost.get(p.lineId) ?? ZERO).add(cost));
      total = total.add(cost);
    }
    for (const [lineId, cost] of lineCost) await db.dailySettlementLine.update({ where: { id: lineId }, data: { costAmount: cost } });
    await db.dailySettlement.update({ where: { id: d.id }, data: { costAmount: total } });
  },
  app: app('ShopOutlined', 1),
  launchGroup: STORE_GROUP,
};

// ---------------- 会员储值单 ----------------

export const memberTopup: DocDef = {
  code: 'member_topup', nameZh: '会员储值单', nameEn: 'Member Top-up', prefix: 'CZ', perm: 'store:cz',
  model: 'memberTopup', sections: SECTIONS.slice(0, 2), industry: STORE_INDUSTRIES, amountFromHeader: true,
  amountLabel: { zh: '实收金额', en: 'Amount Received' },
  fields: [
    { key: 'memberId', labelZh: '会员', labelEn: 'Member', type: 'ref', ref: 'member', required: true, section: 'basic', list: true },
    { key: 'storeId', labelZh: '门店', labelEn: 'Store', type: 'ref', ref: 'store', required: true, section: 'basic', list: true },
    { key: 'channelId', labelZh: '收款渠道', labelEn: 'Payment Channel', type: 'ref', ref: 'paymentChannel', required: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '经营项目', labelEn: 'Operating Project', type: 'ref', ref: 'project', readonly: true, section: 'basic' },
    { key: 'bonus', labelZh: '赠送金额', labelEn: 'Bonus', type: 'money', section: 'biz' },
  ],
  headerSchema: z.object({
    memberId: z.string().min(1).max(40), storeId: z.string().min(1).max(40), channelId: z.string().min(1).max(40),
    bonus: z.coerce.number().min(0).max(1e12).nullish().transform((v) => v ?? 0),
  }),
  loadDefaults: (db, u) => myStore(db, u.deptId),
  computeHeader: async (db, h) => {
    const s = h.storeId ? await db.store.findUnique({ where: { id: String(h.storeId) } }) : null;
    return { projectId: s?.projectId ?? '' };
  },
  title: (d) => `会员储值 ${D(d.totalAmount).toFixed(2)}`,
  validate: async (db, d) => {
    await activeStore(db, d.storeId);
    const c = await channelOf(db, String(d.channelId));
    if (!CLEARING_KINDS.includes(c.kind)) throw new BizException('store.topupChannel');
    const m = await db.member.findUnique({ where: { id: String(d.memberId) }, select: { isActive: true, currency: true } });
    if (!m || !m.isActive) throw new BizException('store.memberInvalid');
    if (m.currency !== d.currency) throw new BizException('store.memberCurrency', 400, { currency: m.currency });
  },
  /** 审批通过:会员余额 += 实收 + 赠送,记流水 */
  onApproved: async (db, d) => {
    await lockRow(db, 'member', String(d.memberId));
    const m = await db.member.findUniqueOrThrow({ where: { id: String(d.memberId) } });
    const amt = D(d.totalAmount).add(D(d.bonus));
    const balance = m.balance.add(amt);
    await db.member.update({ where: { id: m.id }, data: { balance } });
    await db.memberTxn.create({ data: { memberId: m.id, docType: 'member_topup', docId: d.id, docNo: String(d.docNo), date: d.docDate as Date, amount: amt, balance } });
  },
  app: app('CreditCardOutlined', 2),
  launchGroup: STORE_GROUP,
};

export const STORE_DEFS: DocDef[] = [dailySettlement, memberTopup];

// ---------------- 审核核对 ----------------

export const STORE_REVIEW: Record<string, (db: Prisma.TransactionClient, d: DocRecord) => Promise<ReviewFact[]>> = {
  /** 日结:收款合计对不对得上、同门店同日是否已有日结、库存够不够、会员余额够不够 */
  daily_settlement: async (db, d) => {
    const out: ReviewFact[] = [...(await settlementPriceFacts(db, d))];
    const payments = (Array.isArray(d.payments) ? d.payments : []) as PaymentRow[];
    const paid = payments.reduce((s, p) => s.add(D(p.amount)), ZERO).toDecimalPlaces(2);
    const total = D(d.totalAmount).toDecimalPlaces(2);
    out.push(paid.equals(total)
      ? { level: 'ok', zh: `收款合计 ${paid.toFixed(2)} 与日结金额一致`, en: `Payments ${paid.toFixed(2)} match the total`, money: true }
      : { level: 'risk', zh: `收款合计 ${paid.toFixed(2)} 与日结金额 ${total.toFixed(2)} 不一致`, en: `Payments ${paid.toFixed(2)} do not match the total ${total.toFixed(2)}`, money: true });
    const same = d.storeId ? await db.dailySettlement.findMany({
      where: { storeId: String(d.storeId), docDate: d.docDate as Date, id: { not: d.id }, status: { in: ['approving', 'approved'] } }, select: { docNo: true, shift: true },
    }) : [];
    if (same.length) out.push({ level: 'warn', zh: `该门店当天已有日结单 ${same.map((x) => `${x.docNo}${x.shift ? `(${x.shift})` : ''}`).join('、')},请确认不是重复录入`, en: `This store already has settlements for the day: ${same.map((x) => x.docNo).join(', ')}` });
    const store = d.storeId ? await db.store.findUnique({ where: { id: String(d.storeId) } }) : null;
    if (store && store.consume !== 'none' && store.warehouseId && d.status !== 'approved') {
      const short = await stockShortages(db, store.warehouseId, await consumePlan(db, store.consume, d.lines), false);
      if (short.length) {
        const names = await Promise.all(short.slice(0, 5).map(async (s) => `${await itemName(db, s.itemId)} 缺 ${s.need.sub(s.have).toString()}`));
        out.push({ level: 'risk', zh: `库存不足,审批会被拦下:${names.join(';')}(先办入库 / 调拨 / 盘点)`, en: `Insufficient stock: ${names.join('; ')}` });
      }
    }
    if (d.status !== 'approved') {
      const kinds = new Map((await db.paymentChannel.findMany({ select: { id: true, kind: true } })).map((c) => [c.id, c.kind]));
      for (const [memberId, amt] of memberUses(payments, kinds)) {
        const m = await db.member.findUnique({ where: { id: memberId }, select: { nameZh: true, balance: true } });
        if (m && amt.gt(m.balance)) out.push({ level: 'risk', zh: `会员 ${m.nameZh} 余额 ${m.balance.toFixed(2)} 不够扣 ${amt.toFixed(2)}`, en: `Member ${m.nameZh} balance ${m.balance.toFixed(2)} is below ${amt.toFixed(2)}`, money: true });
      }
    }
    return out;
  },
};
