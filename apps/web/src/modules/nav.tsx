// ============================================================
// 导航结构(唯一来源):左侧图标栏 = 空间,右侧二级菜单 = 板块 / 流程阶段 / 页面
//   消息 · 工作台 · 业务 · 录入 · 数据 · 设置(业务分区:综合 / 财务 / 合同商法 / 市场运营 / 供应链 / 行业)
// 规则:
//   - 空间尽量概括,只放 7 个;行业板块(工程、贸易,以后的制造、零售)挂在「业务」下面
//   - 空间下第一层是板块(可折叠),板块内按业务流程先后排,可用 group 加阶段小标题
//   - 部门不作为菜单层级,由权限决定每个人能看到什么;一个空间里没有可见页面就整块隐藏
//   - 业务模块板块 / 模块专属页面标 module,按当前公司开通的业务模块显示(key 与后端 core/biz-modules.ts 一致)
//   - 录入 / 设置与业务分开:各板块的原始数据维护页(标 entry,如会计科目、仓库、往来单位)与参数配置页写在该板块 / 分组的 settings 里,
//     不在业务菜单显示,由 spaceFromBiz 按业务的分区 / 板块结构分别自动生成到「录入」「设置」空间——板块与模块标记都取自业务板块,
//     行业开通联动天然一致(scripts/nav-check 校验);没有任何设置权限的人整个「设置」图标都不出现
// 新增页面:在对应空间 / 板块里加一行即可,路由仍在 modules/index.tsx 注册
// ============================================================
import {
  AccountBookOutlined, ApartmentOutlined, FormOutlined, AuditOutlined, AppstoreOutlined, ClusterOutlined, TeamOutlined, BarChartOutlined, BuildOutlined, CalculatorOutlined,
  BankOutlined, CarOutlined, CoffeeOutlined, ControlOutlined, DatabaseOutlined, FileDoneOutlined, GlobalOutlined, HddOutlined,
  HomeOutlined, InboxOutlined, LineChartOutlined, MessageOutlined, PayCircleOutlined, ProfileOutlined,
  RiseOutlined, SafetyCertificateOutlined, SendOutlined,
  SettingOutlined, ShopOutlined, TagsOutlined, ShoppingCartOutlined, ToolOutlined, UserOutlined, WalletOutlined,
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
  /** true:分区小标题(不可折叠、无 children),把后面的板块归到一个分区下,如业务里的 综合 / 财务 / 通用 / 行业 */
  heading?: boolean;
  /** 分区主色:分区标题图标与「业务发起」卡片彩条共用 */
  color?: string;
  /** 所属业务模块(key 与后端 core/biz-modules.ts 一致):当前公司未开通时整项隐藏;不填 = 常开 */
  module?: string;
  /** 顶栏搜索的同义词(中英文,不求全,放最常搜的几个) */
  keywords?: string[];
  /** 除 perm 外还须同时具备的权限(如基础资料设置页:维护权限 + 基础资料查看权限,后者是页面路由的要求) */
  alsoPerm?: string;
  /** 该板块 / 分组的录入页与设置页:不在业务菜单显示,标 entry 的生成到「录入」空间,其余到「设置」空间的同名板块(见 spaceFromBiz) */
  settings?: MenuDef[];
  /** 原始数据维护页(放「录入」空间);不标 = 参数配置页(放「设置」空间) */
  entry?: boolean;
  /** 置顶醒目入口(如「业务发起」):二级菜单顶部渲染成卡片,固定不随菜单滚动;subKey = 卡片小字说明 */
  featured?: boolean;
  subKey?: string;
  /** 菜单页内的页签(设置类页面),顶栏搜索可直达:path = 菜单 path + ?tab=<tab>;页面须用 useTabParam 支持 ?tab= */
  sections?: MenuSection[];
  children?: MenuDef[];
}

export interface MenuSection {
  key: string;
  /** 页签名词条(复用页面已有的 i18n key) */
  labelKey: string;
  tab: string;
  /** 不填 = 继承菜单的权限 */
  perm?: string;
  keywords?: string[];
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
  /** 单页空间(无二级菜单)的顶栏搜索同义词 */
  keywords?: string[];
}

/** 系统首页 = 工作台首页 = 流程中心「我的待办」(登录后、点 Logo、404 返回都到这里) */
export const HOME_PATH = '/flow/todo';

/** 通用单据(/biz/:docType)菜单项 */
/**
 * 单据的口语同义词(顶栏搜索、AI 助手链接候选共用):用户说的往往不是单据名(「年假」→ 请假审批、「挪仓库」→ 调拨单)。
 * 只放 ≥2 字、不会和别的单据撞车的说法;「报销」「合同」这类泛词别放。改完跑 pnpm ai:check
 */
