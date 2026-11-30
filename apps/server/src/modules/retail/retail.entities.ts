// 零售的基础资料:门店商品库存上下限(由零售模块自己注册,通用基础资料不再内置)
import { z } from 'zod';
import { BizException } from '../../common/http';
import { optId, registerEntity } from '../masterdata/entities';

registerEntity({
  // 零售:门店商品库存上下限(门店要货单按「低于下限补到上限」生成建议量)
  key: 'store-stock-level', model: 'storeStockLevel', idField: 'id', nameZh: '门店商品上下限', nameEn: 'Store Stock Levels', managePerm: 'retail:settings', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  validate: (data) => {
    if (data.minQty !== undefined && data.maxQty !== undefined && Number(data.minQty) > Number(data.maxQty)) throw new BizException('masterdata.minMax');
  },
  searchFields: [], orderBy: { storeId: 'asc' }, matchKey: ['storeId', 'itemId'],
  fields: [
    { key: 'storeId', type: 'ref', ref: 'store', labelZh: '门店', labelEn: 'Store', required: true, immutable: true, list: true, width: 200 },
    { key: 'itemId', type: 'ref', ref: 'item', labelZh: '商品', labelEn: 'Item', required: true, immutable: true, list: true, width: 240 },
    { key: 'minQty', type: 'number', labelZh: '库存下限', labelEn: 'Minimum', required: true, list: true, width: 110 },
    { key: 'maxQty', type: 'number', labelZh: '库存上限(补货到)', labelEn: 'Maximum (refill to)', required: true, list: true, width: 140 },
  ],
  schema: z.object({
    storeId: optId, itemId: optId, minQty: z.coerce.number().min(0).max(1e9).optional(), maxQty: z.coerce.number().min(0).max(1e9).optional(),
  }),
});
