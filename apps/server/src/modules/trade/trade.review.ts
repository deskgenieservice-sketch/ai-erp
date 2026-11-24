// ============================================================
// 贸易单据的审核核对(ReviewFact):采购订单比价、销售合同客户敞口、发货先货后款、付款超发票 / 超入库
// 只读;金额统一折本位币比较(各单据按自身汇率)
// ============================================================
import { Prisma } from '@prisma/client';
import type { DocRecord, ReviewFact, ReviewFactsFn } from '../docengine/doc-def';
import { D, money, ok, partnerFacts, pct, ratioFact, risk, warn } from '../docengine/review-kit';
import { stockBalance } from './stock-cost';

type Db = Prisma.TransactionClient;

/** 客户在途应收(本位币):已审批销售合同未收款合计,不含本单 */
export async function customerExposure(db: Db, customerId: string, excludeContractId?: string) {
  const rows = await db.salesContract.findMany({
    where: { customerId, status: 'approved', ...(excludeContractId ? { id: { not: excludeContractId } } : {}) },
    select: { totalAmount: true, receivedAmount: true, rate: true },
  });
  return rows.reduce((s, r) => s.add(r.totalAmount.sub(r.receivedAmount).mul(r.rate)), D(0)).toDecimalPlaces(2);
}

/**
 * 采购订单:每个物料的不含税单价(本位币)对比最近 3 张已审批订单的均价,高出 10% 提示;供应商风险
 */
const purchaseOrder: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  const rate = D(d.rate);
  let compared = 0;
  const seen = new Set<string>();
  for (const l of d.lines ?? []) {
    const itemId = String(l.itemId);
    if (seen.has(itemId) || D(l.qty).lte(0)) continue;
    seen.add(itemId);
    const unit = D(l.netAmount ?? l.amount).div(D(l.qty)).mul(rate);
    const hist = await db.purchaseOrderLine.findMany({
      where: { itemId, qty: { gt: 0 }, doc: { status: 'approved', id: { not: d.id } } },
      orderBy: { doc: { docDate: 'desc' } }, take: 3,
      select: { qty: true, netAmount: true, doc: { select: { rate: true } } },
    });
    if (!hist.length) continue;
    compared++;
    const avg = hist.reduce((s, h) => s.add(h.netAmount.div(h.qty).mul(h.doc.rate)), D(0)).div(hist.length);
    const diff = pct(unit.sub(avg), avg);
    if (diff !== null && diff > 10) {
      const it = await db.item.findUnique({ where: { id: itemId }, select: { nameZh: true, nameEn: true } });
      facts.push(warn(`「${it?.nameZh ?? itemId}」不含税单价 ${money(unit)}(本位币)比最近 ${hist.length} 次采购均价 ${money(avg)} 高 ${diff}%`,
        `"${it?.nameEn ?? itemId}" net unit price ${money(unit)} (base) is ${diff}% above the last ${hist.length} purchases' average ${money(avg)}`, true));
    }
  }
  if (compared && !facts.length) facts.push(ok(`${compared} 种物料单价与最近采购价相比未见明显偏高`, `${compared} item price(s) in line with recent purchases`, true));
  facts.push(...(await partnerFacts(db, d.supplierId, { zh: '供应商', en: 'Supplier' })));
  return facts;
};

/**
 * 销售合同:客户在途应收 + 本单、付款条件、交期、客户风险
 */
const salesContract: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  const exposure = await customerExposure(db, String(d.customerId), d.id);
  const thisBase = D(d.totalAmount).mul(D(d.rate)).toDecimalPlaces(2);
  const partner = await db.partner.findUnique({ where: { id: String(d.customerId) }, select: { creditLimit: true } });
  const limit = partner?.creditLimit ?? null;
  if (limit && limit.gt(0)) {
    const r = ratioFact(exposure.add(thisBase), limit, null, { zh: '客户在途应收(含本单,本位币)', en: 'Customer exposure incl. this (base)' }, { zh: '信用额度', en: 'credit limit' });
    if (r) facts.push(r);
  } else if (exposure.gt(0)) {
    facts.push(warn(`客户另有已签合同未收款 ${money(exposure)}(本位币),该客户未设信用额度`, `Customer has ${money(exposure)} (base) uncollected on other contracts; no credit limit set`, true));
  }
  if (!d.paymentTerm) facts.push(warn('未填写付款条件', 'No payment term specified'));
  if (d.deliveryDate && d.docDate && new Date(String(d.deliveryDate)) < new Date(String(d.docDate))) facts.push(warn('交货日期早于合同日期', 'Delivery date is before the contract date'));
  facts.push(...(await partnerFacts(db, d.customerId, { zh: '客户', en: 'Customer' })));
  return facts;
};

/**
 * 发货单:库存是否足够、合同已收款是否覆盖累计发货货值(先货后款风险)、客户风险
 */
