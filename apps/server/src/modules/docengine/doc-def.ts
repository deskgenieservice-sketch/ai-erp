// ============================================================
// 通用单据引擎:单据定义(DocDef)
// 一种业务单据 = 表头表 + 明细表(真实关系表)+ 一份 DocDef 配置。
// 引擎根据配置提供:增删改查、编号、金额重算、数据权限、字段权限、审批、检索、下推、导出;
// 前端通用页面根据 meta 渲染表单与列表,无需为每种单据写页面。
// ============================================================
import type { TaxSide } from './doc-tax';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth';

/** datetime:日期 + 时间(精确到分钟,如请假起止),存完整时间戳;date:纯业务日期 */
/** json:结构化数据(如费用摊销表),由前端按「单据.字段」注册的专用组件编辑,headerSchema 负责校验 */
export type FieldType = 'text' | 'textarea' | 'number' | 'money' | 'date' | 'datetime' | 'select' | 'ref' | 'boolean' | 'json';

/** 引用类型:主数据或上游单据;'doc:@字段名' 表示单据类型取自该字段(如收付款单的 sourceType) */
export type RefType = 'partner' | 'item' | 'project' | 'warehouse' | 'dept' | 'company' | 'user' | 'position' | 'currency' | 'expenseAccount' | 'budgetAccount' | 'bankAccount' | 'taxCode' | 'userBankCard' | 'laborTeam' | 'equipment' | 'store' | 'paymentChannel' | 'member' | 'vehicle' | 'roomType' | 'dormRoom' | 'contractType' | 'contractTemplate' | `doc:${string}`;

export interface FieldMeta {
  key: string;
  labelZh: string;
  labelEn: string;
  type: FieldType;
  ref?: RefType;
  /** 引用过滤,如往来单位只选客户 { kind: 'customer' } */
  refFilter?: Record<string, string>;
  options?: { value: string; labelZh: string; labelEn: string }[];
  required?: boolean;
  /** 系统计算或回写的字段,界面只读 */
  readonly?: boolean;
  /** 不在表单里显示(由 computeHeader 派生,仍参与列表、项目树等),如差旅报销表头的项目 / 科目改由费用摊销汇总 */
  hidden?: boolean;
  /** 表单栅格宽度(24 栅格),默认 6 */
  span?: number;
  section?: string;
  /** 列表页显示 */
  list?: boolean;
  width?: number;
  /** 数字精度(明细列) */
  precision?: number;
  /**
   * 天数字段:起止两个日期都有时自动算(可手改)。起止是 date 时按日历天「结束 − 开始 + 1」;
   * 是 datetime 时按半天计(上午 / 下午各 0.5,碰到哪个半天算哪个,最少 0.5),见 core/half-days.ts
   */
  daysFrom?: [string, string];
  /** datetime 字段只选日期时默认的时刻(HH:mm),如开始 09:00、结束 18:00 */
  defaultTime?: string;
  /** 条件显示:另一字段等于某值时才显示(如勾选「补充合同」才显示原合同);隐藏时前端不提交该字段 */
  showWhen?: { field: string; equals?: unknown; notEquals?: unknown; in?: unknown[] };
  /** 条件必填:与 showWhen 同时使用时,显示即必填(服务端在 validate 里同样校验) */
  requiredWhenShown?: boolean;
  /** 输入框为空时的灰色提示(由 doc-hints.ts 按单据补上) */
  hintZh?: string;
  hintEn?: string;
  /** 明细导入时识别表头用的别名(列标签 labelZh / labelEn 之外,如「综合单价」「Rate」) */
  aliases?: string[];
}

export interface SectionMeta {
  key: string;
  titleZh: string;
  titleEn: string;
  /** 排在明细之后显示(如差旅报销的「费用摊销」) */
  afterLines?: boolean;
  /** 条件显示整个区块(规则同字段 showWhen);隐藏时区块内字段视为不显示:不校验必填、提交 null */
  showWhen?: { field: string; equals?: unknown; notEquals?: unknown; in?: unknown[] };
}

/** 带明细的单据数据(读库后) */
export type DocRecord = Record<string, unknown> & {
  id: string;
  docNo: string;
  status: string;
  lines?: (Record<string, unknown> & { id: string })[];
};

export interface PushTarget {
  target: string;
  labelZh: string;
  labelEn: string;
  /** 由上游生成下游草稿的表头与明细(明细里可带 sourceLine 记录来源行);可查库补充信息 */
  map: (src: DocRecord, db: Prisma.TransactionClient) =>
    | { header: Record<string, unknown>; lines: Record<string, unknown>[] }
    | Promise<{ header: Record<string, unknown>; lines: Record<string, unknown>[] }>;
}

/**
 * 办理阶段(流程中审批之后的经办 / 备案节点要做的事):如签订、用印、付款、对方签认、备案。
 * 流程配置里经办 / 备案节点选择一个阶段;节点处理人提交时按这里校验结果字段与必传附件,记录里程碑。
 */
