// 酒店的基础资料:客房房型(由酒店模块自己注册,通用基础资料不再内置)
import { z } from 'zod';
import { codeField, optId, str, registerEntity } from '../masterdata/entities';

registerEntity({
  // 酒店:客房房型(属于类型为「酒店」的门店;房费收入项目 = 日结单记这类房费的服务项目)
  key: 'room-type', model: 'roomType', idField: 'id', nameZh: '客房房型', nameEn: 'Room Types', managePerm: 'hotel:master:manage', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  refType: 'roomType',
  lookup: (db) => db.roomType.findMany({ where: { isActive: true }, orderBy: [{ storeId: 'asc' }, { sort: 'asc' }, { code: 'asc' }], select: { id: true, storeId: true, code: true, nameZh: true, nameEn: true, roomCount: true } }),
  searchFields: ['code', 'nameZh', 'nameEn'], orderBy: { sort: 'asc' }, matchKey: ['storeId', 'code'],
  fields: [
    { key: 'storeId', type: 'ref', ref: 'store', labelZh: '酒店', labelEn: 'Hotel', required: true, immutable: true, list: true, width: 180 },
    { key: 'code', type: 'text', labelZh: '房型编码', labelEn: 'Code', required: true, immutable: true, list: true, width: 100 },
    { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
    { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true },
    { key: 'roomCount', type: 'number', labelZh: '房间数', labelEn: 'Rooms', required: true, list: true, width: 90 },
    { key: 'itemId', type: 'ref', ref: 'item', labelZh: '房费收入项目(服务项目)', labelEn: 'Room Revenue Item', list: true, width: 200 },
    { key: 'rackRate', type: 'number', labelZh: '门市价', labelEn: 'Rack Rate', list: true, width: 110 },
    { key: 'sort', type: 'number', labelZh: '排序', labelEn: 'Sort', width: 70 },
  ],
  schema: z.object({
    storeId: optId, code: codeField, nameZh: str(80).min(1), nameEn: str(160).min(1), roomCount: z.coerce.number().int().min(0).max(100000).optional(),
    itemId: optId, rackRate: z.coerce.number().min(0).max(1e9).nullish(), sort: z.coerce.number().int().min(0).max(9999).optional(),
  }),
});
