// 零售行业包(前端):路由(商品毛利)+ 「业务 → 行业」里的零售板块(含门店商品上下限)+ 单据口语同义词。
// 服务端清单见 apps/server/src/modules/retail/pack.ts;两边 key / sort 一致。
// 零售建在门店运营底座行业包(store)之上,日结 / 会员仍在门店板块。
import { TagsOutlined } from '@ant-design/icons';
import { lazy } from 'react';
import { board, doc, mdSet, page } from '../navKit';
import type { FrontPack } from '../packs';

const ItemMarginPage = lazy(() => import('./ItemMarginPage'));

const pack: FrontPack = {
  key: 'retail',
  sort: 40,
  frontModule: {
    code: 'retail',
    routes: [{ path: '/retail/margin', element: <ItemMarginPage />, titleKey: 'nav.itemMargin', perm: 'retail:report:view' }],
    docRoutes: Object.fromEntries(['price_change', 'promotion', 'store_requisition'].map((c) => [c, (id: string) => `/biz/${c}/${id}`])),
  },
  boards: [
    // 零售(零售 / 餐饮):价格与促销、门店要货、商品毛利
    board('retail', 'nav.retail', <TagsOutlined />, [
      doc('price_change', 'retail:tj', undefined, ['调价', '改价']),
      doc('promotion', 'retail:cx', undefined, ['促销', '打折', '优惠活动']),
      doc('store_requisition', 'retail:yh', undefined, ['要货', '补货', '门店缺货']),
      { ...doc('stock_transfer', 'trade:tr'), key: 'retail-transfer' },
      page('/retail/margin', 'nav.itemMargin', 'retail:report:view'),
    ], 'retail', [mdSet('store-stock-level', 'nav.mdStockLevel', 'retail:settings')]),
  ],
};
export default pack;
