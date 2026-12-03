// 零售行业包清单(行业包推广,设计见 docs/INDUSTRY-PACKS-DESIGN.md):core/load-packs 启动时最先加载。
// 只放清单数据;单据(retail.defs.ts)、基础资料(retail.entities.ts)、权限点仍由零售模块自己注册。
// 零售建在门店运营底座(store 包)之上(行业 → 行业,requires 声明);日结取价由 retail.defs 注册到 store/price-hooks。
import { join } from 'node:path';
import { registerPack } from '../../core/packs';
import { leader, fin } from '../../core/wf-steps';

const DOCS = ['tj', 'cx', 'yh']; // 调价单、促销单、门店要货单
const VIEW = [...DOCS.map((d) => `retail:${d}:view`), 'retail:report:view'];
const ALL = [...VIEW, ...DOCS.map((d) => `retail:${d}:create`)];

registerPack({
  key: 'retail',
  sort: 40,
  modules: [
    { key: 'retail', group: 'store', nameZh: '零售', nameEn: 'Retail', requires: ['store'], descZh: '价格表、调价、促销、门店要货、商品毛利', descEn: 'Price lists, promotions, store requisitions, item margin', linkZh: '门店要货下推供应链调拨单;价格表供日结取价', linkEn: 'Store requisitions push supply-chain transfers; price lists feed settlements' },
  ],
  industries: [
    { key: 'retail', nameZh: '零售', nameEn: 'Retail', modules: ['retail', 'vehicle', 'attendance', 'payroll'], sort: 40 },
  ],
  // 部门经理、财务、公司领导看零售单据与商品毛利;系统管理员维护门店商品上下限;
  // 门店店员办调价 / 促销 / 门店要货(store_staff / store_settings 是门店包的角色,同步时所有包的角色先建、再统一补 grants)
  grants: { dept_manager: VIEW, finance: VIEW, executive: VIEW, sysadmin: ['retail:settings'], store_staff: ALL, store_settings: ['retail:settings'] },
  // 审批流模板(seed 读取清单生成 WfDefinition)
  workflows: [
    { docType: 'price_change', nameZh: '调价审批', nameEn: 'Price Change Approval', steps: [leader, fin] },
    { docType: 'promotion', nameZh: '促销审批', nameEn: 'Promotion Approval', steps: [leader] },
    { docType: 'store_requisition', nameZh: '门店要货审批', nameEn: 'Store Requisition Approval', steps: [leader] },
  ],
  // 按运行时路径取,打包工具(前端自检脚本)不会把整个 Nest 模块拖进来
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  nest: () => require(join(__dirname, 'retail.module')).RetailModule,
});
