// 流程历史 / 里程碑的共用类型与小工具(意见栏、流程图、打印页共用)
import type { Named } from '../utils/format';

export interface WfHistoryStep extends Named {
  index: number;
  key?: string;
  kind?: 'approve' | 'handle' | 'file';
  stage?: string | null;
  actionZh?: string | null;
  actionEn?: string | null;
  assigneeType?: string;
}

export interface WfHistoryTask {
  id: string;
  kind?: string;
  parentTaskId?: string | null;
  delegatedFromId?: string | null;
  stepIndex: number;
  stepNameZh: string;
  stepNameEn: string;
  status: string;
  comment: string | null;
  actedAt: string | null;
  createdAt: string;
  assignee?: Named & { id?: string };
  assigneeId?: string;
}

export interface WfHistory {
  status: string;
  createdAt: string;
  approvedAt?: string | null;
  currentStep?: number | null;
  initiator: Named;
  steps: WfHistoryStep[];
  tasks: WfHistoryTask[];
}

export interface Milestone {
  event: string;
  at: string;
  amount?: string | number | null;
  baseAmount?: string | number | null;
  currency?: string | null;
  userId?: string | null;
  data?: Record<string, unknown> | null;
}

/** 节点类型:缺省为审批 */
export const stepKindOf = (k?: string): 'approve' | 'handle' | 'file' => (k === 'handle' || k === 'file' ? k : 'approve');
