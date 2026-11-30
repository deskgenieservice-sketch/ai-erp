/**
 * 开通引导的「推荐设置」:按公司开通的业务模块推荐常见部门与岗位(纯数据,不依赖框架)。
 * 部门带职能、岗位带职责 / 层级(key 见 iam/perm-recommend.ts),建岗位时按同一套规则推荐默认角色。
 * 编码全局唯一:已存在的编码在引导里显示为「已建」,不重复创建。
 */

import { packSetupTemplates } from '../../core/packs';

export interface PositionTemplate { code: string; nameZh: string; nameEn: string; duty: string; level: string }
export interface DeptTemplate { code: string; nameZh: string; nameEn: string; function: string; positions: PositionTemplate[] }

/** 岗位模板构造(行业包的 setupTemplates 也用) */
export const p = (code: string, nameZh: string, nameEn: string, duty: string, level = 'staff'): PositionTemplate => ({ code, nameZh, nameEn, duty, level });

/** need:公司开通了其中任一模块才推荐;不写 = 所有公司都推荐;after:行业包声明的部门紧跟在该编码的部门之后(保持推荐顺序),找不到就排最后 */
export type PackDeptTemplate = DeptTemplate & { need?: string[]; after?: string };

/** 核心(通用)部门模板;行业部门由各行业包的 setupTemplates 并入 */
const TEMPLATES: PackDeptTemplate[] = [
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
    code: 'SAL', nameZh: '销售部', nameEn: 'Sales Department', function: 'sales', need: ['sales'],
    positions: [p('SAL-MGR', '销售经理', 'Sales Manager', 'sales_rep', 'head'), p('SAL-REP', '业务员', 'Sales Representative', 'sales_rep')],
  },
  {
    code: 'MKT', nameZh: '市场部', nameEn: 'Marketing Department', function: 'marketing', need: ['market'],
    positions: [p('MKT-MGR', '市场经理', 'Marketing Manager', 'marketing_officer', 'head'), p('MKT-OFF', '市场专员', 'Marketing Officer', 'marketing_officer')],
  },
  {
    code: 'PUR', nameZh: '采购部', nameEn: 'Procurement Department', function: 'procurement', need: ['scm'],
    positions: [p('PUR-MGR', '采购经理', 'Procurement Manager', 'buyer', 'head'), p('PUR-BUY', '采购员', 'Buyer', 'buyer')],
  },
  {
    code: 'WH', nameZh: '仓储部', nameEn: 'Warehouse Department', function: 'warehouse', need: ['scm'],
    positions: [p('WH-MGR', '仓库主管', 'Warehouse Supervisor', 'warehouse_keeper', 'head'), p('WH-KPR', '库管员', 'Storekeeper', 'warehouse_keeper')],
  },
];

/** 公司开通的模块 → 推荐部门(含岗位);modules = null 视为全部开通 */
export function deptTemplates(modules: readonly string[] | null): DeptTemplate[] {
  const all = [...TEMPLATES];
  for (const t of packSetupTemplates()) {
    const i = t.after ? all.findIndex((x) => x.code === t.after) : -1;
    all.splice(i < 0 ? all.length : i + 1, 0, t);
  }
  return all
    .filter((t) => !t.need || modules == null || t.need.some((m) => modules.includes(m)))
    .map(({ need: _need, after: _after, ...t }) => t);
}
