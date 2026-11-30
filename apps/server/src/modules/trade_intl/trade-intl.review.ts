// ============================================================
// 外贸单据的审核核对(ReviewFact):佣金结算、出口退税申报;只读,由 trade-intl.module 随单据注册
// ============================================================
import { Prisma } from '@prisma/client';
import type { DocRecord, ReviewFact, ReviewFactsFn } from '../docengine/doc-def';
import { D, money, ok, partnerFacts, risk, warn } from '../docengine/review-kit';

type Db = Prisma.TransactionClient;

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

export const TRADE_INTL_REVIEW: Record<string, ReviewFactsFn> = {
  commission_settlement: commissionSettlement,
  export_refund: exportRefund,
};
