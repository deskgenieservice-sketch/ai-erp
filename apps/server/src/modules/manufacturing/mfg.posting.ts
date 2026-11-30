// 本模块单据的记账规则,模块加载时注册到财务核心(finance/posting.ts registerPostingRule)
import { Prisma } from '@prisma/client';
import { registerProjectKind, registerStockAccount } from '../finance/finance-hooks';
import { registerPostingRule, registerAccountKeys, ZERO, DraftLine } from '../finance/posting';

// 制造专属科目键:领料记直接材料;工资表挂制造项目记直接人工;车间费用归集到制造费用,完工入库时分配转入生产成本
registerAccountKeys({
  mfgMaterial: { code: '5001.01', nameZh: '生产成本-直接材料', nameEn: 'Production cost - direct materials' },
  mfgLabour: { code: '5001.02', nameZh: '生产成本-直接人工', nameEn: 'Production cost - direct labour' },
  mfgOverheadApplied: { code: '5001.03', nameZh: '生产成本-制造费用', nameEn: 'Production cost - overhead applied' },
  mfgOverhead: { code: '5101', nameZh: '制造费用', nameEn: 'Manufacturing overhead' },
  subcontractMaterial: { code: '1408', nameZh: '委托加工物资', nameEn: 'Materials at subcontractors' },
});

// 委托加工物资与库存商品一起对存货账(存货对账)
registerStockAccount('subcontractMaterial', '1408');

// 制造项目:设备厂房折旧进制造费用(完工入库时分配),生产工人工资进生产成本-直接人工(完工入库时结转)
registerProjectKind('manufacturing', {
  nameZh: '制造', nameEn: 'Manufacturing', sort: 30, setup: { nameZh: '制造项目', nameEn: 'Manufacturing' },
  depreciationAccount: 'mfgOverhead', laborAccount: 'mfgLabour',
});

