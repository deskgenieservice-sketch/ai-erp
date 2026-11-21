// ============================================================
// 前端模块注册表(与后端 Registry 对应)
// 新增业务模块:在 modules/ 下建目录,导出一个 FrontModule,加到 MODULES 数组即可;
// 菜单、路由、页签标题、单据跳转都会自动接上。
// ============================================================
import {
  AccountBookOutlined, AppstoreOutlined, BuildOutlined, DatabaseOutlined, FundOutlined, GlobalOutlined, HomeOutlined,
  ReadOutlined, SafetyCertificateOutlined, SettingOutlined, SolutionOutlined,
} from '@ant-design/icons';
import { lazy, ReactNode } from 'react';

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
const DraftRedirectPage = lazy(() => import('../pages/DraftRedirectPage'));
const OrgPage = lazy(() => import('./admin/OrgPage'));
const UserPage = lazy(() => import('./admin/UserPage'));
const RolePage = lazy(() => import('./admin/RolePage'));
const AuditPage = lazy(() => import('./admin/AuditPage'));
const MaintenancePage = lazy(() => import('./admin/MaintenancePage'));
const MasterDataPage = lazy(() => import('./masterdata/MasterDataPage'));
const KbPage = lazy(() => import('./kb/KbPage'));
const AskDataPage = lazy(() => import('./ask/AskDataPage'));
const HelpPage = lazy(() => import('./kb/HelpPage'));
const ExpenseDashboard = lazy(() => import('./analytics/ExpenseDashboard'));
const BizListPage = lazy(() => import('./biz/BizListPage'));
const BizFormPage = lazy(() => import('./biz/BizFormPage'));
const StockPage = lazy(() => import('./trade/StockPage'));
const WorkflowConfigPage = lazy(() => import('./admin/WorkflowConfigPage'));
const EngDashboard = lazy(() => import('./engineering/EngDashboard'));
const ProjectRelationsPage = lazy(() => import('./engineering/ProjectRelationsPage'));
const GanttPage = lazy(() => import('./engineering/GanttPage'));
const VoucherPage = lazy(() => import('./finance/VoucherPage'));
const TrialBalancePage = lazy(() => import('./finance/TrialBalancePage'));
const FxRevaluationPage = lazy(() => import('./finance/FxRevaluationPage'));
const OpeningBalancePage = lazy(() => import('./finance/OpeningBalancePage'));
const LedgerPage = lazy(() => import('./finance/LedgerPage'));
const PeriodClosePage = lazy(() => import('./finance/PeriodClosePage'));
const StatementsPage = lazy(() => import('./finance/StatementsPage'));
const FinanceSettingsPage = lazy(() => import('./finance/FinanceSettingsPage'));
const CashierPage = lazy(() => import('./finance/CashierPage'));
const ArApPage = lazy(() => import('./finance/ArApPage'));
const AssetRegisterPage = lazy(() => import('./finance/AssetRegisterPage'));
const TaxPage = lazy(() => import('./finance/TaxPage'));
const PayrollProfilesPage = lazy(() => import('./payroll/PayrollProfilesPage'));
const PayrollSettingsPage = lazy(() => import('./payroll/PayrollSettingsPage'));
const MyPayslipsPage = lazy(() => import('./payroll/MyPayslipsPage'));
const CodeRulesPage = lazy(() => import('./admin/CodeRulesPage'));
const PrintTemplatesPage = lazy(() => import('./admin/PrintTemplatesPage'));
const IntegrationPage = lazy(() => import('./admin/IntegrationPage'));
const PositionPage = lazy(() => import('./admin/PositionPage'));
const DirectoryPage = lazy(() => import('./office/DirectoryPage'));
const ContractLedgerPage = lazy(() => import('./contracts/ContractLedgerPage'));
const DataCenterPage = lazy(() => import('./datacenter/DataCenterPage'));
const ImPage = lazy(() => import('./im/ImPage'));
const SealPage = lazy(() => import('./office/SealPage'));
const EmployeeDocumentPage = lazy(() => import('./hr/EmployeeDocumentPage'));

export interface MenuDef {
  key: string;
  labelKey: string;
  icon?: ReactNode;
  path?: string;
  perm?: string;
  children?: MenuDef[];
}

export interface RouteDef {
  path: string;
  element: ReactNode;
  /** 页签默认标题(i18n key);详情页可在页面内用 useTabTitle 覆盖 */
  titleKey: string;
  perm?: string;
}

