// 餐饮行业包清单(行业包推广,设计见 docs/INDUSTRY-PACKS-DESIGN.md):core/load-packs 启动时最先加载。
// 只放清单数据;单据(catering.defs.ts)、记账规则(catering.posting.ts)、基础资料(catering.entities.ts)、权限点仍由餐饮模块自己注册。
// 餐饮建在门店运营底座(store 包)与核心物料清单(bom,配方)之上。
import { join } from 'node:path';
import { registerPack } from '../../core/packs';
import { leader, fin } from '../../core/wf-steps';

const DOCS = ['jg', 'ly', 'tc']; // 中央厨房加工单、厨房领用单、团餐结算单
const VIEW = [...DOCS.map((d) => `catering:${d}:view`), 'catering:report:view'];
const ALL = [...VIEW, ...DOCS.map((d) => `catering:${d}:create`)];

registerPack({
  key: 'catering',
  sort: 50,
  modules: [
    { key: 'catering', group: 'store', nameZh: '餐饮', nameEn: 'Catering', requires: ['store', 'bom'], descZh: '中央厨房加工、厨房领用、团餐结算、餐饮成本', descEn: 'Central kitchen, kitchen issues, group meals, food cost', linkZh: '配方用物料清单,中央厨房加工与厨房领用走库存,团餐结算出应收', linkEn: 'Recipes use BOM; kitchen production and issues use stock; group meals post receivables' },
  ],
  industries: [
    // 推荐模块里的零售属另一个行业包(推荐列表只是 key,允许引用)
    { key: 'catering', nameZh: '餐饮', nameEn: 'Catering', modules: ['catering', 'retail', 'vehicle', 'attendance', 'payroll'], sort: 50 },
  ],
  // 部门经理、财务、公司领导看餐饮单据与成本分析;门店店员办餐饮业务;门店设置包维护团餐餐标
  grants: { dept_manager: VIEW, finance: VIEW, executive: VIEW, store_staff: ALL, store_settings: ['catering:master:manage'] },
  // 审批流模板(seed 读取清单生成 WfDefinition)
  workflows: [
    { docType: 'kitchen_production', nameZh: '中央厨房加工审批', nameEn: 'Kitchen Production Approval', steps: [leader] },
    { docType: 'kitchen_issue', nameZh: '厨房领用审批', nameEn: 'Kitchen Issue Approval', steps: [leader] },
    { docType: 'group_meal', nameZh: '团餐结算审批', nameEn: 'Group Meal Billing Approval', steps: [leader, fin] },
  ],
  // 按运行时路径取,打包工具(前端自检脚本)不会把整个 Nest 模块拖进来
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  nest: () => require(join(__dirname, 'catering.module')).CateringModule,
});