/** 生产领料:借 生产成本-直接材料(项目;委外工单记 委托加工物资,挂加工商)  贷 库存商品(出库成本按移动加权平均,本位币) */
registerPostingRule('production_issue', async (ctx, id) => {
  const m = await ctx.db.productionIssue.findUnique({ where: { id } });
  if (!m || m.totalAmount.lte(0)) return null;
  const mo = await ctx.db.productionOrder.findUnique({ where: { id: m.orderId }, select: { docNo: true, mode: true, supplierId: true } });
  const cur = { currency: m.currency, rate: m.rate };
  const aux = { projectId: m.projectId };
  const sub = mo?.mode === 'subcontract';
  const s = `${sub ? '委外发料' : '生产领料'} ${mo?.docNo ?? ''}`.trim();
  const wip = sub ? ctx.dr(s, ctx.account('subcontractMaterial'), m.totalAmount, cur, { ...aux, partnerId: mo?.supplierId ?? null }) : ctx.dr(s, ctx.account('mfgMaterial'), m.totalAmount, cur, aux);
  const lines = [wip, ctx.cr(s, ctx.account('inventory'), m.totalAmount, cur, aux)];
  return { date: m.docDate, summary: s, sourceNo: m.docNo, attachments: 0, groups: [{ projectId: m.projectId, lines }] };
}, { replay: (db) => db.productionIssue.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/** 生产退料:借 库存商品  贷 生产成本-直接材料(按原出库单价,冲减在制品) */
registerPostingRule('production_return', async (ctx, id) => {
  const m = await ctx.db.productionReturn.findUnique({ where: { id } });
  if (!m || m.totalAmount.lte(0)) return null;
  const mo = await ctx.db.productionOrder.findUnique({ where: { id: m.orderId }, select: { docNo: true, mode: true, supplierId: true } });
  const cur = { currency: m.currency, rate: m.rate };
  const aux = { projectId: m.projectId };
  const sub = mo?.mode === 'subcontract';
  const s = `${sub ? '委外退料' : '生产退料'} ${mo?.docNo ?? ''}`.trim();
  const wip = sub ? ctx.cr(s, ctx.account('subcontractMaterial'), m.totalAmount, cur, { ...aux, partnerId: mo?.supplierId ?? null }) : ctx.cr(s, ctx.account('mfgMaterial'), m.totalAmount, cur, aux);
  const lines = [ctx.dr(s, ctx.account('inventory'), m.totalAmount, cur, aux), wip];
  return { date: m.docDate, summary: s, sourceNo: m.docNo, attachments: 0, groups: [{ projectId: m.projectId, lines }] };
}, { replay: (db) => db.productionReturn.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/**
 * 完工入库:借 库存商品(完工成本)
 *   自制:贷 生产成本-直接材料 / 直接人工 / 制造费用(各按工单剩余在制品比例结转)
 *   委外:贷 委托加工物资(材料,挂加工商)+ 应付账款(加工费,挂加工商,合同码 = 工单号)
 * 金额为 0 的行不出
 */
registerPostingRule('production_receipt', async (ctx, id) => {
  const r = await ctx.db.productionReceipt.findUnique({ where: { id } });
  if (!r || r.totalAmount.lte(0)) return null;
  const mo = await ctx.db.productionOrder.findUnique({ where: { id: r.orderId }, select: { docNo: true, mode: true, supplierId: true } });
  const cur = { currency: r.currency, rate: r.rate };
  const aux = { projectId: r.projectId };
  const sub = mo?.mode === 'subcontract';
  const s = `${sub ? '委外完工入库' : '完工入库'} ${mo?.docNo ?? ''}`.trim();
  const lines: DraftLine[] = [ctx.dr(s, ctx.account('inventory'), r.totalAmount, cur, aux)];
  const partner = { ...aux, partnerId: mo?.supplierId ?? null };
  if (r.materialCost.gt(0)) lines.push(sub ? ctx.cr(`${s} - 委托加工物资`, ctx.account('subcontractMaterial'), r.materialCost, cur, partner) : ctx.cr(`${s} - 直接材料`, ctx.account('mfgMaterial'), r.materialCost, cur, aux));
  if (r.labourCost.gt(0)) lines.push(ctx.cr(`${s} - 直接人工`, ctx.account('mfgLabour'), r.labourCost, cur, aux));
  if (r.overheadCost.gt(0)) lines.push(ctx.cr(`${s} - 制造费用`, ctx.account('mfgOverheadApplied'), r.overheadCost, cur, aux));
  if (r.processFee.gt(0)) lines.push(ctx.cr(`${s} - 应付加工费`, ctx.account('ap'), r.processFee, cur, { ...partner, contractCode: mo?.docNo ?? null }));
  return { date: r.docDate, summary: s, sourceNo: r.docNo, attachments: 0, groups: [{ projectId: r.projectId, lines }] };
}, { replay: (db) => db.productionReceipt.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/** 成本分摊:制造费用 借 生产成本-制造费用(各工单项目) 贷 制造费用(车间);按项目分组,人工只记到工单不出凭证 */
registerPostingRule('cost_allocation', async (ctx, id) => {
  const a = await ctx.db.costAllocation.findUnique({ where: { id }, include: { lines: true } });
  if (!a || a.overheadTotal.lte(0)) return null;
  const cur = { currency: a.currency, rate: a.rate };
  const s = `成本分摊 ${a.period} 制造费用`;
  const byProject = new Map<string, Prisma.Decimal>();
  for (const l of a.lines) if (l.overheadAmount.gt(0)) byProject.set(l.projectId, (byProject.get(l.projectId) ?? ZERO).add(l.overheadAmount));
  const groups = [...byProject].map(([projectId, amt]) => ({
    projectId,
    lines: [ctx.dr(s, ctx.account('mfgOverheadApplied'), amt, cur, { projectId }), ctx.cr(s, ctx.account('mfgOverhead'), amt, cur, { projectId, deptId: a.workshopId })],
  }));
  return { date: a.docDate, summary: s, sourceNo: a.docNo, attachments: 0, groups };
}, { replay: (db) => db.costAllocation.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });
