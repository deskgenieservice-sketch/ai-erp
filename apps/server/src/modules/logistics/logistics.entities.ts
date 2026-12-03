// 运输模块的基础资料:运价(由运输模块自己注册,通用基础资料不再依赖运输枚举);车辆、证照在核心 ../vehicle/vehicle.entities
import { z } from 'zod';
import { dateField, opt, optId, registerEntity, str } from '../masterdata/entities';
import { VEHICLE_TYPE_VALUES, VEHICLE_TYPES } from '../vehicle/vehicle.options';
import { CHARGE_UNIT_VALUES, CHARGE_UNITS } from './logistics.options';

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
