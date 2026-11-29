// ============================================================
// 前端模块注册表(与后端 Registry 对应)
// 新增业务模块:在 modules/ 下建目录,导出一个 FrontModule,加到 MODULES 数组即可;
// 路由、页签标题、单据跳转会自动接上;菜单入口统一在 modules/nav.tsx 里按空间 / 板块挂。
// ============================================================
import { lazy, ReactNode } from 'react';
import { leafItems, NAV } from './nav';

const WorkbenchPage = lazy(() => import('./workbench/WorkbenchPage'));
const FlowListPage = lazy(() => import('./flow/FlowListPage'));
const LaunchPage = lazy(() => import('./flow/LaunchPage'));
const ExpenseListPage = lazy(() => import('./expense/ExpenseListPage'));
const ExpenseFormPage = lazy(() => import('./expense/ExpenseFormPage'));
const ThemeSettingsPage = lazy(() => import('./admin/ThemeSettingsPage'));
const AiSettingsPage = lazy(() => import('./admin/AiSettingsPage'));
const PlannedPage = lazy(() => import('../pages/PlannedPage'));
const SearchPage = lazy(() => import('../pages/SearchPage'));
const MessagesPage = lazy(() => import('../pages/MessagesPage'));
const ChangePasswordPage = lazy(() => import('../pages/ChangePasswordPage'));
const ProfilePage = lazy(() => import('../pages/ProfilePage'));
const PersonalSettingsPage = lazy(() => import('../pages/PersonalSettingsPage'));
const DraftRedirectPage = lazy(() => import('../pages/DraftRedirectPage'));
const OrgPage = lazy(() => import('./admin/OrgPage'));
const UserPage = lazy(() => import('./admin/UserPage'));
const RolePage = lazy(() => import('./admin/RolePage'));
const PermRecommendPage = lazy(() => import('./admin/PermRecommendPage'));
const SetupPage = lazy(() => import('./setup/SetupPage'));
const AuditPage = lazy(() => import('./admin/AuditPage'));
const MaintenancePage = lazy(() => import('./admin/MaintenancePage'));
const MasterDataPage = lazy(() => import('./masterdata/MasterDataPage'));
const KbPage = lazy(() => import('./kb/KbPage'));
const AskDataPage = lazy(() => import('./ask/AskDataPage'));
const DataQueryPage = lazy(() => import('./ask/DataQueryPage'));
const HelpPage = lazy(() => import('./kb/HelpPage'));
const ExpenseDashboard = lazy(() => import('./analytics/ExpenseDashboard'));
const BizListPage = lazy(() => import('./biz/BizListPage'));
const BizFormPage = lazy(() => import('./biz/BizFormPage'));
const StockPage = lazy(() => import('./trade/StockPage'));
const ShipmentsPage = lazy(() => import('./trade/ShipmentsPage'));
const WorkflowConfigPage = lazy(() => import('./admin/WorkflowConfigPage'));
const EngDashboard = lazy(() => import('./engineering/EngDashboard'));
const ProjectRelationsPage = lazy(() => import('./engineering/ProjectRelationsPage'));
const GanttPage = lazy(() => import('./engineering/GanttPage'));
const PlanExecutionPage = lazy(() => import('./engineering/PlanExecutionPage'));
const RetentionLedgerPage = lazy(() => import('./engineering/RetentionLedgerPage'));
const CostBudgetPage = lazy(() => import('./engineering/CostBudgetPage'));
const EquipmentLedgerPage = lazy(() => import('./engineering/EquipmentLedgerPage'));
const MrpPage = lazy(() => import('./manufacturing/MrpPage'));
const StoreDailyPage = lazy(() => import('./store/StoreDailyPage'));
const ItemMarginPage = lazy(() => import('./retail/ItemMarginPage'));
const FleetPage = lazy(() => import('./logistics/FleetPage'));
const FoodCostPage = lazy(() => import('./catering/FoodCostPage'));
const HotelKpiPage = lazy(() => import('./hotel/HotelKpiPage'));
const DormPage = lazy(() => import('./hotel/DormPage'));
const TripProfitPage = lazy(() => import('./logistics/TripProfitPage'));
const VoucherPage = lazy(() => import('./finance/VoucherPage'));
const TrialBalancePage = lazy(() => import('./finance/TrialBalancePage'));
const FxRevaluationPage = lazy(() => import('./finance/FxRevaluationPage'));
const OpeningBalancePage = lazy(() => import('./finance/OpeningBalancePage'));
const LedgerPage = lazy(() => import('./finance/LedgerPage'));
const PeriodClosePage = lazy(() => import('./finance/PeriodClosePage'));
const StatementsPage = lazy(() => import('./finance/StatementsPage'));
const FinanceSettingsPage = lazy(() => import('./finance/FinanceSettingsPage'));
const FinanceAlertsPage = lazy(() => import('./finance/FinanceAlertsPage'));
const CountryParamsPage = lazy(() => import('./finance/CountryParamsPage'));
const TaxCalendarPage = lazy(() => import('./finance/TaxCalendarPage'));
const EInvoiceListPage = lazy(() => import('./finance/EInvoiceListPage'));
const CapitalAllowancePage = lazy(() => import('./finance/CapitalAllowancePage'));
const TaxComputationPage = lazy(() => import('./finance/TaxComputationPage'));
const CashForecastPage = lazy(() => import('./finance/CashForecastPage'));
const BudgetExecutionPage = lazy(() => import('./finance/BudgetExecutionPage'));
const CashierPage = lazy(() => import('./finance/CashierPage'));
const ArApPage = lazy(() => import('./finance/ArApPage'));
const AssetRegisterPage = lazy(() => import('./finance/AssetRegisterPage'));
const TaxPage = lazy(() => import('./finance/TaxPage'));
const PayrollProfilesPage = lazy(() => import('./payroll/PayrollProfilesPage'));
const PayrollSettingsPage = lazy(() => import('./payroll/PayrollSettingsPage'));
const MyPayslipsPage = lazy(() => import('./payroll/MyPayslipsPage'));
const CodeRulesPage = lazy(() => import('./admin/CodeRulesPage'));
const PrintTemplatesPage = lazy(() => import('./admin/PrintTemplatesPage'));
const CustomFieldsPage = lazy(() => import('./admin/CustomFieldsPage'));
const IntegrationPage = lazy(() => import('./admin/IntegrationPage'));
const PositionPage = lazy(() => import('./admin/PositionPage'));
const DirectoryPage = lazy(() => import('./office/DirectoryPage'));
const ContractLedgerPage = lazy(() => import('./contracts/ContractLedgerPage'));
const ContractTemplatesPage = lazy(() => import('./contracts/ContractTemplatesPage'));
const MyContractsPage = lazy(() => import('./contracts/MyContractsPage'));
const DataCenterPage = lazy(() => import('./datacenter/DataCenterPage'));
const ImPage = lazy(() => import('./im/ImPage'));
const SealPage = lazy(() => import('./office/SealPage'));
const EmployeeDocumentPage = lazy(() => import('./hr/EmployeeDocumentPage'));

