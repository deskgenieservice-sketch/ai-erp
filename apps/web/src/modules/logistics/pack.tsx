// 运输行业包(前端):路由 + 「业务 → 行业」里的运输板块(含录入的车辆 / 证照 / 运价)+ 单据口语同义词。
// 服务端清单见 apps/server/src/modules/logistics/pack.ts;两边 key / sort 一致。
import { CarOutlined } from '@ant-design/icons';
import { lazy } from 'react';
import { board, doc, mdSet, page } from '../navKit';
import type { FrontPack } from '../packs';
import { registerRefKinds } from '../../utils/refKinds';
import { vehicleLabel } from './vehicleLabel';

// 车辆:显示车牌 + 名称,下拉再带核定载重
registerRefKinds({
  vehicle: {
    label: (x, name) => vehicleLabel(x as never, name),
    optionLabel: (x, _l, name) => `${vehicleLabel(x as never, name)}${x.capacity ? ` · ${Number(x.capacity)}t` : ''}`,
  },
});

const FleetPage = lazy(() => import('./FleetPage'));
const TripProfitPage = lazy(() => import('./TripProfitPage'));

const pack: FrontPack = {
  key: 'logistics',
  sort: 70,
  frontModule: {
    code: 'logistics',
    routes: [
      { path: '/logistics/fleet', element: <FleetPage />, titleKey: 'nav.fleet', perm: 'logistics:report:view' },
      { path: '/logistics/profit', element: <TripProfitPage />, titleKey: 'nav.tripProfit', perm: 'logistics:report:view' },
    ],
  },
  boards: [
    // 运输:运单 → 派车 → 回单签收;出车费用、维修保养;车队看板与单车单趟利润;车辆 / 证照 / 运价在录入
    board('logistics', 'nav.logistics', <CarOutlined />, [
      doc('waybill', 'logistics:yd'),
      doc('trip', 'logistics:pc', undefined, ['派车', '安排车辆', '调度车辆']),
      doc('trip_pod', 'logistics:hd', undefined, ['回单', '签收']),
      doc('trip_expense', 'logistics:fy', undefined, ['油费', '过路费', '出车费用', '加油']),
      doc('vehicle_service', 'logistics:by', undefined, ['保养', '维修车辆', '修车']),
      page('/logistics/fleet', 'nav.fleet', 'logistics:report:view'),
      page('/logistics/profit', 'nav.tripProfit', 'logistics:report:view'),
    ], 'logistics', [
      mdSet('vehicle', 'nav.mdVehicle', 'logistics:master:manage'),
      mdSet('vehicle-license', 'nav.mdLicense', 'logistics:master:manage'),
      mdSet('freight-rate', 'nav.mdFreightRate', 'logistics:master:manage'),
    ]),
  ],
};
export default pack;
