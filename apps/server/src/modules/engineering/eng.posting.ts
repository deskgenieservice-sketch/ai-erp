// 本模块单据的记账规则,模块加载时注册到财务核心(finance/posting.ts registerPostingRule)
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';
import { registerBudgetDoc, registerFundPlanSource, registerProjectKind } from '../finance/finance-hooks';
import { registerExtraPush } from '../trade/trade-hooks';
import { registerContractKind } from '../contracts/contract-hooks';
import { registerAccountKeys, registerPostingRule, ZERO, ctOf, signedVoucher, DraftLine } from '../finance/posting';

// 工程专属科目键(质保金、合同履约成本明细、工程收入);after 让它们在财务设置页仍紧跟原来的分类
registerAccountKeys({
  retentionReceivable: { code: '1125', nameZh: '合同资产-质保金', nameEn: 'Contract asset - retention' },
  retentionPayable: { code: '2202.02', nameZh: '应付账款-质保金', nameEn: 'AP - retention' },
  contractCost: { code: '5401.01', nameZh: '合同履约成本-分包成本', nameEn: 'Contract cost - subcontract' },
  contractCostMaterial: { code: '5401.03', nameZh: '合同履约成本-材料费', nameEn: 'Contract cost - materials' },
  revenueEng: { code: '6001.02', nameZh: '主营业务收入-工程', nameEn: 'Revenue - construction' },
  contractCostLabour: { code: '5401.05', nameZh: '合同履约成本-人工费', nameEn: 'Contract cost - labour' },
}, { retentionReceivable: 'ar', retentionPayable: 'ap', contractCost: 'employeePayable', contractCostMaterial: 'contractCostOther', revenueEng: 'revenueTrade', contractCostLabour: 'contractCostDep' });

// 项目类型:工程(立项单默认类型)
registerProjectKind('engineering', { nameZh: '工程', nameEn: 'Engineering', sort: 10, setup: { nameZh: '工程项目', nameEn: 'Engineering' }, expenseToContractCost: true });

// 合同台账来源:主合同、分包合同(排在销售合同 / 采购订单之后);合同类型「审批后生成的业务单」选项
registerContractKind({ code: 'main_contract', partner: 'clientId', end: 'endDate', direction: 'income', after: 'sales_contract', bizDoc: { nameZh: '主合同', nameEn: 'Main Contract', sort: 10 } });
registerContractKind({ code: 'sub_contract', partner: 'subcontractorId', end: 'endDate', direction: 'expense', after: 'purchase_order', bizDoc: { nameZh: '分包合同', nameEn: 'Subcontract', sort: 20 } });

// 合同审批单下推目标:生成主合同 / 分包合同(排在销售合同之前,保持原有顺序)
const ymd = (v: unknown) => (v ? new Date(String(v instanceof Date ? v.toISOString() : v)).toISOString().slice(0, 10) : null);
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
registerExtraPush('contract_approval', {
  target: 'main_contract', labelZh: '生成主合同', labelEn: 'Create main contract',
  map: (d) => ({ header: { clientId: d.counterpartyId, projectId: d.projectId, startDate: ymd(d.startDate), endDate: ymd(d.finishDate ?? d.endDate), retentionRate: num(d.retentionPct), advanceRate: num(d.advancePct) }, lines: [] }),
}, { before: 'sales_contract' });
registerExtraPush('contract_approval', {
  target: 'sub_contract', labelZh: '生成分包合同', labelEn: 'Create subcontract',
  map: (d) => ({ header: { subcontractorId: d.counterpartyId, projectId: d.projectId, endDate: ymd(d.finishDate ?? d.endDate), scope: d.scopeOfWork ? String(d.scopeOfWork).slice(0, 200) : null, retentionRate: num(d.retentionPct) }, lines: [] }),
}, { before: 'sales_contract' });

