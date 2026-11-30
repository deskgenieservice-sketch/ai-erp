// 餐饮行业包(前端):路由(餐饮成本)+ 「业务 → 行业」里的餐饮板块(含团餐餐标)+ 单据口语同义词。
// 服务端清单见 apps/server/src/modules/catering/pack.ts;两边 key / sort 一致。
// 餐饮建在门店运营底座行业包(store)与核心物料清单之上;配送用零售板块的门店要货与调拨。
import { CoffeeOutlined } from '@ant-design/icons';
import { lazy } from 'react';
import { board, doc, mdSet, page } from '../navKit';
import type { FrontPack } from '../packs';

const FoodCostPage = lazy(() => import('./FoodCostPage'));

const pack: FrontPack = {
  key: 'catering',
  sort: 50,
  frontModule: {
    code: 'catering',
    routes: [{ path: '/catering/cost', element: <FoodCostPage />, titleKey: 'nav.foodCost', perm: 'catering:report:view' }],
  },
  boards: [
    // 餐饮(餐饮 / 酒店):菜品配方(BOM)、中央厨房加工、厨房领用、团餐结算、成本分析;配送用零售板块的门店要货与调拨
    board('catering', 'nav.catering', <CoffeeOutlined />, [
      { ...doc('bom', 'mfg:bom', 'nav.recipe'), key: 'catering-bom' },
      doc('kitchen_production', 'catering:jg', undefined, ['中央厨房', '半成品']),
      doc('kitchen_issue', 'catering:ly'),
      doc('group_meal', 'catering:tc'),
      page('/catering/cost', 'nav.foodCost', 'catering:report:view'),
    ], 'catering', [mdSet('meal-rate', 'nav.mdMealRate', 'catering:master:manage')]),
  ],
};
export default pack;