const DOC_KEYWORDS: Record<string, string[]> = {
  hiring_request: ['招聘', '招人', '招工', '要招', '用人需求'],
  hr_onboard: ['入职', '报到', '新员工', '新人入职'],
  hr_transfer: ['调岗', '调动', '调回', '换岗', '换部门'],
  hr_resign: ['离职', '辞职', '辞退', '解聘', '劳动合同到期'],
  leave_request: ['请假', '年假', '病假', '事假', '调休', '婚假', '产假', '丧假', '探亲假'],
  business_trip: ['出差'],
  overseas_trip: ['出国', '回国', '出境', '去中国', '境外出差'],
  seal_request: ['盖章', '用印', '公章', '合同章', '法人章'],
  supplies_request: ['办公用品', '文具', '打印纸', 'A4纸', '领用办公'],
  asset_request: ['申购电脑', '资产报废', '资产调拨'],
  dorm_checkin: ['住宿舍', '入住宿舍', '宿舍登记'],
  dorm_checkout: ['退宿', '搬出宿舍'],
  travel_claim: ['差旅', '住宿费', '酒店费', '机票', '车票', '出差报销', '出差补助'],
  loan_bill: ['借款', '借钱', '备用金', '预支'],
  payment_request: ['付款申请', '服务费', '没有合同', '无合同付款', '付税'],
  deposit_payment: ['保证金', '投标保证金', '履约保证金'],
  sales_invoice: ['开票', '开发票'],
  purchase_invoice: ['收到发票', '供应商发票'],
  contract_approval: ['签合同', '合同审批', '租赁合同'],
  contract_supplement: ['合同金额增加', '合同变更', '增加合同额', '延期合同'],
  contract_termination: ['终止合同', '解除合同', '合同不做'],
  poa_request: ['授权书', '委托书', '授权委托'],
  quotation: ['报价'],
  purchase_requisition: ['请购', '要买'],
  purchase_inquiry: ['比价', '询价'],
  purchase_order: ['下采购单'],
  goods_receipt: ['到货', '收货'],
  landed_cost: ['海运费', '清关费', '运杂费', '到岸成本'],
  stock_transfer: ['挪库', '移库', '转仓', '另一个仓库'],
  stock_count: ['盘点', '盘库'],
  delivery_note: ['发货', '报关'],
  export_refund: ['退税'],
  project_setup: ['立项', '新项目'],
  owner_measurement: ['工程量', '业主计量', '进度款申请'],
  variation_order: ['设计变更', '工程签证'],
  sub_settlement: ['分包结算', '分包进度款', '对下计量'],
  sub_retention_release: ['退质保金', '退还质保金'],
  retention_release: ['收质保金', '收回质保金'],
  material_issue: ['领料', '领材料', '领钢筋', '领水泥'],
  material_return: ['退料'],
  construction_log: ['写日志', '施工记录'],
  labor_timesheet: ['班组结算', '工人工资', '劳务结算', '点工'],
  equipment_usage: ['设备台班', '机械使用'],
  production_receipt: ['完工入库', '生产完'],
  production_order: ['生产任务', '排产'],
  work_report: ['报工', '工时'],
  daily_settlement: ['营业款', '日结', '交款'],
  member_topup: ['充值', '储值'],
  price_change: ['调价', '改价'],
  promotion: ['促销', '打折', '优惠活动'],
  store_requisition: ['要货', '补货', '门店缺货'],
  kitchen_production: ['中央厨房', '半成品'],
  night_audit: ['夜审'],
  trip: ['派车', '安排车辆', '调度车辆'],
  trip_pod: ['回单', '签收'],
  trip_expense: ['油费', '过路费', '出车费用', '加油'],
  vehicle_service: ['保养', '维修车辆', '修车'],
};
const doc = (code: string, perm: string, labelKey = `doctype.${code}`): MenuDef =>
  ({ key: `biz-${code}`, labelKey, path: `/biz/${code}`, perm: `${perm}:view`, ...(DOC_KEYWORDS[code] ? { keywords: DOC_KEYWORDS[code] } : {}) });
/** 基础资料菜单项 */
const md = (entity: string, labelKey: string): MenuDef =>
  ({ key: `md-${entity}`, labelKey, path: `/masterdata/${entity}`, perm: 'masterdata:view' });
/** 基础资料设置页:菜单只给有该模块设置权限的人(managePerm 与后端 entities.ts 的维护权限一致,每个模块一个设置权限) */
const mdSet = (entity: string, labelKey: string, managePerm: string): MenuDef =>
  ({ ...md(entity, labelKey), perm: managePerm, alsoPerm: 'masterdata:view', entry: true });
const page = (path: string, labelKey: string, perm?: string, extra?: Partial<MenuDef>): MenuDef =>
  ({ key: path, labelKey, path, perm, ...extra });
const group = (key: string, labelKey: string, children: MenuDef[], settings?: MenuDef[]): MenuDef => ({ key, labelKey, group: true, children, settings });
/** 分区小标题:后面的板块(直到下一个分区标题)都属于这个分区 */
const heading = (key: string, labelKey: string, icon: ReactNode, color: string): MenuDef => ({ key, labelKey, icon, color, heading: true });
const board = (key: string, labelKey: string, icon: ReactNode, children: MenuDef[], module?: string, settings?: MenuDef[]): MenuDef =>
  ({ key, labelKey, icon, children, module, settings });
/** 给菜单项 / 阶段分组标模块(板块里只有部分页面属于另一个模块时用) */
const only = (module: string, m: MenuDef): MenuDef => ({ ...m, module });

const VOUCHER = 'finance:voucher:view';

