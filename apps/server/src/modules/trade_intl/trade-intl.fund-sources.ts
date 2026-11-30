// 外贸单据作为收付款来源(模块加载时注册,trade-intl.module.ts 顶部 side-effect import):
// 佣金结算单(只能做付款)、出口退税申报单(只能做收款);两者都不走标准收付分录,整张凭证自定义
import { registerFundSource } from '../finance/fund-sources';
import type { FundBill } from '../finance/fund-sources';
import { ctOf, DraftLine, DraftVoucher, PostingContext, ZERO } from '../finance/posting';

/**
 * 佣金付款:借 应付账款(代理商,按结算单各合同分行,合同核算码取销售合同 CT 码)  贷 银行存款;预提税(WHT)同口径按比例拆
 * 付款金额按结算单各行金额占比分摊(尾差落最后一行),按合同所属项目分组,各组借贷平衡
 */
async function commissionPaymentRule(ctx: PostingContext, f: FundBill): Promise<DraftVoucher | null> {
  const cs = f.sourceId ? await ctx.db.commissionSettlement.findUnique({ where: { id: f.sourceId }, include: { lines: { orderBy: { seq: 'asc' } } } }) : null;
  const rows = cs?.lines.filter((l) => l.amount.gt(0)) ?? [];
  if (!cs || !rows.length) return null;
  const cur = { currency: f.currency, rate: f.rate };
  const bank = await ctx.bank(f.currency, f.bankAccountId);
  const tc = f.whtCode && f.whtAmount.gt(0) ? await ctx.db.taxCode.findUnique({ where: { code: f.whtCode } }) : null;
  const total = rows.reduce((s, l) => s.add(l.amount), ZERO);
  let left = f.totalAmount;
  let leftWht = tc ? f.whtAmount : ZERO;
  const groups = new Map<string | null, DraftLine[]>();
  for (const [i, l] of rows.entries()) {
    const last = i === rows.length - 1;
    const share = last ? left : f.totalAmount.mul(l.amount).div(total).toDecimalPlaces(2);
    const wht = last ? leftWht : (tc ? f.whtAmount.mul(l.amount).div(total).toDecimalPlaces(2) : ZERO);
    left = left.sub(share);
    leftWht = leftWht.sub(wht);
    const sc = await ctOf(ctx.db, 'salesContract', l.salesContractId);
    const projectId = sc?.projectId ?? null;
    const lines = groups.get(projectId) ?? [];
    lines.push(ctx.dr(`付款 - 冲应付佣金 ${l.contractNo}`.slice(0, 200), ctx.account('ap'), share, cur, { projectId, partnerId: f.partnerId, contractCode: sc?.contractCode ?? null }));
    lines.push(ctx.cr('付款', bank, share.sub(wht), cur, { projectId }));
    if (tc && wht.gt(0)) lines.push(ctx.cr(`代扣预提税 ${tc.nameZh}`, tc.glAccountCode, wht, cur, { projectId, partnerId: f.partnerId, taxCode: tc.code, taxBase: ctx.base(share, f.rate) }));
    groups.set(projectId, lines);
  }
  return { date: f.paidDate ?? f.docDate, summary: `付款 ${f.docNo}`, sourceNo: f.docNo, attachments: 0, groups: [...groups.entries()].map(([projectId, lines]) => ({ projectId, lines })) };
}

// 佣金结算单(贸易):只能做付款,须已审批
registerFundSource('commission_settlement', {
  model: 'commissionSettlement', cap: 'totalAmount', done: 'settledAmount', kind: 'payment', needApproved: true,
  voucher: (ctx, f) => commissionPaymentRule(ctx, f),
});
// 出口退税申报单:只能做收款(税务机关退税款),须已审批;凭证 借 银行存款  贷 其他应收款-应收出口退税(往来 = 税务机关)
registerFundSource('export_refund', {
  model: 'exportRefund', cap: 'totalAmount', done: 'receivedAmount', kind: 'receipt', needApproved: true,
  voucher: async (ctx, f) => {
    const cur = { currency: f.currency, rate: f.rate };
    const lines = [ctx.dr('出口退税款到账', await ctx.bank(f.currency, f.bankAccountId), f.totalAmount, cur, {}), ctx.cr('出口退税款到账 - 冲应收退税', ctx.account('exportRefundReceivable'), f.totalAmount, cur, { partnerId: f.partnerId })];
    return { date: f.paidDate ?? f.docDate, summary: `出口退税收款 ${f.docNo}`, sourceNo: f.docNo, attachments: 0, groups: [{ projectId: null, lines }] };
  },
});
