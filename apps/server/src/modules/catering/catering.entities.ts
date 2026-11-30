// 餐饮的基础资料:团餐餐标(由餐饮模块自己注册,通用基础资料不再内置)
import { z } from 'zod';
import { dateField, opt, optId, registerEntity } from '../masterdata/entities';
import { MEAL_TYPES } from './catering.defs';

registerEntity({
  // 餐饮:团餐餐标(客户 + 餐别 → 每份单价;食堂为空 = 不限食堂)
  key: 'meal-rate', model: 'mealRate', idField: 'id', nameZh: '团餐餐标', nameEn: 'Group Meal Rates', managePerm: 'catering:master:manage', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  searchFields: ['remark'], orderBy: { startDate: 'desc' }, matchKey: ['customerId', 'storeId', 'mealType', 'startDate'],
  fields: [
    { key: 'customerId', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, labelZh: '客户(用餐单位)', labelEn: 'Customer', required: true, list: true, width: 220 },
    { key: 'storeId', type: 'ref', ref: 'store', labelZh: '食堂(空 = 不限)', labelEn: 'Canteen (blank = any)', list: true, width: 180 },
    { key: 'mealType', type: 'select', labelZh: '餐别', labelEn: 'Meal', required: true, list: true, width: 90, options: MEAL_TYPES },
    { key: 'price', type: 'number', labelZh: '每份单价', labelEn: 'Price per Serving', required: true, list: true, width: 110 },
    { key: 'currency', type: 'ref', ref: 'currency', labelZh: '币种', labelEn: 'Currency', required: true, list: true, width: 80 },
    { key: 'startDate', type: 'date', labelZh: '生效日', labelEn: 'From', required: true, list: true, width: 110 },
    { key: 'endDate', type: 'date', labelZh: '截止日(空 = 长期)', labelEn: 'To (blank = open)', list: true, width: 120 },
    { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
  ],
  schema: z.object({
    customerId: optId, storeId: optId, mealType: z.enum(['breakfast', 'lunch', 'dinner', 'supper', 'other']).optional(),
    price: z.coerce.number().positive().max(1e9).optional(), currency: z.string().trim().toUpperCase().length(3).optional(),
    startDate: dateField.optional(), endDate: dateField.nullish().transform((v) => v ?? null), remark: opt(500),
  }),
});
