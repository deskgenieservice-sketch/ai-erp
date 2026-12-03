// ============================================================
// 用车申请(核心通用,设计见 docs/ARCHITECTURE.md §24)
//   用车申请单 YC:申请人填类别、起止时间、出发地 / 目的地、是否要司机、事由;乘用车必填乘车人数,运输车必填货物
//   流程 = 部门负责人审批 → 派车(经办节点,默认岗位「车辆管理员」)→ 还车登记(经办节点,发起人)
//   派车:填车辆、司机;校验车辆在用、类别相符(特种车可派给运输申请)、同一辆车时间段不与别的已派单重叠;记出车里程
//   还车:填回场里程(不能小于出车里程)、油费、过路费、其他费用;回写车辆当前里程(取大值);单据金额 = 三项费用之和
// ponytail: 油费过路费只登记、做统计,不出凭证(实际付钱走报销单,避免重复记账);要按里程 / 台班自动分摊到项目时,在还车节点 onDone 里加记账规则
// ponytail: 派车不改 Vehicle.status(运输包的出车状态各管各的);冲突只靠用车申请之间的时间重叠检查,运输包运单不检查行政用车的占用
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, SectionMeta, StageDef } from '../docengine/doc-def';
import { VEHICLE_CATEGORIES, VEHICLE_CATEGORY_VALUES } from './vehicle.options';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const reqStr = (max: number) => z.string().trim().min(1).max(max);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const money = z.coerce.number().min(0).max(1e12).nullish().transform((v) => v ?? 0);
const optNum = (max: number) => z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(max).nullable());
/** 日期或日期时间(带时区的 ISO 时间,或 YYYY-MM-DD[ HH:mm]);只给日期时补默认时刻 */
const isoDateTime = (defaultTime: string) => z.string().max(40)
  .transform((v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T${defaultTime}:00` : v.replace(' ', 'T')))
  .refine((v) => /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v)), 'invalid datetime');

const GROUP = { code: 'vehicle', nameZh: '车辆与用车', nameEn: 'Vehicles & Car Use', color: '#08979c' };
const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '用车信息', titleEn: 'Request' },
  { key: 'biz', titleZh: '事由', titleEn: 'Purpose' },
  { key: 'dispatch', titleZh: '派车', titleEn: 'Dispatch' },
  { key: 'return', titleZh: '还车登记', titleEn: 'Return' },
];
/** 占用车辆的状态:审批中(含已派车待还车)/ 已审批 */
const LIVE = ['approving', 'approved'];

// ---------------- 办理阶段 ----------------

const DISPATCH_STAGE: StageDef = {
  key: 'dispatch', nameZh: '派车', nameEn: 'Dispatch', kind: 'handle', event: 'dispatched',
  fields: [
    { key: 'vehicleId', labelZh: '派出车辆', labelEn: 'Vehicle', type: 'ref', ref: 'vehicle', required: true },
    { key: 'driverId', labelZh: '司机(申请要求司机时必填)', labelEn: 'Driver (required if requested)', type: 'ref', ref: 'user' },
    { key: 'startOdometer', labelZh: '出车里程(km,空 = 车辆当前里程)', labelEn: 'Start Odometer (km, blank = current)', type: 'number', precision: 1 },
    { key: 'dispatchNote', labelZh: '派车说明', labelEn: 'Dispatch Note', type: 'textarea' },
  ],
  schema: z.object({ vehicleId: z.string().min(1).max(40), driverId: optId, startOdometer: optNum(1e8), dispatchNote: optStr(500) }),
  onDone: async (db, d) => {
    const vehicleId = String(d.vehicleId);
    // 先锁车辆再查重叠:两张申请同时派同一辆车时,后到的等锁后能看到先到的
    await lockRow(db, 'vehicle', vehicleId);
    const v = await db.vehicle.findUnique({ where: { id: vehicleId } });
    // 停用、报废、维修中的车不能派
    if (!v || !v.isActive || v.status === 'retired' || v.status === 'repair') throw new BizException('vehicle.vehicleInvalid');
    const ok = v.category === d.category || (d.category === 'transport' && v.category === 'special');
    if (!ok) throw new BizException('vehicle.categoryMismatch', 400, { plate: v.plateNo });
    if (d.needDriver && !d.driverId) throw new BizException('vehicle.driverRequired');
    if (d.driverId) {
      const u = await db.user.findUnique({ where: { id: String(d.driverId) }, select: { isActive: true } });
      if (!u?.isActive) throw new BizException('vehicle.driverInvalid');
    }
    const clash = await db.vehicleRequest.findFirst({
      // 已提前还车的单据按实际还车时间释放车辆
      where: {
        vehicleId, id: { not: d.id }, status: { in: LIVE }, startAt: { lt: d.endAt as Date }, endAt: { gt: d.startAt as Date },
        OR: [{ returnedAt: null }, { returnedAt: { gt: d.startAt as Date } }],
      },
      select: { docNo: true },
    });
    if (clash) throw new BizException('vehicle.overlap', 400, { plate: v.plateNo, docNo: clash.docNo });
    if (d.startOdometer === null || d.startOdometer === undefined) await db.vehicleRequest.update({ where: { id: d.id }, data: { startOdometer: v.odometer } });
  },
};

const RETURN_STAGE: StageDef = {
  key: 'return', nameZh: '还车登记', nameEn: 'Return', kind: 'handle', event: 'returned',
  fields: [
    { key: 'endOdometer', labelZh: '回场里程(km)', labelEn: 'End Odometer (km)', type: 'number', precision: 1, required: true },
    { key: 'fuelCost', labelZh: '油费', labelEn: 'Fuel', type: 'money' },
    { key: 'tollCost', labelZh: '过路费', labelEn: 'Tolls', type: 'money' },
    { key: 'otherCost', labelZh: '其他费用', labelEn: 'Other Costs', type: 'money' },
    { key: 'returnNote', labelZh: '还车说明', labelEn: 'Return Note', type: 'textarea' },
  ],
  schema: z.object({ endOdometer: z.coerce.number().min(0).max(1e8), fuelCost: money, tollCost: money, otherCost: money, returnNote: optStr(500) }),
  onDone: async (db, d) => {
    const start = d.startOdometer === null || d.startOdometer === undefined ? null : D(d.startOdometer);
    const end = D(d.endOdometer);
    if (start && end.lt(start)) throw new BizException('vehicle.odometerBack', 400, { start: start.toString() });
    const total = D(d.fuelCost).add(D(d.tollCost)).add(D(d.otherCost)).toDecimalPlaces(2);
    await db.vehicleRequest.update({
      where: { id: d.id },
      data: { mileage: start ? end.sub(start) : null, totalAmount: total, baseAmount: total.mul(D(d.rate)).toDecimalPlaces(2), returnedAt: new Date() },
    });
    // 回写车辆当前里程:取大值
    await lockRow(db, 'vehicle', String(d.vehicleId));
    const v = await db.vehicle.findUnique({ where: { id: String(d.vehicleId) }, select: { odometer: true } });
    if (v && end.gt(v.odometer)) await db.vehicle.update({ where: { id: String(d.vehicleId) }, data: { odometer: end } });
  },
};

// ---------------- 用车申请 ----------------

export const vehicleRequest: DocDef = {
  code: 'vehicle_request', nameZh: '用车申请', nameEn: 'Vehicle Request', prefix: 'YC', perm: 'vehicle:yc',
  model: 'vehicleRequest', sections: SECTIONS,
  fields: [
    { key: 'category', labelZh: '用车类别', labelEn: 'Category', type: 'select', options: VEHICLE_CATEGORIES, required: true, section: 'basic', list: true },
    { key: 'startAt', labelZh: '用车开始', labelEn: 'From', type: 'datetime', defaultTime: '09:00', required: true, section: 'basic', list: true },
    { key: 'endAt', labelZh: '预计还车', labelEn: 'Expected Return', type: 'datetime', defaultTime: '18:00', required: true, section: 'basic', list: true },
    { key: 'origin', labelZh: '出发地', labelEn: 'From (Place)', type: 'text', required: true, section: 'basic', list: true },
    { key: 'destination', labelZh: '目的地', labelEn: 'Destination', type: 'text', required: true, section: 'basic', list: true },
    { key: 'needDriver', labelZh: '需要司机', labelEn: 'Driver Needed', type: 'boolean', section: 'basic' },
    { key: 'passengers', labelZh: '乘车人数', labelEn: 'Passengers', type: 'number', precision: 0, section: 'basic', showWhen: { field: 'category', equals: 'passenger' }, requiredWhenShown: true },
    { key: 'cargo', labelZh: '货物', labelEn: 'Cargo', type: 'text', section: 'basic', span: 12, showWhen: { field: 'category', equals: 'transport' }, requiredWhenShown: true },
    { key: 'cargoWeight', labelZh: '货物重量(吨)', labelEn: 'Cargo Weight (t)', type: 'number', section: 'basic', showWhen: { field: 'category', equals: 'transport' } },
    { key: 'projectId', labelZh: '关联项目', labelEn: 'Project', type: 'ref', ref: 'project', section: 'basic' },
    { key: 'purpose', labelZh: '用车事由', labelEn: 'Purpose', type: 'textarea', required: true, section: 'biz', span: 24 },
    // 派车 / 还车结果:由经办节点回写,平时只读
    ...DISPATCH_STAGE.fields!.map((f) => ({ ...f, required: false, readonly: true, section: 'dispatch', span: f.type === 'textarea' ? 24 : 6, list: f.key === 'vehicleId' })),
    ...RETURN_STAGE.fields!.map((f) => ({ ...f, required: false, readonly: true, section: 'return', span: f.type === 'textarea' ? 24 : 6 })),
    { key: 'mileage', labelZh: '行驶里程(km)', labelEn: 'Mileage (km)', type: 'number', precision: 1, readonly: true, section: 'return', list: true },
    { key: 'returnedAt', labelZh: '还车时间', labelEn: 'Returned At', type: 'datetime', readonly: true, section: 'return' },
  ],
  headerSchema: z.object({
    category: z.enum(VEHICLE_CATEGORY_VALUES), startAt: isoDateTime('09:00'), endAt: isoDateTime('18:00'),
    origin: reqStr(100), destination: reqStr(100), needDriver: z.coerce.boolean().default(true),
    passengers: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(1).max(200).nullish().transform((v) => v ?? null)),
    cargo: optStr(200), cargoWeight: optNum(1e6).transform((v) => v ?? null), projectId: optId, purpose: reqStr(1000),
  }),
  title: (d) => `用车 ${d.origin ?? ''} → ${d.destination ?? ''}`.trim(),
  validate: async (_db, d: DocRecord) => {
    if ((d.endAt as Date) <= (d.startAt as Date)) throw new BizException('vehicle.timeOrder');
    if (d.category === 'passenger' && !d.passengers) throw new BizException('vehicle.passengersRequired');
    if (d.category === 'transport' && !String(d.cargo ?? '').trim()) throw new BizException('vehicle.cargoRequired');
  },
  // 流程配置可用:如特种车、运输车加分管领导
  conditionFields: [{ key: 'category', nameZh: '用车类别', nameEn: 'Category' }],
  stages: [DISPATCH_STAGE, RETURN_STAGE],
  progress: (d) => [{ labelZh: '还车', labelEn: 'Returned', done: d.returnedAt ? 1 : 0, total: 1 }],
  app: { category: 'vehicle', icon: 'CarOutlined', color: '#08979c', sort: 1 },
  launchGroup: GROUP,
};

export const VEHICLE_DEFS: DocDef[] = [vehicleRequest];
