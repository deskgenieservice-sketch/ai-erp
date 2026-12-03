// 车辆管理(核心通用)的基础资料:车辆档案、车辆与司机证照(原在运输包,2026-12 挪进核心,见 ARCHITECTURE §24)
import { z } from 'zod';
import { registerCodeRule } from '../../core/code-rules';
import { BizException } from '../../common/http';
import { codeField, dateField, opt, optId, registerEntity, str } from '../masterdata/entities';
import { LICENSE_KIND_VALUES, LICENSE_KINDS, VEHICLE_CATEGORIES, VEHICLE_CATEGORY_VALUES, VEHICLE_OWNERSHIP, VEHICLE_STATUS, VEHICLE_TYPE_VALUES, VEHICLE_TYPES } from './vehicle.options';

// 编码规则(sort 保持在默认规则里原有的位置)
registerCodeRule({ key: 'vehicle', nameZh: '车辆编码', nameEn: 'Vehicle code', prefix: 'VH', datePart: 'none', seqWidth: 3 }, 49);

registerEntity({
  // 车辆档案(乘用车 / 运输车 / 特种车;外协车填车主;里程 / 下次保养由用车还车、回单与维修保养单回写,也可手改)
  key: 'vehicle', model: 'vehicle', autoCode: 'vehicle', idField: 'id', nameZh: '车辆', nameEn: 'Vehicles', managePerm: 'vehicle:master:manage', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  refType: 'vehicle',
  lookup: (db) => db.vehicle.findMany({
    where: { isActive: true, status: { not: 'retired' } }, orderBy: { code: 'asc' },
    select: { id: true, code: true, plateNo: true, category: true, nameZh: true, nameEn: true, vehicleType: true, capacity: true, ownership: true, ownerPartnerId: true, driverId: true, deptId: true, status: true, odometer: true },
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
    { key: 'category', type: 'select', labelZh: '车辆类别', labelEn: 'Category', required: true, list: true, width: 100, options: VEHICLE_CATEGORIES },
    { key: 'vehicleType', type: 'select', labelZh: '车型', labelEn: 'Type', required: true, list: true, width: 100, options: VEHICLE_TYPES },
    { key: 'capacity', type: 'number', labelZh: '核定载重(吨)', labelEn: 'Capacity (t)', list: true, width: 110 },
    { key: 'ownership', type: 'select', labelZh: '自有 / 外协', labelEn: 'Own / Hired', required: true, list: true, width: 100, options: VEHICLE_OWNERSHIP },
    { key: 'ownerPartnerId', type: 'ref', ref: 'partner', labelZh: '车主(外协车,外协运费挂应付)', labelEn: 'Owner (hired)', width: 180 },
    { key: 'driverId', type: 'ref', ref: 'user', labelZh: '默认司机', labelEn: 'Default Driver', list: true, width: 120 },
    { key: 'deptId', type: 'ref', ref: 'dept', labelZh: '所属部门 / 车队', labelEn: 'Department / Fleet', required: true, list: true, width: 150 },
    { key: 'projectId', type: 'ref', ref: 'project', labelZh: '经营项目(运输业务凭证项目核算,乘用车可不填)', labelEn: 'Operating Project (transport; optional for passenger cars)', width: 200 },
    { key: 'fixedAssetId', type: 'ref', ref: 'fixedAsset', labelZh: '关联固定资产(自有车)', labelEn: 'Fixed Asset (own)', width: 180 },
    { key: 'odometer', type: 'number', labelZh: '当前里程(km)', labelEn: 'Odometer (km)', list: true, width: 110 },
    { key: 'nextServiceKm', type: 'number', labelZh: '下次保养里程', labelEn: 'Next Service (km)', width: 120 },
    { key: 'nextServiceDate', type: 'date', labelZh: '下次保养日期', labelEn: 'Next Service Date', width: 120 },
    { key: 'status', type: 'select', labelZh: '状态', labelEn: 'Status', required: true, list: true, width: 90, options: VEHICLE_STATUS },
    { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
  ],
  schema: z.object({
    code: codeField, plateNo: str(30).min(1).transform((v) => v.toUpperCase()), nameZh: opt(80), nameEn: opt(160),
    category: z.enum(VEHICLE_CATEGORY_VALUES).optional(), vehicleType: z.enum(VEHICLE_TYPE_VALUES).optional(), capacity: z.coerce.number().min(0).max(1e6).nullish(),
    ownership: z.enum(['own', 'hired']).optional(), ownerPartnerId: optId, driverId: optId, deptId: optId, projectId: optId, fixedAssetId: optId,
    odometer: z.coerce.number().min(0).max(1e8).optional(), nextServiceKm: z.coerce.number().min(0).max(1e8).nullish(), nextServiceDate: dateField.nullish().transform((v) => v ?? null),
    status: z.enum(['idle', 'onTrip', 'repair', 'retired']).optional(), remark: opt(500),
  }),
});

registerEntity({
  // 车辆与司机证照(到期提醒见「提醒规则 · 车辆证照与保养到期提醒」)
  key: 'vehicle-license', model: 'vehicleLicense', idField: 'id', nameZh: '车辆与司机证照', nameEn: 'Vehicle & Driver Licences', managePerm: 'vehicle:master:manage', manageByPermOnly: true,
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