export interface StageDef {
  key: string;
  nameZh: string;
  nameEn: string;
  kind: 'handle' | 'file';
  /** 里程碑事件名,默认 = key(如 signed、paid、filed) */
  event?: string;
  /** 本阶段填写的结果字段(单据表上的列);required 的必须填。这些字段平时只读,只在该阶段的待办里可填 */
  fields?: FieldMeta[];
  /** 结果字段校验 */
  schema?: z.ZodObject<z.ZodRawShape>;
  /** 必须上传的附件分类(attachmentTypes 的 key) */
  attachments?: string[];
  /** 里程碑金额取哪个字段(如实付金额),默认单据金额 */
  amountField?: string;
  /** 结果字段存哪里:doc 单据表的列(默认)/ event 只记在里程碑上(通用阶段用,如批复文号) */
  store?: 'doc' | 'event';
  /** 阶段完成后的业务动作(在审批事务内,如付款生成水单关联、签认回写) */
  onDone?: (db: Prisma.TransactionClient, doc: DocRecord, user: AuthUser) => Promise<void>;
}

/** 附件分类:如合同正文、签署版、批复件;requiredOnSubmit 的提交前必须上传 */
export interface AttachmentType {
  key: string;
  labelZh: string;
  labelEn: string;
  requiredOnSubmit?: boolean;
  /** 只在某个办理阶段上传(如签署版只在签订阶段传) */
  stage?: string;
}

/**
 * 审核用的系统核对结果(AI 审核与审批面板共用):由代码按库里数据算出,模型只负责归纳,不负责判断。
 * level:risk 红(超合同 / 超限额等硬风险)、warn 黄(需关注)、ok 绿(核对通过,给审批人吃定心丸)
 * money:含金额,对该单据金额字段被隐藏的用户(如库管员)不显示
 */
export interface ReviewFact {
  level: 'risk' | 'warn' | 'ok';
  zh: string;
  en: string;
  money?: boolean;
}

/** 按单据算系统核对结果;只读,不得写库。查不到上游数据时返回空数组,不要抛错 */
export type ReviewFactsFn = (db: Prisma.TransactionClient, doc: DocRecord) => Promise<ReviewFact[]>;

export interface ProgressItem {
  labelZh: string;
  labelEn: string;
  done: number;
  total: number;
}

