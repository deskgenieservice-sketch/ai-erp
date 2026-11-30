// 工程单据作为收付款来源(模块加载时注册,eng.module.ts 顶部 side-effect import):
// 额度字段 / 回写字段、凭证归属(项目、合同核算码)与付款审核事实;核心 fundRule / 收付款单只读注册表
import { ratioFact } from '../docengine/review-kit';
import { registerFundSource } from '../finance/fund-sources';
import { ctOf } from '../finance/posting';

// 业主计量单、对下结算单按扣质保金后的净额收付
registerFundSource('owner_measurement', {
  model: 'ownerMeasurement', cap: 'netAmount', done: 'receivedAmount',
  resolve: async (ctx, f) => {
    const m = f.sourceId ? await ctx.db.ownerMeasurement.findUnique({ where: { id: f.sourceId } }) : null;
    return { projectId: m?.projectId ?? null, contractCode: (await ctOf(ctx.db, 'mainContract', m?.contractId))?.contractCode ?? null };
  },
});
registerFundSource('sub_settlement', {
  model: 'subSettlement', cap: 'netAmount', done: 'paidAmount',
  resolve: async (ctx, f) => {
    const s = f.sourceId ? await ctx.db.subSettlement.findUnique({ where: { id: f.sourceId } }) : null;
    return { projectId: s?.projectId ?? null, contractCode: (await ctOf(ctx.db, 'subContract', s?.contractId))?.contractCode ?? null };
  },
  reviewFacts: async (db, d, amt) => {
    const ss = await db.subSettlement.findUnique({ where: { id: String(d.sourceId) }, select: { netAmount: true, paidAmount: true, currency: true } });
    if (!ss) return [];
    const r = ratioFact(ss.paidAmount.add(amt), ss.netAmount, ss.currency, { zh: '付款后累计已付', en: 'Paid after this' }, { zh: '结算净额', en: 'settlement net amount' }, 100);
    return r ? [r] : [];
  },
});
// 质保金退还单(工程收尾):对上收回业主质保金只能做收款,对下退还分包质保金只能做付款;退还单须已审批;按退还单的项目与合同归属
registerFundSource('retention_release', {
  model: 'retentionRelease', cap: 'totalAmount', done: 'settledAmount', kind: 'receipt', needApproved: true, fixed: { contractKind: 'main' },
  resolve: async (ctx, f) => {
    const r = f.sourceId ? await ctx.db.retentionRelease.findUnique({ where: { id: f.sourceId } }) : null;
    return { projectId: r?.projectId ?? null, contractCode: (await ctOf(ctx.db, 'mainContract', r?.contractId))?.contractCode ?? null };
  },
});
registerFundSource('sub_retention_release', {
  model: 'retentionRelease', cap: 'totalAmount', done: 'settledAmount', kind: 'payment', needApproved: true, fixed: { contractKind: 'sub' },
  resolve: async (ctx, f) => {
    const r = f.sourceId ? await ctx.db.retentionRelease.findUnique({ where: { id: f.sourceId } }) : null;
    return { projectId: r?.projectId ?? null, contractCode: (await ctOf(ctx.db, 'subContract', r?.contractId))?.contractCode ?? null };
  },
});
// 劳务用工结算单 / 设备使用记录(工程资源):只能做付款,须已审批;设备使用记录只有租赁设备行产生应付,付款上限取租赁应付金额
registerFundSource('labor_timesheet', {
  model: 'laborTimesheet', cap: 'totalAmount', done: 'settledAmount', kind: 'payment', needApproved: true,
  // 劳务用工:按结算单的项目归属;班组没有劳务分包单位时结算单挂的是其他应付款,付款也冲其他应付款
  resolve: async (ctx, f) => {
    const t = f.sourceId ? await ctx.db.laborTimesheet.findUnique({ where: { id: f.sourceId } }) : null;
    const projectId = t?.projectId ?? null;
    // 直接雇用的劳务:结算单挂应付职工薪酬,付款也冲它(按部门核算)
    if (t && !t.partnerId) return { projectId, contractCode: null, payable: ctx.account('payrollPayable'), extraAux: { deptId: f.deptId } };
    // 应付账款要求合同核算:劳务 / 设备结算没有合同,以结算单号作合同核算码,付款按它冲销
    return { projectId, contractCode: t?.docNo ?? null };
  },
});
registerFundSource('equipment_usage', {
  model: 'equipmentUsage', cap: 'rentAmount', done: 'settledAmount', kind: 'payment', needApproved: true,
  resolve: async (ctx, f) => {
    const u = f.sourceId ? await ctx.db.equipmentUsage.findUnique({ where: { id: f.sourceId } }) : null;
    return { projectId: u?.projectId ?? null, contractCode: u?.docNo ?? null };
  },
});