// 预算占用:对下结算、领料、劳务用工、设备使用的在途单据计入预算控制(默认纳入)
registerBudgetDoc('sub_settlement', { model: 'subSettlement', defaultIncluded: true });
registerBudgetDoc('material_issue', { model: 'materialIssue', defaultIncluded: true });
registerBudgetDoc('labor_timesheet', { model: 'laborTimesheet', defaultIncluded: true });
registerBudgetDoc('equipment_usage', { model: 'equipmentUsage', defaultIncluded: true });

// 资金计划合同类型:主合同 = 收款(业主计量 + 质保金退还已收),分包合同 = 付款(对下结算 + 质保金退还已付);竣工结算后的合同不再计入预测
const r2 = (v: number) => Math.round(v * 100) / 100;
const sumOf = async (p: PromiseLike<{ _sum?: unknown }>, k: string) => Number(((await p)._sum as Record<string, Prisma.Decimal | null> | undefined)?.[k] ?? 0);
registerFundPlanSource('main_contract', {
  load: async (db, id) => {
    const c = await db.mainContract.findUnique({ where: { id } });
    if (!c) throw new BizException('common.notFound', 404);
    const actual = (await sumOf(db.ownerMeasurement.aggregate({ where: { contractId: id, status: 'approved' }, _sum: { receivedAmount: true } }), 'receivedAmount'))
      + (await sumOf(db.retentionRelease.aggregate({ where: { contractId: id, contractKind: 'main', status: 'approved' }, _sum: { settledAmount: true } }), 'settledAmount'));
    return { doc: c, direction: 'in', partnerId: c.clientId, actual: r2(actual) };
  },
  approvedIds: (db) => db.mainContract.findMany({ where: { status: 'approved', finalSettledAt: null }, select: { id: true } }),
});
registerFundPlanSource('sub_contract', {
  load: async (db, id) => {
    const c = await db.subContract.findUnique({ where: { id } });
    if (!c) throw new BizException('common.notFound', 404);
    const actual = (await sumOf(db.subSettlement.aggregate({ where: { contractId: id, status: 'approved' }, _sum: { paidAmount: true } }), 'paidAmount'))
      + (await sumOf(db.retentionRelease.aggregate({ where: { contractId: id, contractKind: 'sub', status: 'approved' }, _sum: { settledAmount: true } }), 'settledAmount'));
    return { doc: c, direction: 'out', partnerId: c.subcontractorId, actual: r2(actual) };
  },
  approvedIds: (db) => db.subContract.findMany({ where: { status: 'approved', finalSettledAt: null }, select: { id: true } }),
});