export interface FrontModule {
  code: string;
  menus?: MenuDef[];
  routes?: RouteDef[];
  /** 单据类型 → 详情页路由(待办/我的申请点击跳转用) */
  docRoutes?: Record<string, (id: string) => string>;
}

const workbench: FrontModule = {
  code: 'workbench',
  menus: [{ key: 'workbench', labelKey: 'menu.workbench', icon: <HomeOutlined />, path: '/workbench' }],
  routes: [{ path: '/workbench', element: <WorkbenchPage />, titleKey: 'menu.workbench' }],
};

const flow: FrontModule = {
  code: 'flow',
  menus: [{
    key: 'flow', labelKey: 'menu.flow', icon: <AppstoreOutlined />, children: [
      { key: 'flow-todo', labelKey: 'menu.todo', path: '/flow/todo' },
      { key: 'flow-done', labelKey: 'menu.done', path: '/flow/done' },
      { key: 'flow-mine', labelKey: 'menu.mine', path: '/flow/mine' },
      { key: 'flow-cc', labelKey: 'menu.cc', path: '/flow/cc' },
      { key: 'flow-launch', labelKey: 'menu.launch', path: '/flow/launch' },
      { key: 'messages', labelKey: 'menu.messages', path: '/messages' },
    ],
  }],
  routes: [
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
    { path: '/drafts/:id', element: <DraftRedirectPage />, titleKey: 'p2.tabDrafts' },
  ],
};

const expense: FrontModule = {
  code: 'expense',
  menus: [{
    key: 'finance', labelKey: 'menu.finance', icon: <AccountBookOutlined />, children: [
      { key: 'expense-claims', labelKey: 'menu.expenseClaim', path: '/expense/claims', perm: 'expense:claim:view' },
      { key: 'biz-travel_claim', labelKey: 'doctype.travel_claim', path: '/biz/travel_claim', perm: 'finance:travel:view' },
      { key: 'biz-loan_bill', labelKey: 'doctype.loan_bill', path: '/biz/loan_bill', perm: 'finance:loan:view' },
      { key: 'biz-payment_request', labelKey: 'doctype.payment_request', path: '/biz/payment_request', perm: 'finance:payreq:view' },
      { key: 'biz-deposit_payment', labelKey: 'doctype.deposit_payment', path: '/biz/deposit_payment', perm: 'finance:deposit:view' },
      { key: 'biz-sales_invoice', labelKey: 'doctype.sales_invoice', path: '/biz/sales_invoice', perm: 'finance:invoice:view' },
      { key: 'biz-purchase_invoice', labelKey: 'doctype.purchase_invoice', path: '/biz/purchase_invoice', perm: 'finance:invoice:view' },
      { key: 'fin-cashier', labelKey: 'menu.cashier', path: '/finance/cashier', perm: 'finance:cashier' },
      { key: 'fin-vouchers', labelKey: 'menu.vouchers', path: '/finance/vouchers', perm: 'finance:voucher:view' },
      { key: 'fin-tb', labelKey: 'menu.trialBalance', path: '/finance/trial-balance', perm: 'finance:voucher:view' },
      { key: 'fin-ledger', labelKey: 'menu.ledger', path: '/finance/ledger', perm: 'finance:voucher:view' },
      { key: 'biz-fixed_asset', labelKey: 'doctype.fixed_asset', path: '/biz/fixed_asset', perm: 'finance:asset:view' },
      { key: 'biz-asset_change', labelKey: 'doctype.asset_change', path: '/biz/asset_change', perm: 'finance:asset:view' },
      { key: 'fin-assets', labelKey: 'menu.assets', path: '/finance/assets', perm: 'finance:asset:view' },
      { key: 'biz-payroll', labelKey: 'doctype.payroll', path: '/biz/payroll', perm: 'hr:payroll:view' },
      { key: 'payroll-profiles', labelKey: 'payroll.menuProfiles', path: '/payroll/profiles', perm: 'payroll:manage' },
      { key: 'payroll-settings', labelKey: 'payroll.menuSettings', path: '/payroll/settings', perm: 'payroll:manage' },
      { key: 'payroll-my', labelKey: 'payroll.menuMy', path: '/payroll/my' },
      { key: 'fin-tax', labelKey: 'menu.tax', path: '/finance/tax', perm: 'finance:voucher:view' },
      { key: 'fin-arap', labelKey: 'menu.arap', path: '/finance/arap', perm: 'finance:voucher:view' },
      { key: 'fin-statements', labelKey: 'menu.statements', path: '/finance/statements', perm: 'finance:voucher:view' },
      { key: 'fin-opening', labelKey: 'menu.openingBalance', path: '/finance/opening', perm: 'finance:voucher:view' },
      { key: 'fin-close', labelKey: 'menu.periodClose', path: '/finance/close', perm: 'finance:voucher:view' },
      { key: 'fin-fx', labelKey: 'menu.fxRevaluation', path: '/finance/fx-revaluation', perm: 'finance:voucher:view' },
      { key: 'fin-settings', labelKey: 'menu.financeSettings', path: '/finance/settings', perm: 'finance:settings' },
    ],
  }],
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
    { path: '/payroll/profiles', element: <PayrollProfilesPage />, titleKey: 'payroll.menuProfiles', perm: 'payroll:manage' },
    { path: '/payroll/settings', element: <PayrollSettingsPage />, titleKey: 'payroll.menuSettings', perm: 'payroll:manage' },
    { path: '/payroll/my', element: <MyPayslipsPage />, titleKey: 'payroll.menuMy' },
    { path: '/finance/cashier', element: <CashierPage />, titleKey: 'menu.cashier', perm: 'finance:cashier' },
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
  { code: 'receipt', perm: 'trade:receipt' },
  { code: 'payment', perm: 'trade:payment' },
];

