// 运输模块的基础资料:车辆、车辆与司机证照、运价(由运输模块自己注册,通用基础资料不再依赖运输枚举)
import { z } from 'zod';
import { registerCodeRule } from '../../core/code-rules';
import { BizException } from '../../common/http';
import { codeField, dateField, opt, optId, registerEntity, str } from '../masterdata/entities';
import { CHARGE_UNIT_VALUES, CHARGE_UNITS, LICENSE_KIND_VALUES, LICENSE_KINDS, VEHICLE_OWNERSHIP, VEHICLE_STATUS, VEHICLE_TYPE_VALUES, VEHICLE_TYPES } from './logistics.options';

// 编码规则(sort 保持在默认规则里原有的位置)
registerCodeRule({ key: 'vehicle', nameZh: '车辆编码', nameEn: 'Vehicle code', prefix: 'VH', datePart: 'none', seqWidth: 3 }, 49);

registerEntity({
  // 运输:车辆档案(外协车填车主;里程 / 下次保养由回单与维修保养单回写,也可手改)
  key: 'vehicle', model: 'vehicle', autoCode: 'vehicle', idField: 'id', nameZh: '车辆', nameEn: 'Vehicles', managePerm: 'logistics:master:manage', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  refType: 'vehicle',
  lookup: (db) => db.vehicle.findMany({
    where: { isActive: true, status: { not: 'retired' } }, orderBy: { code: 'asc' },
    select: { id: true, code: true, plateNo: true, nameZh: true, nameEn: true, vehicleType: true, capacity: true, ownership: true, ownerPartnerId: true, driverId: true, deptId: true, status: true, odometer: true },
  }),
  // 单据里车辆显示车牌号
  nameOf: async (db, ids) => new Map((await db.vehicle.findMany({ where: { id: { in: ids } }, select: { id: true, plateNo: true, nameZh: true, nameEn: true } })).map((x) => [x.id, { code: x.plateNo, nameZh: x.nameZh, nameEn: x.nameEn }])),
  // 车辆名称可不填,取车牌号;外协车须有车主
  validate: (data) => {
    if (data.plateNo && !data.nameZh) data.nameZh = data.plateNo;
    if (data.nameZh && !data.nameEn) data.nameEn = data.nameZh;
    if (data.ownership === 'hired' && !data.ownerPartnerId) throw new BizException('masterdata.vehicleOwner');
  },
  searchFields: ['code', 'plateNo', 'nameZh', 'nameEn'], orderBy: { code: 'asc' },
  fields: [
    { key: 'code', type: 'text', labelZh: '车辆编码', labelEn: 'Code', autoCodeHint: true, list: true, width: 100 },
    { key: 'plateNo', type: 'text', labelZh: '车牌号', labelEn: 'Plate No.', required: true, list: true, width: 120 },
    { key: 'nameZh', type: 'text', labelZh: '名称(空 = 车牌号)', labelEn: 'Name (blank = plate)', list: true },
    { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)' },
    { key: 'vehicleType', type: 'select', labelZh: '车型', labelEn: 'Type', required: true, list: true, width: 100, options: VEHICLE_TYPES },
    { key: 'capacity', type: 'number', labelZh: '核定载重(吨)', labelEn: 'Capacity (t)', list: true, width: 110 },
    { key: 'ownership', type: 'select', labelZh: '自有 / 外协', labelEn: 'Own / Hired', required: true, list: true, width: 100, options: VEHICLE_OWNERSHIP },
    { key: 'ownerPartnerId', type: 'ref', ref: 'partner', labelZh: '车主(外协车,外协运费挂应付)', labelEn: 'Owner (hired)', width: 180 },
    { key: 'driverId', type: 'ref', ref: 'user', labelZh: '默认司机', labelEn: 'Default Driver', list: true, width: 120 },
    { key: 'deptId', type: 'ref', ref: 'dept', labelZh: '所属车队(部门)', labelEn: 'Fleet (Dept)', required: true, list: true, width: 150 },
    { key: 'projectId', type: 'ref', ref: 'project', labelZh: '经营项目(凭证项目核算)', labelEn: 'Operating Project', required: true, width: 200 },
    { key: 'odometer', type: 'number', labelZh: '当前里程(km)', labelEn: 'Odometer (km)', list: true, width: 110 },
    { key: 'nextServiceKm', type: 'number', labelZh: '下次保养里程', labelEn: 'Next Service (km)', width: 120 },
    { key: 'nextServiceDate', type: 'date', labelZh: '下次保养日期', labelEn: 'Next Service Date', width: 120 },
    { key: 'status', type: 'select', labelZh: '状态', labelEn: 'Status', required: true, list: true, width: 90, options: VEHICLE_STATUS },
    { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
  ],
  schema: z.object({
    code: codeField, plateNo: str(30).min(1).transform((v) => v.toUpperCase()), nameZh: opt(80), nameEn: opt(160),
    vehicleType: z.enum(VEHICLE_TYPE_VALUES).optional(), capacity: z.coerce.number().min(0).max(1e6).nullish(),
    ownership: z.enum(['own', 'hired']).optional(), ownerPartnerId: optId, driverId: optId, deptId: optId, projectId: optId,
    odometer: z.coerce.number().min(0).max(1e8).optional(), nextServiceKm: z.coerce.number().min(0).max(1e8).nullish(), nextServiceDate: dateField.nullish().transform((v) => v ?? null),
    status: z.enum(['idle', 'onTrip', 'repair', 'retired']).optional(), remark: opt(500),
  }),
});

registerEntity({
  // 运输:车辆与司机证照(到期提醒见「提醒规则 · 车辆证照与保养到期提醒」)
  key: 'vehicle-license', model: 'vehicleLicense', idField: 'id', nameZh: '车辆与司机证照', nameEn: 'Vehicle & Driver Licences', managePerm: 'logistics:master:manage', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  // 证照属于车辆或司机(二选一)
  validate: (data) => {
    if (('vehicleId' in data || 'driverId' in data) && !data.vehicleId === !data.driverId) throw new BizException('masterdata.licenseOwner');
  },
  searchFields: ['number', 'remark'], orderBy: { expiryDate: 'asc' }, matchKey: ['kind', 'number'],
  fields: [
    { key: 'vehicleId', type: 'ref', ref: 'vehicle', labelZh: '车辆(车辆证照)', labelEn: 'Vehicle', list: true, width: 150 },
    { key: 'driverId', type: 'ref', ref: 'user', labelZh: '司机(驾驶证)', labelEn: 'Driver', list: true, width: 120 },
    { key: 'kind', type: 'select', labelZh: '证照类型', labelEn: 'Type', required: true, list: true, width: 120, options: LICENSE_KINDS },
    { key: 'number', type: 'text', labelZh: '证号 / 保单号', labelEn: 'Number', list: true, width: 160 },
    { key: 'issueDate', type: 'date', labelZh: '发证 / 起保日期', labelEn: 'Issued', width: 120 },
    { key: 'expiryDate', type: 'date', labelZh: '到期日', labelEn: 'Expires', required: true, list: true, width: 120 },
    { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
  ],
  schema: z.object({
    vehicleId: optId, driverId: optId, kind: z.enum(LICENSE_KIND_VALUES).optional(), number: opt(60),
    issueDate: dateField.nullish().transform((v) => v ?? null), expiryDate: dateField.optional(), remark: opt(500),
  }),
});

registerEntity({
  // 运输:运价表(客户为空 = 标准运价;运单单价填 0 时按「客户专属 → 指定车型 → 生效日最近」取)
  key: 'freight-rate', model: 'freightRate', idField: 'id', nameZh: '运价', nameEn: 'Freight Rates', managePerm: 'logistics:master:manage', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  searchFields: ['origin', 'destination', 'remark'], orderBy: { origin: 'asc' }, matchKey: ['customerId', 'origin', 'destination', 'vehicleType', 'chargeUnit', 'startDate'],
  fields: [
    { key: 'customerId', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, labelZh: '客户(空 = 标准运价)', labelEn: 'Customer (blank = standard)', list: true, width: 200 },
    { key: 'origin', type: 'text', labelZh: '起运地', labelEn: 'Origin', required: true, list: true, width: 120 },
    { key: 'destination', type: 'text', labelZh: '目的地', labelEn: 'Destination', required: true, list: true, width: 120 },
    { key: 'vehicleType', type: 'select', labelZh: '车型(空 = 不限)', labelEn: 'Vehicle Type (blank = any)', list: true, width: 110, options: VEHICLE_TYPES },
    { key: 'chargeUnit', type: 'select', labelZh: '计费单位', labelEn: 'Charge Unit', required: true, list: true, width: 100, options: CHARGE_UNITS },
    { key: 'price', type: 'number', labelZh: '单价', labelEn: 'Rate', required: true, list: true, width: 110 },
    { key: 'currency', type: 'ref', ref: 'currency', labelZh: '币种', labelEn: 'Currency', required: true, list: true, width: 80 },
    { key: 'startDate', type: 'date', labelZh: '生效日', labelEn: 'From', required: true, list: true, width: 110 },
    { key: 'endDate', type: 'date', labelZh: '截止日(空 = 长期)', labelEn: 'To (blank = open)', list: true, width: 120 },
    { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
  ],
  schema: z.object({
    customerId: optId, origin: str(100).min(1).optional(), destination: str(100).min(1).optional(),
    vehicleType: z.enum(VEHICLE_TYPE_VALUES).nullish().transform((v) => v ?? null), chargeUnit: z.enum(CHARGE_UNIT_VALUES).optional(),
    price: z.coerce.number().positive().max(1e9).optional(), currency: z.string().trim().toUpperCase().length(3).optional(),
    startDate: dateField.optional(), endDate: dateField.nullish().transform((v) => v ?? null), remark: opt(500),
  }),
});
