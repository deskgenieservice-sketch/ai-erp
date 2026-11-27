/**
 * 开通引导的「推荐设置」:按公司开通的业务模块推荐常见部门与岗位(纯数据,不依赖框架)。
 * 部门带职能、岗位带职责 / 层级(key 见 iam/perm-recommend.ts),建岗位时按同一套规则推荐默认角色。
 * 编码全局唯一:已存在的编码在引导里显示为「已建」,不重复创建。
 */

export interface PositionTemplate { code: string; nameZh: string; nameEn: string; duty: string; level: string }
export interface DeptTemplate { code: string; nameZh: string; nameEn: string; function: string; positions: PositionTemplate[] }

const p = (code: string, nameZh: string, nameEn: string, duty: string, level = 'staff'): PositionTemplate => ({ code, nameZh, nameEn, duty, level });

/** need:公司开通了其中任一模块才推荐;不写 = 所有公司都推荐 */
const TEMPLATES: (DeptTemplate & { need?: string[] })[] = [
  { code: 'GMO', nameZh: '总经理办公室', nameEn: "General Manager's Office", function: 'management', positions: [p('GMO-GM', '总经理', 'General Manager', 'general_manager', 'head')] },
  {
    code: 'ADM', nameZh: '综合办公室', nameEn: 'Administration Office', function: 'hr_admin',
    positions: [p('ADM-MGR', '办公室主任', 'Office Manager', 'admin_officer', 'head'), p('ADM-HR', '人事专员', 'HR Officer', 'hr_officer'), p('ADM-OFF', '行政专员', 'Admin Officer', 'admin_officer')],
  },
  {
    code: 'FIN', nameZh: '财务部', nameEn: 'Finance Department', function: 'finance',
    positions: [p('FIN-MGR', '财务经理', 'Finance Manager', 'accountant', 'head'), p('FIN-ACC', '会计', 'Accountant', 'accountant'), p('FIN-CSH', '出纳', 'Cashier', 'cashier')],
  },
  {
    code: 'ENG', nameZh: '工程部', nameEn: 'Engineering Department', function: 'engineering', need: ['eng_project'],
    positions: [p('ENG-MGR', '工程部经理', 'Engineering Manager', 'project_manager', 'head'), p('ENG-PM', '项目经理', 'Project Manager', 'project_manager', 'supervisor'), p('ENG-ENG', '工程师', 'Engineer', 'engineer')],
  },
  {
    code: 'SAL', nameZh: '销售部', nameEn: 'Sales Department', function: 'sales', need: ['sales'],
    positions: [p('SAL-MGR', '销售经理', 'Sales Manager', 'sales_rep', 'head'), p('SAL-REP', '业务员', 'Sales Representative', 'sales_rep')],
  },
  {
    code: 'MKT', nameZh: '市场部', nameEn: 'Marketing Department', function: 'marketing', need: ['market'],
    positions: [p('MKT-MGR', '市场经理', 'Marketing Manager', 'marketing_officer', 'head'), p('MKT-OFF', '市场专员', 'Marketing Officer', 'marketing_officer')],
  },
  {
    code: 'PRD', nameZh: '生产部', nameEn: 'Production Department', function: 'production', need: ['mfg'],
    positions: [p('PRD-MGR', '生产经理', 'Production Manager', 'planner', 'head'), p('PRD-PLN', '生产计划员', 'Production Planner', 'planner')],
  },
  {
    code: 'PUR', nameZh: '采购部', nameEn: 'Procurement Department', function: 'procurement', need: ['scm'],
    positions: [p('PUR-MGR', '采购经理', 'Procurement Manager', 'buyer', 'head'), p('PUR-BUY', '采购员', 'Buyer', 'buyer')],
  },
  {
    code: 'WH', nameZh: '仓储部', nameEn: 'Warehouse Department', function: 'warehouse', need: ['scm'],
    positions: [p('WH-MGR', '仓库主管', 'Warehouse Supervisor', 'warehouse_keeper', 'head'), p('WH-KPR', '库管员', 'Storekeeper', 'warehouse_keeper')],
  },
  {
    code: 'STO', nameZh: '门店运营部', nameEn: 'Store Operations', function: 'store', need: ['retail', 'catering'],
    positions: [p('STO-MGR', '店长', 'Store Manager', 'store_manager', 'head'), p('STO-CLK', '店员', 'Store Clerk', 'store_clerk')],
  },
  {
    code: 'HTL', nameZh: '酒店运营部', nameEn: 'Hotel Operations', function: 'store', need: ['hotel'],
    positions: [p('HTL-MGR', '酒店经理', 'Hotel Manager', 'store_manager', 'head'), p('HTL-FD', '前台接待', 'Front Desk Clerk', 'store_clerk')],
  },
  {
    code: 'FLT', nameZh: '车队', nameEn: 'Fleet', function: 'fleet', need: ['logistics'],
    positions: [p('FLT-MGR', '车队长', 'Fleet Manager', 'dispatcher', 'head'), p('FLT-DSP', '调度员', 'Dispatcher', 'dispatcher'), p('FLT-DRV', '司机', 'Driver', 'driver')],
  },
];

/** 公司开通的模块 → 推荐部门(含岗位);modules = null 视为全部开通 */
export function deptTemplates(modules: readonly string[] | null): DeptTemplate[] {
  return TEMPLATES
    .filter((t) => !t.need || modules == null || t.need.some((m) => modules.includes(m)))
    .map(({ need: _need, ...t }) => t);
}
