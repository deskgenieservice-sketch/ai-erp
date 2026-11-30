// 工程单据接入数据分析(模块加载时注册,eng.module.ts 顶部 side-effect import):
// 外币敞口来源——业主计量单(应收,净额口径)、对下结算单(应付,净额口径)
import { Prisma } from '@prisma/client';
import { registerFxExposureSource } from '../analytics/analytics.module';

const num = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);

registerFxExposureSource({
  docType: 'owner_measurement', direction: 'receivable',
  load: async (db, where) => (await db.ownerMeasurement.findMany({ where: where as Prisma.OwnerMeasurementWhereInput, select: { id: true, docNo: true, currency: true, rate: true, netAmount: true, receivedAmount: true } }))
    .map((r) => ({ docId: r.id, docNo: r.docNo, currency: r.currency, docRate: num(r.rate), amount: num(r.netAmount) - num(r.receivedAmount) })),
});
registerFxExposureSource({
  docType: 'sub_settlement', direction: 'payable',
  load: async (db, where) => (await db.subSettlement.findMany({ where: where as Prisma.SubSettlementWhereInput, select: { id: true, docNo: true, currency: true, rate: true, netAmount: true, paidAmount: true, subcontractorId: true } }))
    .map((r) => ({ docId: r.id, docNo: r.docNo, currency: r.currency, docRate: num(r.rate), amount: num(r.netAmount) - num(r.paidAmount), partnerId: r.subcontractorId })),
});
