// ============================================================
// 运输行业包(公路货运 / 车队)
//   运单 YD:客户委托的一票运输(起运地 → 目的地、货物、计费量与单价;单价填 0 按运价表带出);审批后下推派车单,大票可分多车多趟
//   派车单 PC:一趟车 = 车辆 + 司机 + 装车明细(来自运单);审批即发车,回写运单已派车;车辆在上一趟回单签收前不能再派
//   回单签收单 HD:车回来后按签收量确认运费收入(借应收 贷运输收入 + 销项税),外协车运费挂车主应付;回写运单已签收、车辆里程
//   出车费用单 FY:油费、路桥费、路检及杂费(常无票)、司机补贴等,可挂趟次;冲司机借支 / 司机垫付待报销 / 公司已付
//   车辆维修保养单 BY:保养、维修、换胎、年检;挂修理厂应付或公司已付;回写车辆里程与下次保养
// 凭证见 finance/posting.ts trip_pod / trip_expense / vehicle_service;单车单趟利润与证照到期见 logistics.module.ts
// ponytail: 一趟车只装一张运单的货(拼车多票以后加「多运单派车」);折旧不进单趟利润(按车辆月度另算);
//   冲司机借支按借款单先后顺序自动核销,不逐笔指定
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { bizToday } from '../../core/biz-date';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, ReviewFact, SectionMeta } from '../docengine/doc-def';
import { TAX_HEADER_FIELDS, taxLineColumns } from '../trade/trade.defs';
import { LICENSE_KINDS, VEHICLE_TYPE_VALUES, VEHICLE_TYPES } from '../vehicle/vehicle.options';
import { CHARGE_UNIT_VALUES, CHARGE_UNITS, EXPENSE_KIND_VALUES, EXPENSE_KINDS } from './logistics.options';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);
const num = (v: unknown) => Number(v ?? 0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDate = isoDate.nullish().transform((v) => v || null);
const optNum = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(1e9).nullable());
const day = (v: unknown) => (v instanceof Date ? v : new Date(`${String(v).slice(0, 10)}T00:00:00.000Z`));
const iso = (v: unknown) => day(v).toISOString().slice(0, 10);

const GROUP = { code: 'logistics', nameZh: '运输业务', nameEn: 'Transport', color: '#2f54eb' };
const app = (icon: string, sort: number) => ({ category: 'logistics', icon, color: '#2f54eb', sort });
const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '金额与说明', titleEn: 'Amounts' },
];
/** 占用车辆的派车单状态(审批中 / 已审批且还没回单) */
const LIVE = ['approving', 'approved'];

// ---------------- 公共校验 ----------------

/** 车辆:存在、启用、未报废,且设了经营项目(运输业务凭证按项目核算;车辆档案已在核心,乘用车可不设项目) */
export async function activeVehicle(db: Prisma.TransactionClient, id: unknown) {
  const v = id ? await db.vehicle.findUnique({ where: { id: String(id) } }) : null;
  if (!v || !v.isActive || v.status === 'retired') throw new BizException('logistics.vehicleInvalid');
  if (!v.projectId) throw new BizException('logistics.vehicleNoProject', 400, { plate: v.plateNo });
  return v;
}

async function activePartner(db: Prisma.TransactionClient, id: unknown, kind: 'customer' | 'supplier') {
  const p = id ? await db.partner.findUnique({ where: { id: String(id) }, select: { isActive: true, kinds: true, nameZh: true } }) : null;
  if (!p || !p.isActive || !p.kinds.includes(kind)) throw new BizException(kind === 'customer' ? 'logistics.customerInvalid' : 'logistics.vendorInvalid');
  return p;
}

async function activeUser(db: Prisma.TransactionClient, id: unknown) {
  const u = id ? await db.user.findUnique({ where: { id: String(id) }, select: { isActive: true } }) : null;
  if (!u?.isActive) throw new BizException('logistics.driverInvalid');
}

/** 车辆当前还没回单的趟次(派车单审批中 / 已审批未签收) */
async function openTripOf(db: Prisma.TransactionClient, vehicleId: string, excludeId?: string) {
  return db.trip.findFirst({ where: { vehicleId, status: { in: LIVE }, podId: null, ...(excludeId ? { id: { not: excludeId } } : {}) }, select: { id: true, docNo: true } });
}

/**
 * 运价:起运地 / 目的地(不区分大小写)+ 计费单位 + 币种 + 日期在有效期内;
 * 客户专属优先于标准运价,指定车型优先于不限车型,再按生效日最近、后建的优先
 */
export async function rateOf(db: Prisma.TransactionClient, q: { customerId?: string | null; origin: string; destination: string; vehicleType?: string | null; chargeUnit: string; currency: string; at: Date }) {
  const rows = await db.freightRate.findMany({
    where: {
      isActive: true, chargeUnit: q.chargeUnit, currency: q.currency,
      origin: { equals: q.origin.trim(), mode: 'insensitive' }, destination: { equals: q.destination.trim(), mode: 'insensitive' },
      startDate: { lte: q.at },
      AND: [
        { OR: [{ endDate: null }, { endDate: { gte: q.at } }] },
        { OR: [{ customerId: null }, ...(q.customerId ? [{ customerId: q.customerId }] : [])] },
        { OR: [{ vehicleType: null }, ...(q.vehicleType ? [{ vehicleType: q.vehicleType }] : [])] },
      ],
    },
  });
  const score = (r: (typeof rows)[number]) => (r.customerId ? 2 : 0) + (r.vehicleType ? 1 : 0);
  rows.sort((a, b) => score(b) - score(a) || b.startDate.getTime() - a.startDate.getTime() || b.createdAt.getTime() - a.createdAt.getTime());
  return rows[0] ?? null;
}

// ---------------- 运单 ----------------

