// ============================================================
// 流程中心左侧各状态的定义:数据接口、筛选项、时间口径、表格列
// 与后端 workflow/flow-query.ts 一一对应。扩展点:
//   - 新增节点类型:后端 STEP_KINDS + 这里 STEP_KINDS + 词条 p2.kind
//   - 新增已办处理结果:后端 DONE_RESULTS + 这里 DONE_RESULTS + 词条 p2.act
//   - 新增单据状态:后端 INSTANCE_STATUSES + 这里 INSTANCE_STATUSES + 词条 flow.st
//   - 流程分类(板块)不在这里:按左侧导航 + 公司开通行业自动归类(nav.tsx groupByNav),新行业只需在导航加板块
// ============================================================

export type ListMode = 'all' | 'todo' | 'done' | 'mine' | 'cc';
export type PanelMode = 'drafts' | 'delegation';
export type Mode = ListMode | PanelMode;

export const STEP_KINDS = ['approve', 'handle', 'file'] as const;
export const DONE_RESULTS = ['approved', 'handled', 'filed', 'rejected', 'returned', 'transferred'] as const;
export const INSTANCE_STATUSES = ['running', 'approved', 'rejected', 'withdrawn'] as const;
export const READ_STATES = ['unread', 'read'] as const;

/** 状态专属的筛选项:参数名、标题词条、可选值与其词条 */
export interface ExtraFilter {
  param: 'kind' | 'result' | 'status' | 'read';
  labelKey: string;
  options: readonly string[];
  optionKey: (v: string) => string;
}

export interface ModeDef {
  key: Mode;
  /** 左侧名称词条(沿用系统已有叫法) */
  labelKey: string;
  /** 角标取 /workflow/counts 的哪一项;数字一律红色;red = 为 0 时不显示(要本人处理 / 未读) */
  countKey?: 'all' | 'todo' | 'done' | 'mine' | 'toRead' | 'drafts';
  red?: boolean;
  /** 列表类:时间筛选口径的列名词条 */
  dateKey?: string;
  filter?: ExtraFilter;
  /** 分隔线之后(未完成填报、审批代理) */
  tail?: boolean;
}

const statusFilter: ExtraFilter = { param: 'status', labelKey: 'common.status', options: INSTANCE_STATUSES, optionKey: (v) => `flow.st.${v}` };

export const MODES: ModeDef[] = [
  { key: 'all', labelKey: 'workbench.flowStats', countKey: 'all', dateKey: 'flow.createdAt', filter: statusFilter },
  {
    key: 'todo', labelKey: 'flow.todo', countKey: 'todo', red: true, dateKey: 'flow.receivedAt',
    filter: { param: 'kind', labelKey: 'flowc.nodeKind', options: STEP_KINDS, optionKey: (v) => `p2.kind.${v}` },
  },
  {
    key: 'done', labelKey: 'flow.done', countKey: 'done', dateKey: 'flow.actedAt',
    filter: { param: 'result', labelKey: 'flow.action', options: DONE_RESULTS, optionKey: (v) => `p2.act.${v}` },
  },
  { key: 'mine', labelKey: 'flow.mine', countKey: 'mine', dateKey: 'flow.createdAt', filter: statusFilter },
  {
    key: 'cc', labelKey: 'menu.cc', countKey: 'toRead', red: true, dateKey: 'flow.receivedAt',
    filter: { param: 'read', labelKey: 'flowc.readState', options: READ_STATES, optionKey: (v) => `msg.${v}` },
  },
  { key: 'drafts', labelKey: 'p2.tabDrafts', countKey: 'drafts', red: true, tail: true },
  { key: 'delegation', labelKey: 'org2.delTab', tail: true },
];

export const isListMode = (m: Mode): m is ListMode => m !== 'drafts' && m !== 'delegation';