export interface RouteDef {
  path: string;
  element: ReactNode;
  /** 页签默认标题(i18n key);详情页可在页面内用 useTabTitle 覆盖 */
  titleKey: string;
  perm?: string;
}

export interface FrontModule {
  code: string;
  routes?: RouteDef[];
  /** 单据类型 → 详情页路由(待办/我的申请点击跳转用) */
  docRoutes?: Record<string, (id: string) => string>;
}

const workbench: FrontModule = {
  code: 'workbench',
  // 全部应用(常用应用 + 分类应用 + 我的单据):顶栏 ⊞ 进入;系统首页已改为流程中心(nav.tsx HOME_PATH)
  routes: [{ path: '/apps', element: <WorkbenchPage />, titleKey: 'nav.allApps' }],
};

const flow: FrontModule = {
  code: 'flow',
  routes: [
    { path: '/flow/all', element: <FlowListPage mode="all" />, titleKey: 'workbench.flowStats' },
    { path: '/flow/todo', element: <FlowListPage mode="todo" />, titleKey: 'menu.todo' },
    { path: '/flow/done', element: <FlowListPage mode="done" />, titleKey: 'menu.done' },
    { path: '/flow/mine', element: <FlowListPage mode="mine" />, titleKey: 'menu.mine' },
    { path: '/flow/cc', element: <FlowListPage mode="cc" />, titleKey: 'menu.cc' },
    { path: '/flow/drafts', element: <FlowListPage mode="drafts" />, titleKey: 'p2.tabDrafts' },
    { path: '/flow/delegation', element: <FlowListPage mode="delegation" />, titleKey: 'org2.delTab' },
    { path: '/flow/launch', element: <LaunchPage />, titleKey: 'menu.launch' },
    { path: '/messages', element: <MessagesPage />, titleKey: 'menu.messages' },
  ],
};

