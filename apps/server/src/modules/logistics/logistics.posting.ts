// 本模块单据的记账规则,模块加载时注册到财务核心(finance/posting.ts registerPostingRule)
import { Prisma } from '@prisma/client';
import { registerProjectKind } from '../finance/finance-hooks';
import { registerAccountKeys, registerPostingRule, ZERO, taxLines, balancing, DraftLine } from '../finance/posting';

// 项目类型:运输经营
registerProjectKind('logistics', { nameZh: '运输经营', nameEn: 'Transport Operations', sort: 70 });

// 运输专属科目键:运费收入;外协运费、出车费用、维修保养记运输成本(默认主营业务成本,财务可改到明细科目)
registerAccountKeys({
  revenueLogistics: { code: '6001.04', nameZh: '主营业务收入-运输', nameEn: 'Revenue - transport' },
  transportCost: { code: '6401', nameZh: '主营业务成本(运输成本)', nameEn: 'Cost of sales (transport)' },
});

/**
 * 回单签收:借 应收账款(客户,运单号作合同号)  贷 主营业务收入-运输(不含税)+ 销项税
 *          外协车:借 运输成本  贷 应付账款(车主)
 */
registerPostingRule('trip_pod', async (ctx, id) => {
  const p = await ctx.db.tripPod.findUnique({ where: { id }, include: { lines: true } });
  if (!p) return null;
  const [v, wb] = await Promise.all([
    ctx.db.vehicle.findUnique({ where: { id: p.vehicleId }, select: { plateNo: true, deptId: true } }),
    p.waybillId ? ctx.db.waybill.findUnique({ where: { id: p.waybillId }, select: { docNo: true, origin: true, destination: true } }) : null,
  ]);
  const cur = { currency: p.currency, rate: p.rate };
  const aux = { projectId: p.projectId, deptId: v?.deptId ?? null };
  const s = `运输 ${v?.plateNo ?? ''}${wb ? ` ${wb.origin}→${wb.destination}` : ''} 回单 ${p.docNo}`.trim();
  const lines: DraftLine[] = [];
  if (p.totalAmount.gt(0)) {
    const rev = [ctx.dr(`${s} - 应收运费`, ctx.account('ar'), p.totalAmount, cur, { ...aux, partnerId: p.customerId, contractCode: wb?.docNo ?? null }), ...(await taxLines(ctx, p.lines, cur, aux, 'cr', `${s} - 销项税`))];
    rev.push(balancing(ctx.cr(`${s} - 运费收入`, ctx.account('revenueLogistics'), p.netAmount, cur, aux), rev));
    lines.push(...rev);
  }
  if (p.hireFee.gt(0)) {
    lines.push(ctx.dr(`${s} - 外协运费`, ctx.account('transportCost'), p.hireFee, cur, aux), ctx.cr(`${s} - 外协运费`, ctx.account('ap'), p.hireFee, cur, { ...aux, partnerId: p.hirePartnerId }));
  }
  if (!lines.length) return null;
  return { date: p.returnDate, summary: s, sourceNo: p.docNo, attachments: 0, groups: [{ projectId: p.projectId, lines }] };
}, { replay: (db) => db.tripPod.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/** 出车费用:借 运输成本(按费用类型分行)  贷 员工借款(冲司机借支)/ 应付报销款(司机垫付)/ 银行(公司已付) */
registerPostingRule('trip_expense', async (ctx, id) => {
  const e = await ctx.db.tripExpense.findUnique({ where: { id }, include: { lines: true } });
  if (!e || e.totalAmount.lte(0)) return null;
  const [v, t] = await Promise.all([
    ctx.db.vehicle.findUnique({ where: { id: e.vehicleId }, select: { plateNo: true, deptId: true } }),
    e.tripId ? ctx.db.trip.findUnique({ where: { id: e.tripId }, select: { docNo: true } }) : null,
  ]);
  const cur = { currency: e.currency, rate: e.rate };
  const aux = { projectId: e.projectId, deptId: v?.deptId ?? null };
  const s = `出车费用 ${v?.plateNo ?? ''}${t ? ` ${t.docNo}` : ''}`.trim();
  const KIND: Record<string, string> = { fuel: '油费', toll: '路桥费', levy: '路检及杂费', loading: '装卸费', allowance: '司机补贴', parking: '停车费', repair: '途中维修', other: '其他' };
  const byKind = new Map<string, Prisma.Decimal>();
  for (const l of e.lines) byKind.set(l.kind, (byKind.get(l.kind) ?? ZERO).add(l.amount));
  const lines = [...byKind].map(([k, amt]) => ctx.dr(`${s} - ${KIND[k] ?? k}`, ctx.account('transportCost'), amt, cur, aux));
  const credit = e.payMode === 'advance' ? ctx.cr(`${s} - 冲司机借支`, ctx.account('employeeLoan'), e.totalAmount, cur, { ...aux, employeeId: e.driverId })
    : e.payMode === 'reimburse' ? ctx.cr(`${s} - 应付司机垫付款`, ctx.account('employeePayable'), e.totalAmount, cur, { ...aux, employeeId: e.driverId })
      : ctx.cr(`${s} - 付款`, await ctx.bank(e.currency), e.totalAmount, cur, { projectId: e.projectId });
  lines.push(balancing(credit, lines));
  return { date: e.docDate, summary: s, sourceNo: e.docNo, attachments: 0, groups: [{ projectId: e.projectId, lines }] };
}, { replay: (db) => db.tripExpense.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/** 车辆维修保养:借 运输成本  贷 应付账款(修理厂)/ 银行(公司已付) */
registerPostingRule('vehicle_service', async (ctx, id) => {
  const x = await ctx.db.vehicleService.findUnique({ where: { id } });
  if (!x || x.totalAmount.lte(0)) return null;
  const v = await ctx.db.vehicle.findUnique({ where: { id: x.vehicleId }, select: { plateNo: true, deptId: true } });
  const cur = { currency: x.currency, rate: x.rate };
  const aux = { projectId: x.projectId, deptId: v?.deptId ?? null };
  const s = `车辆维修保养 ${v?.plateNo ?? ''} ${x.docNo}`;
  const lines = [ctx.dr(s, ctx.account('transportCost'), x.totalAmount, cur, aux)];
  lines.push(x.payMode === 'payable' ? ctx.cr(`${s} - 应付修理费`, ctx.account('ap'), x.totalAmount, cur, { ...aux, partnerId: x.vendorId }) : ctx.cr(`${s} - 付款`, await ctx.bank(x.currency), x.totalAmount, cur, { projectId: x.projectId }));
  return { date: x.docDate, summary: s, sourceNo: x.docNo, attachments: 0, groups: [{ projectId: x.projectId, lines }] };
}, { replay: (db) => db.vehicleService.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });
