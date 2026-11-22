// ============================================================
// 导航结构(唯一来源):左侧图标栏 = 空间,右侧二级菜单 = 板块 / 流程阶段 / 页面
//   消息 · 工作台 · 业务 · 财务 · 综合 · 数据 · 设置
// 规则:
//   - 空间尽量概括,只放 7 个;行业板块(工程、贸易,以后的制造、零售)挂在「业务」下面
//   - 空间下第一层是板块(可折叠),板块内按业务流程先后排,可用 group 加阶段小标题
//   - 部门不作为菜单层级,由权限决定每个人能看到什么;一个空间里没有可见页面就整块隐藏
// 新增页面:在对应空间 / 板块里加一行即可,路由仍在 modules/index.tsx 注册
// ============================================================
import {
  AccountBookOutlined, ApartmentOutlined, AppstoreOutlined, BarChartOutlined, BuildOutlined, CalculatorOutlined,
  CheckSquareOutlined, ControlOutlined, DashboardOutlined, DatabaseOutlined, FileDoneOutlined, GlobalOutlined, HddOutlined,
  HomeOutlined, InboxOutlined, LineChartOutlined, MessageOutlined, PayCircleOutlined, PieChartOutlined, ProfileOutlined,
  QuestionCircleOutlined, ReadOutlined, RiseOutlined, RobotOutlined, SafetyCertificateOutlined, SendOutlined,
  SettingOutlined, ShoppingCartOutlined, TeamOutlined, UserOutlined, WalletOutlined,
} from '@ant-design/icons';
import { ReactNode } from 'react';

export interface MenuDef {
  key: string;
  labelKey: string;
  icon?: ReactNode;
  path?: string;
  perm?: string;
  /** 额外归属的路径前缀(如流程中心的各页签 /flow/done、/flow/cc 都高亮「流程中心」) */
  match?: string[];
  /** true:渲染为阶段小标题(不可折叠),children 为该阶段的页面 */
  group?: boolean;
  children?: MenuDef[];
}

export interface SpaceDef {
  key: string;
  /** 图标栏上的短名 */
  labelKey: string;
  /** 二级菜单顶部的完整标题 */
  titleKey: string;
  icon: ReactNode;
  /** 固定在图标栏底部 */
  bottom?: boolean;
  /** 没有二级菜单的空间(如消息)直接进入此页 */
  path?: string;
  match?: string[];
  menus?: MenuDef[];
}

/** 通用单据(/biz/:docType)菜单项 */
const doc = (code: string, perm: string, labelKey = `doctype.${code}`): MenuDef =>
  ({ key: `biz-${code}`, labelKey, path: `/biz/${code}`, perm: `${perm}:view` });
/** 基础资料菜单项 */
const md = (entity: string, labelKey: string): MenuDef =>
  ({ key: `md-${entity}`, labelKey, path: `/masterdata/${entity}`, perm: 'masterdata:view' });
const page = (path: string, labelKey: string, perm?: string, extra?: Partial<MenuDef>): MenuDef =>
  ({ key: path, labelKey, path, perm, ...extra });
const group = (key: string, labelKey: string, children: MenuDef[]): MenuDef => ({ key, labelKey, group: true, children });
const board = (key: string, labelKey: string, icon: ReactNode, children: MenuDef[]): MenuDef => ({ key, labelKey, icon, children });

const VOUCHER = 'finance:voucher:view';