const common: FrontModule = {
  code: 'common',
  routes: [
    { path: '/search', element: <SearchPage />, titleKey: 'menu.search' },
    { path: '/account/password', element: <ChangePasswordPage />, titleKey: 'menu.changePassword' },
    { path: '/profile', element: <ProfilePage />, titleKey: 'p2.mySignature' },
    { path: '/me/settings', element: <PersonalSettingsPage />, titleKey: 'me.title' },
    { path: '/drafts/:id', element: <DraftRedirectPage />, titleKey: 'p2.tabDrafts' },
  ],
};

const expense: FrontModule = {
  code: 'expense',
  routes: [
    { path: '/expense/claims', element: <ExpenseListPage />, titleKey: 'menu.expenseClaim', perm: 'expense:claim:view' },
    { path: '/expense/claims/new', element: <ExpenseFormPage />, titleKey: 'expense.title', perm: 'expense:claim:create' },
    { path: '/expense/claims/:id', element: <ExpenseFormPage />, titleKey: 'expense.title' },
    { path: '/finance/vouchers', element: <VoucherPage />, titleKey: 'menu.vouchers', perm: 'finance:voucher:view' },
    { path: '/finance/trial-balance', element: <TrialBalancePage />, titleKey: 'menu.trialBalance', perm: 'finance:voucher:view' },
    { path: '/finance/fx-revaluation', element: <FxRevaluationPage />, titleKey: 'menu.fxRevaluation', perm: 'finance:voucher:view' },
    { path: '/finance/opening', element: <OpeningBalancePage />, titleKey: 'menu.openingBalance', perm: 'finance:voucher:view' },
    { path: '/finance/ledger', element: <LedgerPage />, titleKey: 'menu.ledger', perm: 'finance:voucher:view' },
    { path: '/finance/close', element: <PeriodClosePage />, titleKey: 'menu.periodClose', perm: 'finance:voucher:view' },
    { path: '/finance/statements', element: <StatementsPage />, titleKey: 'menu.statements', perm: 'finance:voucher:view' },
    { path: '/finance/assets', element: <AssetRegisterPage />, titleKey: 'menu.assets', perm: 'finance:asset:view' },
    { path: '/finance/tax', element: <TaxPage />, titleKey: 'menu.tax', perm: 'finance:voucher:view' },
    { path: '/finance/arap', element: <ArApPage />, titleKey: 'menu.arap', perm: 'finance:voucher:view' },
    { path: '/payroll/profiles', element: <PayrollProfilesPage />, titleKey: 'payroll.menuProfiles', perm: 'payroll:settings' },
    { path: '/payroll/settings', element: <PayrollSettingsPage />, titleKey: 'payroll.menuSettings', perm: 'payroll:settings' },
    { path: '/payroll/my', element: <MyPayslipsPage />, titleKey: 'payroll.menuMy' },
    { path: '/finance/cashier', element: <CashierPage />, titleKey: 'menu.cashier', perm: 'finance:cashier' },
    { path: '/finance/alerts', element: <FinanceAlertsPage />, titleKey: 'falert.menu', perm: 'finance:voucher:view' },
    { path: '/finance/tax-calendar', element: <TaxCalendarPage />, titleKey: 'ngpack.menuCalendar', perm: 'finance:voucher:view' },
    { path: '/finance/einvoice', element: <EInvoiceListPage />, titleKey: 'ngpack.menuEinv', perm: 'finance:voucher:view' },
    { path: '/finance/capital-allowance', element: <CapitalAllowancePage />, titleKey: 'ngpack.menuCa', perm: 'finance:voucher:view' },
    { path: '/finance/tax-computation', element: <TaxComputationPage />, titleKey: 'ngpack.menuComp', perm: 'finance:voucher:view' },
    { path: '/finance/country-params', element: <CountryParamsPage />, titleKey: 'ngpack.menuParams', perm: 'finance:voucher:view' },
    { path: '/finance/cash-forecast', element: <CashForecastPage />, titleKey: 'fplan.menuForecast', perm: 'finance:fundplan:view' },
    { path: '/finance/budget-execution', element: <BudgetExecutionPage />, titleKey: 'fplan.menuBudget', perm: 'finance:budget:view' },
    { path: '/finance/settings', element: <FinanceSettingsPage />, titleKey: 'menu.financeSettings', perm: 'finance:settings' },
  ],
  docRoutes: Object.fromEntries([['expense_claim', (id: string) => `/expense/claims/${id}`], ...['travel_claim', 'loan_bill', 'payment_request', 'deposit_payment', 'payroll', 'sales_invoice', 'purchase_invoice'].map((c) => [c, (id: string) => `/biz/${c}/${id}`])]),
};

