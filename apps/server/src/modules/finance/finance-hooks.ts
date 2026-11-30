// 财务核心的注册接口:行业包在模块加载时注册,核心(预算 / 资金计划 / 折旧 / 工资)不反向认行业单据与项目类型。
//   registerBudgetDoc:预算占用的在途单据来源(单据类型 → prisma 模型),defaultIncluded 声明默认纳入预算控制
//   registerFundPlanSource:资金计划里的合同类型(工程:主合同 / 分包合同),提供合同信息与实际已收付、已审批合同清单
//   registerProjectKind:项目类型对应的折旧 / 人工科目(制造:折旧进制造费用、人工进直接人工)
// 注册账户键(registerAccountKeys)与记账规则选项(replay / defaultEnabled)在 posting.ts
import type { Prisma } from '@prisma/client';

type Db = Prisma.TransactionClient;

// ---------------- 预算占用来源 ----------------

export interface BudgetDocCfg {
  /** prisma delegate 名:在途占用 = 该表审批中 + 已审批未生成凭证的单据 */
  model: string;
  /** 新装 / 未保存过设置时默认纳入预算控制 */
  defaultIncluded?: boolean;
}

/** 核心自带:通用报销、差旅报销、业务支付申请 */
const BUDGET_DOCS = new Map<string, BudgetDocCfg>([
  ['expense_claim', { model: 'expenseClaim', defaultIncluded: true }],
  ['travel_claim', { model: 'travelClaim', defaultIncluded: true }],
  ['payment_request', { model: 'paymentRequest', defaultIncluded: true }],
]);

/** 注册预算占用的单据类型;重复注册报错 */
export function registerBudgetDoc(docType: string, cfg: BudgetDocCfg) {
  if (BUDGET_DOCS.has(docType)) throw new Error(`budget doc already registered: ${docType}`);
  BUDGET_DOCS.set(docType, cfg);
}

export function budgetDocModel(docType: string): string | undefined {
  return BUDGET_DOCS.get(docType)?.model;
}

/** 默认纳入预算控制的单据类型(运行时合成,须在行业包注册之后读取) */
export function defaultBudgetDocTypes(): string[] {
  return [...BUDGET_DOCS.entries()].filter(([, c]) => c.defaultIncluded).map(([t]) => t);
}

// ---------------- 资金计划合同类型 ----------------

/** 合同单据头(与 prisma 各合同模型的公共字段对齐) */
export interface PlanDoc {
  docNo: string; status: string; docDate: Date; currency: string; totalAmount: Prisma.Decimal; deptId: string; ownerId: string; createdById: string;
}

export interface FundPlanSourceDef {
  /** 合同基本信息 + 实际已收 / 已付(原币,含已审批待出纳确认的收付款单);合同不存在时自己抛 common.notFound */
  load: (db: Db, id: string) => Promise<{ doc: PlanDoc; direction: 'in' | 'out'; partnerId: string; actual: number }>;
  /** 资金预测计入的已审批合同 id */
  approvedIds: (db: Db) => Promise<{ id: string }[]>;
}

const PLAN_SOURCES = new Map<string, FundPlanSourceDef>();

/** 注册资金计划的合同类型(同时是单据编码,用于权限与跳转);重复注册报错 */
export function registerFundPlanSource(type: string, def: FundPlanSourceDef) {
  if (PLAN_SOURCES.has(type)) throw new Error(`fund plan source already registered: ${type}`);
  PLAN_SOURCES.set(type, def);
}

export function fundPlanSource(type: string): FundPlanSourceDef | undefined {
  return PLAN_SOURCES.get(type);
}

export function fundPlanSourceTypes(): string[] {
  return [...PLAN_SOURCES.keys()];
}

// ---------------- 项目类型科目 ----------------

export interface ProjectKindCfg {
  /** 折旧费用记入的科目键(科目设置里的键) */
  depreciationAccount?: string;
  /** 工资人工费记入的科目键 */
  laborAccount?: string;
}

const PROJECT_KINDS = new Map<string, ProjectKindCfg>();

/** 注册项目类型(Project.kind)对应的折旧 / 人工科目;重复注册报错 */
export function registerProjectKind(kind: string, cfg: ProjectKindCfg) {
  if (PROJECT_KINDS.has(kind)) throw new Error(`project kind already registered: ${kind}`);
  PROJECT_KINDS.set(kind, cfg);
}

export function projectKindCfg(kind: string | null | undefined): ProjectKindCfg | undefined {
  return kind ? PROJECT_KINDS.get(kind) : undefined;
}