export const waybill: DocDef = {
  code: 'waybill', nameZh: '运单', nameEn: 'Waybill', prefix: 'YD', perm: 'logistics:yd',
  model: 'waybill', lineModel: 'waybillLine', sections: SECTIONS, module: 'logistics',
  amountLabel: { zh: '预计运费', en: 'Estimated Freight' },
  linesTitle: { titleZh: '货物与计费(单价填 0 按运价表带出)', titleEn: 'Cargo & Charges (price 0 = from the rate table)' },
  fields: [
    { key: 'customerId', labelZh: '客户(托运方)', labelEn: 'Customer (Shipper)', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', span: 12, list: true },
    { key: 'chargeUnit', labelZh: '计费单位', labelEn: 'Charge Unit', type: 'select', options: CHARGE_UNITS, required: true, section: 'basic', list: true },
    { key: 'vehicleType', labelZh: '需求车型', labelEn: 'Vehicle Type', type: 'select', options: VEHICLE_TYPES, section: 'basic' },
    { key: 'origin', labelZh: '起运地', labelEn: 'Origin', type: 'text', required: true, section: 'basic', list: true },
    { key: 'destination', labelZh: '目的地', labelEn: 'Destination', type: 'text', required: true, section: 'basic', list: true },
    { key: 'pickupDate', labelZh: '装货日期', labelEn: 'Pickup Date', type: 'date', section: 'basic', list: true },
    { key: 'deliverBy', labelZh: '要求到达', labelEn: 'Deliver By', type: 'date', section: 'basic' },
    { key: 'consignee', labelZh: '收货人', labelEn: 'Consignee', type: 'text', section: 'basic' },
    { key: 'consigneePhone', labelZh: '收货人电话', labelEn: 'Consignee Phone', type: 'text', section: 'basic' },
    { key: 'taxInclusive', labelZh: '运价含税', labelEn: 'Rates Incl. Tax', type: 'boolean', section: 'biz' },
  ],
  lineColumns: [
    { key: 'cargo', labelZh: '货物', labelEn: 'Cargo', type: 'text', required: true, width: 220, aliases: ['货名', '品名', 'Goods'] },
    { key: 'qty', labelZh: '计费量', labelEn: 'Qty', type: 'number', required: true, width: 100, precision: 3, aliases: ['数量', '重量', '吨数', 'Weight', 'Tons'] },
    { key: 'price', labelZh: '单价', labelEn: 'Rate', type: 'number', required: true, width: 110, precision: 4, aliases: ['运价', 'Price'] },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 120 },
    { key: 'ratePrice', labelZh: '运价表单价', labelEn: 'Table Rate', type: 'number', readonly: true, width: 110, precision: 4 },
    { key: 'dispatchedQty', labelZh: '已派车', labelEn: 'Dispatched', type: 'number', readonly: true, width: 100, precision: 3 },
    { key: 'deliveredQty', labelZh: '已签收', labelEn: 'Delivered', type: 'number', readonly: true, width: 100, precision: 3 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({
    customerId: z.string().min(1).max(40), chargeUnit: z.enum(CHARGE_UNIT_VALUES), vehicleType: z.enum(VEHICLE_TYPE_VALUES).nullish().transform((v) => v ?? null),
    origin: z.string().trim().min(1).max(100), destination: z.string().trim().min(1).max(100),
    pickupDate: optDate, deliverBy: optDate, consignee: optStr(100), consigneePhone: optStr(40), taxInclusive: z.coerce.boolean().default(true),
  }),
  lineSchema: z.object({ cargo: z.string().trim().min(1).max(200), qty: z.coerce.number().positive().max(1e9), price: z.coerce.number().min(0).max(1e9), remark: optStr(200) }),
  defaults: () => ({ chargeUnit: 'ton', taxInclusive: true, pickupDate: bizToday() }),
  /** 带出运价表单价;单价填 0 的按它补上 */
  computeLines: async (db, h, lines) => {
    const r = h.origin && h.destination ? await rateOf(db, {
      customerId: h.customerId ? String(h.customerId) : null, origin: String(h.origin), destination: String(h.destination),
      vehicleType: h.vehicleType ? String(h.vehicleType) : null, chargeUnit: String(h.chargeUnit), currency: String(h.currency), at: day(h.pickupDate ?? h.docDate),
    }) : null;
    return lines.map((l) => ({ ...l, ratePrice: r?.price ?? null, price: D(l.price).isZero() && r ? r.price : l.price }));
  },
  title: (d) => `${d.origin ?? ''} → ${d.destination ?? ''}`,
  validate: async (db, d) => {
    await activePartner(db, d.customerId, 'customer');
    if (d.pickupDate && d.deliverBy && day(d.deliverBy) < day(d.pickupDate)) throw new BizException('logistics.dateOrder');
    const zero = (d.lines ?? []).find((l) => D(l.price).lte(0));
    if (zero) throw new BizException('logistics.noRate', 400, { row: zero.seq as number });
  },
  progress: (d) => {
    const total = (d.lines ?? []).reduce((s, l) => s + num(l.qty), 0);
    return [
      { labelZh: '已派车', labelEn: 'Dispatched', done: (d.lines ?? []).reduce((s, l) => s + Math.min(num(l.dispatchedQty), num(l.qty)), 0), total },
      { labelZh: '已签收', labelEn: 'Delivered', done: (d.lines ?? []).reduce((s, l) => s + Math.min(num(l.deliveredQty), num(l.qty)), 0), total },
    ];
  },
  pushTo: [{
    target: 'trip', labelZh: '派车', labelEn: 'Dispatch',
    // 按车次计费的默认一趟装 1 车次;其余带出未派完的量,按车辆载重改小即可分多趟
    map: (d) => ({
      header: { waybillId: d.id, customerId: d.customerId, origin: d.origin, destination: d.destination, departDate: bizToday() },
      lines: (d.lines ?? []).map((l) => {
        const left = Number((num(l.qty) - num(l.dispatchedQty)).toFixed(3));
        return { sourceLine: l.id, cargo: l.cargo, qty: d.chargeUnit === 'trip' ? Math.min(1, left) : left, price: num(l.price) };
      }).filter((l) => l.qty > 0),
    }),
  }],
  app: app('FileTextOutlined', 1),
  launchGroup: GROUP,
};

// ---------------- 派车单 ----------------

/** 派车单明细对应的运单行:须属于本单运单;累计派车不超过运单量(write = true 时加锁回写已派车) */
async function applyTripLines(db: Prisma.TransactionClient, d: DocRecord, write: boolean) {
  const lines = d.lines ?? [];
  if (!d.waybillId) {
    if (lines.length) throw new BizException('logistics.tripNoWaybill');
    return;
  }
  const wb = await db.waybill.findUnique({ where: { id: String(d.waybillId) }, include: { lines: true } });
  if (!wb || wb.status !== 'approved') throw new BizException('doc.badSource');
  if (!lines.length) throw new BizException('doc.noLines');
  for (const l of [...lines].sort((a, b) => String(a.sourceLine).localeCompare(String(b.sourceLine)))) {
    const src = wb.lines.find((x) => x.id === l.sourceLine);
    if (!src) throw new BizException('doc.badSource');
    await lockRow(db, 'waybillLine', src.id);
    const fresh = await db.waybillLine.findUniqueOrThrow({ where: { id: src.id } });
    const left = fresh.qty.sub(fresh.dispatchedQty);
    if (D(l.qty).gt(left)) throw new BizException('logistics.overDispatch', 400, { cargo: src.cargo, left: left.toString() });
    if (write) await db.waybillLine.update({ where: { id: src.id }, data: { dispatchedQty: { increment: D(l.qty) } } });
  }
}

export const trip: DocDef = {
  code: 'trip', nameZh: '派车单', nameEn: 'Dispatch / Trip', prefix: 'PC', perm: 'logistics:pc',
  model: 'trip', lineModel: 'tripLine', sections: SECTIONS, module: 'logistics', linesOptional: true, lineEdit: 'removeOnly',
  amountLabel: { zh: '本趟预计运费', en: 'Estimated Freight' },
  linesTitle: { titleZh: '装车明细(由运单下推带出;空驶 / 自用趟次没有明细)', titleEn: 'Loading (from the waybill; empty for deadhead / own-use trips)' },
  fields: [
    { key: 'vehicleId', labelZh: '车辆', labelEn: 'Vehicle', type: 'ref', ref: 'vehicle', required: true, section: 'basic', list: true },
    { key: 'driverId', labelZh: '司机(空 = 车辆默认司机;外协车可不填)', labelEn: 'Driver (blank = default; optional for hired)', type: 'ref', ref: 'user', section: 'basic', list: true },
    { key: 'departDate', labelZh: '发车日期', labelEn: 'Depart Date', type: 'date', required: true, section: 'basic', list: true },
    { key: 'planReturnDate', labelZh: '预计回车', labelEn: 'Planned Return', type: 'date', section: 'basic' },
    { key: 'waybillId', labelZh: '运单', labelEn: 'Waybill', type: 'ref', ref: 'doc:waybill', readonly: true, section: 'basic', list: true },
    { key: 'customerId', labelZh: '客户', labelEn: 'Customer', type: 'ref', ref: 'partner', readonly: true, section: 'basic' },
    { key: 'origin', labelZh: '起运地', labelEn: 'Origin', type: 'text', required: true, section: 'basic' },
    { key: 'destination', labelZh: '目的地', labelEn: 'Destination', type: 'text', required: true, section: 'basic', list: true },
    { key: 'odometerStart', labelZh: '出车里程(空 = 车辆当前里程)', labelEn: 'Start Odometer (km)', type: 'number', section: 'basic' },
    { key: 'projectId', labelZh: '经营项目', labelEn: 'Operating Project', type: 'ref', ref: 'project', readonly: true, section: 'basic' },
    { key: 'hireFee', labelZh: '外协运费(外协车必填)', labelEn: 'Hire Fee (hired vehicles)', type: 'money', section: 'biz' },
    { key: 'hirePartnerId', labelZh: '外协车主', labelEn: 'Vehicle Owner', type: 'ref', ref: 'partner', readonly: true, section: 'biz' },
    { key: 'returnDate', labelZh: '回车日期(回单后)', labelEn: 'Returned (after POD)', type: 'date', readonly: true, section: 'biz', list: true },
    { key: 'odometerEnd', labelZh: '回车里程', labelEn: 'End Odometer (km)', type: 'number', readonly: true, section: 'biz' },
  ],
  lineColumns: [
    { key: 'cargo', labelZh: '货物', labelEn: 'Cargo', type: 'text', readonly: true, width: 220 },
    { key: 'qty', labelZh: '装车量', labelEn: 'Loaded', type: 'number', required: true, width: 100, precision: 3 },
    { key: 'price', labelZh: '单价', labelEn: 'Rate', type: 'number', readonly: true, width: 110, precision: 4 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 120 },
    { key: 'signedQty', labelZh: '签收量', labelEn: 'Signed', type: 'number', readonly: true, width: 100, precision: 3 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({
    waybillId: optId, vehicleId: z.string().min(1).max(40), driverId: optId, departDate: isoDate, planReturnDate: optDate,
    origin: z.string().trim().min(1).max(100), destination: z.string().trim().min(1).max(100),
    odometerStart: optNum, hireFee: z.coerce.number().min(0).max(1e12).nullish().transform((v) => v ?? 0),
  }),
  lineSchema: z.object({ sourceLine: optId, qty: z.coerce.number().positive().max(1e9), remark: optStr(200) }),
  defaults: () => ({ departDate: bizToday(), hireFee: 0 }),
  /** 货物与单价取运单行(不信任前端) */
  computeLines: async (db, h, lines) => {
    const wb = h.waybillId ? await db.waybill.findUnique({ where: { id: String(h.waybillId) }, include: { lines: true } }) : null;
    return lines.map((l) => {
      const src = wb?.lines.find((x) => x.id === l.sourceLine);
      if (!src) throw new BizException('logistics.tripNoWaybill');
      return { ...l, cargo: src.cargo, price: src.price };
    });
  },
  /** 车辆档案带出:默认司机、出车里程、经营项目、外协车主;客户取运单 */
  computeHeader: async (db, h) => {
    const v = h.vehicleId ? await db.vehicle.findUnique({ where: { id: String(h.vehicleId) } }) : null;
    const wb = h.waybillId ? await db.waybill.findUnique({ where: { id: String(h.waybillId) }, select: { customerId: true } }) : null;
    return {
      driverId: h.driverId ?? v?.driverId ?? null, odometerStart: h.odometerStart ?? v?.odometer ?? null, projectId: v?.projectId ?? '',
      hirePartnerId: v?.ownership === 'hired' ? v.ownerPartnerId : null, customerId: wb?.customerId ?? null,
    };
  },
  title: (d) => `派车 ${d.origin ?? ''} → ${d.destination ?? ''}`,
  validate: async (db, d) => {
    const v = await activeVehicle(db, d.vehicleId);
    // 外协车的司机是车主的人,可不填;自有车必须有司机
    if (v.ownership === 'own' && !d.driverId) throw new BizException('logistics.driverRequired');
    if (d.driverId) await activeUser(db, d.driverId);
    if (v.ownership === 'hired' && D(d.hireFee).lte(0)) throw new BizException('logistics.hireFeeRequired');
    if (v.ownership === 'own' && D(d.hireFee).gt(0)) throw new BizException('logistics.hireFeeOwn');
    if (d.planReturnDate && day(d.planReturnDate) < day(d.departDate)) throw new BizException('logistics.dateOrder');
    const busy = await openTripOf(db, v.id, d.id);
    if (busy) throw new BizException('logistics.vehicleBusy', 400, { plate: v.plateNo, docNo: busy.docNo });
    await applyTripLines(db, d, false);
  },
  /** 审批即发车:回写运单已派车,车辆改为出车中 */
  onApproved: async (db, d) => {
    await lockRow(db, 'vehicle', String(d.vehicleId));
    const v = await activeVehicle(db, d.vehicleId);
    const busy = await openTripOf(db, v.id, d.id);
    if (busy) throw new BizException('logistics.vehicleBusy', 400, { plate: v.plateNo, docNo: busy.docNo });
    await applyTripLines(db, d, true);
    await db.vehicle.update({ where: { id: v.id }, data: { status: 'onTrip' } });
  },
  progress: (d) => (d.lines?.length ? [{
    labelZh: '已签收', labelEn: 'Signed', done: (d.lines ?? []).reduce((s, l) => s + num(l.signedQty), 0), total: (d.lines ?? []).reduce((s, l) => s + num(l.qty), 0),
  }] : []),
  pushTo: [
    {
      target: 'trip_pod', labelZh: '回单签收', labelEn: 'Proof of Delivery',
      map: async (d, db) => {
        const wb = d.waybillId ? await db.waybill.findUnique({ where: { id: String(d.waybillId) }, select: { taxInclusive: true } }) : null;
        return {
          header: { tripId: d.id, waybillId: d.waybillId ?? null, vehicleId: d.vehicleId, returnDate: bizToday(), taxInclusive: wb?.taxInclusive ?? true },
          lines: (d.lines ?? []).map((l) => ({ sourceLine: l.id, cargo: l.cargo, loadedQty: num(l.qty), qty: num(l.qty), lossQty: 0, price: num(l.price) })),
        };
      },
    },
    {
      // 带出常用费用行(单价 0 的行保存时剔除)
      target: 'trip_expense', labelZh: '记出车费用', labelEn: 'Record Trip Expenses',
      map: (d) => ({
        header: { vehicleId: d.vehicleId, tripId: d.id, driverId: d.driverId, payMode: 'advance' },
        lines: [
          { kind: 'fuel', qty: 1, price: 0, hasInvoice: true }, { kind: 'toll', qty: 1, price: 0, hasInvoice: true },
          { kind: 'levy', qty: 1, price: 0, hasInvoice: false }, { kind: 'allowance', qty: 1, price: 0, hasInvoice: false },
        ],
      }),
    },
  ],
  app: app('CarOutlined', 2),
  launchGroup: GROUP,
};

// ---------------- 回单签收单 ----------------

export const tripPod: DocDef = {
  code: 'trip_pod', nameZh: '回单签收单', nameEn: 'Proof of Delivery', prefix: 'HD', perm: 'logistics:hd',
  model: 'tripPod', lineModel: 'tripPodLine', sections: SECTIONS, module: 'logistics', linesOptional: true, lineEdit: 'removeOnly',
  tax: { side: 'sales' },
  amountLabel: { zh: '运费收入(含税)', en: 'Freight Revenue (incl. tax)' },
  linesTitle: { titleZh: '签收明细(按签收量计费;货损短少另填)', titleEn: 'Delivery (billed on signed quantity)' },
  fields: [
    { key: 'tripId', labelZh: '派车单', labelEn: 'Trip', type: 'ref', ref: 'doc:trip', readonly: true, required: true, section: 'basic', list: true },
    { key: 'waybillId', labelZh: '运单', labelEn: 'Waybill', type: 'ref', ref: 'doc:waybill', readonly: true, section: 'basic' },
    { key: 'customerId', labelZh: '客户', labelEn: 'Customer', type: 'ref', ref: 'partner', readonly: true, section: 'basic', list: true },
    { key: 'vehicleId', labelZh: '车辆', labelEn: 'Vehicle', type: 'ref', ref: 'vehicle', readonly: true, section: 'basic', list: true },
    { key: 'returnDate', labelZh: '回车日期', labelEn: 'Return Date', type: 'date', required: true, section: 'basic', list: true },
    { key: 'odometerEnd', labelZh: '回车里程(km)', labelEn: 'End Odometer (km)', type: 'number', section: 'basic' },
    { key: 'signedBy', labelZh: '签收人', labelEn: 'Signed By', type: 'text', section: 'basic' },
    { key: 'projectId', labelZh: '经营项目', labelEn: 'Operating Project', type: 'ref', ref: 'project', readonly: true, section: 'basic' },
    ...TAX_HEADER_FIELDS,
    { key: 'hireFee', labelZh: '外协运费(取派车单)', labelEn: 'Hire Fee', type: 'money', readonly: true, section: 'biz' },
    { key: 'hirePartnerId', labelZh: '外协车主', labelEn: 'Vehicle Owner', type: 'ref', ref: 'partner', readonly: true, section: 'biz' },
  ],
  lineColumns: [
    { key: 'cargo', labelZh: '货物', labelEn: 'Cargo', type: 'text', readonly: true, width: 200 },
    { key: 'loadedQty', labelZh: '装车量', labelEn: 'Loaded', type: 'number', readonly: true, width: 100, precision: 3 },
    { key: 'qty', labelZh: '签收计费量', labelEn: 'Signed (billed)', type: 'number', required: true, width: 110, precision: 3 },
    { key: 'lossQty', labelZh: '货损 / 短少', labelEn: 'Loss / Short', type: 'number', width: 100, precision: 3 },
    { key: 'price', labelZh: '单价', labelEn: 'Rate', type: 'number', readonly: true, width: 110, precision: 4 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 120 },
    ...taxLineColumns('sales'),
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({ tripId: z.string().min(1).max(40), waybillId: optId, returnDate: isoDate, odometerEnd: optNum, signedBy: optStr(60), taxInclusive: z.coerce.boolean().default(true) }),
  lineSchema: z.object({
    sourceLine: optId, qty: z.coerce.number().min(0).max(1e9), lossQty: z.coerce.number().min(0).max(1e9).nullish().transform((v) => v ?? 0),
    taxCode: optStr(40), remark: optStr(200),
  }),
  /** 货物、装车量、单价取派车单行 */
  computeLines: async (db, h, lines) => {
    const t = h.tripId ? await db.trip.findUnique({ where: { id: String(h.tripId) }, include: { lines: true } }) : null;
    return lines.map((l) => {
      const src = t?.lines.find((x) => x.id === l.sourceLine);
      if (!src) throw new BizException('doc.badSource');
      return { ...l, cargo: src.cargo, loadedQty: src.qty, price: src.price };
    });
  },
  computeHeader: async (db, h) => {
    const t = h.tripId ? await db.trip.findUnique({ where: { id: String(h.tripId) } }) : null;
    return { customerId: t?.customerId ?? null, vehicleId: t?.vehicleId ?? '', projectId: t?.projectId ?? '', hireFee: t?.hireFee ?? 0, hirePartnerId: t?.hirePartnerId ?? null };
  },
  title: (d) => `回单 ${d.returnDate ? iso(d.returnDate) : ''}`.trim(),
  validate: async (db, d) => {
    const t = d.tripId ? await db.trip.findUnique({ where: { id: String(d.tripId) }, include: { lines: true } }) : null;
    if (!t || t.status !== 'approved') throw new BizException('doc.badSource');
    const other = await db.tripPod.findFirst({ where: { tripId: t.id, id: { not: d.id }, status: { in: LIVE } }, select: { docNo: true } });
    if (other) throw new BizException('logistics.podExists', 400, { docNo: other.docNo });
    if (day(d.returnDate) < t.departDate) throw new BizException('logistics.dateOrder');
    if (d.odometerEnd !== null && d.odometerEnd !== undefined && t.odometerStart && D(d.odometerEnd).lt(t.odometerStart)) throw new BizException('logistics.odometerBack', 400, { start: t.odometerStart.toString() });
    const seen = new Set<string>();
    for (const l of d.lines ?? []) {
      const src = t.lines.find((x) => x.id === l.sourceLine);
      if (!src || seen.has(src.id)) throw new BizException('doc.badSource');
      seen.add(src.id);
      if (D(l.qty).add(D(l.lossQty)).gt(src.qty)) throw new BizException('logistics.overLoaded', 400, { cargo: src.cargo, loaded: src.qty.toString() });
    }
  },
  /** 完成本趟:回写派车单签收量 / 回车日期 / 里程、运单已签收;车辆里程取大值、恢复空闲 */
  onApproved: async (db, d) => {
    await lockRow(db, 'trip', String(d.tripId));
    const t = await db.trip.findUniqueOrThrow({ where: { id: String(d.tripId) }, include: { lines: true } });
    if (t.podId && t.podId !== d.id) throw new BizException('logistics.podExists', 400, { docNo: (await db.tripPod.findUnique({ where: { id: t.podId }, select: { docNo: true } }))?.docNo ?? '' });
    const odo = d.odometerEnd !== null && d.odometerEnd !== undefined ? D(d.odometerEnd) : null;
    await db.trip.update({ where: { id: t.id }, data: { podId: d.id, returnDate: day(d.returnDate), odometerEnd: odo } });
    for (const l of d.lines ?? []) {
      const src = t.lines.find((x) => x.id === l.sourceLine)!;
      await db.tripLine.update({ where: { id: src.id }, data: { signedQty: D(l.qty) } });
      if (src.sourceLine) await db.waybillLine.update({ where: { id: src.sourceLine }, data: { deliveredQty: { increment: D(l.qty) } } });
    }
    await lockRow(db, 'vehicle', t.vehicleId);
    const v = await db.vehicle.findUniqueOrThrow({ where: { id: t.vehicleId } });
    await db.vehicle.update({
      where: { id: v.id },
      data: { ...(odo && odo.gt(v.odometer) ? { odometer: odo } : {}), ...(v.status === 'onTrip' && !(await openTripOf(db, v.id, t.id)) ? { status: 'idle' } : {}) },
    });
  },
  app: app('FileDoneOutlined', 3),
  launchGroup: GROUP,
};

// ---------------- 出车费用单 ----------------

/** 司机名下同币种的未清借款(按借款日期先后) */
async function driverLoans(db: Prisma.TransactionClient, driverId: string, currency: string) {
  const loans = await db.loanBill.findMany({ where: { ownerId: driverId, status: 'approved', currency }, orderBy: [{ docDate: 'asc' }, { docNo: 'asc' }] });
  return loans.filter((l) => l.totalAmount.gt(l.offsetAmount));
}

/** 冲司机借支:按先后顺序核销(write = false 只校验够不够) */
async function offsetDriverLoans(db: Prisma.TransactionClient, d: DocRecord, write: boolean) {
  const loans = await driverLoans(db, String(d.driverId), String(d.currency));
  for (const l of loans) await lockRow(db, 'loanBill', l.id);
  const fresh = await driverLoans(db, String(d.driverId), String(d.currency));
  const left = fresh.reduce((s, l) => s.add(l.totalAmount.sub(l.offsetAmount)), ZERO);
  let need = D(d.totalAmount);
  if (need.gt(left)) throw new BizException('logistics.loanShort', 400, { left: left.toFixed(2), currency: String(d.currency) });
  if (!write) return;
  for (const l of fresh) {
    if (need.lte(0)) break;
    const take = Prisma.Decimal.min(need, l.totalAmount.sub(l.offsetAmount));
    await db.loanBill.update({ where: { id: l.id }, data: { offsetAmount: { increment: take } } });
    need = need.sub(take);
  }
}

const PAY_MODES = [
  { value: 'advance', labelZh: '冲司机借支', labelEn: 'Offset driver advance' },
  { value: 'reimburse', labelZh: '司机垫付待报销', labelEn: 'Reimburse driver' },
  { value: 'company', labelZh: '公司已付', labelEn: 'Paid by company' },
];

export const tripExpense: DocDef = {
  code: 'trip_expense', nameZh: '出车费用单', nameEn: 'Trip Expenses', prefix: 'FY', perm: 'logistics:fy',
  model: 'tripExpense', lineModel: 'tripExpenseLine', sections: SECTIONS, module: 'logistics',
  linesTitle: { titleZh: '费用明细(油费数量填升数,其余填 1;没有票据的取消勾选「有票」)', titleEn: 'Expenses (fuel qty in litres, others 1)' },
  fields: [
    { key: 'vehicleId', labelZh: '车辆', labelEn: 'Vehicle', type: 'ref', ref: 'vehicle', required: true, section: 'basic', list: true },
    { key: 'tripId', labelZh: '派车单(趟次)', labelEn: 'Trip', type: 'ref', ref: 'doc:trip', readonly: true, section: 'basic', list: true },
    { key: 'driverId', labelZh: '司机 / 经手人', labelEn: 'Driver', type: 'ref', ref: 'user', section: 'basic', list: true },
    { key: 'payMode', labelZh: '支付方式', labelEn: 'Paid By', type: 'select', options: PAY_MODES, required: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '经营项目', labelEn: 'Operating Project', type: 'ref', ref: 'project', readonly: true, section: 'basic' },
  ],
  lineColumns: [
    { key: 'kind', labelZh: '费用类型', labelEn: 'Type', type: 'select', options: EXPENSE_KINDS, required: true, width: 130, aliases: ['类型', '费用', 'Type'] },
    { key: 'qty', labelZh: '数量(升 / 次)', labelEn: 'Qty (L / times)', type: 'number', required: true, width: 110, precision: 3, aliases: ['数量', '升数', 'Litres'] },
    { key: 'price', labelZh: '单价', labelEn: 'Unit Price', type: 'number', required: true, width: 110, precision: 4 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 120 },
    { key: 'hasInvoice', labelZh: '有票', labelEn: 'Receipt', type: 'boolean', width: 70 },
    { key: 'remark', labelZh: '说明(地点 / 收费站)', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({ vehicleId: z.string().min(1).max(40), tripId: optId, driverId: optId, payMode: z.enum(['advance', 'reimburse', 'company']) }),
  lineSchema: z.object({
    kind: z.enum(EXPENSE_KIND_VALUES), qty: z.coerce.number().positive().max(1e9), price: z.coerce.number().min(0).max(1e9),
    hasInvoice: z.coerce.boolean().default(true), remark: optStr(200),
  }),
  defaults: () => ({ payMode: 'advance' }),
  /** 单价为 0 的行(下推带出的空模板)剔除 */
  computeLines: async (_db, _h, lines) => lines.filter((l) => D(l.price).gt(0)),
  computeHeader: async (db, h) => {
    const v = h.vehicleId ? await db.vehicle.findUnique({ where: { id: String(h.vehicleId) }, select: { projectId: true, driverId: true } }) : null;
    return { projectId: v?.projectId ?? '', driverId: h.driverId ?? v?.driverId ?? null };
  },
  title: (d) => `出车费用 ${D(d.totalAmount).toFixed(2)}`,
  validate: async (db, d) => {
    const v = await activeVehicle(db, d.vehicleId);
    if (!(d.lines ?? []).length) throw new BizException('doc.noLines');
    if (d.tripId) {
      const t = await db.trip.findUnique({ where: { id: String(d.tripId) }, select: { status: true, vehicleId: true } });
      if (!t || t.status !== 'approved' || t.vehicleId !== v.id) throw new BizException('doc.badSource');
    }
    if (d.payMode !== 'company') {
      if (!d.driverId) throw new BizException('logistics.driverRequired');
      await activeUser(db, d.driverId);
    }
    if (d.payMode === 'advance') await offsetDriverLoans(db, d, false);
  },
  onApproved: async (db, d) => {
    if (d.payMode === 'advance') await offsetDriverLoans(db, d, true);
  },
  app: app('DollarOutlined', 4),
  launchGroup: GROUP,
};

// ---------------- 车辆维修保养单 ----------------

const SERVICE_KINDS = [
  { value: 'maintenance', labelZh: '保养', labelEn: 'Maintenance' },
  { value: 'repair', labelZh: '维修', labelEn: 'Repair' },
  { value: 'tyre', labelZh: '轮胎', labelEn: 'Tyres' },
  { value: 'inspection', labelZh: '年检', labelEn: 'Inspection' },
  { value: 'other', labelZh: '其他', labelEn: 'Other' },
];

export const vehicleService: DocDef = {
  code: 'vehicle_service', nameZh: '车辆维修保养单', nameEn: 'Vehicle Service', prefix: 'BY', perm: 'logistics:by',
  model: 'vehicleService', lineModel: 'vehicleServiceLine', sections: SECTIONS, module: 'logistics',
  linesTitle: { titleZh: '项目与配件', titleEn: 'Work & Parts' },
  fields: [
    { key: 'vehicleId', labelZh: '车辆', labelEn: 'Vehicle', type: 'ref', ref: 'vehicle', required: true, section: 'basic', list: true },
    { key: 'serviceKind', labelZh: '类型', labelEn: 'Type', type: 'select', options: SERVICE_KINDS, required: true, section: 'basic', list: true },
    { key: 'vendorId', labelZh: '修理厂', labelEn: 'Workshop', type: 'ref', ref: 'partner', refFilter: { kind: 'supplier' }, section: 'basic', list: true },
    { key: 'payMode', labelZh: '支付方式', labelEn: 'Paid By', type: 'select', required: true, section: 'basic',
      options: [{ value: 'payable', labelZh: '挂修理厂应付', labelEn: 'Payable to workshop' }, { value: 'company', labelZh: '公司已付', labelEn: 'Paid by company' }] },
    { key: 'odometer', labelZh: '当前里程(km)', labelEn: 'Odometer (km)', type: 'number', section: 'basic' },
    { key: 'nextServiceKm', labelZh: '下次保养里程', labelEn: 'Next Service (km)', type: 'number', section: 'basic' },
    { key: 'nextServiceDate', labelZh: '下次保养日期', labelEn: 'Next Service Date', type: 'date', section: 'basic' },
    { key: 'projectId', labelZh: '经营项目', labelEn: 'Operating Project', type: 'ref', ref: 'project', readonly: true, section: 'basic' },
  ],
  lineColumns: [
    { key: 'content', labelZh: '项目 / 配件', labelEn: 'Work / Part', type: 'text', required: true, width: 240, aliases: ['项目', '配件', 'Item'] },
    { key: 'qty', labelZh: '数量', labelEn: 'Qty', type: 'number', required: true, width: 90, precision: 3 },
    { key: 'price', labelZh: '单价', labelEn: 'Price', type: 'number', required: true, width: 110, precision: 4 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 120 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({
    vehicleId: z.string().min(1).max(40), serviceKind: z.enum(['maintenance', 'repair', 'tyre', 'inspection', 'other']), vendorId: optId,
    payMode: z.enum(['payable', 'company']), odometer: optNum, nextServiceKm: optNum, nextServiceDate: optDate,
  }),
  lineSchema: z.object({ content: z.string().trim().min(1).max(200), qty: z.coerce.number().positive().max(1e9), price: z.coerce.number().min(0).max(1e9), remark: optStr(200) }),
  defaults: () => ({ serviceKind: 'maintenance', payMode: 'payable' }),
  computeHeader: async (db, h) => {
    const v = h.vehicleId ? await db.vehicle.findUnique({ where: { id: String(h.vehicleId) }, select: { projectId: true } }) : null;
    return { projectId: v?.projectId ?? '' };
  },
  title: (d) => `车辆${SERVICE_KINDS.find((k) => k.value === d.serviceKind)?.labelZh ?? '维修'} ${D(d.totalAmount).toFixed(2)}`,
  validate: async (db, d) => {
    await activeVehicle(db, d.vehicleId);
    if (d.payMode === 'payable' && !d.vendorId) throw new BizException('logistics.vendorRequired');
    if (d.vendorId) await activePartner(db, d.vendorId, 'supplier');
  },
  /** 回写车辆:里程取大值,下次保养里程 / 日期有填就更新 */
  onApproved: async (db, d) => {
    await lockRow(db, 'vehicle', String(d.vehicleId));
    const v = await db.vehicle.findUniqueOrThrow({ where: { id: String(d.vehicleId) } });
    const odo = d.odometer !== null && d.odometer !== undefined ? D(d.odometer) : null;
    await db.vehicle.update({
      where: { id: v.id },
      data: {
        ...(odo && odo.gt(v.odometer) ? { odometer: odo } : {}),
        ...(d.nextServiceKm !== null && d.nextServiceKm !== undefined ? { nextServiceKm: D(d.nextServiceKm) } : {}),
        ...(d.nextServiceDate ? { nextServiceDate: day(d.nextServiceDate) } : {}),
      },
    });
  },
  app: app('ToolOutlined', 5),
  launchGroup: GROUP,
};

export const LOGISTICS_DEFS: DocDef[] = [waybill, trip, tripPod, tripExpense, vehicleService];

// ---------------- 审核核对 ----------------

/** 车辆 / 司机证照:出车日已过期 → 红;30 天内到期 → 黄 */
async function licenseFacts(db: Prisma.TransactionClient, vehicleId: string | null, driverId: string | null, at: Date): Promise<ReviewFact[]> {
  const ors = [...(vehicleId ? [{ vehicleId }] : []), ...(driverId ? [{ driverId }] : [])];
  if (!ors.length) return [];
  const soon = new Date(at.getTime() + 30 * 864e5);
  const rows = await db.vehicleLicense.findMany({ where: { isActive: true, OR: ors, expiryDate: { lte: soon } }, orderBy: { expiryDate: 'asc' } });
  const kindName = (k: string) => LICENSE_KINDS.find((x) => x.value === k)?.labelZh ?? k;
  const out: ReviewFact[] = [];
  const expired = rows.filter((r) => r.expiryDate < at);
  const near = rows.filter((r) => r.expiryDate >= at);
  if (expired.length) out.push({ level: 'risk', zh: `证照已过期:${expired.map((r) => `${kindName(r.kind)} ${iso(r.expiryDate)}`).join('、')}`, en: `Expired licences: ${expired.map((r) => `${r.kind} ${iso(r.expiryDate)}`).join(', ')}` });
  if (near.length) out.push({ level: 'warn', zh: `证照 30 天内到期:${near.map((r) => `${kindName(r.kind)} ${iso(r.expiryDate)}`).join('、')}`, en: `Licences expiring within 30 days: ${near.map((r) => `${r.kind} ${iso(r.expiryDate)}`).join(', ')}` });
  return out;
}

export const LOGISTICS_REVIEW: Record<string, (db: Prisma.TransactionClient, d: DocRecord) => Promise<ReviewFact[]>> = {
  /** 运单:低于运价表单价的行标黄 */
  waybill: async (_db, d) => {
    const below = (d.lines ?? []).filter((l) => l.ratePrice !== null && l.ratePrice !== undefined && D(l.price).lt(D(l.ratePrice)));
    if (!below.length) return (d.lines ?? []).some((l) => l.ratePrice !== null && l.ratePrice !== undefined) ? [{ level: 'ok', zh: '单价不低于运价表', en: 'Rates are not below the rate table', money: true }] : [];
    const give = below.reduce((s, l) => s.add(D(l.ratePrice).sub(D(l.price)).mul(D(l.qty))), ZERO).toDecimalPlaces(2);
    return [{ level: 'warn', money: true, zh: `${below.map((l) => `${l.cargo} 单价 ${num(l.price)} 低于运价表 ${num(l.ratePrice)}`).join('、')},合计少收 ${give.toFixed(2)}`, en: `Below the rate table, short by ${give.toFixed(2)}` }];
  },
  /** 派车:超载、证照、保养到期、司机同时在别的趟次上 */
  trip: async (db, d) => {
    const out: ReviewFact[] = [];
    const v = d.vehicleId ? await db.vehicle.findUnique({ where: { id: String(d.vehicleId) } }) : null;
    if (!v) return out;
    const wb = d.waybillId ? await db.waybill.findUnique({ where: { id: String(d.waybillId) }, select: { chargeUnit: true } }) : null;
    const load = (d.lines ?? []).reduce((s, l) => s.add(D(l.qty)), ZERO);
    if (wb?.chargeUnit === 'ton' && v.capacity) {
      out.push(load.gt(v.capacity)
        ? { level: 'risk', zh: `装车 ${load.toString()} 吨,超过 ${v.plateNo} 核定载重 ${v.capacity.toString()} 吨`, en: `Load ${load.toString()} t exceeds the capacity ${v.capacity.toString()} t` }
        : { level: 'ok', zh: `装车 ${load.toString()} 吨,未超核定载重 ${v.capacity.toString()} 吨`, en: `Load within capacity` });
    }
    const at = day(d.departDate);
    out.push(...(await licenseFacts(db, v.id, d.driverId ? String(d.driverId) : null, at)));
    if ((v.nextServiceDate && v.nextServiceDate <= at) || (v.nextServiceKm && v.odometer.gte(v.nextServiceKm))) {
      out.push({ level: 'warn', zh: `${v.plateNo} 已到保养期(下次保养 ${v.nextServiceDate ? iso(v.nextServiceDate) : ''}${v.nextServiceKm ? ` / ${v.nextServiceKm.toString()} km,当前 ${v.odometer.toString()} km` : ''})`, en: `${v.plateNo} is due for service` });
    }
    if (d.driverId && d.status !== 'approved') {
      const busy = await db.trip.findFirst({ where: { driverId: String(d.driverId), status: { in: LIVE }, podId: null, id: { not: d.id } }, select: { docNo: true } });
      if (busy) out.push({ level: 'warn', zh: `司机还在趟次 ${busy.docNo} 上,未回单`, en: `The driver is still on trip ${busy.docNo}` });
    }
    return out;
  },
  /** 回单:货损短少、本趟利润预估(收入 − 外协运费 − 已记出车费用) */
  trip_pod: async (db, d) => {
    const out: ReviewFact[] = [];
    const loss = (d.lines ?? []).filter((l) => D(l.lossQty).gt(0));
    if (loss.length) out.push({ level: 'warn', zh: `有货损 / 短少:${loss.map((l) => `${l.cargo} ${num(l.lossQty)}`).join('、')},请确认索赔或司机赔付`, en: `Loss / shortage on ${loss.length} line(s)` });
    const short = (d.lines ?? []).filter((l) => D(l.qty).add(D(l.lossQty)).lt(D(l.loadedQty)));
    if (short.length) out.push({ level: 'warn', zh: `签收量 + 货损少于装车量:${short.map((l) => l.cargo).join('、')}`, en: 'Signed + loss is below the loaded quantity' });
    if (d.tripId) {
      const exp = await db.tripExpense.findMany({ where: { tripId: String(d.tripId), status: { in: LIVE } }, select: { totalAmount: true, rate: true } });
      const cost = exp.reduce((s, e) => s.add(e.totalAmount.mul(e.rate)), ZERO).add(D(d.hireFee).mul(D(d.rate)));
      const rev = D(d.netAmount).mul(D(d.rate));
      const profit = rev.sub(cost).toDecimalPlaces(2);
      out.push({ level: profit.lt(0) ? 'warn' : 'ok', money: true, zh: `本趟预估利润 ${profit.toFixed(2)}(本位币:不含税收入 ${rev.toFixed(2)} − 外协运费及已记出车费用 ${cost.toFixed(2)})`, en: `Estimated trip profit ${profit.toFixed(2)} (base currency)` });
    }
    return out;
  },
  /** 出车费用:无票金额、油耗 */
  trip_expense: async (db, d) => {
    const out: ReviewFact[] = [];
    const noInv = (d.lines ?? []).filter((l) => !l.hasInvoice).reduce((s, l) => s.add(D(l.amount)), ZERO);
    if (noInv.gt(0)) out.push({ level: 'warn', money: true, zh: `无票费用 ${noInv.toFixed(2)},占本单 ${D(d.totalAmount).gt(0) ? noInv.div(D(d.totalAmount)).mul(100).toFixed(0) : 0}%`, en: `Expenses without receipts: ${noInv.toFixed(2)}` });
    const litres = (d.lines ?? []).filter((l) => l.kind === 'fuel').reduce((s, l) => s.add(D(l.qty)), ZERO);
    const t = d.tripId ? await db.trip.findUnique({ where: { id: String(d.tripId) }, select: { odometerStart: true, odometerEnd: true } }) : null;
    if (litres.gt(0) && t?.odometerStart && t.odometerEnd && t.odometerEnd.gt(t.odometerStart)) {
      const per100 = litres.div(t.odometerEnd.sub(t.odometerStart)).mul(100).toDecimalPlaces(1);
      out.push({ level: 'ok', zh: `本单油量 ${litres.toString()} 升,本趟 ${t.odometerEnd.sub(t.odometerStart).toString()} km,约 ${per100.toString()} 升 / 百公里`, en: `${per100.toString()} L/100km` });
    }
    if (d.payMode === 'advance' && d.driverId && d.status !== 'approved') {
      const left = (await driverLoans(db, String(d.driverId), String(d.currency))).reduce((s, l) => s.add(l.totalAmount.sub(l.offsetAmount)), ZERO);
      if (left.lt(D(d.totalAmount))) out.push({ level: 'risk', money: true, zh: `司机未清借支 ${left.toFixed(2)} ${String(d.currency)},不够冲本单 ${D(d.totalAmount).toFixed(2)}`, en: `Driver advance ${left.toFixed(2)} is below this claim` });
    }
    return out;
  },
};