/** 规划中的业务域:先占位,让菜单呈现完整蓝图 */
/** 贸易业务(通用单据引擎驱动):单据页面统一走 /biz/:docType */
const TRADE_DOCS = [
  { code: 'quotation', perm: 'trade:qt' },
  { code: 'sales_contract', perm: 'trade:sc' },
  { code: 'purchase_requisition', perm: 'trade:pq' },
  { code: 'purchase_inquiry', perm: 'trade:rq' },
  { code: 'purchase_order', perm: 'trade:po' },
  { code: 'goods_receipt', perm: 'trade:gr' },
  { code: 'delivery_note', perm: 'trade:dn' },
  { code: 'sales_return', perm: 'trade:sr' },
  { code: 'purchase_return', perm: 'trade:pt' },
  { code: 'stock_count', perm: 'trade:pd' },
  { code: 'stock_transfer', perm: 'trade:tr' },
  { code: 'landed_cost', perm: 'trade:lc' },
  { code: 'commission_settlement', perm: 'trade:yj' },
  { code: 'export_refund', perm: 'trade:ts' },
  { code: 'receipt', perm: 'trade:receipt' },
  { code: 'payment', perm: 'trade:payment' },
];

const trade: FrontModule = {
  code: 'trade',
  routes: [
    { path: '/biz/:docType', element: <BizListPage />, titleKey: 'menu.trade' },
    { path: '/biz/:docType/new', element: <BizFormPage />, titleKey: 'menu.trade' },
    { path: '/biz/:docType/:id', element: <BizFormPage />, titleKey: 'menu.trade' },
    { path: '/trade/stock', element: <StockPage />, titleKey: 'menu.stock', perm: 'trade:stock:view' },
    // 采购订单 / 发货单任一可看即可进;列表本身按单据逐个过滤
    { path: '/trade/shipments', element: <ShipmentsPage />, titleKey: 'nav.shipments' },
  ],
  docRoutes: Object.fromEntries(TRADE_DOCS.map((d) => [d.code, (id: string) => `/biz/${d.code}/${id}`])),
};

/** 工程项目(通用单据引擎驱动) */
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

// 市场运营(各行业共用):商机、市场活动、客服工单
const market: FrontModule = {
  code: 'market',
  docRoutes: Object.fromEntries(['opportunity', 'marketing_activity', 'service_ticket'].map((c) => [c, (id: string) => `/biz/${c}/${id}`])),
};

