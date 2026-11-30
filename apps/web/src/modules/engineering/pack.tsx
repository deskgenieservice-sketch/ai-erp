// 工程行业包(前端):路由 + 「业务 → 行业」里的工程板块(含录入的劳务班组 / 机械设备)+ 单据口语同义词 + 单据详情附加面板 + 甘特图打印页。
// 服务端清单见 apps/server/src/modules/engineering/pack.ts;两边 key / sort 一致。
import { BuildOutlined } from '@ant-design/icons';
import { lazy, Suspense } from 'react';
import { board, doc, group, mdSet, only, page } from '../navKit';
import type { DocPanelProps, FrontPack } from '../packs';
import { registerRefKinds } from '../../utils/refKinds';

// 机械设备下拉:编码 名称 / 规格型号
registerRefKinds({
  equipment: { optionLabel: (x, _l, name) => `${x.code ? `${x.code} ` : ''}${name(x)}${x.model ? ` / ${x.model}` : ''}` },
});

const EngDashboard = lazy(() => import('./EngDashboard'));
const ProjectRelationsPage = lazy(() => import('./ProjectRelationsPage'));
const GanttPage = lazy(() => import('./GanttPage'));
const GanttPrintPage = lazy(() => import('./GanttPrintPage'));
const PlanExecutionPage = lazy(() => import('./PlanExecutionPage'));
const RetentionLedgerPage = lazy(() => import('./RetentionLedgerPage'));
const CostBudgetPage = lazy(() => import('./CostBudgetPage'));
const EquipmentLedgerPage = lazy(() => import('./EquipmentLedgerPage'));
// 附加面板按需加载(面板依赖接口层 / 国际化,清单本身要能被自检脚本在 node 里加载)
const PlanOverviewLazy = lazy(() => import('./DocPanels').then((m) => ({ default: m.PlanOverviewDocPanel })));
const IssueBatchesLazy = lazy(() => import('./DocPanels').then((m) => ({ default: m.IssueBatchesDocPanel })));
const PlanOverviewDocPanel = (p: DocPanelProps) => <Suspense fallback={null}><PlanOverviewLazy {...p} /></Suspense>;
const IssueBatchesDocPanel = (p: DocPanelProps) => <Suspense fallback={null}><IssueBatchesLazy {...p} /></Suspense>;

/** 工程单据(通用单据引擎驱动):单据类型 → 权限前缀,用于单据跳转 /biz/:docType/:id */
const ENG_DOCS = [
  { code: 'project_setup', perm: 'eng:ps' },
  { code: 'bid', perm: 'eng:bid' },
  { code: 'main_contract', perm: 'eng:mc' },
  { code: 'variation_order', perm: 'eng:vo' },
  { code: 'owner_measurement', perm: 'eng:om' },
  { code: 'sub_contract', perm: 'eng:sub' },
  { code: 'sub_variation', perm: 'eng:svo' },
  { code: 'sub_settlement', perm: 'eng:ss' },
  { code: 'material_plan', perm: 'eng:mp' },
  { code: 'material_issue', perm: 'eng:mi' },
  { code: 'material_return', perm: 'eng:mr' },
  { code: 'schedule_plan', perm: 'eng:sp' },
  { code: 'progress_report', perm: 'eng:pr' },
  { code: 'business_plan', perm: 'eng:bp' },
  { code: 'construction_log', perm: 'eng:cl' },
  { code: 'quality_inspection', perm: 'eng:qi' },
  { code: 'safety_inspection', perm: 'eng:si' },
  { code: 'final_settlement', perm: 'eng:fs' },
  { code: 'sub_final_settlement', perm: 'eng:sfs' },
  { code: 'retention_release', perm: 'eng:rr' },
  { code: 'sub_retention_release', perm: 'eng:srr' },
  { code: 'cost_budget', perm: 'eng:cb' },
  { code: 'labor_timesheet', perm: 'eng:lg' },
  { code: 'equipment_usage', perm: 'eng:tb' },
];