export interface DocDef {
  code: string;
  nameZh: string;
  nameEn: string;
  /** 编号前缀,如 SC → SC202611190001 */
  prefix: string;
  /** 权限点前缀,如 trade:sc → trade:sc:view / trade:sc:create */
  perm: string;
  /** Prisma delegate 名 */
  model: string;
  lineModel?: string;
  /** 同表多单据类型时的固定值(如收付款单共用一张表) */
  fixed?: Record<string, string>;
  sections: SectionMeta[];
  /** 业务字段(引擎内置字段:docNo/docDate/status/deptId/ownerId/currency/rate/totalAmount/baseAmount/remark 不必重复声明) */
  fields: FieldMeta[];
  lineColumns?: FieldMeta[];
  /** 业务字段校验(表头,不含内置字段) */
  headerSchema: z.ZodObject<z.ZodRawShape>;
  /** 明细校验(不含 amount,amount = qty × price 由引擎计算) */
  lineSchema?: z.ZodObject<z.ZodRawShape>;
  /** 无明细的单据(如收付款)金额直接取表头 totalAmount */
  amountFromHeader?: boolean;
  /** 制单人可删除的状态,默认只有 draft;只能放宽到「从未审批通过」的状态(withdrawn / rejected),删除时审批记录写入审计 */
  deletableStatuses?: ('draft' | 'withdrawn' | 'rejected')[];
  /** 表头金额在某字段满足条件时允许为 0 / 留空(如合同审批单「不涉及金额」),默认表头金额必须大于 0 */
  amountOptionalWhen?: { field: string; equals: unknown } | true;
  /** 表头「金额」栏的名称(默认「金额」),如竣工结算的「审定结算金额」、质保金退还的「本次退还金额」 */
  amountLabel?: { zh: string; en: string };
  /** 明细派生计算:返回要覆盖的字段(须含 qty 与 price,金额 = qty × price),如差旅行合计 = 各项费用之和 */
  computeLine?: (line: Record<string, unknown>) => Record<string, unknown>;
  /** 自动带税(销售 / 采购):明细按税码算税额,单据金额 = 价税合计;表头需有 taxInclusive / netAmount / taxAmount,明细需有 taxCode / taxRate / taxAmount / netAmount(见 doc-tax.ts) */
  tax?: { side: TaxSide };
  /** 整单明细派生(异步、可读库):在逐行校验与 computeLine 之后执行,返回的每行须含 qty 与 price,金额由引擎重算 */
  computeLines?: (db: Prisma.TransactionClient, header: Record<string, unknown>, lines: Record<string, unknown>[]) => Promise<Record<string, unknown>[]>;
  /** 明细没有数量/单价/金额(如进度计划的任务),单据金额为 0(amountFromHeader 时取表头金额) */
  plainLines?: boolean;
  /** 明细分区标题(默认「明细」),如合同审批单的「当事方信息」 */
  linesTitle?: { titleZh: string; titleEn: string };
  /** 明细可以为空(如合同审批单的当事方) */
  linesOptional?: boolean;
  /** 只有该布尔列为真的明细计入单据金额(如询价单只计中标行) */
  totalFlag?: string;
  /** 保存时剔除数量为 0 的明细(计量/结算下推会带出全部清单行,只保留本期有量的) */
  dropZeroQty?: boolean;
  /** 表头派生字段计算(如按合同质保金比例算扣款与净额、按明细成本算毛利),保存时在服务端执行;lines 为已校验并算好金额的明细 */
  computeHeader?: (db: Prisma.TransactionClient, header: Record<string, unknown>, total: Prisma.Decimal, lines: Record<string, unknown>[]) => Promise<Record<string, unknown>>;
  /** 标题(审批、检索、消息里显示) */
  title: (doc: Record<string, unknown>) => string;
  /** 提交/审批前的业务校验(如库存是否足够),在事务内执行 */
  validate?: (db: Prisma.TransactionClient, doc: DocRecord) => Promise<void>;
  /** 审批通过后的过账(库存、执行量回写),在审批事务内执行 */
  onApproved?: (db: Prisma.TransactionClient, doc: DocRecord) => Promise<void>;
  pushTo?: PushTarget[];
  /** 可下推的单据状态,默认只有 approved(如合同停止后还要登记差额的补付 / 退款,放宽到 terminated) */
  pushStatuses?: string[];
  /** 按单据决定可用的下推目标(不设 = pushTo 全部可用),如合同只能生成与其类型对应的业务单、只能做收款或付款 */
  pushTargets?: (doc: DocRecord, db: Prisma.TransactionClient) => Promise<string[]> | string[];
  progress?: (doc: DocRecord) => ProgressItem[];
  /** 新建默认值 */
  defaults?: (user: AuthUser) => Record<string, unknown>;
  /** 需要查库的默认值(如取财务设置里的科目),在 defaults 之后合并 */
  loadDefaults?: (db: Prisma.TransactionClient, user: AuthUser) => Promise<Record<string, unknown>>;
  /** 工作台与业务发起 */
  app: { category: string; icon: string; color: string; sort: number };
  launchGroup?: { code: string; nameZh: string; nameEn: string; color: string };
  conditionFields?: { key: string; nameZh: string; nameEn: string }[];
  /** 办理阶段(经办 / 备案节点可选);所有单据另有通用的「办理确认」「备案」阶段(见 doc-stages.ts) */
  stages?: StageDef[];
  /** 附件分类 */
  attachmentTypes?: AttachmentType[];
  /** 凭证生成时点:默认 approved(批复即生成);付款类可设为经办里程碑如 paid */
  postOn?: string;
  /** 下推后续单据需要来源已到达的里程碑(如合同须已签订 signed),默认只要求已审批 */
  pushRequires?: string;
  /**
   * 明细按表头条件启用:header[field] 在 in 里才有明细(如经营合同);否则明细必须为空、金额取表头填写的金额(可为 0),
   * 且不能下推后续单据(如框架协议、意向书、普通协议)
   */
  linesWhen?: { field: string; in: string[] };
  /** 明细标题随表头字段变化(如总价合同的明细是「付款节点 / 大项」) */
  linesTitleWhen?: { field: string; equals: string; titleZh: string; titleEn: string }[];
  /**
   * 明细行能怎么改(默认可增删改):none = 行全部由系统生成(如工单用料按 BOM 展开),界面不显示增删 / 导入;
   * removeOnly = 行来自下推(带来源行),只能删行、改可编辑列,不能新增 / 复制 / 导入
   */
  lineEdit?: 'none' | 'removeOnly';
  /** 允许自定义明细列:表头 extraColumns 存列定义 [{ key, label }],明细 extra 存值(表需有对应 Json 列) */
  customColumns?: boolean;
  /** 支持合同条款智能审查,取值决定使用哪份审查清单 */
  aiReview?: 'construction' | 'subcontract' | 'trade_sale' | 'trade_purchase';
  /** 审核时的系统核对(累计占合同比例、超计划、比历史价等),见 ReviewFact;由各业务模块的 *.review.ts 提供 */
  reviewFacts?: ReviewFactsFn;
  /** 所属业务模块(key 见 core/biz-modules.ts);不填 = 常开。当前公司未开通时不能新建 / 提交 / 下推,见引擎 assertModule */
  module?: string;
}

/** 引擎内置的表头字段(所有单据都有) */
export const BUILTIN_FIELDS = ['docNo', 'docDate', 'status', 'deptId', 'ownerId', 'currency', 'rate', 'totalAmount', 'baseAmount', 'remark'] as const;
