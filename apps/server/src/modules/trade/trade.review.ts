// ============================================================
// 贸易单据的审核核对(ReviewFact):采购订单比价、销售合同客户敞口、发货先货后款、付款超发票 / 超入库
// 只读;金额统一折本位币比较(各单据按自身汇率)
// ============================================================
import { Prisma } from '@prisma/client';
import type { DocRecord, ReviewFact, ReviewFactsFn } from '../docengine/doc-def';
import { D, money, ok, partnerFacts, pct, ratioFact, risk, warn } from '../docengine/review-kit';
import { customerArBase } from './credit';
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
  // 在途应收 = 已发货未收款(发货 − 退货 − 收款);合同本身尚未发货,按全额占用额度核对
  const exposure = await customerArBase(db, String(d.customerId));
  const thisBase = D(d.totalAmount).mul(D(d.rate)).toDecimalPlaces(2);
  const partner = await db.partner.findUnique({ where: { id: String(d.customerId) }, select: { creditLimit: true } });
  const limit = partner?.creditLimit ?? null;
  if (limit && limit.gt(0)) {
    const r = ratioFact(exposure.add(thisBase), limit, null, { zh: '客户在途应收(含本单,本位币)', en: 'Customer exposure incl. this (base)' }, { zh: '信用额度', en: 'credit limit' });
    if (r) facts.push(r);
  } else if (exposure.gt(0)) {
    facts.push(warn(`客户另有在途应收 ${money(exposure)}(本位币),该客户未设信用额度`, `Customer has ${money(exposure)} (base) outstanding receivables; no credit limit set`, true));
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
  // 信用额度:在途应收(不含本单)+ 本单本位币 对比额度
  const partner = await db.partner.findUnique({ where: { id: String(d.customerId) }, select: { creditLimit: true } });
  const limit = partner?.creditLimit ?? null;
  if (limit && limit.gt(0)) {
    const exposure = await customerArBase(db, String(d.customerId), d.id);
    const r = ratioFact(exposure.add(D(d.totalAmount).mul(D(d.rate)).toDecimalPlaces(2)), limit, null, { zh: '客户在途应收(含本单,本位币)', en: 'Customer exposure incl. this (base)' }, { zh: '信用额度', en: 'credit limit' });
    if (r) facts.push(r);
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
      // 物流:付款过半但货还没发运(没有「开船」节点),提示货物风险
      if (after.gt(po.totalAmount.mul(0.5)) && !(await db.shipmentEvent.count({ where: { docType: 'purchase_order', docId: String(d.sourceId), node: 'departed' } }))) {
        facts.push(warn('货未发运已付过半:采购订单还没有「开船」物流节点,请确认供应商已发货', 'Paid over half but goods not shipped: the purchase order has no "departed" logistics node yet', true));
      }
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

/**
 * 销售退货:退货金额占原发货行的比例(超 50% 黄);客户风险
 */
const salesReturn: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  const dn = await db.deliveryNote.findUnique({ where: { id: String(d.deliveryId) }, select: { lines: { select: { id: true, amount: true } } } });
  if (dn) {
    const ids = new Set((d.lines ?? []).map((l) => String(l.sourceLine)));
    const orig = dn.lines.filter((l) => ids.has(l.id)).reduce((s, l) => s.add(l.amount), D(0));
    const back = (d.lines ?? []).reduce((s, l) => s.add(D(l.amount)), D(0));
    const p = pct(back, orig);
    if (p !== null && p > 50) facts.push(warn(`本次退货金额占原发货行金额的 ${p}%,请核实退货原因与货物状态`, `This return is ${p}% of the original shipped lines — verify reason and goods condition`, true));
    else if (p !== null) facts.push(ok(`本次退货金额占原发货行金额的 ${p}%`, `This return is ${p}% of the original shipped lines`, true));
  }
  facts.push(...(await partnerFacts(db, d.customerId, { zh: '客户', en: 'Customer' })));
  return facts;
};

/** 采购退货:供应商风险 */
const purchaseReturn: ReviewFactsFn = async (db: Db, d: DocRecord) => partnerFacts(db, d.supplierId, { zh: '供应商', en: 'Supplier' });

/**
 * 盘点:有盘亏黄(列出盘亏金额);盘亏金额超过账面金额 5% 红
 */
const stockCount: ReviewFactsFn = async (_db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  const lines = d.lines ?? [];
  const lossLines = lines.filter((l) => D(l.diffAmount).lt(0));
  const loss = lossLines.reduce((s, l) => s.add(D(l.diffAmount).neg()), D(0));
  const book = lines.reduce((s, l) => s.add(D(l.bookQty).mul(D(l.unitCost))), D(0));
  if (lossLines.length) {
    const p = pct(loss, book);
    const zh = `盘亏 ${lossLines.length} 项,盘亏金额 ${money(loss)}(本位币)${p !== null ? `,占账面金额 ${money(book)} 的 ${p}%` : ''}`;
    const en = `${lossLines.length} item(s) short, loss ${money(loss)} (base)${p !== null ? `, ${p}% of book value ${money(book)}` : ''}`;
    if (p !== null && p > 5) facts.push(risk(`${zh},超过 5%`, `${en} — above 5%`, true));
    else facts.push(warn(zh, en, true));
  } else if (lines.length) {
    facts.push(ok('无盘亏', 'No shortage found', true));
  }
  return facts;
};

/**
 * 到岸费用分摊:费用占被分摊货值超 30% 黄;有货已售完的行(费用直接进销售成本)黄
 */
const landedCost: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  const lines = d.lines ?? [];
  const goods = lines.reduce((s, l) => s.add(D(l.goodsValue)), D(0));
  const fee = D(d.baseAmount);
  const p = pct(fee, goods);
  if (p !== null) {
    const zh = `费用 ${money(fee)} 占被分摊货值 ${money(goods)}(本位币)的 ${p}%`;
    const en = `Cost ${money(fee)} = ${p}% of allocated goods value ${money(goods)} (base)`;
    facts.push(p > 30 ? warn(`${zh},费用占比偏高`, `${en} — unusually high`, true) : ok(zh, en, true));
  }
  // 已审批的看落库的标记;未审批的按当前结存预判
  let cogs = 0;
  for (const l of lines) {
    if (d.status === 'approved') { if (l.toCogs) cogs++; continue; }
    const bal = await stockBalance(db, String(l.itemId), String(l.warehouseId));
    if (!bal.qty.gt(0)) cogs++;
  }
  if (cogs) facts.push(warn(`${cogs} 行货物已售完,对应费用将直接计入销售成本`, `${cogs} line(s) already sold — their cost goes straight to cost of sales`, true));
  return facts;
};