const trade: FrontModule = {
  code: 'trade',
  menus: [{
    key: 'trade', labelKey: 'menu.trade', icon: <GlobalOutlined />, children: [
      ...TRADE_DOCS.map((d) => ({ key: `biz-${d.code}`, labelKey: `doctype.${d.code}`, path: `/biz/${d.code}`, perm: `${d.perm}:view` })),
      { key: 'trade-stock', labelKey: 'menu.stock', path: '/trade/stock', perm: 'trade:stock:view' },
    ],
  }],
  routes: [
    { path: '/biz/:docType', element: <BizListPage />, titleKey: 'menu.trade' },
    { path: '/biz/:docType/new', element: <BizFormPage />, titleKey: 'menu.trade' },
    { path: '/biz/:docType/:id', element: <BizFormPage />, titleKey: 'menu.trade' },
    { path: '/trade/stock', element: <StockPage />, titleKey: 'menu.stock', perm: 'trade:stock:view' },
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
];

const engineering: FrontModule = {
  code: 'engineering',
  menus: [{
    key: 'engineering', labelKey: 'menu.engineering', icon: <BuildOutlined />, children: [
      ...ENG_DOCS.map((d) => ({ key: `biz-${d.code}`, labelKey: `doctype.${d.code}`, path: `/biz/${d.code}`, perm: `${d.perm}:view` })),
      { key: 'eng-dashboard', labelKey: 'menu.engDashboard', path: '/eng/dashboard', perm: 'eng:dashboard:view' },
      { key: 'eng-relations', labelKey: 'menu.projectRelations', path: '/eng/relations', perm: 'eng:dashboard:view' },
      { key: 'eng-gantt', labelKey: 'menu.gantt', path: '/eng/gantt', perm: 'eng:sp:view' },
    ],
  }],
  routes: [
    { path: '/eng/dashboard', element: <EngDashboard />, titleKey: 'menu.engDashboard', perm: 'eng:dashboard:view' },
    { path: '/eng/relations', element: <ProjectRelationsPage />, titleKey: 'menu.projectRelations' },
    { path: '/eng/gantt', element: <GanttPage />, titleKey: 'menu.gantt', perm: 'eng:sp:view' },
  ],
  docRoutes: Object.fromEntries(ENG_DOCS.map((d) => [d.code, (id: string) => `/biz/${d.code}/${id}`])),
};

/** 行政 / 人事 / 法务申请(通用单据引擎驱动) */
const OA_DOCS = [
  { code: 'seal_request', perm: 'oa:seal' },
  { code: 'supplies_request', perm: 'oa:supplies' },
  { code: 'asset_request', perm: 'oa:asset' },
  { code: 'leave_request', perm: 'hr:leave' },
  { code: 'overseas_trip', perm: 'hr:trip' },
  { code: 'hiring_request', perm: 'hr:hiring' },
  { code: 'contract_approval', perm: 'legal:contract' },
  { code: 'poa_request', perm: 'legal:poa' },
];

const office: FrontModule = {
  code: 'office',
  menus: [{
    key: 'office', labelKey: 'menu.office', icon: <SolutionOutlined />,
    children: [
      { key: 'im', labelKey: 'im.title', path: '/im' },
      { key: 'directory', labelKey: 'org2.menuDirectory', path: '/directory' },
      { key: 'data-center', labelKey: 'p6.title', path: '/data-center', perm: 'data:center' },
      { key: 'contract-ledger', labelKey: 'ctr.menuLedger', path: '/contracts/ledger' },
      { key: 'office-seals', labelKey: 'org2.menuSeals', path: '/office/seals' },
      { key: 'hr-docs', labelKey: 'org2.menuDocs', path: '/hr/employee-documents' },
      ...OA_DOCS.map((d) => ({ key: `biz-${d.code}`, labelKey: `doctype.${d.code}`, path: `/biz/${d.code}`, perm: `${d.perm}:view` })),
    ],
  }],
  routes: [
    { path: '/im', element: <ImPage />, titleKey: 'im.title' },
    { path: '/data-center', element: <DataCenterPage />, titleKey: 'p6.title', perm: 'data:center' },
    { path: '/directory', element: <DirectoryPage />, titleKey: 'org2.menuDirectory' },
    { path: '/contracts/ledger', element: <ContractLedgerPage />, titleKey: 'ctr.menuLedger' },
    { path: '/office/seals', element: <SealPage />, titleKey: 'org2.menuSeals' },
    { path: '/hr/employee-documents', element: <EmployeeDocumentPage />, titleKey: 'org2.menuDocs' },
  ],
  docRoutes: Object.fromEntries(OA_DOCS.map((d) => [d.code, (id: string) => `/biz/${d.code}/${id}`])),
};

const roadmap: FrontModule = {
  code: 'roadmap',
  menus: [],
  routes: [
    { path: '/planned/:domain', element: <PlannedPage />, titleKey: 'common.planned' },
  ],
};

const masterdata: FrontModule = {
  code: 'masterdata',
  menus: [{
    key: 'masterdata', labelKey: 'menu.masterdata', icon: <DatabaseOutlined />, perm: 'masterdata:view', children: [
      { key: 'md-partner', labelKey: 'menu.mdPartner', path: '/masterdata/partner', perm: 'masterdata:view' },
      { key: 'md-item', labelKey: 'menu.mdItem', path: '/masterdata/item', perm: 'masterdata:view' },
      { key: 'md-project', labelKey: 'menu.mdProject', path: '/masterdata/project', perm: 'masterdata:view' },
      { key: 'md-warehouse', labelKey: 'menu.mdWarehouse', path: '/masterdata/warehouse', perm: 'masterdata:view' },
      { key: 'md-currency', labelKey: 'menu.mdCurrency', path: '/masterdata/currency', perm: 'masterdata:view' },
      { key: 'md-fx', labelKey: 'menu.mdFxRate', path: '/masterdata/exchange-rate', perm: 'masterdata:view' },
      { key: 'md-account', labelKey: 'menu.mdAccount', path: '/masterdata/account', perm: 'masterdata:view' },
      { key: 'md-bank', labelKey: 'menu.mdBankAccount', path: '/masterdata/bank-account', perm: 'masterdata:view' },
      { key: 'md-tax', labelKey: 'menu.mdTaxCode', path: '/masterdata/tax-code', perm: 'masterdata:view' },
    ],
  }],
  routes: [{ path: '/masterdata/:entity', element: <MasterDataPage />, titleKey: 'menu.masterdata', perm: 'masterdata:view' }],
};

const knowledge: FrontModule = {
  code: 'knowledge',
  menus: [
    { key: 'analytics', labelKey: 'menu.analytics', icon: <FundOutlined />, path: '/analytics/expense', perm: 'analytics:view' },
    {
      key: 'knowledge', labelKey: 'menu.knowledge', icon: <ReadOutlined />, children: [
        { key: 'kb', labelKey: 'menu.kb', path: '/kb', perm: 'kb:view' },
        { key: 'ask', labelKey: 'menu.ask', path: '/ask', perm: 'ask:use' },
        { key: 'help', labelKey: 'menu.help', path: '/help' },
      ],
    },
  ],
  routes: [
    { path: '/analytics/expense', element: <ExpenseDashboard />, titleKey: 'menu.analytics', perm: 'analytics:view' },
    { path: '/kb', element: <KbPage />, titleKey: 'menu.kb', perm: 'kb:view' },
    { path: '/ask', element: <AskDataPage />, titleKey: 'menu.ask', perm: 'ask:use' },
    { path: '/help', element: <HelpPage />, titleKey: 'menu.help' },
  ],
};

const admin: FrontModule = {
  code: 'admin',
  menus: [
    {
      key: 'iam', labelKey: 'menu.iam', icon: <SafetyCertificateOutlined />, children: [
        { key: 'admin-orgs', labelKey: 'menu.orgs', path: '/admin/orgs', perm: 'system:org:manage' },
        { key: 'admin-positions', labelKey: 'org2.menuPositions', path: '/admin/positions', perm: 'system:org:manage' },
        { key: 'admin-users', labelKey: 'menu.users', path: '/admin/users', perm: 'system:user:manage' },
        { key: 'admin-roles', labelKey: 'menu.roles', path: '/admin/roles', perm: 'system:role:manage' },
        { key: 'admin-audit', labelKey: 'menu.audit', path: '/admin/audit', perm: 'system:audit' },
      ],
    },
    {
      key: 'system', labelKey: 'menu.system', icon: <SettingOutlined />, children: [
        { key: 'admin-theme', labelKey: 'menu.theme', path: '/admin/theme', perm: 'system:theme' },
        { key: 'admin-ai', labelKey: 'menu.ai', path: '/admin/ai', perm: 'system:ai' },
        { key: 'admin-workflows', labelKey: 'menu.workflows', path: '/admin/workflows', perm: 'system:workflow' },
        { key: 'admin-coderules', labelKey: 'menu.codeRules', path: '/admin/code-rules', perm: 'system:coderule' },
        { key: 'admin-print', labelKey: 'menu.printTemplates', path: '/admin/print-templates', perm: 'system:print' },
        { key: 'admin-integration', labelKey: 'wfx.hook.menu', path: '/admin/integration', perm: 'system:integration' },
        { key: 'admin-maint', labelKey: 'menu.maintenance', path: '/admin/maintenance', perm: 'system:maintenance' },
      ],
    },
  ],
  routes: [
    { path: '/admin/orgs', element: <OrgPage />, titleKey: 'menu.orgs', perm: 'system:org:manage' },
    { path: '/admin/positions', element: <PositionPage />, titleKey: 'org2.menuPositions' },
    { path: '/admin/users', element: <UserPage />, titleKey: 'menu.users', perm: 'system:user:manage' },
    { path: '/admin/roles', element: <RolePage />, titleKey: 'menu.roles', perm: 'system:role:manage' },
    { path: '/admin/audit', element: <AuditPage />, titleKey: 'menu.audit', perm: 'system:audit' },
    { path: '/admin/theme', element: <ThemeSettingsPage />, titleKey: 'menu.theme', perm: 'system:theme' },
    { path: '/admin/ai', element: <AiSettingsPage />, titleKey: 'menu.ai', perm: 'system:ai' },
    { path: '/admin/maintenance', element: <MaintenancePage />, titleKey: 'menu.maintenance', perm: 'system:maintenance' },
    { path: '/admin/workflows', element: <WorkflowConfigPage />, titleKey: 'menu.workflows', perm: 'system:workflow' },
    { path: '/admin/code-rules', element: <CodeRulesPage />, titleKey: 'menu.codeRules', perm: 'system:coderule' },
    { path: '/admin/integration', element: <IntegrationPage />, titleKey: 'wfx.hook.menu', perm: 'system:integration' },
    { path: '/admin/print-templates', element: <PrintTemplatesPage />, titleKey: 'menu.printTemplates', perm: 'system:print' },
  ],
};

export const MODULES: FrontModule[] = [workbench, flow, common, expense, office, trade, engineering, masterdata, roadmap, knowledge, admin];

export const ALL_ROUTES = MODULES.flatMap((m) => m.routes ?? []);
export const ALL_MENUS = MODULES.flatMap((m) => m.menus ?? []);
export const DOC_ROUTES: Record<string, (id: string) => string> = Object.assign({}, ...MODULES.map((m) => m.docRoutes ?? {}));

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
