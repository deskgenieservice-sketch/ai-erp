// 酒店行业包(前端):路由(酒店经营指标)+ 「业务 → 行业」里的酒店板块(含客房房型)+ 单据口语同义词。
// 服务端清单见 apps/server/src/modules/hotel/pack.ts;两边 key / sort 一致。
// 酒店建在门店运营底座行业包(store)之上;员工宿舍各行业通用,在核心(modules/dorm)。
import { BankOutlined } from '@ant-design/icons';
import { lazy } from 'react';
import { board, doc, mdSet, page } from '../navKit';
import type { FrontPack } from '../packs';
import { registerRefKinds } from '../../utils/refKinds';

// 客房房型下拉:所属酒店 · 编码 名称
registerRefKinds({
  roomType: { optionLabel: (x, lookups, name) => `${name(lookups.store?.find((s) => s.id === x.storeId))} · ${x.code ? `${x.code} ` : ''}${name(x)}` },
});

const HotelKpiPage = lazy(() => import('./HotelKpiPage'));

const pack: FrontPack = {
  key: 'hotel',
  sort: 60,
  frontModule: {
    code: 'hotel',
    routes: [{ path: '/hotel/kpi', element: <HotelKpiPage />, titleKey: 'nav.hotelKpi', perm: 'hotel:report:view' }],
  },
  boards: [
    // 酒店:夜审日报(收入与收款走门店运营的销售日结单)、经营指标、客房房型
    board('hotel', 'nav.hotel', <BankOutlined />, [
      doc('night_audit', 'hotel:ys', undefined, ['夜审']),
      // 与门店板块里的销售日结同一单据,口语同义词一并带上
      { ...doc('daily_settlement', 'store:rj', undefined, ['营业款', '日结', '交款']), key: 'hotel-settlement' },
      page('/hotel/kpi', 'nav.hotelKpi', 'hotel:report:view'),
    ], 'hotel', [mdSet('room-type', 'nav.mdRoomType', 'hotel:master:manage')]),
  ],
};
export default pack;
