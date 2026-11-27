// 通用单据引擎:前端类型(与后端 doc-def.ts 对应)
import type { Milestone } from '../../components/wf';
import type { Named } from '../../utils/format';

export interface FieldMeta {
  /** 输入框为空时的灰色提示 */
  hintZh?: string;
  hintEn?: string;
  key: string;
  labelZh: string;
  labelEn: string;
  /** json:结构化数据,由 BizFormPage 里按「单据.字段」注册的专用组件编辑(如差旅报销的费用摊销) */
  type: 'text' | 'textarea' | 'number' | 'money' | 'date' | 'datetime' | 'select' | 'ref' | 'boolean' | 'json';
  ref?: string;
  /** 不在表单显示(服务端派生,列表等仍用) */
  hidden?: boolean;
  refFilter?: Record<string, string>;
  options?: { value: string; labelZh: string; labelEn: string }[];
  required?: boolean;
  readonly?: boolean;
  span?: number;
  section?: string;
  list?: boolean;
  width?: number;
  precision?: number;
  /** 条件成立才显示该字段(表头字段);隐藏时提交 null */
  showWhen?: ShowWhen;
  /** 天数字段:起止都有时自动算(可手改);起止是 datetime 时按半天计 */
  daysFrom?: [string, string];
  /** datetime 字段只选日期时默认的时刻(HH:mm) */
  defaultTime?: string;
  /** 显示时必填 */
  requiredWhenShown?: boolean;
}

/** 条件显示:另一字段等于 / 不等于 / 属于某几个值时才显示 */
export interface ShowWhen { field: string; equals?: unknown; notEquals?: unknown; in?: unknown[] }

/** 条件是否成立(无条件 = 成立) */
export function whenHolds(w: ShowWhen | undefined, values: Record<string, unknown>): boolean {
  if (!w) return true;
  return fieldShown({ showWhen: w } as FieldMeta, values);
}

/** 字段当前是否显示(按 showWhen 与表单值判断) */
export function fieldShown(f: FieldMeta, values: Record<string, unknown>): boolean {
  const w = f.showWhen;
  if (!w) return true;
  const v = values[w.field];
  if (w.equals !== undefined && v !== w.equals) return false;
  if (w.notEquals !== undefined && v === w.notEquals) return false;
  // 属于某几个值之一才显示(如合同专属栏目:合同类型的栏目组属于 施工 / 分包)
  if (w.in && !w.in.includes(v)) return false;
  return true;
}

/** 流程的办理 / 备案阶段(经办人在该阶段填写的结果字段与必传附件分类) */
export interface StageMeta {
  key: string;
  nameZh: string;
  nameEn: string;
  kind: 'handle' | 'file';
  event?: string;
  fields?: FieldMeta[];
  attachments?: string[];
  amountField?: string;
  store?: string;
}

export interface AttachmentTypeMeta { key: string; labelZh: string; labelEn: string; requiredOnSubmit?: boolean; stage?: string }

export interface DocMeta extends Named {
  code: string;
  prefix: string;
  /** afterLines:排在明细之后(如费用摊销);showWhen:条件显示整个区块(隐藏时区块内字段视为不显示) */
  sections: { key: string; titleZh: string; titleEn: string; afterLines?: boolean; showWhen?: ShowWhen }[];
  fields: FieldMeta[];
  lineColumns: FieldMeta[];
  /** 明细分区标题(空 = 默认「明细」) */
  linesTitle?: { titleZh: string; titleEn: string } | null;
  /** 明细按表头条件启用(如只有经营合同有明细);不满足时明细隐藏、金额手填 */
  linesWhen?: { field: string; in: string[] } | null;
  /** 明细标题随表头字段变化(如总价合同 → 付款节点 / 大项) */
  linesTitleWhen?: { field: string; equals: string; titleZh: string; titleEn: string }[] | null;
  /** 允许自定义明细列(表头 extraColumns,明细 extra) */
  customColumns?: boolean;
  /** 明细行能怎么改:none = 系统生成不可增删;removeOnly = 只能删行 */
  lineEdit?: 'none' | 'removeOnly' | null;
  /** 「内容简介」的灰色提示语 */
  summaryHint?: { zh: string; en: string };
  amountFromHeader: boolean;
  /** 表头金额栏名称(不填用「金额」) */
  amountLabel?: { zh: string; en: string } | null;
  /** 明细无数量金额(如进度计划) */
  plainLines: boolean;
  /** 只有该布尔列为真的明细计入金额(如询价单的中标行) */
  totalFlag: string | null;
  /** 带税单据(销售 / 采购);无则为空 */
  tax?: { side: 'sales' | 'purchase' } | null;
  /** 支持合同条款智能审查的合同类型 */
  aiReview?: 'construction' | 'subcontract' | 'trade_sale' | 'trade_purchase' | null;
  pushTo: ({ target: string } & { labelZh: string; labelEn: string })[];
  canCreate: boolean;
  fieldPerms: Record<string, 'hidden' | 'readonly'>;
  stages?: StageMeta[];
  attachmentTypes?: AttachmentTypeMeta[];
  /** 流程配置的签字版附件方式:none / onSubmit 提交前上传 / afterApproval 批复后申请人上传 */
  signedCopy?: 'none' | 'onSubmit' | 'afterApproval';
  /** 下推要求来源已到达的里程碑事件 */
  pushRequires?: string | string[] | null;
}

export type DocLine = Record<string, unknown> & { key: string };

export interface DocDetail extends Record<string, unknown> {
  id?: string;
  docNo?: string;
  status: string;
  lines: Record<string, unknown>[];
  refDocs?: Record<string, { docType: string; id: string; docNo: string }>;
  progress?: ({ done: number; total: number } & { labelZh: string; labelEn: string })[];
  actions?: { edit: boolean; submit: boolean; delete: boolean; withdraw: boolean; push: boolean; pushTargets?: string[]; approveTaskId: string | null };
  _source?: { type: string; id: string; docNo: string };
  /** 流程办理状态:办理中节点、当前用户在该单据上的待办 */
  wf?: {
    instanceStatus: string;
    approvedAt: string | null;
    handling: { nameZh: string; nameEn: string; kind: 'approve' | 'handle' | 'file'; stage: string | null } | null;
    myTask: {
      id: string; kind: 'approve' | 'handle' | 'file'; stage: string | null; nameZh: string; nameEn: string;
      actionZh?: string | null; actionEn?: string | null; canSendBack?: boolean;
    } | null;
  } | null;
  milestones?: Milestone[];
}