/** 工程领料:借 合同履约成本-材料费(项目)  贷 库存商品(出库成本按移动加权平均,本位币) */
registerPostingRule('material_issue', async (ctx, id) => {
  const m = await ctx.db.materialIssue.findUnique({ where: { id } });
  if (!m || m.totalAmount.lte(0)) return null;
  const cur = { currency: m.currency, rate: m.rate };
  const aux = { projectId: m.projectId };
  const lines = [
    ctx.dr(`工程领料 ${m.usage}`, ctx.account('contractCostMaterial'), m.totalAmount, cur, aux),
    ctx.cr(`工程领料 ${m.usage}`, ctx.account('inventory'), m.totalAmount, cur, aux),
  ];
  return { date: m.docDate, summary: `工程领料 ${m.usage}`, sourceNo: m.docNo, attachments: 0, groups: [{ projectId: m.projectId, lines }] };
}, { replay: (db) => db.materialIssue.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/** 退料:借 库存商品  贷 合同履约成本-材料费(按原出库单价冲减) */
registerPostingRule('material_return', async (ctx, id) => {
  const m = await ctx.db.materialReturn.findUnique({ where: { id } });
  if (!m || m.totalAmount.lte(0)) return null;
  const cur = { currency: m.currency, rate: m.rate };
  const aux = { projectId: m.projectId };
  const lines = [
    ctx.dr(`退料 ${m.reason}`, ctx.account('inventory'), m.totalAmount, cur, aux),
    ctx.cr(`退料 ${m.reason}`, ctx.account('contractCostMaterial'), m.totalAmount, cur, aux),
  ];
  return { date: m.docDate, summary: `退料 ${m.reason}`, sourceNo: m.docNo, attachments: 0, groups: [{ projectId: m.projectId, lines }] };
}, { replay: (db) => db.materialReturn.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/** 业主计量(确认工程收入):借 应收账款(净额)+ 合同资产-质保金  贷 主营业务收入-工程 */
registerPostingRule('owner_measurement', async (ctx, id) => {
  const m = await ctx.db.ownerMeasurement.findUnique({ where: { id } });
  if (!m) return null;
  const mc = await ctx.db.mainContract.findUnique({ where: { id: m.contractId } });
  const cur = { currency: m.currency, rate: m.rate };
  const aux = { projectId: m.projectId, contractCode: mc?.contractCode ?? null, partnerId: mc?.clientId ?? null };
  // 业主签认后按签认金额确认(质保金按原比例折算);未签认按报审金额
  // ponytail: 明细工程量仍是报审量,签认差额只体现在金额上;需要按签认量回写清单时再加签认明细
  const total = m.confirmedAmount ?? m.totalAmount;
  const retention = m.confirmedAmount && m.totalAmount.gt(0) ? m.retentionAmount.mul(m.confirmedAmount).div(m.totalAmount).toDecimalPlaces(2) : m.retentionAmount;
  const net = total.sub(retention);
  const lines = [ctx.dr(`业主计量 ${m.period} - 应收工程款`, ctx.account('ar'), net, cur, aux)];
  if (retention.gt(0)) lines.push(ctx.dr(`业主计量 ${m.period} - 质保金`, ctx.account('retentionReceivable'), retention, cur, aux));
  lines.push(ctx.cr(`业主计量 ${m.period} - 工程收入`, ctx.account('revenueEng'), total, cur, { projectId: m.projectId, contractCode: aux.contractCode }));
  return { date: m.confirmedDate ?? m.docDate, summary: `业主计量 ${m.period}`, sourceNo: m.docNo, attachments: 0, groups: [{ projectId: m.projectId, lines }] };
}, { replay: (db) => db.ownerMeasurement.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/** 对下结算(确认分包成本):借 合同履约成本-分包  贷 应付账款(净额)+ 应付质保金 */
registerPostingRule('sub_settlement', async (ctx, id) => {
  const s = await ctx.db.subSettlement.findUnique({ where: { id } });
  if (!s) return null;
  const sb = await ctOf(ctx.db, 'subContract', s.contractId);
  const cur = { currency: s.currency, rate: s.rate };
  const aux = { projectId: s.projectId, contractCode: sb?.contractCode ?? null };
  const lines = [
    ctx.dr(`对下结算 ${s.period}`, ctx.account('contractCost'), s.totalAmount, cur, aux),
    ctx.cr(`对下结算 ${s.period} - 应付分包款`, ctx.account('ap'), s.netAmount, cur, { ...aux, partnerId: s.subcontractorId }),
  ];
  if (s.retentionAmount.gt(0)) lines.push(ctx.cr(`对下结算 ${s.period} - 质保金`, ctx.account('retentionPayable'), s.retentionAmount, cur, { ...aux, partnerId: s.subcontractorId }));
  return { date: s.docDate, summary: `对下结算 ${s.period}`, sourceNo: s.docNo, attachments: 0, groups: [{ projectId: s.projectId, lines }] };
}, { replay: (db) => db.subSettlement.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/**
 * 竣工结算(对上):按「审定结算金额 − 已计量」的差额调整收入与质保金。
 * 用带符号的借方金额一次算出各行(借方为正、贷方为负):应收 = 调整 − 质保金调整,合同资产-质保金 = 质保金调整,收入 = −调整;
 * 差额为负则整体反向,某一行为负时自动挪到对方方向,保证每行金额为正、借贷平衡;差额为 0 不出凭证
 */
registerPostingRule('final_settlement', async (ctx, id) => {
  const f = await ctx.db.finalSettlement.findUnique({ where: { id } });
  if (!f) return null;
  const mc = await ctOf(ctx.db, 'mainContract', f.contractId);
  const cur = { currency: f.currency, rate: f.rate };
  const aux = { projectId: f.projectId, contractCode: mc?.contractCode ?? null, partnerId: f.partnerId };
  const s = `竣工结算 ${f.docNo}`;
  const rows: [string, string, Prisma.Decimal, Partial<DraftLine>][] = [
    [`${s} - 应收工程款`, ctx.account('ar'), f.adjustAmount.sub(f.retentionAdjust), aux],
    [`${s} - 质保金调整`, ctx.account('retentionReceivable'), f.retentionAdjust, aux],
    [`${s} - 工程收入调整`, ctx.account('revenueEng'), f.adjustAmount.neg(), { projectId: f.projectId, contractCode: aux.contractCode }],
  ];
  return signedVoucher(ctx, f, s, cur, rows);
}, { replay: (db) => db.finalSettlement.findMany({ where: { status: 'approved', contractKind: 'main' }, select: { id: true } }), defaultEnabled: true });

/** 竣工结算(对下):借 合同履约成本-分包(调整)  贷 应付账款(调整 − 质保金调整)+ 应付账款-质保金;负则反向,同上带符号算法 */
registerPostingRule('sub_final_settlement', async (ctx, id) => {
  const f = await ctx.db.finalSettlement.findUnique({ where: { id } });
  if (!f) return null;
  const sb = await ctOf(ctx.db, 'subContract', f.contractId);
  const cur = { currency: f.currency, rate: f.rate };
  const aux = { projectId: f.projectId, contractCode: sb?.contractCode ?? null };
  const s = `分包竣工结算 ${f.docNo}`;
  const rows: [string, string, Prisma.Decimal, Partial<DraftLine>][] = [
    [`${s} - 分包成本调整`, ctx.account('contractCost'), f.adjustAmount, aux],
    [`${s} - 应付分包款`, ctx.account('ap'), f.adjustAmount.sub(f.retentionAdjust).neg(), { ...aux, partnerId: f.partnerId }],
    [`${s} - 质保金调整`, ctx.account('retentionPayable'), f.retentionAdjust.neg(), { ...aux, partnerId: f.partnerId }],
  ];
  return signedVoucher(ctx, f, s, cur, rows);
}, { replay: (db) => db.finalSettlement.findMany({ where: { status: 'approved', contractKind: 'sub' }, select: { id: true } }), defaultEnabled: true });

/** 收回业主质保金(转为应收):借 应收账款  贷 合同资产-质保金;实际收款由收款单(来源 = 本单)冲应收 */
registerPostingRule('retention_release', async (ctx, id) => {
  const r = await ctx.db.retentionRelease.findUnique({ where: { id } });
  if (!r) return null;
  const mc = await ctOf(ctx.db, 'mainContract', r.contractId);
  const cur = { currency: r.currency, rate: r.rate };
  const aux = { projectId: r.projectId, contractCode: mc?.contractCode ?? null, partnerId: r.partnerId };
  const lines = [ctx.dr('质保金到期 - 转应收', ctx.account('ar'), r.totalAmount, cur, aux), ctx.cr('质保金到期 - 转应收', ctx.account('retentionReceivable'), r.totalAmount, cur, aux)];
  return { date: r.docDate, summary: `收回业主质保金 ${r.docNo}`, sourceNo: r.docNo, attachments: 0, groups: [{ projectId: r.projectId, lines }] };
}, { replay: (db) => db.retentionRelease.findMany({ where: { status: 'approved', contractKind: 'main' }, select: { id: true } }), defaultEnabled: true });

/** 退还分包质保金(转为应付):借 应付账款-质保金  贷 应付账款;实际付款由付款单(来源 = 本单)冲应付 */
registerPostingRule('sub_retention_release', async (ctx, id) => {
  const r = await ctx.db.retentionRelease.findUnique({ where: { id } });
  if (!r) return null;
  const sb = await ctOf(ctx.db, 'subContract', r.contractId);
  const cur = { currency: r.currency, rate: r.rate };
  const aux = { projectId: r.projectId, contractCode: sb?.contractCode ?? null, partnerId: r.partnerId };
  const lines = [ctx.dr('质保金到期 - 转应付', ctx.account('retentionPayable'), r.totalAmount, cur, aux), ctx.cr('质保金到期 - 转应付', ctx.account('ap'), r.totalAmount, cur, aux)];
  return { date: r.docDate, summary: `退还分包质保金 ${r.docNo}`, sourceNo: r.docNo, attachments: 0, groups: [{ projectId: r.projectId, lines }] };
}, { replay: (db) => db.retentionRelease.findMany({ where: { status: 'approved', contractKind: 'sub' }, select: { id: true } }), defaultEnabled: true });

/** 劳务用工结算:借 合同履约成本-人工费(项目)  贷 应付账款(劳务分包单位;合同核算码取结算单号,因 2202.01 要求合同核算);班组没有分包单位时贷 其他应付款-其他单位,摘要注明班组 */
registerPostingRule('labor_timesheet', async (ctx, id) => {
  const t = await ctx.db.laborTimesheet.findUnique({ where: { id } });
  if (!t || t.totalAmount.lte(0)) return null;
  const team = await ctx.db.laborTeam.findUnique({ where: { id: t.teamId }, select: { nameZh: true } });
  const cur = { currency: t.currency, rate: t.rate };
  const aux = { projectId: t.projectId };
  const s = `劳务用工 ${t.period}${team ? ` ${team.nameZh}` : ''}`;
  const lines = [
    ctx.dr(s, ctx.account('contractCostLabour'), t.totalAmount, cur, aux),
    t.partnerId
      ? ctx.cr(`${s} - 应付劳务款`, ctx.account('ap'), t.totalAmount, cur, { ...aux, partnerId: t.partnerId, contractCode: t.docNo })
      // 没有劳务分包单位 = 公司直接雇用的当地劳务(计日工):记应付职工薪酬(按部门核算),不挂往来单位,凭证审核不会卡辅助核算
      : ctx.cr(`${s} - 应付劳务工资(班组 ${team?.nameZh ?? ''})`, ctx.account('payrollPayable'), t.totalAmount, cur, { ...aux, deptId: t.deptId }),
  ];
  return { date: t.docDate, summary: s, sourceNo: t.docNo, attachments: 0, groups: [{ projectId: t.projectId, lines }] };
}, { replay: (db) => db.laborTimesheet.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/** 设备使用(只有租赁设备行出凭证):借 合同履约成本-折旧及机械使用费(项目)  贷 应付账款(出租方,按出租方分行);自有设备只记使用量 */
registerPostingRule('equipment_usage', async (ctx, id) => {
  const u = await ctx.db.equipmentUsage.findUnique({ where: { id }, include: { lines: true } });
  if (!u) return null;
  const byLessor = new Map<string, Prisma.Decimal>();
  for (const l of u.lines) if (l.ownership === 'rented') byLessor.set(l.lessorId ?? '', (byLessor.get(l.lessorId ?? '') ?? ZERO).add(l.amount));
  if (!byLessor.size) return null;
  const cur = { currency: u.currency, rate: u.rate };
  const aux = { projectId: u.projectId };
  const s = `设备租赁 ${u.period}`;
  const lines: DraftLine[] = [];
  for (const [lessorId, amount] of byLessor) {
    if (!amount.gt(0)) continue;
    lines.push(ctx.dr(s, ctx.account('contractCostDep'), amount, cur, aux));
    lines.push(lessorId
      ? ctx.cr(`${s} - 应付租赁费`, ctx.account('ap'), amount, cur, { ...aux, partnerId: lessorId, contractCode: u.docNo })
      : ctx.cr(`${s} - 应付租赁费(未填出租方)`, ctx.account('otherPayable'), amount, cur, aux));
  }
  if (!lines.length) return null;
  return { date: u.docDate, summary: s, sourceNo: u.docNo, attachments: 0, groups: [{ projectId: u.projectId, lines }] };
}, { replay: (db) => db.equipmentUsage.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });
