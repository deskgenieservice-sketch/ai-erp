// 门店运营底座行业包(前端):路由(门店日报)+ 「业务 → 行业」里的门店运营板块(含录入的门店 / 收款渠道)+ 单据口语同义词。
// 服务端清单见 apps/server/src/modules/store/pack.ts;两边 key / sort 一致。
// 零售 / 餐饮 / 酒店板块与路由暂留核心(它们建在本包之上,允许依赖)。
import { ShopOutlined } from '@ant-design/icons';
import { lazy, Suspense } from 'react';
import { board, doc, md, mdSet, page } from '../navKit';
import type { FieldRendererProps, FrontPack } from '../packs';
import { registerRefKinds } from '../../utils/refKinds';

// 会员下拉:编码 名称 · 手机 · 币种 余额
registerRefKinds({
  member: { optionLabel: (x, _l, name) => `${x.code ? `${x.code} ` : ''}${name(x)}${x.phone ? ` · ${x.phone}` : ''} · ${x.currency} ${Number(x.balance).toFixed(2)}` },
});

const StoreDailyPage = lazy(() => import('./StoreDailyPage'));
// 销售日结单「收款渠道」专用编辑器(按需加载:依赖接口层 / 国际化,清单本身要能被自检脚本在 node 里加载)
const SettlementPaymentsLazy = lazy(() => import('./SettlementPayments').then((m) => ({ default: m.SettlementPayments })));
const SettlementPaymentsField = (p: FieldRendererProps) => <Suspense fallback={null}><SettlementPaymentsLazy {...p} /></Suspense>;

const pack: FrontPack = {
  key: 'store',
  sort: 35,
  fieldRenderers: { 'daily_settlement.payments': SettlementPaymentsField },
  frontModule: {
    code: 'store',
    routes: [{ path: '/store/daily', element: <StoreDailyPage />, titleKey: 'nav.storeDaily', perm: 'store:report:view' }],
    docRoutes: Object.fromEntries(['daily_settlement', 'member_topup'].map((c) => [c, (id: string) => `/biz/${c}/${id}`])),
  },
  boards: [
    // 门店运营底座:零售 / 餐饮 / 酒店共用(日结、会员储值、门店日报;门店 / 收款渠道 / 会员档案)
    board('store', 'nav.store', <ShopOutlined />, [
      doc('daily_settlement', 'store:rj', undefined, ['营业款', '日结', '交款']),
      doc('member_topup', 'store:cz', undefined, ['充值', '储值']),
      page('/store/daily', 'nav.storeDaily', 'store:report:view'),
      // 会员档案是店员日常维护,留在业务里
      md('member', 'nav.mdMember'),
    ], 'store', [mdSet('store', 'nav.mdStore', 'store:settings'), mdSet('payment-channel', 'nav.mdChannel', 'store:settings')]),
  ],
};
export default pack;