/** 业务空间的菜单(含各板块的 settings 声明,设置空间据此生成) */
const BIZ_MENUS: MenuDef[] = [
  // 业务发起:按板块列出本人有权新建的全部单据,一点即开
  page('/flow/launch', 'menu.launch', undefined, { icon: <SendOutlined />, featured: true, subKey: 'nav.launchSub', keywords: ['发起', '新建', '新建单据', '发起申请', '申请', '新建审批', '权限申请', '报销', '请假', 'launch', 'new', 'request'] }),
  heading('sec-org', 'nav.org', <TeamOutlined />, '#722ed1'),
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
    // 我的工资条:人人可看本人的
    page('/payroll/my', 'payroll.menuMy', undefined, { keywords: ['工资条', '薪资', '工资', 'payslip', 'salary'] }),
  ], 'payroll', [
    page('/payroll/profiles', 'payroll.menuProfiles', 'payroll:settings', { keywords: ['薪资档案', '工资'], entry: true }),
    page('/payroll/settings', 'payroll.menuSettings', 'payroll:settings', { keywords: ['薪资设置', '个税', '社保'] }),
  ]),
  board('admin-office', 'nav.office', <InboxOutlined />, [
    doc('seal_request', 'oa:seal'),
    page('/office/seals', 'org2.menuSeals'),
    doc('supplies_request', 'oa:supplies'),
    doc('asset_request', 'oa:asset'),
    // 权限申请:员工申请开通功能 / 数据权限
    doc('perm_request', 'iam:permreq', 'nav.permRequest'),
    // 知识库(制度 / 手册):人人可看,只显示当前界面语言的文档
    page('/kb', 'menu.kb', 'kb:view', { keywords: ['制度', '手册', '知识库', 'knowledge'] }),
    // 员工宿舍(工程营地、工厂宿舍等,行政管理):开通宿舍模块的公司才显示
    only('dorm', group('dorm', 'nav.dorm', [
      doc('dorm_checkin', 'dorm:rz'),
      doc('dorm_checkout', 'dorm:ts'),
      page('/dorm/board', 'nav.dormBoard', 'dorm:report:view', { keywords: ['宿舍', '床位', '住宿费', '公寓', 'dorm'] }),
    ], [mdSet('dorm-room', 'nav.mdDormRoom', 'dorm:master:manage')])),
  ]),
  heading('sec-fin', 'nav.fin', <AccountBookOutlined />, '#08979c'),
  board('fin-claim', 'nav.finClaim', <FileDoneOutlined />, [
    page('/expense/claims', 'menu.expenseClaim', 'expense:claim:view', { keywords: ['报销', '费用', 'expense'] }),
    doc('travel_claim', 'finance:travel'),
    doc('loan_bill', 'finance:loan'),
    doc('payment_request', 'finance:payreq'),
    doc('deposit_payment', 'finance:deposit'),
  ]),
  board('fin-fund', 'nav.finFund', <WalletOutlined />, [
    doc('receipt', 'trade:receipt'),
    doc('payment', 'trade:payment'),
    page('/finance/cashier', 'menu.cashier', 'finance:cashier', { keywords: ['出纳', '银行', '日记账', 'cash'] }),
    page('/finance/cash-forecast', 'fplan.menuForecast', 'finance:fundplan:view', { keywords: ['资金预测', '现金流', 'forecast'] }),
    doc('dept_budget', 'finance:budget'),
    page('/finance/budget-execution', 'fplan.menuBudget', 'finance:budget:view', { keywords: ['预算', 'budget'] }),
  ]),
  board('fin-gl', 'nav.finGl', <CalculatorOutlined />, [
    page('/finance/alerts', 'falert.menu', VOUCHER, { keywords: ['预警', '告警', '风险', 'alert', 'warning'] }),
    page('/finance/vouchers', 'menu.vouchers', VOUCHER, { keywords: ['记账凭证', 'voucher', 'journal'] }),
    page('/finance/trial-balance', 'menu.trialBalance', VOUCHER, { keywords: ['试算平衡', '余额表'] }),
    page('/finance/ledger', 'menu.ledger', VOUCHER, { keywords: ['明细账', '总账', 'ledger'] }),
    page('/finance/arap', 'menu.arap', VOUCHER, { keywords: ['应收', '应付', '往来', 'AR', 'AP'] }),
    page('/finance/opening', 'menu.openingBalance', VOUCHER, { keywords: ['期初', '开账', '期初余额'] }),
  ]),
  board('fin-asset', 'nav.finAsset', <HddOutlined />, [
    doc('fixed_asset', 'finance:asset'),
    doc('asset_change', 'finance:asset'),
    page('/finance/assets', 'menu.assets', 'finance:asset:view', { keywords: ['折旧', '固定资产', 'depreciation'] }),
  ]),
  board('fin-tax', 'nav.finTax', <ProfileOutlined />, [
    doc('sales_invoice', 'finance:invoice'),
    doc('purchase_invoice', 'finance:invoice'),
    page('/finance/tax', 'menu.tax', VOUCHER, { keywords: ['增值税', 'VAT', '税务', 'tax'] }),
    page('/finance/einvoice', 'ngpack.menuEinv', VOUCHER, { keywords: ['电子发票', '发票', 'invoice'] }),
    page('/finance/tax-calendar', 'ngpack.menuCalendar', VOUCHER, { keywords: ['报税', '申报', '截止', 'deadline', 'filing'] }),
    page('/finance/capital-allowance', 'ngpack.menuCa', VOUCHER, { keywords: ['资本减免', '折旧抵税'] }),
    page('/finance/tax-computation', 'ngpack.menuComp', VOUCHER, { keywords: ['税务计算', '所得税', 'tax computation'] }),
  ]),
  board('fin-close', 'nav.finClose', <LineChartOutlined />, [
    page('/finance/fx-revaluation', 'menu.fxRevaluation', VOUCHER, { keywords: ['汇兑', '汇率重估'] }),
    page('/finance/close', 'menu.periodClose', VOUCHER, { keywords: ['结账', '月结', '关账', '账怎么结', 'closing'] }),
    page('/finance/statements', 'menu.statements', VOUCHER, { keywords: ['资产负债表', '利润表', '现金流量表', 'balance sheet', 'P&L', '报表'] }),
  ]),
  // 财务资料与参数:整块只在「设置 → 财务」里
  board('fin-base', 'nav.finBase', <DatabaseOutlined />, [], undefined, [
    mdSet('account', 'menu.mdAccount', 'finance:settings'),
    mdSet('bank-account', 'menu.mdBankAccount', 'finance:settings'),
    mdSet('currency', 'menu.mdCurrency', 'finance:settings'),
    mdSet('exchange-rate', 'menu.mdFxRate', 'finance:settings'),
    mdSet('tax-code', 'menu.mdTaxCode', 'finance:settings'),
    // 国家参数(税率、门槛等):财务设置权限可改;页面本身要求能看凭证
    page('/finance/country-params', 'ngpack.menuParams', 'finance:settings', { alsoPerm: VOUCHER }),
    page('/finance/settings', 'menu.financeSettings', 'finance:settings', {
    keywords: ['账套', '科目映射', '财务配置', 'settings'],
    sections: [
      { key: 'accounts', labelKey: 'fin.tabAccounts', tab: 'accounts', keywords: ['科目','account'] },
      { key: 'budget', labelKey: 'fplan.budgetSet', tab: 'budget', keywords: ['预算','budget'] },
      { key: 'books', labelKey: 'fin.tabBooks', tab: 'books', keywords: ['账套','book'] },
      { key: 'connector', labelKey: 'fin.tabConnector', tab: 'connector', keywords: ['财务软件','金蝶','用友','kingdee','sap'] },
      { key: 'mapping', labelKey: 'fin.tabMapping', tab: 'mapping', keywords: ['映射','对照','mapping'] },
      { key: 'einvoice', labelKey: 'ngpack.einvProviderTitle', tab: 'einvoice', keywords: ['电子发票','服务商','e-invoice'] },
    ],
  }),
  ]),
  // 合同商法(ARCHITECTURE §20):合同是经营入口,所有行业都用,独立成区
  heading('sec-legal', 'contract.secLegal', <AuditOutlined />, '#c41d7f'),
  board('legal', 'contract.menuManage', <SafetyCertificateOutlined />, [
    page('/contracts/mine', 'myc.menu', 'legal:contract:view', { keywords: ['我的合同', '合同台账', '合同进度', '撤回合同', 'my contracts'] }),
    doc('contract_approval', 'legal:contract'),
    doc('contract_supplement', 'legal:supp'),
    doc('contract_termination', 'legal:stop'),
    page('/contracts/ledger', 'ctr.menuLedger', undefined, { keywords: ['合同台账', '合同', 'contract'] }),
    page('/contracts/templates', 'contract.menuTemplates', undefined, { keywords: ['合同范本', '范本', '模板', '合同模板', 'template'] }),
    doc('poa_request', 'legal:poa'),
  ], undefined, [
    { ...mdSet('contract-type', 'contract.menuTypes', 'legal:template:manage'), keywords: ['合同类型', '合同分类', 'contract type'] },
  ]),
  // 市场运营与供应链各成一个分区(与合同商法平级):各行业都用,单列出来便于查找
  heading('sec-market', 'nav.secMarket', <RiseOutlined />, '#d46b08'),
  // 签约之前:客户、商机、市场活动、投标、报价;签约之后的客户服务
  board('market', 'nav.marketBoard', <TeamOutlined />, [
    only('market', doc('opportunity', 'market:opp')),
    only('market', doc('marketing_activity', 'market:act')),
    only('eng_project', doc('bid', 'eng:bid')),
    only('sales', doc('quotation', 'trade:qt')),
    only('market', doc('service_ticket', 'market:svc')),
  ], undefined, [
    // 往来单位、项目档案各行业通用:人人可在填单时选用,增删改只给有维护权限的人(在「录入」里)
    mdSet('partner', 'menu.mdPartner', 'masterdata:manage'),
    mdSet('project', 'menu.mdProject', 'masterdata:manage'),
  ]),
  heading('sec-supply', 'nav.secSupply', <ShoppingCartOutlined />, '#1677ff'),
  // 各行业共用:采购与库存
  board('supply', 'nav.supplyBoard', <InboxOutlined />, [
    doc('purchase_requisition', 'trade:pq'),
    doc('purchase_inquiry', 'trade:rq'),
    doc('purchase_order', 'trade:po'),
    doc('goods_receipt', 'trade:gr'),
    doc('purchase_return', 'trade:pt'),
    doc('landed_cost', 'trade:lc'),
    page('/trade/shipments', 'nav.shipments', 'trade:po:view', { keywords: ['物流', '在途', 'shipment'] }),
    doc('stock_transfer', 'trade:tr'),
    doc('stock_count', 'trade:pd'),
    page('/trade/stock', 'menu.stock', 'trade:stock:view', { keywords: ['库存', '还剩多少', '存货', 'stock'] }),
  ], 'scm', [mdSet('item', 'menu.mdItem', 'masterdata:manage'), mdSet('warehouse', 'menu.mdWarehouse', 'scm:settings')]),
  // 工程项目按业务子类分组,方便查找
  heading('sec-industry', 'nav.secIndustry', <ClusterOutlined />, '#389e0d'),
  board('eng', 'menu.engineering', <BuildOutlined />, [
    group('eng-contract', 'nav.engContract', [
      doc('project_setup', 'eng:ps'),
      doc('main_contract', 'eng:mc'),
      doc('variation_order', 'eng:vo'),
      doc('owner_measurement', 'eng:om'),
      only('eng_closeout', doc('final_settlement', 'eng:fs')),
      only('eng_closeout', doc('retention_release', 'eng:rr')),
      page('/eng/retention', 'nav.retentionLedger', 'eng:rr:view', { keywords: ['质保金', 'retention'], module: 'eng_closeout' }),
    ]),
    group('eng-sub', 'nav.engSub', [
      doc('sub_contract', 'eng:sub'),
      doc('sub_variation', 'eng:svo'),
      doc('sub_settlement', 'eng:ss'),
      only('eng_closeout', doc('sub_final_settlement', 'eng:sfs')),
      only('eng_closeout', doc('sub_retention_release', 'eng:srr')),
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
      only('eng_site', doc('construction_log', 'eng:cl')),
    ]),
    group('eng-material', 'nav.engMaterial', [
      doc('material_plan', 'eng:mp'),
      // 材料入库单 = 入库单(与供应链共用,填所属项目与需用计划)
      { ...doc('goods_receipt', 'trade:gr', 'nav.materialReceipt'), key: 'eng-goods-receipt' },
      doc('material_issue', 'eng:mi'),
      doc('material_return', 'eng:mr'),
      { ...page('/trade/stock', 'menu.stock', 'trade:stock:view', { keywords: ['库存', '仓库', 'stock'] }), key: 'eng-stock' },
    ]),
    only('eng_resources', group('eng-resource', 'nav.engResource', [
      doc('labor_timesheet', 'eng:lg'),
      doc('equipment_usage', 'eng:tb'),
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
  board('trade', 'nav.trade', <GlobalOutlined />, [
    doc('sales_contract', 'trade:sc'),
    doc('delivery_note', 'trade:dn'),
    doc('sales_return', 'trade:sr'),
    only('trade_intl', doc('commission_settlement', 'trade:yj')),
    only('trade_intl', doc('export_refund', 'trade:ts')),
  ], 'sales'),
  // 制造:BOM → 生产工单 → 领料 → 完工入库;缺料分析生成采购申请
  board('mfg', 'nav.mfg', <ToolOutlined />, [
    doc('bom', 'mfg:bom'),
    doc('production_order', 'mfg:mo'),
    doc('production_issue', 'mfg:ll'),
    doc('production_return', 'mfg:tl'),
    doc('production_receipt', 'mfg:wg'),
    only('mfg_cost', doc('work_report', 'mfg:bg')),
    only('mfg_cost', doc('cost_allocation', 'mfg:ft')),
    page('/mfg/mrp', 'nav.mrp', 'mfg:mo:view', { keywords: ['MRP', '缺料', '缺哪些', '物料需求'] }),
  ], 'mfg'),
  // 门店运营底座:零售 / 餐饮 / 酒店共用(日结、会员储值、门店日报;门店 / 收款渠道 / 会员档案)
  board('store', 'nav.store', <ShopOutlined />, [
    doc('daily_settlement', 'store:rj'),
    doc('member_topup', 'store:cz'),
    page('/store/daily', 'nav.storeDaily', 'store:report:view'),
    // 会员档案是店员日常维护,留在业务里
    md('member', 'nav.mdMember'),
  ], 'store', [mdSet('store', 'nav.mdStore', 'store:settings'), mdSet('payment-channel', 'nav.mdChannel', 'store:settings')]),
  // 零售(零售 / 餐饮):价格与促销、门店要货、商品毛利
  board('retail', 'nav.retail', <TagsOutlined />, [
    doc('price_change', 'retail:tj'),
    doc('promotion', 'retail:cx'),
    doc('store_requisition', 'retail:yh'),
    { ...doc('stock_transfer', 'trade:tr'), key: 'retail-transfer' },
    page('/retail/margin', 'nav.itemMargin', 'retail:report:view'),
  ], 'retail', [mdSet('store-stock-level', 'nav.mdStockLevel', 'retail:settings')]),
  // 餐饮(餐饮 / 酒店):菜品配方(BOM)、中央厨房加工、厨房领用、团餐结算、成本分析;配送用零售板块的门店要货与调拨
  board('catering', 'nav.catering', <CoffeeOutlined />, [
    { ...doc('bom', 'mfg:bom', 'nav.recipe'), key: 'catering-bom' },
    doc('kitchen_production', 'catering:jg'),
    doc('kitchen_issue', 'catering:ly'),
    doc('group_meal', 'catering:tc'),
    page('/catering/cost', 'nav.foodCost', 'catering:report:view'),
  ], 'catering', [mdSet('meal-rate', 'nav.mdMealRate', 'catering:master:manage')]),
  // 酒店:夜审日报(收入与收款走门店运营的销售日结单)、经营指标、客房房型
  board('hotel', 'nav.hotel', <BankOutlined />, [
    doc('night_audit', 'hotel:ys'),
    { ...doc('daily_settlement', 'store:rj'), key: 'hotel-settlement' },
    page('/hotel/kpi', 'nav.hotelKpi', 'hotel:report:view'),
  ], 'hotel', [mdSet('room-type', 'nav.mdRoomType', 'hotel:master:manage')]),
  // 运输:运单 → 派车 → 回单签收;出车费用、维修保养;车队看板与单车单趟利润;车辆 / 证照 / 运价
  board('logistics', 'nav.logistics', <CarOutlined />, [
    doc('waybill', 'logistics:yd'),
    doc('trip', 'logistics:pc'),
    doc('trip_pod', 'logistics:hd'),
    doc('trip_expense', 'logistics:fy'),
    doc('vehicle_service', 'logistics:by'),
    page('/logistics/fleet', 'nav.fleet', 'logistics:report:view'),
    page('/logistics/profit', 'nav.tripProfit', 'logistics:report:view'),
  ], 'logistics', [
    mdSet('vehicle', 'nav.mdVehicle', 'logistics:master:manage'),
    mdSet('vehicle-license', 'nav.mdLicense', 'logistics:master:manage'),
    mdSet('freight-rate', 'nav.mdFreightRate', 'logistics:master:manage'),
  ]),
  // ponytail: 零售 / 餐饮 / 酒店 / 运输的行业板块在门店运营底座之上逐个加
];

/** 生成的空间:录入(原始数据维护,板块 key 前缀 ent-)/ 设置(参数配置,前缀 set-) */
export const SPACE_PREFIX = { entry: 'ent-', settings: 'set-' } as const;

/**
 * 由业务菜单生成「录入」或「设置」空间的业务部分:分区标题、板块(名称、图标、模块)与业务一一对应,
 * 只收各板块 / 分组 settings 里对应的页(entry 标记区分)。分组上的模块(如宿舍、工程资源)下放到页上,
 * 所以行业 / 模块开通与业务板块同口径,不会出现「业务板块没开、录入 / 设置却能看到」或反过来。没有对应页的板块不生成。
 */
export function spaceFromBiz(menus: MenuDef[], which: keyof typeof SPACE_PREFIX): MenuDef[] {
  const pick = (list: MenuDef[] = []) => list.filter((x) => !!x.entry === (which === 'entry'));
  const collect = (m: MenuDef, inherited?: string): MenuDef[] => {
    const mod = m.module ?? inherited;
    const own = pick(m.settings).map((x) => (x.module || !mod ? x : { ...x, module: mod }));
    return [...own, ...(m.children ?? []).filter((c) => c.group).flatMap((c) => collect(c, mod))];
  };
  const prefix = SPACE_PREFIX[which];
  return menus.flatMap((m): MenuDef[] => {
    if (m.heading) return [{ ...m, key: `${prefix}${m.key}` }];
    if (!m.children || m.group) return [];
    // 板块自己的模块留在生成的板块上,板块内的分组模块下放到页上
    const items = [...pick(m.settings), ...m.children.filter((c) => c.group).flatMap((c) => collect(c))];
    return items.length ? [board(`${prefix}${m.key}`, m.labelKey, m.icon, items, m.module)] : [];
  });
}

export const NAV: SpaceDef[] = [
  {
    key: 'im', labelKey: 'nav.im', titleKey: 'nav.im', icon: <MessageOutlined />,
    path: '/im', match: ['/im', '/messages'],
  },
  {
    // 工作台 = 我的流程:单页空间(无二级菜单),点图标直接打开首页(流程中心;待办 / 已办 / 我的申请 / 待阅 / 未完成填报 / 审批代理 是里面的状态)
    key: 'work', labelKey: 'nav.work', titleKey: 'nav.work', icon: <HomeOutlined />,
    path: HOME_PATH, match: ['/flow/', '/drafts/'],
    keywords: ['工作台', '首页', '流程中心', '待办', '已办', '审批', '待阅', '审批代理', 'home', 'workbench', 'approval', 'todo'],
  },
  {
    // 业务 = 公司的全部办事入口:业务发起 + 各板块的单据与查询。分区顺序:综合(人人都用)→ 财务 → 通用 → 行业
    key: 'biz', labelKey: 'nav.biz', titleKey: 'nav.bizTitle', icon: <AppstoreOutlined />,
    menus: BIZ_MENUS,
  },
  {
    // 录入 = 原始数据(基础资料)的增删改:与业务同结构,按各模块的维护权限显示——只有岗位管理人员(设置包)有;
    // 其他人照样能在填单时选用这些资料,只是看不到「录入」按钮
    key: 'entry', labelKey: 'nav.entry', titleKey: 'nav.entryTitle', icon: <FormOutlined />,
    menus: spaceFromBiz(BIZ_MENUS, 'entry'),
  },
  {
    // 数据 = 管理人员看数:每一页单独授权(角色里给),看到的范围取角色的数据范围——部门负责人看本部门及下级,公司领导看全公司;
    // 岗位权限推荐给「负责人」层级推荐部门经理、给公司领导推荐公司领导角色,两者都带数据权限,管理员可改;普通员工没有,图标不出现
    key: 'data', labelKey: 'nav.data', titleKey: 'nav.data', icon: <BarChartOutlined />,
    menus: [
      page('/data-center', 'p6.title', 'data:center', { icon: <BarChartOutlined />, keywords: ['数据中心', '数据分析', '统计', '报表'] }),
      page('/analytics/expense', 'menu.analytics', 'analytics:view', { icon: <LineChartOutlined />, keywords: ['费用分析', '报销分析', '花了多少', '开支'] }),
      page('/data/query', 'dq.title', 'ask:use', { icon: <DatabaseOutlined />, keywords: ['查数', '问数', '取数', '查询'] }),
      page('/ask', 'menu.ask', 'ask:use', { icon: <MessageOutlined />, keywords: ['问答', '提问', 'AI'] }),
    ],
  },
  {
    // 设置 = 各板块的参数配置(与业务同结构,按设置权限显示)+ 系统级管理(管理员)
    key: 'sys', labelKey: 'nav.sys', titleKey: 'nav.sysTitle', icon: <SettingOutlined />, bottom: true,
    menus: [
      ...spaceFromBiz(BIZ_MENUS, 'settings'),
      heading('sec-sys', 'nav.secSys', <ControlOutlined />, '#595959'),
      board('iam', 'nav.iam', <ApartmentOutlined />, [
        page('/setup', 'setup.menu', 'system:org:manage', { keywords: ['开通引导', '初始化', '向导', '设置向导', 'setup', 'onboarding'] }),
        page('/admin/orgs', 'menu.orgs', 'system:org:manage', { keywords: ['部门', '公司', '组织架构', 'org', 'department'] }),
        page('/admin/positions', 'org2.menuPositions', 'system:org:manage', { keywords: ['岗位', '职位', 'position'] }),
        page('/admin/users', 'menu.users', 'system:user:manage', { keywords: ['账号', '用户', '密码', '导入员工', '批量导入', 'user', 'account'] }),
        page('/admin/roles', 'menu.roles', 'system:role:manage', { keywords: ['权限', '角色', '授权', 'permission', 'role'] }),
        page('/admin/perm-recommend', 'permrec.menu', 'system:role:assign', { keywords: ['权限推荐', '岗位权限', '职责冲突', '推荐角色', 'recommend', 'segregation'] }),
        page('/admin/audit', 'menu.audit', 'system:audit', { keywords: ['日志', '审计', 'log', 'audit'] }),
      ]),
      board('system', 'menu.system', <ControlOutlined />, [
        page('/admin/workflows', 'menu.workflows', 'system:workflow', {
        keywords: ['审批流', '流程配置', '催办', '改派', 'workflow'],
        sections: [
          { key: 'defs', labelKey: 'wfx.tabDefs', tab: 'defs', keywords: ['流程定义','审批流'] },
          { key: 'reminder', labelKey: 'wfx.tabReminder', tab: 'reminder', keywords: ['催办','提醒','reminder'] },
          { key: 'rules', labelKey: 'p2.tabRules', tab: 'rules', keywords: ['规则','rules'] },
          { key: 'reassign', labelKey: 'wfx.tabReassign', tab: 'reassign', keywords: ['改派','转交','reassign'] },
        ],
      }),
        page('/admin/code-rules', 'menu.codeRules', 'system:coderule', { keywords: ['编号', '单号', '编码规则'] }),
        page('/admin/print-templates', 'menu.printTemplates', 'system:print', { keywords: ['打印', '模板', 'print'] }),
        page('/admin/custom-fields', 'cfield.menu', 'system:customfield', { keywords: ['自定义字段', '加字段', '扩展字段', 'custom field'] }),
        page('/admin/theme', 'menu.theme', 'system:theme', { keywords: ['主题', '外观', '颜色', 'logo'] }),
        page('/admin/ai', 'menu.ai', 'system:ai', { keywords: ['AI', '模型', '大模型'] }),
        page('/admin/integration', 'wfx.hook.menu', 'system:integration', {
        keywords: ['集成', 'webhook', '接口', '对接'],
        sections: [
          { key: 'config', labelKey: 'wfx.hook.tabConfig', tab: 'config' },
          { key: 'deliveries', labelKey: 'wfx.hook.tabDeliveries', tab: 'deliveries', keywords: ['推送记录','日志','delivery'] },
        ],
      }),
        page('/admin/maintenance', 'menu.maintenance', 'system:maintenance', { keywords: ['维护', '备份', '索引重建'] }),
      ]),
    ],
  },
];

/**
 * 不在左侧菜单里、但顶栏搜索要能直达的页面(如头像菜单里的个人设置);不参与 NAV 的高亮 / 分类。
 * crumbKeys:面包屑词条,为空则不显示
 */
export const EXTRA_MENUS: { crumbKeys: string[]; menu: MenuDef }[] = [
  {
    crumbKeys: [],
    menu: {
      key: 'me-settings', labelKey: 'me.title', path: '/me/settings', keywords: ['个人', '设置', '密码', '头像', 'profile', 'settings'],
      sections: [
        { key: 'basic', labelKey: 'me.tabBasic', tab: 'basic', keywords: ['姓名', '手机', '邮箱', '工作状态'] },
        { key: 'cards', labelKey: 'me.tabCards', tab: 'cards', keywords: ['银行卡', '收款账户', 'bank card'] },
        { key: 'security', labelKey: 'me.tabSecurity', tab: 'security', keywords: ['密码', '修改密码', '登录', 'password'] },
        { key: 'signature', labelKey: 'me.tabSignature', tab: 'signature', keywords: ['签名', '手写', 'signature'] },
        { key: 'delegation', labelKey: 'me.tabDelegation', tab: 'delegation', keywords: ['代理', '代审', '休假', 'delegate'] },
        { key: 'documents', labelKey: 'me.tabDocuments', tab: 'documents', keywords: ['证件', '护照', '证照', 'passport'] },
        { key: 'notify', labelKey: 'me.tabNotify', tab: 'notify', keywords: ['通知', '邮件提醒', 'notification'] },
      ],
    },
  },
];

/**
 * 模块是否开通(与后端 core/biz-modules.ts moduleOn 同口径)。
 * modules = 当前公司开通的模块;undefined / null = 不限制(管理员「全部公司」);空数组 = 只有常开部分
 */
export const moduleOn = (module: string | undefined, modules: readonly string[] | null | undefined) =>
  !module || modules == null || modules.includes(module);

/** 按权限与当前公司开通的模块过滤菜单树:没有可见子项的板块 / 阶段整块去掉 */
export function visibleMenus(list: MenuDef[], can: (perm: string) => boolean, modules?: readonly string[] | null): MenuDef[] {
  const kept = list.flatMap((m) => {
    if (m.perm && !can(m.perm)) return [];
    if (m.alsoPerm && !can(m.alsoPerm)) return [];
    if (!moduleOn(m.module, modules)) return [];
    if (!m.children) return [m];
    const children = visibleMenus(m.children, can, modules);
    return children.length ? [{ ...m, children }] : [];
  });
  // 分区标题后面(到下一个分区标题前)没有可见项的,标题也不显示
  return kept.filter((m, i) => !m.heading || (i + 1 < kept.length && !kept[i + 1].heading));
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
  /** 该入口所属业务模块(模块板块或模块专属页面) */
  module?: string;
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
        const module = m.module ?? moduleInside(top, m) ?? top.module;
        best = isBoard
          ? { key: `${s.key}.${top.key}`, titleKeys: [s.labelKey, top.labelKey], order: i * 100 + j, len: m.path.length, module }
          : { key: s.key, titleKeys: [s.titleKey], order: i * 100, len: m.path.length, module };
      }
    });
  });
  if (best) return { key: best.key, titleKeys: best.titleKeys, order: best.order, module: best.module };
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