/**
 * 佣金结算:代理商风险;按回款计提但合同回款为 0 却结算(红);佣金率超过 10%(黄)
 */
const commissionSettlement: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  const lines = d.lines ?? [];
  const contracts = await db.salesContract.findMany({ where: { id: { in: lines.map((l) => String(l.salesContractId)) } }, select: { id: true, docNo: true, commissionBasis: true, receivedAmount: true } });
  for (const l of lines) {
    const sc = contracts.find((c) => c.id === l.salesContractId);
    if (sc && sc.commissionBasis === 'received' && !sc.receivedAmount.gt(0) && D(l.price).gt(0)) {
      facts.push(risk(`合同 ${sc.docNo} 按回款计提佣金,但该合同尚无回款,不应结算佣金`, `Contract ${sc.docNo} accrues commission on collections but nothing has been collected yet`, true));
    }
    if (D(l.commissionRate).gt(10)) {
      facts.push(warn(`合同 ${sc?.docNo ?? l.contractNo} 佣金率 ${D(l.commissionRate)}% 高于 10%,请核实代理协议`, `Contract ${sc?.docNo ?? l.contractNo} commission rate ${D(l.commissionRate)}% is above 10% — verify the agency agreement`));
    }
  }
  if (lines.length && !facts.length) facts.push(ok(`${lines.length} 个合同的佣金率与回款基数核对通过`, `Rates and collection bases of ${lines.length} contract(s) check out`));
  facts.push(...(await partnerFacts(db, d.agentId, { zh: '代理商', en: 'Agent' })));
  return facts;
};

/**
 * 出口退税申报:退税率为 0(红,正常已被提交校验拦住);对应入库单没收到进项发票(黄,税务局不予退税);退税额 / 出口成本超过 17%(黄,疑似退税率填错)
 */
const exportRefund: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  const lines = d.lines ?? [];
  const nameOf = async (itemId: unknown) => (await db.item.findUnique({ where: { id: String(itemId) }, select: { nameZh: true, nameEn: true } })) ?? { nameZh: String(itemId), nameEn: String(itemId) };
  const noInvoice = new Map<string, string>();
  for (const l of lines) {
    const it = await nameOf(l.itemId);
    if (!D(l.refundRate).gt(0)) facts.push(risk(`「${it.nameZh}」退税率为 0,不能申报退税,请到物料档案维护退税率`, `"${it.nameEn}" has a 0% refund rate — maintain it on the item record`));
    const cost = D(l.costBase);
    if (cost.gt(0) && D(l.refundAmount).div(cost).gt(0.17)) {
      facts.push(warn(`「${it.nameZh}」应退税额 ${money(D(l.refundAmount))} 占出口成本 ${money(cost)} 超过 17%,疑似退税率填错`, `"${it.nameEn}" refund ${money(D(l.refundAmount))} is above 17% of export cost ${money(cost)} — refund rate may be wrong`, true));
    }
    // 对应入库单 = 该物料最近一次已审批入库单;进项发票未收齐的,税务局不予退税
    const gr = await db.goodsReceiptLine.findFirst({
      where: { itemId: String(l.itemId), doc: { status: 'approved' } },
      orderBy: [{ doc: { docDate: 'desc' } }, { doc: { docNo: 'desc' } }], select: { doc: { select: { docNo: true, invoicedAmount: true, totalAmount: true } } },
    });
    if (gr && gr.doc.invoicedAmount.lt(gr.doc.totalAmount)) noInvoice.set(gr.doc.docNo, `「${it.nameZh}」`);
  }
  if (noInvoice.size) {
    const list = [...noInvoice.entries()].map(([no, n]) => `${no}${n}`).join('、');
    facts.push(warn(`进项发票未齐,税务局不予退税:入库单 ${list} 尚未收齐发票`, `Input invoices incomplete — the tax bureau will not refund: goods receipt(s) ${[...noInvoice.keys()].join(', ')} not fully invoiced`));
  }
  if (lines.length && !facts.length) facts.push(ok(`${lines.length} 行退税率、进项发票与退税额占比核对通过`, `Refund rates, input invoices and refund ratios of ${lines.length} line(s) check out`));
  return facts;
};

export const TRADE_REVIEW: Record<string, ReviewFactsFn> = {
  commission_settlement: commissionSettlement,
  export_refund: exportRefund,
  purchase_order: purchaseOrder,
  sales_contract: salesContract,
  delivery_note: deliveryNote,
  sales_return: salesReturn,
  purchase_return: purchaseReturn,
  stock_count: stockCount,
  landed_cost: landedCost,
  payment,
};
