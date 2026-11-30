// 门店运营底座行业包清单(行业包推广,设计见 docs/INDUSTRY-PACKS-DESIGN.md):core/load-packs 启动时最先加载。
// 只放清单数据;单据(store.defs.ts)、记账规则(store.posting.ts)、基础资料(store.entities.ts)、权限点仍由门店模块自己注册。
// 门店是零售 / 餐饮 / 酒店三个行业包的底座,它们依赖本包(行业 → 行业,requires 声明);本包不依赖零售,
// 日结取价与价格核对走 price-hooks 的注册接口,由零售注册。三个行业的权限点由各自包的 grants 追加到本包的 store_staff / store_settings。
import { join } from 'node:path';
import { registerPack } from '../../core/packs';
import { p } from '../setup/setup-templates';
import { leader, fin } from '../../core/wf-steps';

const DOCS = ['rj', 'cz']; // 销售日结单、会员储值单
const VIEW = [...DOCS.map((d) => `store:${d}:view`), 'store:report:view'];
const ALL = [...VIEW, ...DOCS.map((d) => `store:${d}:create`), 'store:member:manage'];

registerPack({
  key: 'store',
  sort: 35,
  modules: [
    { key: 'store', group: 'store', nameZh: '门店运营', nameEn: 'Store Operations', requires: ['scm'], descZh: '门店、收款渠道、会员、销售日结、会员储值、门店日报', descEn: 'Stores, payment channels, members, daily settlement, top-ups', linkZh: '日结单扣供应链库存、出收入凭证;会员储值记合同负债', linkEn: 'Daily settlements reduce stock and post revenue; member top-ups post contract liabilities' },
  ],
  // 门店不是独立行业:零售 / 餐饮 / 酒店三个行业包按需带出 store 模块(requires)
  deptFunctions: [
    { key: 'store', nameZh: '门店 / 餐饮 / 酒店', nameEn: 'Stores / F&B / Hotel', defaultDuty: 'store_clerk', keywords: ['门店', '店', '超市', '餐厅', '食堂', '厨房', '酒店', '前台', '客房', 'store', 'shop', 'outlet', 'restaurant', 'canteen', 'kitchen', 'hotel', 'front desk'] },
  ],
  duties: [
    { key: 'store_manager', nameZh: '店长', nameEn: 'Store Manager', keywords: ['店长', '值班经理', '餐厅经理', '大堂经理', '前厅经理', 'store manager', 'shop manager', 'restaurant manager', 'duty manager'] },
    { key: 'store_clerk', nameZh: '店员 / 收银', nameEn: 'Store Clerk / Cashier', keywords: ['店员', '收银', '营业员', '服务员', '厨师', '前台', '接待', 'clerk', 'cashier', 'waiter', 'waitress', 'cook', 'chef', 'receptionist', 'shop assistant'], scope: ['store'] },
  ],
  roles: [
    // 门店店员:做日结、收储值、维护会员、看门店日报与库存;日结 / 储值单在本部门共享
    {
      code: 'store_staff', nameZh: '门店店员', nameEn: 'Store Staff', description: '销售日结、会员储值与会员档案、门店日报、库存查询;调价、促销、门店要货与调拨、商品毛利;菜品配方、中央厨房加工、厨房领用、团餐结算、餐饮成本分析',
      permissions: [...ALL, 'mfg:bom:view', 'mfg:bom:create', 'trade:stock:view', 'trade:tr:view', 'trade:tr:create', 'trade:pd:view', 'trade:pd:create', 'masterdata:view'],
      dataScope: 'dept', sort: 18, module: 'store', functions: ['store'],
    },
    {
      code: 'store_settings', nameZh: '门店设置', nameEn: 'Store Settings', description: '设置包:门店、收款渠道、门店商品上下限、团餐餐标、客房房型(推荐给门店 / 餐饮 / 酒店负责人 / 主管)',
      permissions: ['store:settings', 'masterdata:view'], dataScope: 'self', sort: 34, module: 'store', functions: ['store'],
    },
  ],
  // 库管员在门店 / 配送中心也常见
  roleFunctions: { warehouse_keeper: ['store'] },
  // 部门经理、财务、公司领导看门店单据与日报(原写在 seed 核心角色里);财务维护会员;系统管理员维护门店与收款渠道
  grants: { dept_manager: VIEW, finance: [...VIEW, 'store:member:manage'], executive: VIEW, sysadmin: ['store:settings'] },
  rules: [
    { duty: ['store_manager', 'store_clerk'], roles: ['store_staff'], whyZh: '职责 = 店长 / 店员 → 日结、会员、门店要货', whyEn: 'Duty = store staff → daily settlement, members, store requisitions' },
    { fn: ['store'], level: ['head', 'supervisor'], roles: ['store_settings'], whyZh: '门店 / 餐饮 / 酒店负责人 / 主管 → 门店设置(门店、收款渠道、上下限、餐标、房型)', whyEn: 'Store / F&B / hotel head / supervisor → store settings' },
  ],
  // 审批流模板(seed 读取清单生成 WfDefinition)
  workflows: [
    { docType: 'daily_settlement', nameZh: '销售日结审批', nameEn: 'Daily Settlement Approval', steps: [leader, fin] },
    { docType: 'member_topup', nameZh: '会员储值审批', nameEn: 'Member Top-up Approval', steps: [leader] },
  ],
  // 开通引导的推荐部门(核心合成,紧跟在 after 指定的部门之后)
  setupTemplates: [
    {
      code: 'STO', nameZh: '门店运营部', nameEn: 'Store Operations', function: 'store', need: ['retail', 'catering'], after: 'WH',
      positions: [p('STO-MGR', '店长', 'Store Manager', 'store_manager', 'head'), p('STO-CLK', '店员', 'Store Clerk', 'store_clerk')],
    },
  ],
  // 按运行时路径取,打包工具(前端自检脚本)不会把整个 Nest 模块拖进来
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  nest: () => require(join(__dirname, 'store.module')).StoreModule,
});
