// ============================================================
// 收付款来源注册表:收款单 / 付款单可关联的来源单据(额度字段、回写字段、归属解析、特殊凭证、审核事实)
// 核心(销售合同、采购订单、保证金、合同审批)与行业包(工程计量 / 分包结算 / 质保金、外贸佣金 / 退税……)
// 在模块加载时 registerFundSource;核心的 fundRule(posting.ts)与收付款单定义(trade.defs.ts)只读注册表,不认任何行业单据编码
// ============================================================
import type { Prisma } from '@prisma/client';
import type { DocRecord, ReviewFact } from '../docengine/doc-def';
import type { DraftVoucher, PostingContext } from './posting';

export type FundBill = Prisma.FundBillGetPayload<object>;

export interface FundSourceDef {
  /** prisma delegate 名(来源单据所在表) */
  model: string;
  /** 金额上限字段 / 已执行字段 */
  cap: string;
  done: string;
  /** 只能做收款 / 只能做付款 */
  kind?: 'receipt' | 'payment';
  /** 来源单据须已审批 */
  needApproved?: boolean;
  /** 来源单据上必须等于这些值(区分同表的两类单据) */
  fixed?: Record<string, string>;
  /** 收付款凭证:返回归属(项目、合同核算码、可选覆盖的应付科目 / 往来附加维度),由核心 fundRule 继续生成标准收付分录 */
  resolve?: (ctx: PostingContext, f: FundBill) => Promise<{ projectId: string | null; contractCode: string | null; payable?: string; extraAux?: Record<string, unknown> }>;
  /** 整张凭证自定义(保证金退回、出口退税到账、佣金付款这类不走标准分录的);优先于 resolve */
  voucher?: (ctx: PostingContext, f: FundBill, kind: 'receipt' | 'payment') => Promise<DraftVoucher | null>;
  /** 付款单审核事实(来源单据额度占比等);amt = 本单尚未回写时要加上的金额 */
  reviewFacts?: (db: Prisma.TransactionClient, d: DocRecord, amt: Prisma.Decimal) => Promise<ReviewFact[]>;
}

const SOURCES = new Map<string, FundSourceDef>();

/** 注册收付款来源;同一 sourceType 重复注册直接报错,防止两处定义互相覆盖 */
export function registerFundSource(sourceType: string, def: FundSourceDef) {
  if (SOURCES.has(sourceType)) throw new Error(`fund source already registered: ${sourceType}`);
  SOURCES.set(sourceType, def);
}

export function fundSource(sourceType: string | null | undefined): FundSourceDef | undefined {
  return sourceType ? SOURCES.get(sourceType) : undefined;
}

export function fundSourceTypes(): string[] {
  return [...SOURCES.keys()];
}
