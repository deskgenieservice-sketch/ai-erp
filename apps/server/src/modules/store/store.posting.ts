// 本模块单据的记账规则,模块加载时注册到财务核心(finance/posting.ts registerPostingRule)
import { registerProjectKind } from '../finance/finance-hooks';
import { registerAccountKeys, registerPostingRule, D, taxLines, balancing, DraftLine } from '../finance/posting';

// 项目类型:门店经营(立项单可保存,不列入立项单下拉)
registerProjectKind('store', { nameZh: '门店经营', nameEn: 'Store Operations', sort: 35, setup: true });

// 门店运营专属科目键:门店收入、会员储值(合同负债)、收单手续费、储值赠送
registerAccountKeys({
  revenueStore: { code: '6001.03', nameZh: '主营业务收入-门店经营', nameEn: 'Revenue - store operations' },
  memberLiability: { code: '2205', nameZh: '合同负债-会员储值', nameEn: 'Contract liabilities - member balances' },
  channelFee: { code: '6603.02', nameZh: '财务费用-手续费', nameEn: 'Bank charges' },
  memberBonus: { code: '6601.09', nameZh: '销售费用-会员赠送', nameEn: 'Selling - member bonuses' },
});

/**
 * 销售日结:借 各收款渠道 —— 现金 / 刷卡 / 转账 / 移动支付记渠道清算科目(扣手续费)+ 财务费用-手续费;挂账记应收(客户,合同码 = 日结单号);
 *          会员储值记合同负债-会员储值;
 *          贷 主营业务收入-门店经营(不含税,取差额消尾差)+ 销项税(按税码);
 *          同时结转成本 借 主营业务成本 贷 库存商品(本位币,取扣库存成本)。项目 = 门店经营项目,部门 = 门店部门
 */
registerPostingRule('daily_settlement', async (ctx, id) => {
  const d = await ctx.db.dailySettlement.findUnique({ where: { id }, include: { lines: true } });
  if (!d) return null;
  const store = await ctx.db.store.findUnique({ where: { id: d.storeId }, select: { deptId: true, nameZh: true } });
  const cur = { currency: d.currency, rate: d.rate };
  const aux = { projectId: d.projectId, deptId: store?.deptId ?? null };
  const s = `销售日结 ${store?.nameZh ?? ''} ${d.docDate.toISOString().slice(0, 10)}${d.shift ? ` ${d.shift}` : ''}`.trim();
  const payments = (Array.isArray(d.payments) ? d.payments : []) as { channelId: string; amount: number; partnerId?: string | null }[];
  const channels = new Map((await ctx.db.paymentChannel.findMany({ where: { id: { in: payments.map((p) => p.channelId) } } })).map((c) => [c.id, c]));
  const debits: DraftLine[] = [];
  for (const p of payments) {
    const c = channels.get(p.channelId);
    if (!c) continue;
    const amt = D(p.amount);
    if (c.kind === 'credit') debits.push(ctx.dr(`${s} - ${c.nameZh}`, ctx.account('ar'), amt, cur, { ...aux, partnerId: p.partnerId ?? null, contractCode: d.docNo }));
    else if (c.kind === 'prepaid') debits.push(ctx.dr(`${s} - ${c.nameZh}`, ctx.account('memberLiability'), amt, cur, aux));
    else {
      const fee = amt.mul(c.feeRate).div(100).toDecimalPlaces(2);
      debits.push(ctx.dr(`${s} - ${c.nameZh}`, c.accountCode ?? ctx.account('bank'), amt.sub(fee), cur, aux));
      if (fee.gt(0)) debits.push(ctx.dr(`${s} - ${c.nameZh}手续费`, ctx.account('channelFee'), fee, cur, aux));
    }
  }
  const tax = await taxLines(ctx, d.lines, cur, aux, 'cr', `${s} - 销项税`);
  const lines = [...debits, ...tax];
  lines.push(balancing(ctx.cr(`${s} - 收入`, ctx.account('revenueStore'), d.netAmount, cur, aux), lines));
  if (d.costAmount.gt(0)) {
    const baseCur = { currency: ctx.baseCurrency, rate: 1 };
    lines.push(ctx.dr(`${s} - 结转成本`, ctx.account('costOfSales'), d.costAmount, baseCur, aux), ctx.cr(`${s} - 结转成本`, ctx.account('inventory'), d.costAmount, baseCur, aux));
  }
  return { date: d.docDate, summary: s, sourceNo: d.docNo, attachments: 0, groups: [{ projectId: d.projectId, lines }] };
}, { replay: (db) => db.dailySettlement.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/** 会员储值:借 渠道清算科目(扣手续费)+ 手续费 + 销售费用-会员赠送  贷 合同负债-会员储值(实收 + 赠送) */
registerPostingRule('member_topup', async (ctx, id) => {
  const t = await ctx.db.memberTopup.findUnique({ where: { id } });
  if (!t || t.totalAmount.lte(0)) return null;
  const [c, store, m] = await Promise.all([
    ctx.db.paymentChannel.findUnique({ where: { id: t.channelId } }),
    ctx.db.store.findUnique({ where: { id: t.storeId }, select: { deptId: true } }),
    ctx.db.member.findUnique({ where: { id: t.memberId }, select: { code: true, nameZh: true } }),
  ]);
  const cur = { currency: t.currency, rate: t.rate };
  const aux = { projectId: t.projectId, deptId: store?.deptId ?? null };
  const s = `会员储值 ${m?.code ?? ''} ${m?.nameZh ?? ''}`.trim();
  const fee = t.totalAmount.mul(c?.feeRate ?? 0).div(100).toDecimalPlaces(2);
  const lines = [ctx.dr(s, c?.accountCode ?? ctx.account('bank'), t.totalAmount.sub(fee), cur, aux)];
  if (fee.gt(0)) lines.push(ctx.dr(`${s} - 手续费`, ctx.account('channelFee'), fee, cur, aux));
  if (t.bonus.gt(0)) lines.push(ctx.dr(`${s} - 赠送`, ctx.account('memberBonus'), t.bonus, cur, aux));
  lines.push(ctx.cr(s, ctx.account('memberLiability'), t.totalAmount.add(t.bonus), cur, aux));
  return { date: t.docDate, summary: s, sourceNo: t.docNo, attachments: 0, groups: [{ projectId: t.projectId, lines }] };
}, { replay: (db) => db.memberTopup.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });
