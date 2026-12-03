// 制造行业包清单(行业包推广,设计见 docs/INDUSTRY-PACKS-DESIGN.md):core/load-packs 启动时最先加载。
// 只放清单数据;单据(mfg.defs / mfg-cost.defs)、记账规则(mfg.posting.ts)、权限点仍由制造模块自己注册。
// 物料清单 BOM 属核心(modules/bom,与餐饮配方、门店日结共用),不在本包里。
import { join } from 'node:path';
import { registerPack } from '../../core/packs';
import { p } from '../setup/setup-templates';
import { leader, fin } from '../../core/wf-steps';

const DOCS = ['mo', 'll', 'tl', 'wg', 'bg', 'ft']; // 生产工单、领料、退料、完工入库、报工、成本分摊(BOM 的 mfg:bom:* 由核心 bom 模块注册)
const DOC_TYPES = ['production_order', 'production_issue', 'production_return', 'production_receipt', 'work_report', 'cost_allocation'];
const VIEW = DOCS.map((d) => `mfg:${d}:view`);
const ALL = ['bom', ...DOCS].flatMap((d) => [`mfg:${d}:view`, `mfg:${d}:create`]);

registerPack({
  key: 'manufacturing',
  sort: 30,
  modules: [
    { key: 'mfg', group: 'manufacturing', nameZh: '生产', nameEn: 'Production', requires: ['bom'], descZh: '生产工单、领料退料、完工入库、缺料分析、委外加工', descEn: 'Work orders, issues / returns, completion, MRP, subcontracting', linkZh: '领料、完工入库走供应链库存,在制品与完工成本自动出凭证;缺料一键生成采购申请', linkEn: 'Issues and completions use supply-chain stock; WIP and finished-goods cost post vouchers; shortages raise purchase requisitions' },
    { key: 'mfg_cost', group: 'manufacturing', nameZh: '生产成本', nameEn: 'Production Costing', requires: ['mfg'], descZh: '报工、成本分摊', descEn: 'Work reports, cost allocation', linkZh: '按工时把车间费用和人工分到工单,完工入库时结转', linkEn: 'Allocates workshop overhead and labour to work orders by hours' },
  ],
  industries: [
    { key: 'manufacturing', nameZh: '制造', nameEn: 'Manufacturing', modules: ['sales', 'mfg', 'mfg_cost', 'vehicle', 'attendance', 'payroll'], sort: 30 },
  ],
  deptFunctions: [
    { key: 'production', nameZh: '生产', nameEn: 'Production', keywords: ['生产', '车间', '制造', '工厂', '厂', '质检', 'production', 'workshop', 'factory', 'plant', 'manufacturing'] },
  ],
  duties: [
    { key: 'planner', nameZh: '生产计划员', nameEn: 'Production Planner', keywords: ['计划员', '生产计划', '物控', 'pmc', 'planner', 'planning'] },
    { key: 'production_worker', nameZh: '生产工人', nameEn: 'Production Worker', keywords: ['工人', '操作工', '班组', '技工', '普工', 'operator', 'worker', 'fitter', 'welder'] },
  ],
  roles: [
    // 生产计划员:编 BOM、开工单、领料、完工入库、看缺料并提采购申请;制造单据在项目成员间共享
    {
      code: 'mfg_staff', nameZh: '生产计划员', nameEn: 'Production Planner', description: '物料清单、生产工单、生产领料、完工入库、缺料分析与采购申请;制造单据在项目成员间共享',
      permissions: [...ALL, 'trade:pq:view', 'trade:pq:create', 'trade:po:view', 'trade:gr:view', 'trade:stock:view', 'masterdata:view'], dataScope: 'self',
      dataScopes: Object.fromEntries([...DOC_TYPES, 'bom', 'purchase_requisition'].map((d) => [d, 'project'])), sort: 17, module: 'mfg', functions: ['production'],
    },
  ],
  // 采购员、库管员在工厂 / 车间也常见(车间库管、物料采购)
  roleFunctions: { purchaser: ['production'], warehouse_keeper: ['production'] },
  // 部门经理、财务、公司领导看制造单据(原写在 seed 核心角色里;BOM 查看权限属核心,仍在 seed);库管员看领料 / 退料 / 完工入库单
  grants: { dept_manager: VIEW, finance: VIEW, executive: VIEW, warehouse_keeper: ['mfg:ll:view', 'mfg:tl:view', 'mfg:wg:view'] },
  rules: [
    { duty: ['planner'], roles: ['mfg_staff'], whyZh: '职责 = 生产计划 → BOM、工单、领料、完工、缺料分析', whyEn: 'Duty = planner → BOM, work orders, issues, completion, MRP' },
  ],
  // 库管员:生产领料 / 退料 / 完工入库看全部,且看不到价格金额与成本(核心角色 warehouse_keeper 的数据范围与字段权限)
  grantScopes: { warehouse_keeper: { production_issue: 'all', production_return: 'all', production_receipt: 'all' } },
  grantFieldPerms: {
    warehouse_keeper: Object.fromEntries(['production_issue', 'production_return', 'production_receipt'].flatMap((d) => ['price', 'amount', 'totalAmount', 'baseAmount', 'materialCost', 'labourCost', 'overheadCost'].map((f) => [`${d}.${f}`, 'hidden']))),
  },
  // 审批流模板(seed 读取清单生成 WfDefinition)
  workflows: [
    { docType: 'production_order', nameZh: '生产工单审批', nameEn: 'Production Order Approval', steps: [leader] },
    { docType: 'production_issue', nameZh: '生产领料审批', nameEn: 'Production Issue Approval', steps: [leader] },
    { docType: 'production_return', nameZh: '生产退料审批', nameEn: 'Production Return Approval', steps: [leader] },
    { docType: 'work_report', nameZh: '报工审批', nameEn: 'Work Report Approval', steps: [leader] },
    { docType: 'cost_allocation', nameZh: '成本分摊审批', nameEn: 'Cost Allocation Approval', steps: [leader] },
    { docType: 'production_receipt', nameZh: '完工入库审批', nameEn: 'Production Receipt Approval', steps: [leader, fin] },
  ],
  // 开通引导的推荐部门(核心合成,紧跟在 after 指定的部门之后)
  setupTemplates: [
    {
      code: 'PRD', nameZh: '生产部', nameEn: 'Production Department', function: 'production', need: ['mfg'], after: 'MKT',
      positions: [p('PRD-MGR', '生产经理', 'Production Manager', 'planner', 'head'), p('PRD-PLN', '生产计划员', 'Production Planner', 'planner')],
    },
  ],
  // 按运行时路径取,打包工具(前端自检脚本)不会把整个 Nest 模块拖进来
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  nest: () => require(join(__dirname, 'mfg.module')).MfgModule,
});