/** 菜单项在某棵子树里时,取路径上最近的 module(阶段分组等中间层) */
function moduleInside(root: MenuDef, leaf: MenuDef): string | undefined {
  const walk = (m: MenuDef, inherited?: string): string | undefined | null => {
    const ind = m.module ?? inherited;
    if (m === leaf) return ind ?? null;
    for (const c of m.children ?? []) {
      const r = walk(c, ind);
      if (r !== undefined) return r;
    }
    return undefined;
  };
  return walk(root) ?? undefined;
}

/** 按导航分组,组的顺序与左侧导航一致;归不了类的放最后「其他」;当前公司未开通的模块入口不列出 */
export function groupByNav<T>(
  items: T[], pathOf: (x: T) => string | undefined, modules?: readonly string[] | null,
  /** keepOffModule:未开通模块的板块也保留(流程中心等「本人已有的数据」不能因当前公司的模块设置被藏掉,如模块已停用的历史单据) */
  opts?: { keepOffModule?: boolean },
): { section: NavSection; items: T[] }[] {
  const other: NavSection = { key: 'other', titleKeys: ['nav.other'], order: 1e6 };
  const map = new Map<string, { section: NavSection; items: T[] }>();
  for (const x of items) {
    const path = pathOf(x);
    const section = (path && navSection(path)) || other;
    if (!opts?.keepOffModule && !moduleOn(section.module, modules)) continue;
    if (!map.has(section.key)) map.set(section.key, { section, items: [] });
    map.get(section.key)!.items.push(x);
  }
  return [...map.values()].sort((a, b) => a.section.order - b.section.order);
}

/** 板块所在的分区标题(如 biz.hr → 综合分区);不在分区里的返回 undefined */
export function sectionHeading(sectionKey: string): MenuDef | undefined {
  const [spaceKey, boardKey] = sectionKey.split('.');
  const menus = NAV.find((s) => s.key === spaceKey)?.menus ?? [];
  let heading: MenuDef | undefined;
  for (const m of menus) {
    if (m.heading) heading = m;
    if (m.key === boardKey) return heading;
  }
  return undefined;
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