const engineering: FrontModule = {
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
};

// 制造:BOM、生产工单、生产领料、完工入库(通用单据引擎)+ 缺料分析
const manufacturing: FrontModule = {
  code: 'manufacturing',
  routes: [{ path: '/mfg/mrp', element: <MrpPage />, titleKey: 'nav.mrp', perm: 'mfg:mo:view' }],
  docRoutes: Object.fromEntries(['bom', 'production_order', 'production_issue', 'production_return', 'production_receipt', 'work_report', 'cost_allocation'].map((c) => [c, (id: string) => `/biz/${c}/${id}`])),
};

// 门店运营底座:销售日结、会员储值 + 门店日报
const store: FrontModule = {
  code: 'store',
  routes: [
    { path: '/store/daily', element: <StoreDailyPage />, titleKey: 'nav.storeDaily', perm: 'store:report:view' },
    { path: '/retail/margin', element: <ItemMarginPage />, titleKey: 'nav.itemMargin', perm: 'retail:report:view' },
    { path: '/hotel/kpi', element: <HotelKpiPage />, titleKey: 'nav.hotelKpi', perm: 'hotel:report:view' },
    { path: '/dorm/board', element: <DormPage />, titleKey: 'nav.dormBoard', perm: 'dorm:report:view' },
    { path: '/catering/cost', element: <FoodCostPage />, titleKey: 'nav.foodCost', perm: 'catering:report:view' },
    { path: '/logistics/fleet', element: <FleetPage />, titleKey: 'nav.fleet', perm: 'logistics:report:view' },
    { path: '/logistics/profit', element: <TripProfitPage />, titleKey: 'nav.tripProfit', perm: 'logistics:report:view' },
  ],
  docRoutes: Object.fromEntries(['daily_settlement', 'member_topup', 'price_change', 'promotion', 'store_requisition'].map((c) => [c, (id: string) => `/biz/${c}/${id}`])),
};

/** 行政 / 人事 / 法务申请(通用单据引擎驱动) */
const OA_DOCS = [
  { code: 'seal_request', perm: 'oa:seal' },
  { code: 'supplies_request', perm: 'oa:supplies' },
  { code: 'asset_request', perm: 'oa:asset' },
  { code: 'leave_request', perm: 'hr:leave' },
  { code: 'business_trip', perm: 'hr:btrip' },
  { code: 'overseas_trip', perm: 'hr:trip' },
  { code: 'hiring_request', perm: 'hr:hiring' },
  { code: 'contract_approval', perm: 'legal:contract' },
  { code: 'poa_request', perm: 'legal:poa' },
];

const office: FrontModule = {
  code: 'office',
  routes: [
    { path: '/im', element: <ImPage />, titleKey: 'im.title' },
    { path: '/data-center', element: <DataCenterPage />, titleKey: 'p6.title', perm: 'data:center' },
    { path: '/directory', element: <DirectoryPage />, titleKey: 'org2.menuDirectory' },
    { path: '/contracts/ledger', element: <ContractLedgerPage />, titleKey: 'ctr.menuLedger' },
    { path: '/contracts/templates', element: <ContractTemplatesPage />, titleKey: 'contract.menuTemplates' },
    { path: '/contracts/mine', element: <MyContractsPage />, titleKey: 'myc.title', perm: 'legal:contract:view' },
    { path: '/office/seals', element: <SealPage />, titleKey: 'org2.menuSeals' },
    { path: '/hr/employee-documents', element: <EmployeeDocumentPage />, titleKey: 'org2.menuDocs' },
  ],
  docRoutes: Object.fromEntries(OA_DOCS.map((d) => [d.code, (id: string) => `/biz/${d.code}/${id}`])),
};

const roadmap: FrontModule = {
  code: 'roadmap',
  routes: [
    { path: '/planned/:domain', element: <PlannedPage />, titleKey: 'common.planned' },
  ],
};

const masterdata: FrontModule = {
  code: 'masterdata',
  routes: [{ path: '/masterdata/:entity', element: <MasterDataPage />, titleKey: 'menu.masterdata', perm: 'masterdata:view' }],
};

