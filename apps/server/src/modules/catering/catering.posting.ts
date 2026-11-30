// 本模块单据的记账规则,模块加载时注册到财务核心(finance/posting.ts registerPostingRule)
import { registerPostingRule, taxLines, balancing } from '../finance/posting';

/** 厨房领用:借 主营业务成本  贷 库存商品(本位币,取出库成本);项目 = 门店经营项目,部门 = 门店部门 */
registerPostingRule('kitchen_issue', async (ctx, id) => {
  const k = await ctx.db.kitchenIssue.findUnique({ where: { id } });
  if (!k || k.costAmount.lte(0)) return null;
  const store = await ctx.db.store.findUnique({ where: { id: k.storeId }, select: { deptId: true, nameZh: true } });
  const cur = { currency: ctx.baseCurrency, rate: 1 };
  const aux = { projectId: k.projectId, deptId: store?.deptId ?? null };
  const PURPOSE: Record<string, string> = { group_meal: '团餐耗用', kitchen: '厨房耗用', waste: '报损' };
  const s = `厨房领用 ${store?.nameZh ?? ''} ${PURPOSE[k.purpose] ?? ''} ${k.docNo}`.replace(/\s+/g, ' ').trim();
  return {
    date: k.docDate, summary: s, sourceNo: k.docNo, attachments: 0,
    groups: [{ projectId: k.projectId, lines: [ctx.dr(s, ctx.account('costOfSales'), k.costAmount, cur, aux), ctx.cr(s, ctx.account('inventory'), k.costAmount, cur, aux)] }],
  };
}, { replay: (db) => db.kitchenIssue.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/** 团餐结算:借 应收账款(客户)  贷 主营业务收入-门店经营(不含税)+ 销项税 */
registerPostingRule('group_meal', async (ctx, id) => {
  const g = await ctx.db.groupMeal.findUnique({ where: { id }, include: { lines: true } });
  if (!g || g.totalAmount.lte(0)) return null;
  const store = await ctx.db.store.findUnique({ where: { id: g.storeId }, select: { deptId: true, nameZh: true } });
  const cur = { currency: g.currency, rate: g.rate };
  const aux = { projectId: g.projectId, deptId: store?.deptId ?? null };
  const s = `团餐结算 ${store?.nameZh ?? ''} ${g.periodFrom.toISOString().slice(0, 10)}~${g.periodTo.toISOString().slice(0, 10)}`;
  const lines = [ctx.dr(`${s} - 应收`, ctx.account('ar'), g.totalAmount, cur, { ...aux, partnerId: g.customerId, contractCode: g.docNo }), ...(await taxLines(ctx, g.lines, cur, aux, 'cr', `${s} - 销项税`))];
  lines.push(balancing(ctx.cr(`${s} - 收入`, ctx.account('revenueStore'), g.netAmount, cur, aux), lines));
  return { date: g.docDate, summary: s, sourceNo: g.docNo, attachments: 0, groups: [{ projectId: g.projectId, lines }] };
}, { replay: (db) => db.groupMeal.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });
