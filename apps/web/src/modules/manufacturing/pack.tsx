// 制造行业包(前端):路由(缺料分析)+ 「业务 → 行业」里的制造板块 + 单据口语同义词。
// 服务端清单见 apps/server/src/modules/manufacturing/pack.ts;两边 key / sort 一致。
// 物料清单 BOM 属核心(供应链板块有入口);这里的制造板块保留原入口。
import { ToolOutlined } from '@ant-design/icons';
import { lazy } from 'react';
import { board, doc, only, page } from '../navKit';
import type { FrontPack } from '../packs';

const MrpPage = lazy(() => import('./MrpPage'));

const pack: FrontPack = {
  key: 'manufacturing',
  sort: 30,
  frontModule: {
    code: 'manufacturing',
    routes: [{ path: '/mfg/mrp', element: <MrpPage />, titleKey: 'nav.mrp', perm: 'mfg:mo:view' }],
    // BOM 的单据跳转在核心(trade 模块)
    docRoutes: Object.fromEntries(['production_order', 'production_issue', 'production_return', 'production_receipt', 'work_report', 'cost_allocation'].map((c) => [c, (id: string) => `/biz/${c}/${id}`])),
  },
  boards: [
    // 制造:BOM → 生产工单 → 领料 → 完工入库;缺料分析生成采购申请
    board('mfg', 'nav.mfg', <ToolOutlined />, [
      doc('bom', 'mfg:bom'),
      doc('production_order', 'mfg:mo', undefined, ['生产任务', '排产']),
      doc('production_issue', 'mfg:ll'),
      doc('production_return', 'mfg:tl'),
      doc('production_receipt', 'mfg:wg', undefined, ['完工入库', '生产完']),
      only('mfg_cost', doc('work_report', 'mfg:bg', undefined, ['报工', '工时'])),
      only('mfg_cost', doc('cost_allocation', 'mfg:ft')),
      page('/mfg/mrp', 'nav.mrp', 'mfg:mo:view', { keywords: ['MRP', '缺料', '缺哪些', '物料需求'] }),
    ], 'mfg'),
  ],
};
export default pack;
