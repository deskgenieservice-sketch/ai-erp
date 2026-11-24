// 审批流程定义的前端数据模型与树操作(与后端 workflow.service 的 WfStep / WfBranchGroup 对应)
// 定义 = 节点与条件分支的列表;条件分支里每条分支有自己的条件(全部满足才走)和节点,只支持一层
// 所有节点 / 分支创建时就生成唯一 key:选中、定位、单个还原都按 key 对应,移动后也不会错位
import type { Named } from '../../utils/format';

export type Op = '>' | '>=' | '<' | '<=' | '==' | '!=';
export const OPS: Op[] = ['>', '>=', '<', '<=', '==', '!='];
export type StepKind = 'approve' | 'handle' | 'file';
export type AssigneeType = 'deptLeader' | 'role' | 'user' | 'position' | 'superior' | 'initiator' | 'deptLeaderOf' | 'sealKeeper';
/** 需要选对象(可多选)的处理人类型 */
export const MULTI_TYPES: AssigneeType[] = ['role', 'user', 'position', 'deptLeaderOf', 'sealKeeper'];

/** value:数字按数值比较,文字按原样比较(如 印章类型 == contract),与后端 matchCondition 一致 */
export interface WfCondition { field: string; op: Op; value: number | string }
/** 条件值的显示:数字加千分位,文字原样 */
export const condValueText = (v: number | string) => (typeof v === 'number' ? v.toLocaleString('en-US') : String(v ?? ''));

export interface WfStep extends Named {
  key: string;
  /** values:可多选类型选的对象(如几个办事处);value 是旧数据的单个对象,读取统一走 assigneeValues */
  assignee: { type: AssigneeType; value?: string; values?: string[]; mode?: 'any' | 'all' };
  condition?: WfCondition | null;
  /** 超时提醒小时数,空 = 用全局设置 */
  timeoutHours?: number | null;
  /** 节点类型:审批(默认)/ 经办 / 备案 */
  kind?: StepKind;
  /** 办理阶段 key(经办 / 备案节点) */
  stage?: string | null;
  actionZh?: string | null;
  actionEn?: string | null;
}

export interface WfBranch extends Named { key: string; conditions: WfCondition[]; steps: WfStep[] }
export interface WfBranchGroup extends Named { kind: 'branch'; key: string; branches: WfBranch[] }
export type WfNode = WfStep | WfBranchGroup;

export interface Definition extends Named { enabled: boolean; steps: WfNode[]; signedCopy?: 'none' | 'onSubmit' | 'afterApproval' }

export const isGroup = (n: WfNode): n is WfBranchGroup => n.kind === 'branch';
export const kindOf = (s: WfStep): StepKind => s.kind ?? 'approve';
export const assigneeValues = (a: WfStep['assignee']): string[] => (a.values?.length ? a.values : a.value ? [a.value] : []);

/** 新 key:节点 s_ / 分支组 g_ / 分支 b_ + 6 位随机串 */
export const newKey = (prefix: 's' | 'g' | 'b') => `${prefix}_${Math.random().toString(36).slice(2, 8)}`;

export const emptyStep = (): WfStep => ({ key: newKey('s'), nameZh: '', nameEn: '', assignee: { type: 'deptLeader' }, condition: null });

export const emptyGroup = (names: { group: Named; branch1: Named; other: Named }, firstField: string): WfBranchGroup => ({
  kind: 'branch', key: newKey('g'), ...names.group,
  branches: [
    { key: newKey('b'), ...names.branch1, conditions: [{ field: firstField, op: '>', value: 0 }], steps: [] },
    { key: newKey('b'), ...names.other, conditions: [], steps: [] },
  ],
});

/** 读进编辑器时规整:补 key、把旧的单个 value 转成 values */
export function normalize(def: Definition): Definition {
  const step = (s: WfStep): WfStep => ({
    ...s, key: s.key || newKey('s'),
    assignee: MULTI_TYPES.includes(s.assignee.type) ? { ...s.assignee, values: assigneeValues(s.assignee), value: undefined } : s.assignee,
  });
  return {
    ...def,
    steps: def.steps.map((n) => (isGroup(n)
      ? { ...n, key: n.key || newKey('g'), branches: n.branches.map((b) => ({ ...b, key: b.key || newKey('b'), conditions: b.conditions ?? [], steps: b.steps.map(step) })) }
      : step(n))),
  };
}

/** 所有节点(含分支里的)按出现顺序 */
export function allSteps(nodes: WfNode[]): WfStep[] {
  return nodes.flatMap((n) => (isGroup(n) ? n.branches.flatMap((b) => b.steps) : [n]));
}

/** key → 节点 / 分支组(用于「还原」对比已保存版本) */
export function indexByKey(nodes: WfNode[]): Map<string, WfNode> {
  const m = new Map<string, WfNode>();
  for (const n of nodes) {
    m.set(n.key, n);
    if (isGroup(n)) for (const b of n.branches) for (const s of b.steps) m.set(s.key, s);
  }
  return m;
}