const deliveryNote: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  const need = new Map<string, Prisma.Decimal>();
  for (const l of d.lines ?? []) need.set(String(l.itemId), (need.get(String(l.itemId)) ?? D(0)).add(D(l.qty)));
  const short: string[] = [];
  for (const [itemId, qty] of need) {
    // 已审批的发货单库存已扣减:把本单自己的出库加回来,按「发货前」口径核对
    const bal = await stockBalance(db, itemId, String(d.warehouseId));
    const own = await db.stockMove.aggregate({ where: { docType: 'delivery_note', docId: d.id, itemId }, _sum: { qty: true } });
    bal.qty = bal.qty.sub(own._sum.qty ?? D(0));
    if (qty.gt(bal.qty)) short.push(`${(await db.item.findUnique({ where: { id: itemId }, select: { nameZh: true } }))?.nameZh ?? itemId}(需 ${qty},存 ${bal.qty})`);
  }
  if (short.length) facts.push(risk(`库存不足:${short.join(';')}`, `Insufficient stock: ${short.join('; ')}`));
  else if (need.size) facts.push(ok('出库仓库存足够', 'Sufficient stock in the warehouse'));

  if (d.contractId) {
    const sc = await db.salesContract.findUnique({ where: { id: String(d.contractId) }, select: { receivedAmount: true, currency: true, paymentTerm: true } });
    if (sc) {
      const shipped = await db.deliveryNote.aggregate({ where: { contractId: String(d.contractId), status: 'approved', id: { not: d.id } }, _sum: { totalAmount: true } });
      const cum = (shipped._sum.totalAmount ?? D(0)).add(D(d.totalAmount));
      const gap = cum.sub(sc.receivedAmount);
      if (gap.gt(0)) {
        facts.push(warn(`发货后合同累计发货货值 ${money(cum, sc.currency)},已收款 ${money(sc.receivedAmount, sc.currency)},先货后款 ${money(gap, sc.currency)}${sc.paymentTerm ? `(付款条件:${sc.paymentTerm})` : ''}`,
          `After this shipment ${money(cum, sc.currency)} shipped vs ${money(sc.receivedAmount, sc.currency)} collected — ${money(gap, sc.currency)} shipped on credit`, true));
      } else {
        facts.push(ok(`合同已收款 ${money(sc.receivedAmount, sc.currency)} 覆盖累计发货货值`, `Collections ${money(sc.receivedAmount, sc.currency)} cover shipped value`, true));
      }
    }
  }
  facts.push(...(await partnerFacts(db, d.customerId, { zh: '客户', en: 'Customer' })));
  return facts;
};

/**
 * 付款单:付款后占来源单据的比例;采购订单来源再对比已收发票、已入库货值;收款方风险;未选付款账户
 */
const payment: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  // 审批通过时已回写来源单据的已付金额(trade.defs fundBill.onApproved),此时不再重复加本单
  const amt = d.status === 'approved' ? D(0) : D(d.totalAmount);
  if (d.sourceType === 'purchase_order' && d.sourceId) {
    const po = await db.purchaseOrder.findUnique({ where: { id: String(d.sourceId) }, select: { totalAmount: true, paidAmount: true, invoicedAmount: true, currency: true } });
    if (po) {
      const after = po.paidAmount.add(amt);
      const r = ratioFact(after, po.totalAmount, po.currency, { zh: '付款后累计已付', en: 'Paid after this' }, { zh: '订单金额', en: 'order value' }, 100);
      if (r) facts.push(r);
      const received = await db.goodsReceipt.aggregate({ where: { orderId: String(d.sourceId), status: 'approved' }, _sum: { totalAmount: true } });
      const recv = received._sum.totalAmount ?? D(0);
      if (after.gt(recv)) facts.push(warn(`付款后累计已付 ${money(after, po.currency)} 超过已入库货值 ${money(recv, po.currency)}(预付性质)`, `Paid ${money(after, po.currency)} exceeds received goods ${money(recv, po.currency)} (prepayment)`, true));
      if (after.gt(po.invoicedAmount)) facts.push(warn(`付款后累计已付 ${money(after, po.currency)} 超过已收发票 ${money(po.invoicedAmount, po.currency)}`, `Paid ${money(after, po.currency)} exceeds invoices received ${money(po.invoicedAmount, po.currency)}`, true));
    }
  } else if (d.sourceType === 'sub_settlement' && d.sourceId) {
    const ss = await db.subSettlement.findUnique({ where: { id: String(d.sourceId) }, select: { netAmount: true, paidAmount: true, currency: true } });
    if (ss) {
      const r = ratioFact(ss.paidAmount.add(amt), ss.netAmount, ss.currency, { zh: '付款后累计已付', en: 'Paid after this' }, { zh: '结算净额', en: 'settlement net amount' }, 100);
      if (r) facts.push(r);
    }
  } else if (!d.sourceId) {
    facts.push(warn('付款未关联来源单据(合同 / 订单 / 结算),无法核对额度', 'Payment is not linked to a contract / order / settlement — limits cannot be checked'));
  }
  if (!d.bankAccountId) facts.push(warn('未选择付款账户', 'No paying bank account selected'));
  facts.push(...(await partnerFacts(db, d.partnerId, { zh: '收款方', en: 'Payee' })));
  return facts;
};

export const TRADE_REVIEW: Record<string, ReviewFactsFn> = {
  purchase_order: purchaseOrder,
  sales_contract: salesContract,
  delivery_note: deliveryNote,
  payment,
};