export const NAV: SpaceDef[] = [
  {
    key: 'im', labelKey: 'nav.im', titleKey: 'nav.im', icon: <MessageOutlined />,
    path: '/im', match: ['/im', '/messages'],
  },
  {
    key: 'work', labelKey: 'nav.work', titleKey: 'nav.work', icon: <HomeOutlined />,
    menus: [
      page('/workbench', 'nav.home', undefined, { icon: <HomeOutlined /> }),
      page('/flow/launch', 'menu.launch', undefined, { icon: <SendOutlined /> }),
      // 待办 / 已办 / 我的申请 / 待阅 / 未完成填报 / 审批代理 都是流程中心里的页签
      page('/flow/todo', 'menu.flow', undefined, { icon: <CheckSquareOutlined />, match: ['/flow/', '/drafts/'] }),
      page('/payroll/my', 'payroll.menuMy', undefined, { icon: <WalletOutlined /> }),
    ],
  },
  {
    key: 'biz', labelKey: 'nav.biz', titleKey: 'nav.bizTitle', icon: <AppstoreOutlined />,
    menus: [
      // 签约之前:客户、投标、报价
      board('market', 'nav.market', <RiseOutlined />, [
        md('partner', 'menu.mdPartner'),
        doc('bid', 'eng:bid'),
        doc('quotation', 'trade:qt'),
      ]),
      board('eng', 'menu.engineering', <BuildOutlined />, [
        group('eng-biz', 'nav.engBiz', [
          doc('project_setup', 'eng:ps'),
          doc('main_contract', 'eng:mc'),
          doc('variation_order', 'eng:vo'),
          doc('owner_measurement', 'eng:om'),
          doc('sub_contract', 'eng:sub'),
          doc('sub_variation', 'eng:svo'),
          doc('sub_settlement', 'eng:ss'),
        ]),
        group('eng-mgmt', 'nav.engMgmt', [
          doc('schedule_plan', 'eng:sp'),
          doc('progress_report', 'eng:pr'),
          page('/eng/gantt', 'menu.gantt', 'eng:sp:view'),
          doc('material_plan', 'eng:mp'),
          doc('material_issue', 'eng:mi'),
          doc('material_return', 'eng:mr'),
        ]),
        group('eng-analysis', 'nav.engAnalysis', [
          page('/eng/dashboard', 'menu.engDashboard', 'eng:dashboard:view'),
          page('/eng/relations', 'menu.projectRelations', 'eng:dashboard:view'),
          md('project', 'menu.mdProject'),
        ]),
      ]),
      board('trade', 'nav.trade', <GlobalOutlined />, [
        doc('sales_contract', 'trade:sc'),
        doc('delivery_note', 'trade:dn'),
      ]),
      // 各行业共用:采购与库存
      board('supply', 'nav.supply', <ShoppingCartOutlined />, [
        doc('purchase_requisition', 'trade:pq'),
        doc('purchase_inquiry', 'trade:rq'),
        doc('purchase_order', 'trade:po'),
        doc('goods_receipt', 'trade:gr'),
        page('/trade/stock', 'menu.stock', 'trade:stock:view'),
        md('item', 'menu.mdItem'),
        md('warehouse', 'menu.mdWarehouse'),
      ]),
      // ponytail: 以后开通制造 / 零售时在这里加板块;多公司按行业开通时再加「行业开关」设置
    ],
  },
  {
    key: 'fin', labelKey: 'nav.fin', titleKey: 'nav.finTitle', icon: <AccountBookOutlined />,
    menus: [
      board('fin-claim', 'nav.finClaim', <FileDoneOutlined />, [
        page('/expense/claims', 'menu.expenseClaim', 'expense:claim:view'),
        doc('travel_claim', 'finance:travel'),
        doc('loan_bill', 'finance:loan'),
        doc('payment_request', 'finance:payreq'),
        doc('deposit_payment', 'finance:deposit'),
      ]),
      board('fin-fund', 'nav.finFund', <WalletOutlined />, [
        doc('receipt', 'trade:receipt'),
        doc('payment', 'trade:payment'),
        page('/finance/cashier', 'menu.cashier', 'finance:cashier'),
      ]),
      board('fin-gl', 'nav.finGl', <CalculatorOutlined />, [
        page('/finance/vouchers', 'menu.vouchers', VOUCHER),
        page('/finance/trial-balance', 'menu.trialBalance', VOUCHER),
        page('/finance/ledger', 'menu.ledger', VOUCHER),
        page('/finance/arap', 'menu.arap', VOUCHER),
        page('/finance/opening', 'menu.openingBalance', VOUCHER),
      ]),
      board('fin-asset', 'nav.finAsset', <HddOutlined />, [
        doc('fixed_asset', 'finance:asset'),
        doc('asset_change', 'finance:asset'),
        page('/finance/assets', 'menu.assets', 'finance:asset:view'),
      ]),
      board('fin-tax', 'nav.finTax', <ProfileOutlined />, [
        doc('sales_invoice', 'finance:invoice'),
        doc('purchase_invoice', 'finance:invoice'),
        page('/finance/tax', 'menu.tax', VOUCHER),
      ]),
      board('fin-close', 'nav.finClose', <LineChartOutlined />, [
        page('/finance/fx-revaluation', 'menu.fxRevaluation', VOUCHER),
        page('/finance/close', 'menu.periodClose', VOUCHER),
        page('/finance/statements', 'menu.statements', VOUCHER),
      ]),
      board('fin-base', 'nav.finBase', <DatabaseOutlined />, [
        md('account', 'menu.mdAccount'),
        md('bank-account', 'menu.mdBankAccount'),
        md('currency', 'menu.mdCurrency'),
        md('exchange-rate', 'menu.mdFxRate'),
        md('tax-code', 'menu.mdTaxCode'),
        page('/finance/settings', 'menu.financeSettings', 'finance:settings'),
      ]),
    ],
  },
  {
    key: 'org', labelKey: 'nav.org', titleKey: 'nav.orgTitle', icon: <TeamOutlined />,
    menus: [
      board('hr', 'nav.hr', <UserOutlined />, [
        doc('hiring_request', 'hr:hiring'),
        doc('hr_onboard', 'hr:onboard', 'nav.hrOnboard'),
        doc('hr_transfer', 'hr:transfer', 'nav.hrTransfer'),
        doc('hr_resign', 'hr:resign', 'nav.hrResign'),
        doc('leave_request', 'hr:leave'),
        doc('overseas_trip', 'hr:trip'),
        page('/hr/employee-documents', 'org2.menuDocs'),
        page('/directory', 'org2.menuDirectory'),
      ]),
      board('pay', 'nav.pay', <PayCircleOutlined />, [
        doc('payroll', 'hr:payroll'),
        page('/payroll/profiles', 'payroll.menuProfiles', 'payroll:manage'),
        page('/payroll/settings', 'payroll.menuSettings', 'payroll:manage'),
      ]),
      board('admin-office', 'nav.office', <InboxOutlined />, [
        doc('seal_request', 'oa:seal'),
        page('/office/seals', 'org2.menuSeals'),
        doc('supplies_request', 'oa:supplies'),
        doc('asset_request', 'oa:asset'),
      ]),
      board('legal', 'nav.legal', <SafetyCertificateOutlined />, [
        doc('contract_approval', 'legal:contract'),
        doc('poa_request', 'legal:poa'),
        page('/contracts/ledger', 'ctr.menuLedger'),
      ]),
    ],
  },
  {
    key: 'data', labelKey: 'nav.data', titleKey: 'nav.dataTitle', icon: <BarChartOutlined />,
    menus: [
      page('/data-center', 'p6.title', 'data:center', { icon: <DashboardOutlined /> }),
      page('/analytics/expense', 'menu.analytics', 'analytics:view', { icon: <PieChartOutlined /> }),
      page('/ask', 'menu.ask', 'ask:use', { icon: <RobotOutlined /> }),
      page('/kb', 'menu.kb', 'kb:view', { icon: <ReadOutlined /> }),
      page('/help', 'menu.help', undefined, { icon: <QuestionCircleOutlined /> }),
    ],
  },
  {
    key: 'sys', labelKey: 'nav.sys', titleKey: 'nav.sysTitle', icon: <SettingOutlined />, bottom: true,
    menus: [
      board('iam', 'nav.iam', <ApartmentOutlined />, [
        page('/admin/orgs', 'menu.orgs', 'system:org:manage'),
        page('/admin/positions', 'org2.menuPositions', 'system:org:manage'),
        page('/admin/users', 'menu.users', 'system:user:manage'),
        page('/admin/roles', 'menu.roles', 'system:role:manage'),
        page('/admin/audit', 'menu.audit', 'system:audit'),
      ]),
      board('system', 'menu.system', <ControlOutlined />, [
        page('/admin/workflows', 'menu.workflows', 'system:workflow'),
        page('/admin/code-rules', 'menu.codeRules', 'system:coderule'),
        page('/admin/print-templates', 'menu.printTemplates', 'system:print'),
        page('/admin/theme', 'menu.theme', 'system:theme'),
        page('/admin/ai', 'menu.ai', 'system:ai'),
        page('/admin/integration', 'wfx.hook.menu', 'system:integration'),
        page('/admin/maintenance', 'menu.maintenance', 'system:maintenance'),
      ]),
    ],
  },
];