// —— 树操作:节点可能在主线(容器 'root')或某条分支里(容器 `${groupKey}/${branchKey}`)——
export const ROOT = 'root';
type Container = WfNode[];
function mapContainers(nodes: WfNode[], fn: (arr: Container, id: string) => Container): WfNode[] {
  return fn(nodes, ROOT).map((n) => (isGroup(n)
    ? { ...n, branches: n.branches.map((b) => ({ ...b, steps: fn(b.steps, `${n.key}/${b.key}`) as WfStep[] })) }
    : n));
}

export const updateNode = (nodes: WfNode[], key: string, patch: Partial<WfStep> | Partial<WfBranchGroup>) =>
  mapContainers(nodes, (arr) => arr.map((n) => (n.key === key ? ({ ...n, ...patch } as WfNode) : n)));

export const replaceNode = (nodes: WfNode[], key: string, node: WfNode) =>
  mapContainers(nodes, (arr) => arr.map((n) => (n.key === key ? node : n)));

export const removeNode = (nodes: WfNode[], key: string) => mapContainers(nodes, (arr) => arr.filter((n) => n.key !== key));

export const insertNode = (nodes: WfNode[], container: string, at: number, node: WfNode) =>
  mapContainers(nodes, (arr, id) => (id === container ? [...arr.slice(0, at), node, ...arr.slice(at)] : arr));

export const moveNode = (nodes: WfNode[], key: string, dir: -1 | 1) =>
  mapContainers(nodes, (arr) => {
    const i = arr.findIndex((n) => n.key === key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return arr;
    const next = [...arr];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });

export const updateBranch = (nodes: WfNode[], groupKey: string, branchKey: string, patch: Partial<WfBranch>) =>
  nodes.map((n) => (isGroup(n) && n.key === groupKey ? { ...n, branches: n.branches.map((b) => (b.key === branchKey ? { ...b, ...patch } : b)) } : n));

/** 新增分支:插在「其他情况」(无条件分支)之前 */
export const addBranch = (nodes: WfNode[], groupKey: string, branch: WfBranch) =>
  nodes.map((n) => {
    if (!isGroup(n) || n.key !== groupKey) return n;
    const at = n.branches.findIndex((b) => !b.conditions.length);
    const branches = at < 0 ? [...n.branches, branch] : [...n.branches.slice(0, at), branch, ...n.branches.slice(at)];
    return { ...n, branches };
  });

export const removeBranch = (nodes: WfNode[], groupKey: string, branchKey: string) =>
  nodes.map((n) => (isGroup(n) && n.key === groupKey ? { ...n, branches: n.branches.filter((b) => b.key !== branchKey) } : n));

/** 分支上下移动(「其他情况」固定在最后,不参与移动) */
export const moveBranch = (nodes: WfNode[], groupKey: string, branchKey: string, dir: -1 | 1) =>
  nodes.map((n) => {
    if (!isGroup(n) || n.key !== groupKey) return n;
    const i = n.branches.findIndex((b) => b.key === branchKey);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= n.branches.length || !n.branches[j].conditions.length) return n;
    const branches = [...n.branches];
    [branches[i], branches[j]] = [branches[j], branches[i]];
    return { ...n, branches };
  });

/** 节点信息是否完整(保存前校验与流程图「待完善」共用) */
export const stepIncomplete = (s: WfStep) =>
  (!s.nameZh.trim() && !s.nameEn.trim())
  || (MULTI_TYPES.includes(s.assignee.type) && !assigneeValues(s.assignee).length)
  || (!!s.condition && (!s.condition.field || s.condition.value === null || s.condition.value === undefined || s.condition.value === ''));

export const groupIncomplete = (g: WfBranchGroup) =>
  (!g.nameZh.trim() && !g.nameEn.trim())
  || g.branches.length < 2
  || g.branches.some((b, i) => (!b.nameZh.trim() && !b.nameEn.trim())
    || (!b.conditions.length && i !== g.branches.length - 1)
    || b.conditions.some((c) => !c.field || c.value === null || c.value === undefined || c.value === ''));

/** 提交前整理:双语缺一种时用另一种兜底;审批节点去掉办理阶段与按钮文字;可多选类型只提交 values */
export function toPayload(def: Definition): Definition {
  const both = <T extends Named>(o: T): T => ({ ...o, nameZh: o.nameZh.trim() || o.nameEn.trim(), nameEn: o.nameEn.trim() || o.nameZh.trim() });
  const step = (s: WfStep): WfStep => {
    const { stage, actionZh, actionEn, ...rest } = both(s);
    const values = assigneeValues(s.assignee);
    const assignee = MULTI_TYPES.includes(s.assignee.type)
      ? { type: s.assignee.type, values, ...(s.assignee.mode ? { mode: s.assignee.mode } : {}) }
      : { type: s.assignee.type, ...(s.assignee.mode ? { mode: s.assignee.mode } : {}) };
    if (kindOf(s) === 'approve') return { ...rest, assignee, kind: 'approve' };
    const zh = actionZh?.trim() || actionEn?.trim();
    const en = actionEn?.trim() || actionZh?.trim();
    return { ...rest, assignee, ...(stage ? { stage } : {}), ...(zh ? { actionZh: zh } : {}), ...(en ? { actionEn: en } : {}) };
  };
  return {
    ...both(def),
    steps: def.steps.map((n) => (isGroup(n)
      ? { ...both(n), branches: n.branches.map((b) => ({ ...both(b), steps: b.steps.map(step) })) }
      : step(n))),
  };
}
