// ============================================================
// 导航结构(唯一来源):左侧图标栏 = 空间,右侧二级菜单 = 板块 / 流程阶段 / 页面
//   消息 · 工作台 · 业务 · 财务 · 综合 · 数据 · 设置
// 规则:
//   - 空间尽量概括,只放 7 个;行业板块(工程、贸易,以后的制造、零售)挂在「业务」下面
//   - 空间下第一层是板块(可折叠),板块内按业务流程先后排,可用 group 加阶段小标题
//   - 部门不作为菜单层级,由权限决定每个人能看到什么;一个空间里没有可见页面就整块隐藏
//   - 行业板块 / 行业专属页面标 industry,按当前公司开通的行业显示(公司未设置行业时全部显示)
// 新增页面:在对应空间 / 板块里加一行即可,路由仍在 modules/index.tsx 注册
// ============================================================
import {
  AccountBookOutlined, ApartmentOutlined, AppstoreOutlined, BarChartOutlined, BuildOutlined, CalculatorOutlined,
  BankOutlined, CarOutlined, CheckSquareOutlined, CoffeeOutlined, ControlOutlined, DatabaseOutlined, FileDoneOutlined, GlobalOutlined, HddOutlined,
  HomeOutlined, InboxOutlined, KeyOutlined, LineChartOutlined, MessageOutlined, PayCircleOutlined, ProfileOutlined,
  ReadOutlined, RiseOutlined, SafetyCertificateOutlined, SendOutlined,
  SettingOutlined, ShopOutlined, TagsOutlined, ShoppingCartOutlined, TeamOutlined, ToolOutlined, UserOutlined, WalletOutlined,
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
  /** 所属行业(engineering / trade / manufacturing / retail):当前公司未开通该行业时整项隐藏 */
  industry?: string | string[];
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
const board = (key: string, labelKey: string, icon: ReactNode, children: MenuDef[], industry?: string | string[]): MenuDef => ({ key, labelKey, icon, children, industry });
const only = (industry: string | string[], m: MenuDef): MenuDef => ({ ...m, industry });

const VOUCHER = 'finance:voucher:view';
/** 销售侧(报价、销售合同、发货、退货、佣金、出口退税):贸易与制造共用,与后端 trade.module.ts SALES_INDUSTRIES 一致 */
const SALES = ['trade', 'manufacturing'];
/** 门店运营底座开放的行业,与后端 store.defs.ts STORE_INDUSTRIES 一致 */
const STORE = ['retail', 'catering', 'hospitality', 'logistics'];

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
      // 知识库(制度 / 手册):人人可看,只显示当前界面语言的文档
      page('/kb', 'menu.kb', 'kb:view', { icon: <ReadOutlined /> }),
      // 申请开通未授权的功能(临时兼任岗位),也可在「全部应用」点上锁的功能直接申请
      page('/biz/perm_request', 'nav.permRequest', 'iam:permreq:view', { icon: <KeyOutlined /> }),
    ],
  },
  {
    key: 'biz', labelKey: 'nav.biz', titleKey: 'nav.bizTitle', icon: <AppstoreOutlined />,
    menus: [
      // 签约之前:客户、商机、市场活动、投标、报价;签约之后的客户服务
      board('market', 'nav.market', <RiseOutlined />, [
        md('partner', 'menu.mdPartner'),
        doc('opportunity', 'market:opp'),
        doc('marketing_activity', 'market:act'),
        only('engineering', doc('bid', 'eng:bid')),
        only(SALES, doc('quotation', 'trade:qt')),
        doc('service_ticket', 'market:svc'),
      ]),
      // 工程项目按业务子类分组,方便查找
      board('eng', 'menu.engineering', <BuildOutlined />, [
        group('eng-contract', 'nav.engContract', [
          doc('project_setup', 'eng:ps'),
          doc('main_contract', 'eng:mc'),
          doc('variation_order', 'eng:vo'),
          doc('owner_measurement', 'eng:om'),
          doc('final_settlement', 'eng:fs'),
          doc('retention_release', 'eng:rr'),
          page('/eng/retention', 'nav.retentionLedger', 'eng:rr:view'),
        ]),
        group('eng-sub', 'nav.engSub', [
          doc('sub_contract', 'eng:sub'),
          doc('sub_variation', 'eng:svo'),
          doc('sub_settlement', 'eng:ss'),
          doc('sub_final_settlement', 'eng:sfs'),
          doc('sub_retention_release', 'eng:srr'),
        ]),
        group('eng-plan', 'nav.engPlan', [
          doc('business_plan', 'eng:bp'),
          page('/eng/plan-execution', 'nav.planExecution', 'eng:bp:view'),
          doc('cost_budget', 'eng:cb'),
        ]),
        group('eng-schedule', 'nav.engSchedule', [
          doc('schedule_plan', 'eng:sp'),
          doc('progress_report', 'eng:pr'),
          page('/eng/gantt', 'menu.gantt', 'eng:sp:view'),
          doc('construction_log', 'eng:cl'),
        ]),
        group('eng-material', 'nav.engMaterial', [
          doc('material_plan', 'eng:mp'),
          // 材料入库单 = 入库单(与供应链共用,填所属项目与需用计划)
          { ...doc('goods_receipt', 'trade:gr', 'nav.materialReceipt'), key: 'eng-goods-receipt' },
          doc('material_issue', 'eng:mi'),
          doc('material_return', 'eng:mr'),
          { ...page('/trade/stock', 'menu.stock', 'trade:stock:view'), key: 'eng-stock' },
        ]),
        group('eng-resource', 'nav.engResource', [
          md('labor-team', 'nav.mdLaborTeam'),
          doc('labor_timesheet', 'eng:lg'),
          md('equipment', 'nav.mdEquipment'),
          doc('equipment_usage', 'eng:tb'),
          page('/eng/equipment', 'nav.equipmentLedger', 'eng:tb:view'),
        ]),
        group('eng-qs', 'nav.engQs', [
          doc('quality_inspection', 'eng:qi'),
          doc('safety_inspection', 'eng:si'),
        ]),
        group('eng-analysis', 'nav.engAnalysis', [
          page('/eng/dashboard', 'menu.engDashboard', 'eng:dashboard:view'),
          page('/eng/relations', 'menu.projectRelations', 'eng:dashboard:view'),
          page('/eng/cost-budget', 'nav.costBudget', 'eng:cb:view'),
          md('project', 'menu.mdProject'),
        ]),
      ], 'engineering'),
      board('trade', 'nav.trade', <GlobalOutlined />, [
        doc('sales_contract', 'trade:sc'),
        doc('delivery_note', 'trade:dn'),
        doc('sales_return', 'trade:sr'),
        doc('commission_settlement', 'trade:yj'),
        doc('export_refund', 'trade:ts'),
      ], SALES),
      // 制造:BOM → 生产工单 → 领料 → 完工入库;缺料分析生成采购申请
      board('mfg', 'nav.mfg', <ToolOutlined />, [
        doc('bom', 'mfg:bom'),
        doc('production_order', 'mfg:mo'),
        doc('production_issue', 'mfg:ll'),
        doc('production_return', 'mfg:tl'),
        doc('production_receipt', 'mfg:wg'),
        doc('work_report', 'mfg:bg'),
        doc('cost_allocation', 'mfg:ft'),
        page('/mfg/mrp', 'nav.mrp', 'mfg:mo:view'),
      ], 'manufacturing'),
      // 零售(零售 / 餐饮):价格与促销、门店要货、商品毛利
      board('retail', 'nav.retail', <TagsOutlined />, [
        doc('price_change', 'retail:tj'),
        doc('promotion', 'retail:cx'),
        doc('store_requisition', 'retail:yh'),
        { ...doc('stock_transfer', 'trade:tr'), key: 'retail-transfer' },
        page('/retail/margin', 'nav.itemMargin', 'retail:report:view'),
        md('store-stock-level', 'nav.mdStockLevel'),
      ], ['retail', 'catering']),
      // 餐饮(餐饮 / 酒店):菜品配方(BOM)、中央厨房加工、厨房领用、团餐结算、成本分析;配送用零售板块的门店要货与调拨
      board('catering', 'nav.catering', <CoffeeOutlined />, [
        { ...doc('bom', 'mfg:bom', 'nav.recipe'), key: 'catering-bom' },
        doc('kitchen_production', 'catering:jg'),
        doc('kitchen_issue', 'catering:ly'),
        doc('group_meal', 'catering:tc'),
        page('/catering/cost', 'nav.foodCost', 'catering:report:view'),
        md('meal-rate', 'nav.mdMealRate'),
      ], ['catering', 'hospitality']),
      // 酒店:夜审日报(收入与收款走门店运营的销售日结单)、经营指标、客房房型
      board('hotel', 'nav.hotel', <BankOutlined />, [
        doc('night_audit', 'hotel:ys'),
        { ...doc('daily_settlement', 'store:rj'), key: 'hotel-settlement' },
        page('/hotel/kpi', 'nav.hotelKpi', 'hotel:report:view'),
        md('room-type', 'nav.mdRoomType'),
      ], 'hospitality'),
      // 员工公寓:各行业通用(工程营地、工厂宿舍、酒店员工宿舍)
      board('dorm', 'nav.dorm', <HomeOutlined />, [
        doc('dorm_checkin', 'dorm:rz'),
        doc('dorm_checkout', 'dorm:ts'),
        page('/dorm/board', 'nav.dormBoard', 'dorm:report:view'),
        md('dorm-room', 'nav.mdDormRoom'),
      ]),
      // 运输:运单 → 派车 → 回单签收;出车费用、维修保养;车队看板与单车单趟利润;车辆 / 证照 / 运价
      board('logistics', 'nav.logistics', <CarOutlined />, [
        doc('waybill', 'logistics:yd'),
        doc('trip', 'logistics:pc'),
        doc('trip_pod', 'logistics:hd'),
        doc('trip_expense', 'logistics:fy'),
        doc('vehicle_service', 'logistics:by'),
        page('/logistics/fleet', 'nav.fleet', 'logistics:report:view'),
        page('/logistics/profit', 'nav.tripProfit', 'logistics:report:view'),
        md('vehicle', 'nav.mdVehicle'),
        md('vehicle-license', 'nav.mdLicense'),
        md('freight-rate', 'nav.mdFreightRate'),
      ], 'logistics'),
      // 门店运营底座:零售 / 餐饮 / 酒店 / 运输共用(日结、会员储值、门店日报;门店 / 收款渠道 / 会员档案)
      board('store', 'nav.store', <ShopOutlined />, [
        doc('daily_settlement', 'store:rj'),
        doc('member_topup', 'store:cz'),
        page('/store/daily', 'nav.storeDaily', 'store:report:view'),
        md('store', 'nav.mdStore'),
        md('member', 'nav.mdMember'),
        md('payment-channel', 'nav.mdChannel'),
      ], STORE),
      // 各行业共用:采购与库存
      board('supply', 'nav.supply', <ShoppingCartOutlined />, [
        doc('purchase_requisition', 'trade:pq'),
        doc('purchase_inquiry', 'trade:rq'),
        doc('purchase_order', 'trade:po'),
        doc('goods_receipt', 'trade:gr'),
        doc('purchase_return', 'trade:pt'),
        doc('landed_cost', 'trade:lc'),
        page('/trade/shipments', 'nav.shipments', 'trade:po:view'),
        doc('stock_transfer', 'trade:tr'),
        doc('stock_count', 'trade:pd'),
        page('/trade/stock', 'menu.stock', 'trade:stock:view'),
        md('item', 'menu.mdItem'),
        md('warehouse', 'menu.mdWarehouse'),
      ]),
      // ponytail: 零售 / 餐饮 / 酒店 / 运输的行业板块在门店运营底座之上逐个加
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
        page('/finance/cash-forecast', 'fplan.menuForecast', 'finance:fundplan:view'),
        page('/finance/budget-execution', 'fplan.menuBudget', 'finance:budget:view'),
      ]),
      board('fin-gl', 'nav.finGl', <CalculatorOutlined />, [
        page('/finance/alerts', 'falert.menu', VOUCHER),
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
        page('/finance/einvoice', 'ngpack.menuEinv', VOUCHER),
        page('/finance/tax-calendar', 'ngpack.menuCalendar', VOUCHER),
        page('/finance/capital-allowance', 'ngpack.menuCa', VOUCHER),
        page('/finance/tax-computation', 'ngpack.menuComp', VOUCHER),
        page('/finance/country-params', 'ngpack.menuParams', VOUCHER),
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
        doc('business_trip', 'hr:btrip'),
        doc('overseas_trip', 'hr:trip'),
        page('/hr/employee-documents', 'org2.menuDocs'),
        // 通讯录不再单列:员工在「消息 → 通讯录」里查人;增删人员、授权在「设置 → 用户管理」(仅管理员)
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
    key: 'sys', labelKey: 'nav.sys', titleKey: 'nav.sysTitle', icon: <SettingOutlined />, bottom: true,
    menus: [
      board('iam', 'nav.iam', <ApartmentOutlined />, [
        page('/admin/orgs', 'menu.orgs', 'system:org:manage'),
        page('/admin/positions', 'org2.menuPositions', 'system:org:manage'),
        page('/admin/users', 'menu.users', 'system:user:manage'),
        page('/admin/roles', 'menu.roles', 'system:role:manage'),
        page('/admin/audit', 'menu.audit', 'system:audit'),
      ]),
      // 「数据」是超级管理员独有的功能:四项权限都不在任何角色里,其他人在设置里也看不到这一组
      board('data', 'nav.data', <BarChartOutlined />, [
        page('/data/query', 'dq.title', 'ask:use'),
        page('/ask', 'menu.ask', 'ask:use'),
        page('/data-center', 'p6.title', 'data:center'),
        page('/analytics/expense', 'menu.analytics', 'analytics:view'),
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

/** 行业是否开通:公司未设置行业(空)视为全部开通 */
/** 菜单 / 板块可属于多个行业(如国际贸易板块:贸易与制造都要卖货),开通其中任一即显示 */
export const industryOn = (industry: string | string[] | undefined, industries: string[] | undefined) =>
  !industry || !industries?.length || (Array.isArray(industry) ? industry : [industry]).some((x) => industries.includes(x));

/** 按权限与当前公司开通的行业过滤菜单树:没有可见子项的板块 / 阶段整块去掉 */
export function visibleMenus(list: MenuDef[], can: (perm: string) => boolean, industries?: string[]): MenuDef[] {
  return list.flatMap((m) => {
    if (m.perm && !can(m.perm)) return [];
    if (!industryOn(m.industry, industries)) return [];
    if (!m.children) return [m];
    const children = visibleMenus(m.children, can, industries);
    return children.length ? [{ ...m, children }] : [];
  });
}

/** 菜单树里的全部页面(深度优先,即显示顺序) */
export function leafItems(list: MenuDef[]): MenuDef[] {
  return list.flatMap((m) => (m.children ? leafItems(m.children) : m.path ? [m] : []));
}

const under = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(prefix.endsWith('/') ? prefix : prefix + '/');

export interface NavSection {
  /** 空间 key,或 空间.板块 */
  key: string;
  /** 标题词条:板块内为 [空间短名, 板块名],否则 [空间标题] */
  titleKeys: string[];
  /** 与左侧导航一致的排序值 */
  order: number;
  /** 该入口所属行业(行业板块或行业专属页面) */
  industry?: string | string[];
}

/**
 * 任意入口(应用目录、发起清单)按导航归到 空间 / 板块,保证全系统只有一套分类。
 * 不看权限(调用方的数据已按权限过滤);找不到归属返回 undefined
 */
export function navSection(path: string): NavSection | undefined {
  const p = path.split('?')[0];
  let best: (NavSection & { len: number }) | undefined;
  NAV.forEach((s, i) => {
    (s.menus ?? []).forEach((top, j) => {
      const isBoard = !!top.children && !top.group;
      for (const m of leafItems([top])) {
        if (!m.path || !under(p, m.path) || m.path.length <= (best?.len ?? -1)) continue;
        const industry = m.industry ?? top.industry ?? industryInside(top, m);
        best = isBoard
          ? { key: `${s.key}.${top.key}`, titleKeys: [s.labelKey, top.labelKey], order: i * 100 + j, len: m.path.length, industry }
          : { key: s.key, titleKeys: [s.titleKey], order: i * 100, len: m.path.length, industry };
      }
    });
  });
  if (best) return { key: best.key, titleKeys: best.titleKeys, order: best.order, industry: best.industry };
  // 菜单项的附加归属(如 /flow/done 归「流程中心」)
  for (const [i, s] of NAV.entries()) {
    for (const [j, top] of (s.menus ?? []).entries()) {
      if (!leafItems([top]).some((m) => m.match?.some((x) => under(p, x)))) continue;
      return top.children && !top.group
        ? { key: `${s.key}.${top.key}`, titleKeys: [s.labelKey, top.labelKey], order: i * 100 + j }
        : { key: s.key, titleKeys: [s.titleKey], order: i * 100 };
    }
  }
  const i = NAV.findIndex((s) => (s.path && under(p, s.path)) || s.match?.some((m) => under(p, m)));
  return i >= 0 ? { key: NAV[i].key, titleKeys: [NAV[i].titleKey], order: i * 100 } : undefined;
}

/** 菜单项在某棵子树里时,取路径上最近的 industry(阶段分组等中间层) */
function industryInside(root: MenuDef, leaf: MenuDef): string | string[] | undefined {
  const walk = (m: MenuDef, inherited?: string | string[]): string | string[] | undefined | null => {
    const ind = m.industry ?? inherited;
    if (m === leaf) return ind ?? null;
    for (const c of m.children ?? []) {
      const r = walk(c, ind);
      if (r !== undefined) return r;
    }
    return undefined;
  };
  return walk(root) ?? undefined;
}

/** 按导航分组,组的顺序与左侧导航一致;归不了类的放最后「其他」;当前公司未开通的行业入口不列出 */
export function groupByNav<T>(
  items: T[], pathOf: (x: T) => string | undefined, industries?: string[],
  /** keepOffIndustry:未开通行业的板块也保留(流程中心等「本人已有的数据」不能因当前公司的行业设置被藏掉,如兼职别的公司) */
  opts?: { keepOffIndustry?: boolean },
): { section: NavSection; items: T[] }[] {
  const other: NavSection = { key: 'other', titleKeys: ['nav.other'], order: 1e6 };
  const map = new Map<string, { section: NavSection; items: T[] }>();
  for (const x of items) {
    const path = pathOf(x);
    const section = (path && navSection(path)) || other;
    if (!opts?.keepOffIndustry && !industryOn(section.industry, industries)) continue;
    if (!map.has(section.key)) map.set(section.key, { section, items: [] });
    map.get(section.key)!.items.push(x);
  }
  return [...map.values()].sort((a, b) => a.section.order - b.section.order);
}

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