const knowledge: FrontModule = {
  code: 'knowledge',
  routes: [
    { path: '/analytics/expense', element: <ExpenseDashboard />, titleKey: 'menu.analytics', perm: 'analytics:view' },
    { path: '/kb', element: <KbPage />, titleKey: 'menu.kb', perm: 'kb:view' },
    { path: '/data/query', element: <DataQueryPage />, titleKey: 'dq.title', perm: 'ask:use' },
    { path: '/ask', element: <AskDataPage />, titleKey: 'menu.ask', perm: 'ask:use' },
    { path: '/help', element: <HelpPage />, titleKey: 'menu.help' },
  ],
};

const admin: FrontModule = {
  code: 'admin',
  routes: [
    { path: '/admin/orgs', element: <OrgPage />, titleKey: 'menu.orgs', perm: 'system:org:manage' },
    { path: '/admin/positions', element: <PositionPage />, titleKey: 'org2.menuPositions' },
    { path: '/admin/users', element: <UserPage />, titleKey: 'menu.users', perm: 'system:user:manage' },
    { path: '/admin/roles', element: <RolePage />, titleKey: 'menu.roles', perm: 'system:role:manage' },
    { path: '/setup', element: <SetupPage />, titleKey: 'setup.menu', perm: 'system:org:manage' },
    { path: '/admin/perm-recommend', element: <PermRecommendPage />, titleKey: 'permrec.menu', perm: 'system:role:assign' },
    { path: '/admin/audit', element: <AuditPage />, titleKey: 'menu.audit', perm: 'system:audit' },
    { path: '/admin/theme', element: <ThemeSettingsPage />, titleKey: 'menu.theme', perm: 'system:theme' },
    { path: '/admin/ai', element: <AiSettingsPage />, titleKey: 'menu.ai', perm: 'system:ai' },
    { path: '/admin/maintenance', element: <MaintenancePage />, titleKey: 'menu.maintenance', perm: 'system:maintenance' },
    { path: '/admin/workflows', element: <WorkflowConfigPage />, titleKey: 'menu.workflows', perm: 'system:workflow' },
    { path: '/admin/code-rules', element: <CodeRulesPage />, titleKey: 'menu.codeRules', perm: 'system:coderule' },
    { path: '/admin/integration', element: <IntegrationPage />, titleKey: 'wfx.hook.menu', perm: 'system:integration' },
    { path: '/admin/print-templates', element: <PrintTemplatesPage />, titleKey: 'menu.printTemplates', perm: 'system:print' },
    { path: '/admin/custom-fields', element: <CustomFieldsPage />, titleKey: 'cfield.menu', perm: 'system:customfield' },
  ],
};

export const MODULES: FrontModule[] = [workbench, flow, common, expense, office, market, trade, engineering, manufacturing, store, masterdata, roadmap, knowledge, admin];

export const ALL_ROUTES = MODULES.flatMap((m) => m.routes ?? []);
export const DOC_ROUTES: Record<string, (id: string) => string> = Object.assign({}, ...MODULES.map((m) => m.docRoutes ?? {}));
// 导航里挂了的通用单据(/biz/<类型>)都能从待办、消息等处直接打开,不必在各模块重复登记
for (const m of leafItems(NAV.flatMap((s) => s.menus ?? []))) {
  const code = m.path?.match(/^\/biz\/([a-z_]+)$/)?.[1];
  if (code && !DOC_ROUTES[code]) DOC_ROUTES[code] = (id: string) => `/biz/${code}/${id}`;
}

/** 路径 → 路由定义(简单的 :param 匹配) */
export function matchRoute(pathname: string): RouteDef | undefined {
  const exact = ALL_ROUTES.find((r) => r.path === pathname);
  if (exact) return exact;
  return ALL_ROUTES.find((r) => {
    const a = r.path.split('/');
    const b = pathname.split('/');
    return a.length === b.length && a.every((seg, i) => seg.startsWith(':') || seg === b[i]);
  });
}