const pack: FrontPack = {
  key: 'engineering',
  sort: 10,
  frontModule: {
    code: 'engineering',
    routes: [
      { path: '/eng/dashboard', element: <EngDashboard />, titleKey: 'menu.engDashboard', perm: 'eng:dashboard:view' },
      { path: '/eng/relations', element: <ProjectRelationsPage />, titleKey: 'menu.projectRelations' },
      { path: '/eng/gantt', element: <GanttPage />, titleKey: 'menu.gantt', perm: 'eng:sp:view' },
      { path: '/eng/plan-execution', element: <PlanExecutionPage />, titleKey: 'nav.planExecution', perm: 'eng:bp:view' },
      { path: '/eng/retention', element: <RetentionLedgerPage />, titleKey: 'nav.retentionLedger', perm: 'eng:rr:view' },
      { path: '/eng/cost-budget', element: <CostBudgetPage />, titleKey: 'nav.costBudget', perm: 'eng:cb:view' },
      { path: '/eng/equipment', element: <EquipmentLedgerPage />, titleKey: 'nav.equipmentLedger', perm: 'eng:tb:view' },
    ],
    docRoutes: Object.fromEntries(ENG_DOCS.map((d) => [d.code, (id: string) => `/biz/${d.code}/${id}`])),
  },
  // 单据详情页附加面板:材料需用计划的物资全貌、工程领料单的批次来源(入库单的批次去向是核心单据的,在核心)
  docPanels: { material_plan: [PlanOverviewDocPanel], material_issue: [IssueBatchesDocPanel] },
  // 甘特图打印页:不套主框架
  bareRoutes: [{ path: '/print/gantt/:id', element: <GanttPrintPage /> }],
  boards: [
    // 工程项目按业务子类分组,方便查找
    board('eng', 'menu.engineering', <BuildOutlined />, [
      group('eng-contract', 'nav.engContract', [
        only('eng_project', doc('bid', 'eng:bid')),
        doc('project_setup', 'eng:ps', undefined, ['立项', '新项目']),
        doc('main_contract', 'eng:mc'),
        doc('variation_order', 'eng:vo', undefined, ['设计变更', '工程签证']),
        doc('owner_measurement', 'eng:om', undefined, ['工程量', '业主计量', '进度款申请']),
        only('eng_closeout', doc('final_settlement', 'eng:fs')),
        only('eng_closeout', doc('retention_release', 'eng:rr', undefined, ['收质保金', '收回质保金'])),
        page('/eng/retention', 'nav.retentionLedger', 'eng:rr:view', { keywords: ['质保金', 'retention'], module: 'eng_closeout' }),
      ]),
      group('eng-sub', 'nav.engSub', [
        doc('sub_contract', 'eng:sub'),
        doc('sub_variation', 'eng:svo'),
        doc('sub_settlement', 'eng:ss', undefined, ['分包结算', '分包进度款', '对下计量']),
        only('eng_closeout', doc('sub_final_settlement', 'eng:sfs')),
        only('eng_closeout', doc('sub_retention_release', 'eng:srr', undefined, ['退质保金', '退还质保金'])),
      ]),
      group('eng-plan', 'nav.engPlan', [
        doc('business_plan', 'eng:bp'),
        page('/eng/plan-execution', 'nav.planExecution', 'eng:bp:view'),
        only('eng_closeout', doc('cost_budget', 'eng:cb')),
      ]),
      group('eng-schedule', 'nav.engSchedule', [
        doc('schedule_plan', 'eng:sp'),
        doc('progress_report', 'eng:pr'),
        page('/eng/gantt', 'menu.gantt', 'eng:sp:view', { keywords: ['甘特', '进度计划', 'gantt'] }),
        only('eng_site', doc('construction_log', 'eng:cl', undefined, ['写日志', '施工记录'])),
      ]),
      group('eng-material', 'nav.engMaterial', [
        doc('material_plan', 'eng:mp'),
        // 材料入库单 = 入库单(与供应链共用,填所属项目与需用计划)
        { ...doc('goods_receipt', 'trade:gr', 'nav.materialReceipt'), key: 'eng-goods-receipt' },
        doc('material_issue', 'eng:mi', undefined, ['领料', '领材料', '领钢筋', '领水泥']),
        doc('material_return', 'eng:mr', undefined, ['退料']),
        { ...page('/trade/stock', 'menu.stock', 'trade:stock:view', { keywords: ['库存', '仓库', 'stock'] }), key: 'eng-stock' },
      ]),
      only('eng_resources', group('eng-resource', 'nav.engResource', [
        doc('labor_timesheet', 'eng:lg', undefined, ['班组结算', '工人工资', '劳务结算', '点工']),
        doc('equipment_usage', 'eng:tb', undefined, ['设备台班', '机械使用']),
        page('/eng/equipment', 'nav.equipmentLedger', 'eng:tb:view'),
      ], [mdSet('labor-team', 'nav.mdLaborTeam', 'eng:settings'), mdSet('equipment', 'nav.mdEquipment', 'eng:settings')])),
      only('eng_site', group('eng-qs', 'nav.engQs', [
        doc('quality_inspection', 'eng:qi'),
        doc('safety_inspection', 'eng:si'),
      ])),
      group('eng-analysis', 'nav.engAnalysis', [
        page('/eng/dashboard', 'menu.engDashboard', 'eng:dashboard:view', { keywords: ['看板', 'dashboard'] }),
        page('/eng/relations', 'menu.projectRelations', 'eng:dashboard:view'),
        page('/eng/cost-budget', 'nav.costBudget', 'eng:cb:view', { module: 'eng_closeout' }),
      ]),
    ], 'eng_project'),
  ],
};
export default pack;