/** 按权限过滤菜单树:没有可见子项的板块 / 阶段整块去掉 */
export function visibleMenus(list: MenuDef[], can: (perm: string) => boolean): MenuDef[] {
  return list.flatMap((m) => {
    if (m.perm && !can(m.perm)) return [];
    if (!m.children) return [m];
    const children = visibleMenus(m.children, can);
    return children.length ? [{ ...m, children }] : [];
  });
}

/** 菜单树里的全部页面(深度优先,即显示顺序) */
export function leafItems(list: MenuDef[]): MenuDef[] {
  return list.flatMap((m) => (m.children ? leafItems(m.children) : m.path ? [m] : []));
}

const under = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(prefix.endsWith('/') ? prefix : prefix + '/');

/**
 * 当前路径归属:先按菜单路径最长前缀匹配,匹配不到再看 match 前缀。
 * 返回空间 key 与应高亮的菜单项 key;都匹配不到(如 /search、/profile)返回 undefined,由调用方保持当前空间
 */
export function locate(pathname: string, spaces: SpaceDef[]): { space: string; item?: string } | undefined {
  let best: { space: string; item: string; len: number } | undefined;
  for (const s of spaces) {
    for (const m of leafItems(s.menus ?? [])) {
      if (m.path && under(pathname, m.path) && m.path.length > (best?.len ?? -1)) best = { space: s.key, item: m.key, len: m.path.length };
    }
  }
  if (best) return { space: best.space, item: best.item };
  for (const s of spaces) {
    if (s.path && under(pathname, s.path)) return { space: s.key };
    if (s.match?.some((p) => under(pathname, p))) return { space: s.key };
    const hit = leafItems(s.menus ?? []).find((m) => m.match?.some((p) => under(pathname, p)));
    if (hit) return { space: s.key, item: hit.key };
  }
  return undefined;
}
