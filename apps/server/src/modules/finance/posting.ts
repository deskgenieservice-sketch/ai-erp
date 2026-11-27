// ============================================================
// 凭证生成规则(业务单据 → 会计分录)
// 每条规则返回若干「分组」:同一分组借贷平衡,且属于同一个项目(决定记入哪个帐套)。
// 科目不写死:
//   - 费用类按「费用科目 → 会计科目」映射(基础数据 / 费用科目 / 会计科目列)
//   - 往来、银行、收入、成本等按「科目设置」里的键取科目(财务设置页可改)
// 收入确认时点等属于会计政策,可在财务设置里按单据类型关闭自动生成。
// ============================================================
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';
import { assetChangeRule, assetDisposalRule, depreciationRule, fixedAssetRule } from './assets';
import { fxRevaluationRule } from './fx-revaluation';
import { plClosingRule } from './pl-closing';
import { PAYROLL_ACCOUNT_KEYS, payrollPaymentRule, payrollRule } from '../payroll/payroll.defs';
import { vatTransferRule } from './vat-transfer';

export type Db = Prisma.TransactionClient;

/** 科目设置的键 → 默认会计科目编码(与种子里的科目表对应) */
export const DEFAULT_ACCOUNT_KEYS: Record<string, { code: string; nameZh: string; nameEn: string }> = {
  bank: { code: '1002', nameZh: '银行存款', nameEn: 'Bank' },
  ar: { code: '1122', nameZh: '应收账款', nameEn: 'Accounts receivable' },
  retentionReceivable: { code: '1125', nameZh: '合同资产-质保金', nameEn: 'Contract asset - retention' },
  employeeLoan: { code: '1221.01', nameZh: '其他应收款-员工借款', nameEn: 'Employee advances' },
  deposit: { code: '1221.02', nameZh: '其他应收款-保证金', nameEn: 'Deposits paid' },
  prepayment: { code: '1123', nameZh: '预付账款', nameEn: 'Prepayments' },
  taxPayable: { code: '2221.99', nameZh: '应交税费-其他', nameEn: 'Other taxes payable' },
  vatNetCN: { code: '2221.04', nameZh: '应交税费-未交增值税', nameEn: 'VAT payable (PRC)' },
  vatNetNG: { code: '2221.12', nameZh: '应交税费-尼日利亚 VAT 应缴净额', nameEn: 'VAT payable - net (Nigeria)' },
  fxGainLoss: { code: '6603.01', nameZh: '财务费用-汇兑损益', nameEn: 'Exchange gains and losses' },
  currentProfit: { code: '4103', nameZh: '本年利润', nameEn: 'Current year profit' },
  retainedEarnings: { code: '4104.01', nameZh: '利润分配-未分配利润', nameEn: 'Retained earnings' },
  inventory: { code: '1405', nameZh: '库存商品', nameEn: 'Inventory' },
  ap: { code: '2202.01', nameZh: '应付账款-货款及分包款', nameEn: 'AP - trade & subcontract' },
  retentionPayable: { code: '2202.02', nameZh: '应付账款-质保金', nameEn: 'AP - retention' },
  employeePayable: { code: '2241.01', nameZh: '其他应付款-员工报销', nameEn: 'Employee reimbursements payable' },
  contractCost: { code: '5401.01', nameZh: '合同履约成本-分包成本', nameEn: 'Contract cost - subcontract' },
  contractCostOther: { code: '5401.02', nameZh: '合同履约成本-其他直接费', nameEn: 'Contract cost - other direct' },
  contractCostMaterial: { code: '5401.03', nameZh: '合同履约成本-材料费', nameEn: 'Contract cost - materials' },
  revenueTrade: { code: '6001.01', nameZh: '主营业务收入-贸易', nameEn: 'Revenue - trading' },
  revenueEng: { code: '6001.02', nameZh: '主营业务收入-工程', nameEn: 'Revenue - construction' },
  costOfSales: { code: '6401', nameZh: '主营业务成本', nameEn: 'Cost of sales' },
  travel: { code: '6602.01', nameZh: '管理费用-差旅费', nameEn: 'Admin expense - travel' },
  fixedAsset: { code: '1601', nameZh: '固定资产', nameEn: 'Fixed assets' },
  accumDep: { code: '1602', nameZh: '累计折旧', nameEn: 'Accumulated depreciation' },
  assetDisposal: { code: '1606', nameZh: '固定资产清理', nameEn: 'Fixed assets in disposal' },
  depExpense: { code: '6602.10', nameZh: '管理费用-折旧费', nameEn: 'Admin expense - depreciation' },
  contractCostDep: { code: '5401.04', nameZh: '合同履约成本-折旧及机械使用费', nameEn: 'Contract cost - depreciation & plant' },
  contractCostLabour: { code: '5401.05', nameZh: '合同履约成本-人工费', nameEn: 'Contract cost - labour' },
  otherPayable: { code: '2241.02', nameZh: '其他应付款-其他单位', nameEn: 'Other payables - third parties' },
  assetImpairment: { code: '1603', nameZh: '固定资产减值准备', nameEn: 'Impairment provision - PPE' },
  impairmentLoss: { code: '6701', nameZh: '资产减值损失', nameEn: 'Impairment losses' },
  stockCountPending: { code: '1901', nameZh: '待处理财产损溢', nameEn: 'Pending asset gains and losses' },
  interUnit: { code: '1199', nameZh: '内部往来', nameEn: 'Inter-unit current account' },
  commission: { code: '6601.07', nameZh: '销售费用-佣金及代理费', nameEn: 'Selling - commissions & agency fees' },
  exportRefundReceivable: { code: '1221.04', nameZh: '其他应收款-应收出口退税', nameEn: 'Export VAT refund receivable' },
  vatExportRefund: { code: '2221.05', nameZh: '应交税费-应交增值税(出口退税)', nameEn: 'VAT - export refund' },
  vatTransferOut: { code: '2221.03', nameZh: '应交税费-应交增值税(进项税额转出)', nameEn: 'VAT - input tax transferred out' },
  // 制造:领料记直接材料;工资表挂制造项目记直接人工;车间费用归集到制造费用,完工入库时分配转入生产成本
  mfgMaterial: { code: '5001.01', nameZh: '生产成本-直接材料', nameEn: 'Production cost - direct materials' },
  mfgLabour: { code: '5001.02', nameZh: '生产成本-直接人工', nameEn: 'Production cost - direct labour' },
  mfgOverheadApplied: { code: '5001.03', nameZh: '生产成本-制造费用', nameEn: 'Production cost - overhead applied' },
  mfgOverhead: { code: '5101', nameZh: '制造费用', nameEn: 'Manufacturing overhead' },
  subcontractMaterial: { code: '1408', nameZh: '委托加工物资', nameEn: 'Materials at subcontractors' },
  // 门店运营:门店收入、会员储值(合同负债)、收单手续费、储值赠送
  revenueStore: { code: '6001.03', nameZh: '主营业务收入-门店经营', nameEn: 'Revenue - store operations' },
  memberLiability: { code: '2205', nameZh: '合同负债-会员储值', nameEn: 'Contract liabilities - member balances' },
  channelFee: { code: '6603.02', nameZh: '财务费用-手续费', nameEn: 'Bank charges' },
  memberBonus: { code: '6601.09', nameZh: '销售费用-会员赠送', nameEn: 'Selling - member bonuses' },
  // 运输:运费收入;外协运费、出车费用、维修保养记运输成本(默认主营业务成本,财务可改到明细科目)
  revenueLogistics: { code: '6001.04', nameZh: '主营业务收入-运输', nameEn: 'Revenue - transport' },
  transportCost: { code: '6401', nameZh: '主营业务成本(运输成本)', nameEn: 'Cost of sales (transport)' },
  ...PAYROLL_ACCOUNT_KEYS,
};

export interface FinanceSettings {
  accounts: Record<string, string>;
  /** 工程项目上发生的费用记入「合同履约成本」而不是期间费用 */
  projectExpenseToContractCost: boolean;
  /** 生成凭证的单据类型(收入确认时点等会计政策由财务决定) */
  enabledDocTypes: string[];
  /** 保存设置时系统已有的凭证规则;之后新增的规则默认启用,财务关掉的保持关闭 */
  knownDocTypes?: string[];
  autoApprove: boolean;
  autoPush: boolean;
  connector: 'manual' | 'webhook' | 'kingdee' | 'yonyou' | 'sap';
  webhookUrl: string;
  /** 金蝶 / 用友 / SAP 连接参数(非敏感;密码密钥走环境变量,见 connectors.ts) */
  connectorConfig: Record<string, string>;
  /** 报表报送地址(预留:向上级 / 集团推送科目余额表与报表) */
  reportWebhookUrl: string;
  voucherWord: string;
  /** 单据自动带税的默认税码(行和物料都没选时取;空串=不计税),存 TaxCode.code */
  taxDefaults: { sales: string; purchase: string };
  /** 允许固定资产减值转回(中国企业会计准则不允许;按 IFRS 记账可开启) */
  allowImpairmentReversal: boolean;
  /** 集团报告币种:跨帐套汇总、资金预测、合并报表折算到该币种(各帐套记账仍用自己的本位币) */
  reportCurrency: string;
  /** 汇率每日自动抓取(关闭后仍可手动「立即抓取」) */
  fxAutoFetch: boolean;
  /** 自动抓取的汇率较上次波动超过该百分比时存为停用,待财务确认 */
  fxAlertPct: number;
  /** 财务预警阈值与开关(规则见 alerts.ts) */
  alerts: AlertSettings;
  /**
   * 预算控制:部门费用预算 / 项目成本预算超支时 stop 拦截提交、warn 提醒但允许提交、none 不控;
   * docTypes = 提交时检查预算的单据类型(按其凭证规则试算出的费用 / 成本分录判断占用)
   */
  budget: BudgetSettings;
  /** 付款条件模板:合同收付款计划一键生成(天数从合同日期起算) */
  paymentTermTemplates: PaymentTermTemplate[];
  /** 合同付款超额容差(合同商法):付款超出合同未付余额时,超出部分 ≤ 现行合同额 × percent%(且不超过 maxAmount,null = 不设上限)可放行但须填超额说明;收款超额照收、记超收待处理 */
  contractOverpay: { percent: number; maxAmount: number | null };
}

export interface AlertSettings {
  /** 凭证生成失败超过该天数升为严重 */
  voucherFailureDays: number;
  /** 资金缺口向前看多少周 */
  cashGapWeeks: number;
  /** 预算执行率达到该百分比预警(达到 100% 为严重) */
  budgetWarnPct: number;
  /** 收付款计划逾期超过该天数预警 */
  planOverdueDays: number;
  /** 收付款计划逾期超过该天数升为严重 */
  planCriticalDays: number;
  /** 上月账实核对有差异时预警 */
  reconcile: boolean;
  /** 自动抓取的汇率待确认时预警 */
  fxPending: boolean;
  /** 每日摘要交给 AI 解读(失败回退模板) */
  digestAi: boolean;
  /** 税务申报距截止日不足该天数预警(逾期为严重) */
  taxDueDays: number;
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  voucherFailureDays: 1, cashGapWeeks: 8, budgetWarnPct: 80, planOverdueDays: 0, planCriticalDays: 30, reconcile: true, fxPending: true, digestAi: true, taxDueDays: 7,
};

export type BudgetAction = 'stop' | 'warn' | 'none';
export interface BudgetSettings { deptAction: BudgetAction; projectAction: BudgetAction; docTypes: string[] }
export interface PaymentTermTemplate { code: string; name: string; terms: { term: string; percent: number; days: number }[] }

export const DEFAULT_BUDGET_SETTINGS: BudgetSettings = {
  deptAction: 'stop', projectAction: 'stop',
  docTypes: ['expense_claim', 'travel_claim', 'payment_request', 'sub_settlement', 'material_issue', 'labor_timesheet', 'equipment_usage'],
};

export const DEFAULT_FINANCE_SETTINGS: FinanceSettings = {
  accounts: Object.fromEntries(Object.entries(DEFAULT_ACCOUNT_KEYS).map(([k, v]) => [k, v.code])),
  projectExpenseToContractCost: true,
  enabledDocTypes: ['expense_claim', 'travel_claim', 'loan_bill', 'goods_receipt', 'delivery_note', 'receipt', 'payment', 'owner_measurement', 'sub_settlement', 'final_settlement', 'sub_final_settlement', 'retention_release', 'sub_retention_release', 'labor_timesheet', 'equipment_usage', 'material_issue', 'material_return', 'sales_return', 'purchase_return', 'stock_count', 'landed_cost', 'commission_settlement', 'export_refund', 'production_issue', 'production_return', 'production_receipt', 'cost_allocation', 'daily_settlement', 'member_topup', 'trip_pod', 'trip_expense', 'vehicle_service', 'kitchen_issue', 'group_meal', 'payment_request', 'deposit_payment', 'fixed_asset', 'asset_change', 'payroll'],
  autoApprove: false,
  autoPush: false,
  connector: 'manual',
  webhookUrl: '',
  connectorConfig: {},
  reportWebhookUrl: '',
  voucherWord: '记',
  taxDefaults: { sales: '', purchase: '' },
  allowImpairmentReversal: false,
  reportCurrency: 'USD',
  fxAutoFetch: true,
  fxAlertPct: 5,
  alerts: DEFAULT_ALERT_SETTINGS,
  budget: DEFAULT_BUDGET_SETTINGS,
  contractOverpay: { percent: 1, maxAmount: null },
  paymentTermTemplates: [
    { code: 'P30-60-10', name: '预付30% / 交付60% / 质保10%', terms: [{ term: '预付款', percent: 30, days: 0 }, { term: '交付款', percent: 60, days: 60 }, { term: '质保金', percent: 10, days: 425 }] },
    { code: 'NET30', name: '月结 30 天', terms: [{ term: '全款', percent: 100, days: 30 }] },
  ],
};

export interface DraftLine {
  summary: string;
  accountCode: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  currency: string;
  rate: Prisma.Decimal;
  origAmount: Prisma.Decimal;
  deptId?: string | null;
  projectId?: string | null;
  partnerId?: string | null;
  employeeId?: string | null;
  contractCode?: string | null;
  taxCode?: string | null;
  taxBase?: Prisma.Decimal | null;
  cashFlowItem?: string | null;
}

export interface DraftGroup {
  projectId: string | null;
  lines: DraftLine[];
}

export interface DraftVoucher {
  date: Date;
  summary: string;
  sourceNo: string;
  attachments: number;
  groups: DraftGroup[];
  /** 指定记入的帐套(期末调汇、结转损益等按帐套发起的凭证);不填时按分录项目决定帐套 */
  bookId?: string;
}

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);

/** 规则上下文:科目解析 + 金额折算 */
export class PostingContext {
  /**
   * baseCurrency:本次记账的本位币。单据类规则 = 单据所属公司本位币(单据 rate 已按它折算);
   * 按帐套发起的规则(调汇 / 结转 / 折旧等)自己用 bookCurrency(db, bookId) 取
   */
  constructor(readonly db: Db, readonly settings: FinanceSettings, readonly baseCurrency: string = 'CNY') {}

  account(key: string): string {
    const code = this.settings.accounts[key] ?? DEFAULT_ACCOUNT_KEYS[key]?.code;
    if (!code) throw new BizException('finance.accountMissing', 400, { key });
    return code;
  }

  /**
   * 银行存款科目:指定资金账户取其科目;否则按币种取默认银行账户(排序最前);都没有时用「科目设置」的银行科目。
   * 借款 / 业务支付 / 保证金由财务在单据上选付款账户;未选时按币种取默认账户。
   */
  async bank(currency: string, bankAccountId?: string | null): Promise<string> {
    const acc = bankAccountId
      ? await this.db.bankAccount.findUnique({ where: { id: bankAccountId }, select: { glAccountCode: true } })
      : await this.db.bankAccount.findFirst({ where: { kind: 'bank', currency, isActive: true }, orderBy: [{ sort: 'asc' }, { code: 'asc' }], select: { glAccountCode: true } });
    return acc?.glAccountCode ?? this.account('bank');
  }

  /** 原币 → 本位币 */
  base(orig: unknown, rate: unknown) {
    return D(orig).mul(D(rate)).toDecimalPlaces(2);
  }

  dr(summary: string, accountCode: string, orig: unknown, cur: { currency: string; rate: unknown }, aux: Partial<DraftLine> = {}): DraftLine {
    return { summary, accountCode, debit: this.base(orig, cur.rate), credit: ZERO, currency: cur.currency, rate: D(cur.rate), origAmount: D(orig), ...aux };
  }

  cr(summary: string, accountCode: string, orig: unknown, cur: { currency: string; rate: unknown }, aux: Partial<DraftLine> = {}): DraftLine {
    return { summary, accountCode, debit: ZERO, credit: this.base(orig, cur.rate), currency: cur.currency, rate: D(cur.rate), origAmount: D(orig), ...aux };
  }

  /** 项目类型(engineering / trade / manufacturing);没有项目返回 null */
  async projectKind(projectId: string | null | undefined) {
    if (!projectId) return null;
    return (await this.db.project.findUnique({ where: { id: projectId }, select: { kind: true } }))?.kind ?? null;
  }

  /** 工程项目上的费用是否进合同履约成本 */
  async isEngProject(projectId: string | null | undefined) {
    if (!projectId || !this.settings.projectExpenseToContractCost) return false;
    return (await this.db.project.findUnique({ where: { id: projectId }, select: { kind: true } }))?.kind === 'engineering';
  }

  /**
   * 费用记账科目(报销、差旅摊销、业务支付):
   *   明确选了合同履约成本下的明细(材料费、人工费……)→ 按所选记账;
   *   否则工程项目上的费用转合同履约成本-其他直接费;都不是 → 所选科目(再没有用 fallback)
   * 合同履约成本的上级按「科目设置」里的其他直接费科目推出,不写死编码
   */
  async expenseAccount(projectId: string | null | undefined, chosen: string | null | undefined, fallback?: string): Promise<string | null> {
    const other = this.account('contractCostOther');
    const root = other.includes('.') ? other.slice(0, other.lastIndexOf('.')) : other;
    if (chosen && chosen.startsWith(`${root}.`)) return chosen;
    if (await this.isEngProject(projectId)) return other;
    return chosen ?? fallback ?? null;
  }
}

export type PostingRule = (ctx: PostingContext, docId: string) => Promise<DraftVoucher | null>;

/** 合同编码:由单据 id 查 CT 码 */
async function ctOf(db: Db, model: 'salesContract' | 'purchaseOrder' | 'mainContract' | 'subContract', id: unknown) {
  if (!id) return null;
  const row = await (db[model] as unknown as { findUnique(a: object): Promise<{ contractCode: string | null; projectId: string | null } | null> })
    .findUnique({ where: { id: String(id) }, select: { contractCode: true, projectId: true } });
  return row;
}

// ---------------- 规则 ----------------

/** 手工发起的凭证(不受「生成凭证的单据类型」开关控制) */
export const MANUAL_RULES = new Set(['fx_revaluation', 'pl_closing', 'depreciation', 'asset_disposal', 'vat_transfer', 'payroll_payment']);

export const POSTING_RULES: Record<string, PostingRule> = {
  /** 期末调汇:按期末汇率重估外币货币性科目,差额记汇兑损益(见 fx-revaluation.ts) */
  fx_revaluation: fxRevaluationRule,
  /** 结转损益:损益类科目余额转本年利润(12 月再转未分配利润),见 pl-closing.ts */
  pl_closing: plClosingRule,
  /** 固定资产:入账(卡片审批)、计提折旧(按期间)、处置,见 assets.ts */
  fixed_asset: fixedAssetRule,
  depreciation: depreciationRule,
  asset_disposal: assetDisposalRule,
  asset_change: assetChangeRule,
  /** 工资:审批通过计提、发放(手工),见 payroll/payroll.defs.ts */
  payroll: payrollRule,
  payroll_payment: payrollPaymentRule,
  /** 月末结转增值税 / VAT,见 vat-transfer.ts */
  vat_transfer: vatTransferRule,

  /** 通用报销:借 费用(按费用科目映射 / 工程项目进合同履约成本)  贷 其他应付款-员工报销;按项目拆分组 */
  expense_claim: async (ctx, id) => {
    const c = await ctx.db.expenseClaim.findUnique({ where: { id }, include: { lines: true } });
    if (!c) return null;
    const cur = { currency: 'CNY', rate: 1 }; // 报销单明细已折为本位币
    const byProject = new Map<string | null, DraftLine[]>();
    for (const l of c.lines) {
      const projectId = l.projectId ?? null;
      // 报销明细上就是会计科目;工程项目上的费用按会计政策转合同履约成本
      const account = (await ctx.expenseAccount(projectId, l.accountCode))!;
      const lines = byProject.get(projectId) ?? [];
      lines.push(ctx.dr(`${c.reason}${l.description ? ` - ${l.description}` : ''}`.slice(0, 200), account, l.baseAmount, cur, { deptId: l.costDeptId ?? c.deptId, projectId, employeeId: c.claimantId }));
      byProject.set(projectId, lines);
    }
    const groups: DraftGroup[] = [...byProject.entries()].map(([projectId, lines]) => {
      const sum = lines.reduce((s, x) => s.add(x.debit), ZERO);
      return { projectId, lines: [...lines, ctx.cr(`${c.reason} - 应付报销款`, ctx.account('employeePayable'), sum, cur, { projectId, employeeId: c.claimantId, deptId: c.deptId })] };
    });
    return { date: c.docDate, summary: `通用报销 ${c.reason}`, sourceNo: c.docNo, attachments: c.attachmentCount, groups };
  },

  /**
   * 差旅报销:借 费用摊销各行的科目(工程项目进合同履约成本),按项目分组
   *          贷 员工借款(核销部分)+ 应付报销款(实付部分),按各组金额占比分摊(最后一组取余数,合计不差分)
   * 没有摊销的旧单据:按表头科目 / 项目一笔
   */
  travel_claim: async (ctx, id) => {
    const t = await ctx.db.travelClaim.findUnique({ where: { id } });
    if (!t) return null;
    const cur = { currency: t.currency, rate: t.rate };
    const rows = ((Array.isArray(t.allocations) ? t.allocations : []) as { projectId?: string | null; accountCode?: string | null; amount?: number; remark?: string | null }[])
      .filter((r) => Number(r.amount) > 0);
    const allocs = rows.length ? rows : [{ projectId: t.projectId, accountCode: t.accountCode, amount: Number(t.totalAmount), remark: null }];
    const byProject = new Map<string | null, DraftLine[]>();
    for (const r of allocs) {
      const projectId = r.projectId ?? null;
      const account = (await ctx.expenseAccount(projectId, r.accountCode, ctx.account('travel')))!;
      const lines = byProject.get(projectId) ?? [];
      lines.push(ctx.dr(`差旅 ${t.tripReason}${r.remark ? ` - ${r.remark}` : ''}`.slice(0, 200), account, new Prisma.Decimal(r.amount ?? 0).toDecimalPlaces(2), cur, { projectId, employeeId: t.ownerId, deptId: t.deptId }));
      byProject.set(projectId, lines);
    }
    const entries = [...byProject.entries()];
    let loanLeft = t.loanOffset;
    const groups: DraftGroup[] = entries.map(([projectId, lines], i) => {
      const aux = { projectId, employeeId: t.ownerId, deptId: t.deptId };
      const sum = lines.reduce((s, x) => s.add(x.debit), ZERO);
      const last = i === entries.length - 1;
      const loan = last ? loanLeft : (t.totalAmount.gt(0) ? t.loanOffset.mul(sum).div(t.totalAmount).toDecimalPlaces(2) : ZERO);
      loanLeft = loanLeft.sub(loan);
      const pay = sum.sub(loan);
      const out = [...lines];
      if (loan.gt(0)) out.push(ctx.cr(`差旅 ${t.tripReason} - 核销借款`, ctx.account('employeeLoan'), loan, cur, aux));
      if (pay.gt(0)) out.push(ctx.cr(`差旅 ${t.tripReason} - 应付报销款`, ctx.account('employeePayable'), pay, cur, aux));
      return { projectId, lines: out };
    });
    return { date: t.docDate, summary: `差旅报销 ${t.tripReason}`, sourceNo: t.docNo, attachments: t.attachments, groups };
  },

  /** 借款:借 其他应收款-员工借款  贷 银行存款 */
  loan_bill: async (ctx, id) => {
    const b = await ctx.db.loanBill.findUnique({ where: { id } });
    if (!b) return null;
    const cur = { currency: b.currency, rate: b.rate };
    const aux = { projectId: b.projectId, employeeId: b.ownerId, deptId: b.deptId };
    return {
      date: b.paidDate ?? b.docDate, summary: `员工借款 ${b.purpose}`, sourceNo: b.docNo, attachments: 0,
      groups: [{ projectId: b.projectId, lines: [ctx.dr(`借款 ${b.purpose}`, ctx.account('employeeLoan'), b.totalAmount, cur, aux), ctx.cr(`借款 ${b.purpose}${b.bankRef ? ` ${b.bankRef}` : ''}`, await ctx.bank(b.currency, b.bankAccountId), b.totalAmount, cur, { projectId: b.projectId })] }],
    };
  },

  /**
   * 采购入库:借 库存商品(不含税)+ 进项税(按税码分行,带计税依据)  贷 应付账款(价税合计,供应商 / 采购合同 CT)
   * 应付取借方本位币之和,避免各行分别折算后的尾差导致不平
   */
  goods_receipt: async (ctx, id) => {
    const g = await ctx.db.goodsReceipt.findUnique({ where: { id }, include: { lines: true } });
    if (!g) return null;
    const po = await ctOf(ctx.db, 'purchaseOrder', g.orderId);
    const cur = { currency: g.currency, rate: g.rate };
    const aux = { projectId: po?.projectId ?? null, contractCode: po?.contractCode ?? null };
    const lines = [ctx.dr('采购入库', ctx.account('inventory'), g.netAmount, cur, aux), ...(await taxLines(ctx, g.lines, cur, aux, 'dr', '采购入库 - 进项税'))];
    lines.push(balancing(ctx.cr('采购入库 - 应付货款', ctx.account('ap'), g.totalAmount, cur, { ...aux, partnerId: g.supplierId }), lines));
    return { date: g.docDate, summary: `采购入库 ${g.docNo}`, sourceNo: g.docNo, attachments: 0, groups: [{ projectId: aux.projectId, lines }] };
  },

  /**
   * 销售发货:借 应收账款(价税合计,客户 / 销售合同 CT)  贷 主营业务收入-贸易(不含税)+ 销项税(按税码分行)
   *          同时结转成本:借 主营业务成本  贷 库存商品(出库成本按移动加权平均,取库存流水)
   */
  delivery_note: async (ctx, id) => {
    const n = await ctx.db.deliveryNote.findUnique({ where: { id }, include: { lines: true } });
    if (!n) return null;
    const sc = await ctOf(ctx.db, 'salesContract', n.contractId);
    const cur = { currency: n.currency, rate: n.rate };
    const aux = { projectId: sc?.projectId ?? null, contractCode: sc?.contractCode ?? null };
    const credits = [ctx.cr('销售收入', ctx.account('revenueTrade'), n.netAmount, cur, aux), ...(await taxLines(ctx, n.lines, cur, aux, 'cr', '销售发货 - 销项税'))];
    const lines = [balancing(ctx.dr('销售发货 - 应收货款', ctx.account('ar'), n.totalAmount, cur, { ...aux, partnerId: n.customerId }), credits), ...credits];
    const moved = await ctx.db.stockMove.aggregate({ where: { docType: 'delivery_note', docId: n.id }, _sum: { amount: true } });
    const cost = D(moved._sum.amount).neg();
    if (cost.gt(0)) {
      const baseCur = { currency: ctx.baseCurrency, rate: 1 };
      lines.push(ctx.dr('结转销售成本', ctx.account('costOfSales'), cost, baseCur, aux), ctx.cr('结转销售成本', ctx.account('inventory'), cost, baseCur, aux));
    }
    return { date: n.docDate, summary: `销售发货 ${n.blNo ?? n.docNo}`, sourceNo: n.docNo, attachments: 0, groups: [{ projectId: aux.projectId, lines }] };
  },

  /** 生产领料:借 生产成本-直接材料(项目;委外工单记 委托加工物资,挂加工商)  贷 库存商品(出库成本按移动加权平均,本位币) */
  production_issue: async (ctx, id) => {
    const m = await ctx.db.productionIssue.findUnique({ where: { id } });
    if (!m || m.totalAmount.lte(0)) return null;
    const mo = await ctx.db.productionOrder.findUnique({ where: { id: m.orderId }, select: { docNo: true, mode: true, supplierId: true } });
    const cur = { currency: m.currency, rate: m.rate };
    const aux = { projectId: m.projectId };
    const sub = mo?.mode === 'subcontract';
    const s = `${sub ? '委外发料' : '生产领料'} ${mo?.docNo ?? ''}`.trim();
    const wip = sub ? ctx.dr(s, ctx.account('subcontractMaterial'), m.totalAmount, cur, { ...aux, partnerId: mo?.supplierId ?? null }) : ctx.dr(s, ctx.account('mfgMaterial'), m.totalAmount, cur, aux);
    const lines = [wip, ctx.cr(s, ctx.account('inventory'), m.totalAmount, cur, aux)];
    return { date: m.docDate, summary: s, sourceNo: m.docNo, attachments: 0, groups: [{ projectId: m.projectId, lines }] };
  },

  /** 生产退料:借 库存商品  贷 生产成本-直接材料(按原出库单价,冲减在制品) */
  production_return: async (ctx, id) => {
    const m = await ctx.db.productionReturn.findUnique({ where: { id } });
    if (!m || m.totalAmount.lte(0)) return null;
    const mo = await ctx.db.productionOrder.findUnique({ where: { id: m.orderId }, select: { docNo: true, mode: true, supplierId: true } });
    const cur = { currency: m.currency, rate: m.rate };
    const aux = { projectId: m.projectId };
    const sub = mo?.mode === 'subcontract';
    const s = `${sub ? '委外退料' : '生产退料'} ${mo?.docNo ?? ''}`.trim();
    const wip = sub ? ctx.cr(s, ctx.account('subcontractMaterial'), m.totalAmount, cur, { ...aux, partnerId: mo?.supplierId ?? null }) : ctx.cr(s, ctx.account('mfgMaterial'), m.totalAmount, cur, aux);
    const lines = [ctx.dr(s, ctx.account('inventory'), m.totalAmount, cur, aux), wip];
    return { date: m.docDate, summary: s, sourceNo: m.docNo, attachments: 0, groups: [{ projectId: m.projectId, lines }] };
  },

  /**
   * 完工入库:借 库存商品(完工成本)
   *   自制:贷 生产成本-直接材料 / 直接人工 / 制造费用(各按工单剩余在制品比例结转)
   *   委外:贷 委托加工物资(材料,挂加工商)+ 应付账款(加工费,挂加工商,合同码 = 工单号)
   * 金额为 0 的行不出
   */
  production_receipt: async (ctx, id) => {
    const r = await ctx.db.productionReceipt.findUnique({ where: { id } });
    if (!r || r.totalAmount.lte(0)) return null;
    const mo = await ctx.db.productionOrder.findUnique({ where: { id: r.orderId }, select: { docNo: true, mode: true, supplierId: true } });
    const cur = { currency: r.currency, rate: r.rate };
    const aux = { projectId: r.projectId };
    const sub = mo?.mode === 'subcontract';
    const s = `${sub ? '委外完工入库' : '完工入库'} ${mo?.docNo ?? ''}`.trim();
    const lines: DraftLine[] = [ctx.dr(s, ctx.account('inventory'), r.totalAmount, cur, aux)];
    const partner = { ...aux, partnerId: mo?.supplierId ?? null };
    if (r.materialCost.gt(0)) lines.push(sub ? ctx.cr(`${s} - 委托加工物资`, ctx.account('subcontractMaterial'), r.materialCost, cur, partner) : ctx.cr(`${s} - 直接材料`, ctx.account('mfgMaterial'), r.materialCost, cur, aux));
    if (r.labourCost.gt(0)) lines.push(ctx.cr(`${s} - 直接人工`, ctx.account('mfgLabour'), r.labourCost, cur, aux));
    if (r.overheadCost.gt(0)) lines.push(ctx.cr(`${s} - 制造费用`, ctx.account('mfgOverheadApplied'), r.overheadCost, cur, aux));
    if (r.processFee.gt(0)) lines.push(ctx.cr(`${s} - 应付加工费`, ctx.account('ap'), r.processFee, cur, { ...partner, contractCode: mo?.docNo ?? null }));
    return { date: r.docDate, summary: s, sourceNo: r.docNo, attachments: 0, groups: [{ projectId: r.projectId, lines }] };
  },

  /**
   * 销售日结:借 各收款渠道 —— 现金 / 刷卡 / 转账 / 移动支付记渠道清算科目(扣手续费)+ 财务费用-手续费;挂账记应收(客户,合同码 = 日结单号);
   *          会员储值记合同负债-会员储值;
   *          贷 主营业务收入-门店经营(不含税,取差额消尾差)+ 销项税(按税码);
   *          同时结转成本 借 主营业务成本 贷 库存商品(本位币,取扣库存成本)。项目 = 门店经营项目,部门 = 门店部门
   */
  daily_settlement: async (ctx, id) => {
    const d = await ctx.db.dailySettlement.findUnique({ where: { id }, include: { lines: true } });
    if (!d) return null;
    const store = await ctx.db.store.findUnique({ where: { id: d.storeId }, select: { deptId: true, nameZh: true } });
    const cur = { currency: d.currency, rate: d.rate };
    const aux = { projectId: d.projectId, deptId: store?.deptId ?? null };
    const s = `销售日结 ${store?.nameZh ?? ''} ${d.docDate.toISOString().slice(0, 10)}${d.shift ? ` ${d.shift}` : ''}`.trim();
    const payments = (Array.isArray(d.payments) ? d.payments : []) as { channelId: string; amount: number; partnerId?: string | null }[];
    const channels = new Map((await ctx.db.paymentChannel.findMany({ where: { id: { in: payments.map((p) => p.channelId) } } })).map((c) => [c.id, c]));
    const debits: DraftLine[] = [];
    for (const p of payments) {
      const c = channels.get(p.channelId);
      if (!c) continue;
      const amt = D(p.amount);
      if (c.kind === 'credit') debits.push(ctx.dr(`${s} - ${c.nameZh}`, ctx.account('ar'), amt, cur, { ...aux, partnerId: p.partnerId ?? null, contractCode: d.docNo }));
      else if (c.kind === 'prepaid') debits.push(ctx.dr(`${s} - ${c.nameZh}`, ctx.account('memberLiability'), amt, cur, aux));
      else {
        const fee = amt.mul(c.feeRate).div(100).toDecimalPlaces(2);
        debits.push(ctx.dr(`${s} - ${c.nameZh}`, c.accountCode ?? ctx.account('bank'), amt.sub(fee), cur, aux));
        if (fee.gt(0)) debits.push(ctx.dr(`${s} - ${c.nameZh}手续费`, ctx.account('channelFee'), fee, cur, aux));
      }
    }
    const tax = await taxLines(ctx, d.lines, cur, aux, 'cr', `${s} - 销项税`);
    const lines = [...debits, ...tax];
    lines.push(balancing(ctx.cr(`${s} - 收入`, ctx.account('revenueStore'), d.netAmount, cur, aux), lines));
    if (d.costAmount.gt(0)) {
      const baseCur = { currency: ctx.baseCurrency, rate: 1 };
      lines.push(ctx.dr(`${s} - 结转成本`, ctx.account('costOfSales'), d.costAmount, baseCur, aux), ctx.cr(`${s} - 结转成本`, ctx.account('inventory'), d.costAmount, baseCur, aux));
    }
    return { date: d.docDate, summary: s, sourceNo: d.docNo, attachments: 0, groups: [{ projectId: d.projectId, lines }] };
  },

  /** 会员储值:借 渠道清算科目(扣手续费)+ 手续费 + 销售费用-会员赠送  贷 合同负债-会员储值(实收 + 赠送) */
  member_topup: async (ctx, id) => {
    const t = await ctx.db.memberTopup.findUnique({ where: { id } });
    if (!t || t.totalAmount.lte(0)) return null;
    const [c, store, m] = await Promise.all([
      ctx.db.paymentChannel.findUnique({ where: { id: t.channelId } }),
      ctx.db.store.findUnique({ where: { id: t.storeId }, select: { deptId: true } }),
      ctx.db.member.findUnique({ where: { id: t.memberId }, select: { code: true, nameZh: true } }),
    ]);
    const cur = { currency: t.currency, rate: t.rate };
    const aux = { projectId: t.projectId, deptId: store?.deptId ?? null };
    const s = `会员储值 ${m?.code ?? ''} ${m?.nameZh ?? ''}`.trim();
    const fee = t.totalAmount.mul(c?.feeRate ?? 0).div(100).toDecimalPlaces(2);
    const lines = [ctx.dr(s, c?.accountCode ?? ctx.account('bank'), t.totalAmount.sub(fee), cur, aux)];
    if (fee.gt(0)) lines.push(ctx.dr(`${s} - 手续费`, ctx.account('channelFee'), fee, cur, aux));
    if (t.bonus.gt(0)) lines.push(ctx.dr(`${s} - 赠送`, ctx.account('memberBonus'), t.bonus, cur, aux));
    lines.push(ctx.cr(s, ctx.account('memberLiability'), t.totalAmount.add(t.bonus), cur, aux));
    return { date: t.docDate, summary: s, sourceNo: t.docNo, attachments: 0, groups: [{ projectId: t.projectId, lines }] };
  },

  /**
   * 回单签收:借 应收账款(客户,运单号作合同号)  贷 主营业务收入-运输(不含税)+ 销项税
   *          外协车:借 运输成本  贷 应付账款(车主)
   */
  trip_pod: async (ctx, id) => {
    const p = await ctx.db.tripPod.findUnique({ where: { id }, include: { lines: true } });
    if (!p) return null;
    const [v, wb] = await Promise.all([
      ctx.db.vehicle.findUnique({ where: { id: p.vehicleId }, select: { plateNo: true, deptId: true } }),
      p.waybillId ? ctx.db.waybill.findUnique({ where: { id: p.waybillId }, select: { docNo: true, origin: true, destination: true } }) : null,
    ]);
    const cur = { currency: p.currency, rate: p.rate };
    const aux = { projectId: p.projectId, deptId: v?.deptId ?? null };
    const s = `运输 ${v?.plateNo ?? ''}${wb ? ` ${wb.origin}→${wb.destination}` : ''} 回单 ${p.docNo}`.trim();
    const lines: DraftLine[] = [];
    if (p.totalAmount.gt(0)) {
      const rev = [ctx.dr(`${s} - 应收运费`, ctx.account('ar'), p.totalAmount, cur, { ...aux, partnerId: p.customerId, contractCode: wb?.docNo ?? null }), ...(await taxLines(ctx, p.lines, cur, aux, 'cr', `${s} - 销项税`))];
      rev.push(balancing(ctx.cr(`${s} - 运费收入`, ctx.account('revenueLogistics'), p.netAmount, cur, aux), rev));
      lines.push(...rev);
    }
    if (p.hireFee.gt(0)) {
      lines.push(ctx.dr(`${s} - 外协运费`, ctx.account('transportCost'), p.hireFee, cur, aux), ctx.cr(`${s} - 外协运费`, ctx.account('ap'), p.hireFee, cur, { ...aux, partnerId: p.hirePartnerId }));
    }
    if (!lines.length) return null;
    return { date: p.returnDate, summary: s, sourceNo: p.docNo, attachments: 0, groups: [{ projectId: p.projectId, lines }] };
  },

  /** 出车费用:借 运输成本(按费用类型分行)  贷 员工借款(冲司机借支)/ 应付报销款(司机垫付)/ 银行(公司已付) */
  trip_expense: async (ctx, id) => {
    const e = await ctx.db.tripExpense.findUnique({ where: { id }, include: { lines: true } });
    if (!e || e.totalAmount.lte(0)) return null;
    const [v, t] = await Promise.all([
      ctx.db.vehicle.findUnique({ where: { id: e.vehicleId }, select: { plateNo: true, deptId: true } }),
      e.tripId ? ctx.db.trip.findUnique({ where: { id: e.tripId }, select: { docNo: true } }) : null,
    ]);
    const cur = { currency: e.currency, rate: e.rate };
    const aux = { projectId: e.projectId, deptId: v?.deptId ?? null };
    const s = `出车费用 ${v?.plateNo ?? ''}${t ? ` ${t.docNo}` : ''}`.trim();
    const KIND: Record<string, string> = { fuel: '油费', toll: '路桥费', levy: '路检及杂费', loading: '装卸费', allowance: '司机补贴', parking: '停车费', repair: '途中维修', other: '其他' };
    const byKind = new Map<string, Prisma.Decimal>();
    for (const l of e.lines) byKind.set(l.kind, (byKind.get(l.kind) ?? ZERO).add(l.amount));
    const lines = [...byKind].map(([k, amt]) => ctx.dr(`${s} - ${KIND[k] ?? k}`, ctx.account('transportCost'), amt, cur, aux));
    const credit = e.payMode === 'advance' ? ctx.cr(`${s} - 冲司机借支`, ctx.account('employeeLoan'), e.totalAmount, cur, { ...aux, employeeId: e.driverId })
      : e.payMode === 'reimburse' ? ctx.cr(`${s} - 应付司机垫付款`, ctx.account('employeePayable'), e.totalAmount, cur, { ...aux, employeeId: e.driverId })
        : ctx.cr(`${s} - 付款`, await ctx.bank(e.currency), e.totalAmount, cur, { projectId: e.projectId });
    lines.push(balancing(credit, lines));
    return { date: e.docDate, summary: s, sourceNo: e.docNo, attachments: 0, groups: [{ projectId: e.projectId, lines }] };
  },

  /** 车辆维修保养:借 运输成本  贷 应付账款(修理厂)/ 银行(公司已付) */
  vehicle_service: async (ctx, id) => {
    const x = await ctx.db.vehicleService.findUnique({ where: { id } });
    if (!x || x.totalAmount.lte(0)) return null;
    const v = await ctx.db.vehicle.findUnique({ where: { id: x.vehicleId }, select: { plateNo: true, deptId: true } });
    const cur = { currency: x.currency, rate: x.rate };
    const aux = { projectId: x.projectId, deptId: v?.deptId ?? null };
    const s = `车辆维修保养 ${v?.plateNo ?? ''} ${x.docNo}`;
    const lines = [ctx.dr(s, ctx.account('transportCost'), x.totalAmount, cur, aux)];
    lines.push(x.payMode === 'payable' ? ctx.cr(`${s} - 应付修理费`, ctx.account('ap'), x.totalAmount, cur, { ...aux, partnerId: x.vendorId }) : ctx.cr(`${s} - 付款`, await ctx.bank(x.currency), x.totalAmount, cur, { projectId: x.projectId }));
    return { date: x.docDate, summary: s, sourceNo: x.docNo, attachments: 0, groups: [{ projectId: x.projectId, lines }] };
  },

  /** 厨房领用:借 主营业务成本  贷 库存商品(本位币,取出库成本);项目 = 门店经营项目,部门 = 门店部门 */
  kitchen_issue: async (ctx, id) => {
    const k = await ctx.db.kitchenIssue.findUnique({ where: { id } });
    if (!k || k.costAmount.lte(0)) return null;
    const store = await ctx.db.store.findUnique({ where: { id: k.storeId }, select: { deptId: true, nameZh: true } });
    const cur = { currency: ctx.baseCurrency, rate: 1 };
    const aux = { projectId: k.projectId, deptId: store?.deptId ?? null };
    const PURPOSE: Record<string, string> = { group_meal: '团餐耗用', kitchen: '厨房耗用', waste: '报损' };
    const s = `厨房领用 ${store?.nameZh ?? ''} ${PURPOSE[k.purpose] ?? ''} ${k.docNo}`.replace(/\s+/g, ' ').trim();
    return {
      date: k.docDate, summary: s, sourceNo: k.docNo, attachments: 0,
      groups: [{ projectId: k.projectId, lines: [ctx.dr(s, ctx.account('costOfSales'), k.costAmount, cur, aux), ctx.cr(s, ctx.account('inventory'), k.costAmount, cur, aux)] }],
    };
  },

  /** 团餐结算:借 应收账款(客户)  贷 主营业务收入-门店经营(不含税)+ 销项税 */
  group_meal: async (ctx, id) => {
    const g = await ctx.db.groupMeal.findUnique({ where: { id }, include: { lines: true } });
    if (!g || g.totalAmount.lte(0)) return null;
    const store = await ctx.db.store.findUnique({ where: { id: g.storeId }, select: { deptId: true, nameZh: true } });
    const cur = { currency: g.currency, rate: g.rate };
    const aux = { projectId: g.projectId, deptId: store?.deptId ?? null };
    const s = `团餐结算 ${store?.nameZh ?? ''} ${g.periodFrom.toISOString().slice(0, 10)}~${g.periodTo.toISOString().slice(0, 10)}`;
    const lines = [ctx.dr(`${s} - 应收`, ctx.account('ar'), g.totalAmount, cur, { ...aux, partnerId: g.customerId, contractCode: g.docNo }), ...(await taxLines(ctx, g.lines, cur, aux, 'cr', `${s} - 销项税`))];
    lines.push(balancing(ctx.cr(`${s} - 收入`, ctx.account('revenueStore'), g.netAmount, cur, aux), lines));
    return { date: g.docDate, summary: s, sourceNo: g.docNo, attachments: 0, groups: [{ projectId: g.projectId, lines }] };
  },

  /** 成本分摊:制造费用 借 生产成本-制造费用(各工单项目) 贷 制造费用(车间);按项目分组,人工只记到工单不出凭证 */
  cost_allocation: async (ctx, id) => {
    const a = await ctx.db.costAllocation.findUnique({ where: { id }, include: { lines: true } });
    if (!a || a.overheadTotal.lte(0)) return null;
    const cur = { currency: a.currency, rate: a.rate };
    const s = `成本分摊 ${a.period} 制造费用`;
    const byProject = new Map<string, Prisma.Decimal>();
    for (const l of a.lines) if (l.overheadAmount.gt(0)) byProject.set(l.projectId, (byProject.get(l.projectId) ?? ZERO).add(l.overheadAmount));
    const groups = [...byProject].map(([projectId, amt]) => ({
      projectId,
      lines: [ctx.dr(s, ctx.account('mfgOverheadApplied'), amt, cur, { projectId }), ctx.cr(s, ctx.account('mfgOverhead'), amt, cur, { projectId, deptId: a.workshopId })],
    }));
    return { date: a.docDate, summary: s, sourceNo: a.docNo, attachments: 0, groups };
  },

  /** 工程领料:借 合同履约成本-材料费(项目)  贷 库存商品(出库成本按移动加权平均,本位币) */
  material_issue: async (ctx, id) => {
    const m = await ctx.db.materialIssue.findUnique({ where: { id } });
    if (!m || m.totalAmount.lte(0)) return null;
    const cur = { currency: m.currency, rate: m.rate };
    const aux = { projectId: m.projectId };
    const lines = [
      ctx.dr(`工程领料 ${m.usage}`, ctx.account('contractCostMaterial'), m.totalAmount, cur, aux),
      ctx.cr(`工程领料 ${m.usage}`, ctx.account('inventory'), m.totalAmount, cur, aux),
    ];
    return { date: m.docDate, summary: `工程领料 ${m.usage}`, sourceNo: m.docNo, attachments: 0, groups: [{ projectId: m.projectId, lines }] };
  },

  /**
   * 业务支付申请:费用 → 借 费用科目映射的会计科目(工程项目记合同履约成本-其他直接费);预付 → 借 预付账款;税费 → 借 应交税费
   *              贷 银行存款
   */
  payment_request: async (ctx, id) => {
    const p = await ctx.db.paymentRequest.findUnique({ where: { id } });
    if (!p) return null;
    const cur = { currency: p.currency, rate: p.rate };
    let account: string;
    if (p.payType === 'prepay') account = ctx.account('prepayment');
    else if (p.payType === 'tax') account = ctx.account('taxPayable');
    else {
      const a = await ctx.expenseAccount(p.projectId, p.accountCode);
      if (!a) throw new BizException('finance.payreqSubject');
      account = a;
    }
    const lines = [
      ctx.dr(`支付 ${p.purpose}`.slice(0, 200), account, p.totalAmount, cur, { deptId: p.deptId, projectId: p.projectId, partnerId: p.payeeId }),
      ctx.cr(`支付 ${p.purpose}${p.bankRef ? ` ${p.bankRef}` : ''}`.slice(0, 200), await ctx.bank(p.currency, p.bankAccountId), p.totalAmount, cur, { projectId: p.projectId }),
    ];
    // 流程含出纳付款节点时按实付日期记账
    return { date: p.paidDate ?? p.docDate, summary: `业务支付 ${p.purpose}`.slice(0, 200), sourceNo: p.docNo, attachments: 0, groups: [{ projectId: p.projectId, lines }] };
  },

  /** 保证金付款:借 其他应收款-保证金(往来单位、项目)  贷 银行存款 */
  deposit_payment: async (ctx, id) => {
    const p = await ctx.db.depositPayment.findUnique({ where: { id } });
    if (!p) return null;
    const cur = { currency: p.currency, rate: p.rate };
    const lines = [
      ctx.dr(`支付保证金 ${p.purpose}`.slice(0, 200), ctx.account('deposit'), p.totalAmount, cur, { projectId: p.projectId, partnerId: p.payeeId }),
      ctx.cr(`支付保证金 ${p.purpose}${p.bankRef ? ` ${p.bankRef}` : ''}`.slice(0, 200), await ctx.bank(p.currency, p.bankAccountId), p.totalAmount, cur, { projectId: p.projectId }),
    ];
    return { date: p.paidDate ?? p.docDate, summary: `保证金 ${p.purpose}`.slice(0, 200), sourceNo: p.docNo, attachments: 0, groups: [{ projectId: p.projectId, lines }] };
  },

  /** 退料:借 库存商品  贷 合同履约成本-材料费(按原出库单价冲减) */
  material_return: async (ctx, id) => {
    const m = await ctx.db.materialReturn.findUnique({ where: { id } });
    if (!m || m.totalAmount.lte(0)) return null;
    const cur = { currency: m.currency, rate: m.rate };
    const aux = { projectId: m.projectId };
    const lines = [
      ctx.dr(`退料 ${m.reason}`, ctx.account('inventory'), m.totalAmount, cur, aux),
      ctx.cr(`退料 ${m.reason}`, ctx.account('contractCostMaterial'), m.totalAmount, cur, aux),
    ];
    return { date: m.docDate, summary: `退料 ${m.reason}`, sourceNo: m.docNo, attachments: 0, groups: [{ projectId: m.projectId, lines }] };
  },

  /**
   * 销售退货:借 主营业务收入-贸易(不含税)+ 销项税(红冲,按税码分行)  贷 应收账款(价税合计,客户 / 销售合同 CT)
   *          同时冲回成本:借 库存商品  贷 主营业务成本(金额取本单库存流水合计,本位币)
   */
  sales_return: async (ctx, id) => {
    const r = await ctx.db.salesReturn.findUnique({ where: { id }, include: { lines: true } });
    if (!r) return null;
    const dn = await ctx.db.deliveryNote.findUnique({ where: { id: r.deliveryId }, select: { contractId: true } });
    const sc = await ctOf(ctx.db, 'salesContract', dn?.contractId);
    const cur = { currency: r.currency, rate: r.rate };
    const aux = { projectId: sc?.projectId ?? null, contractCode: sc?.contractCode ?? null };
    const debits = [ctx.dr('销售退货 - 冲销收入', ctx.account('revenueTrade'), r.netAmount, cur, aux), ...(await taxLines(ctx, r.lines, cur, aux, 'dr', '销售退货 - 销项税'))];
    const lines = [...debits, balancing(ctx.cr('销售退货 - 冲应收', ctx.account('ar'), r.totalAmount, cur, { ...aux, partnerId: r.customerId }), debits)];
    const moved = await ctx.db.stockMove.aggregate({ where: { docType: 'sales_return', docId: r.id }, _sum: { amount: true } });
    const cost = D(moved._sum.amount);
    if (cost.gt(0)) {
      const baseCur = { currency: ctx.baseCurrency, rate: 1 };
      lines.push(ctx.dr('销售退货 - 冲回成本', ctx.account('inventory'), cost, baseCur, aux), ctx.cr('销售退货 - 冲回成本', ctx.account('costOfSales'), cost, baseCur, aux));
    }
    return { date: r.docDate, summary: `销售退货 ${r.docNo}`, sourceNo: r.docNo, attachments: 0, groups: [{ projectId: aux.projectId, lines }] };
  },

  /** 采购退货:借 应付账款(价税合计,供应商 / 采购合同 CT)  贷 库存商品(不含税)+ 进项税(冲销,按税码分行) */
  purchase_return: async (ctx, id) => {
    const r = await ctx.db.purchaseReturn.findUnique({ where: { id }, include: { lines: true } });
    if (!r) return null;
    const gr = await ctx.db.goodsReceipt.findUnique({ where: { id: r.receiptId }, select: { orderId: true } });
    const po = await ctOf(ctx.db, 'purchaseOrder', gr?.orderId);
    const cur = { currency: r.currency, rate: r.rate };
    const aux = { projectId: po?.projectId ?? null, contractCode: po?.contractCode ?? null };
    const credits = [ctx.cr('采购退货', ctx.account('inventory'), r.netAmount, cur, aux), ...(await taxLines(ctx, r.lines, cur, aux, 'cr', '采购退货 - 进项税'))];
    const lines = [balancing(ctx.dr('采购退货 - 冲应付', ctx.account('ap'), r.totalAmount, cur, { ...aux, partnerId: r.supplierId }), credits), ...credits];
    return { date: r.docDate, summary: `采购退货 ${r.docNo}`, sourceNo: r.docNo, attachments: 0, groups: [{ projectId: aux.projectId, lines }] };
  },

  /**
   * 盘点:盘盈 借 库存商品  贷 待处理财产损溢;盘亏 借 待处理财产损溢  贷 库存商品(金额取本单库存流水,本位币)
   * ponytail: 待处理财产损溢要等财务查明原因后手工转入营业外收支 / 管理费用,这里只做挂账
   */
  stock_count: async (ctx, id) => {
    const c = await ctx.db.stockCount.findUnique({ where: { id } });
    if (!c) return null;
    const moves = await ctx.db.stockMove.findMany({ where: { docType: 'stock_count', docId: c.id }, select: { amount: true } });
    const gain = moves.reduce((s, m) => (m.amount.gt(0) ? s.add(m.amount) : s), ZERO);
    const loss = moves.reduce((s, m) => (m.amount.lt(0) ? s.add(m.amount.neg()) : s), ZERO);
    const cur = { currency: ctx.baseCurrency, rate: 1 };
    const aux = { projectId: c.projectId };
    const lines: DraftLine[] = [];
    if (gain.gt(0)) lines.push(ctx.dr('盘盈', ctx.account('inventory'), gain, cur, aux), ctx.cr('盘盈 - 待处理财产损溢', ctx.account('stockCountPending'), gain, cur, aux));
    if (loss.gt(0)) lines.push(ctx.dr('盘亏 - 待处理财产损溢', ctx.account('stockCountPending'), loss, cur, aux), ctx.cr('盘亏', ctx.account('inventory'), loss, cur, aux));
    if (!lines.length) return null;
    return { date: c.docDate, summary: `库存盘点 ${c.docNo}`, sourceNo: c.docNo, attachments: 0, groups: [{ projectId: c.projectId, lines }] };
  },

  /**
   * 到岸费用分摊:借 库存商品(未进销售成本部分)+ 主营业务成本(货已卖完部分)  贷 应付账款(费用方)
   * 金额均为本位币(分摊时已按单据汇率折算);按来源入库单所属采购订单的项目 / 合同分组,应付带费用方
   * ponytail: 运费进项税暂不拆,全部计入货物成本;按项目分组时应付按组拆开
   */
  landed_cost: async (ctx, id) => {
    const c = await ctx.db.landedCost.findUnique({ where: { id }, include: { lines: true } });
    if (!c) return null;
    const baseCur = { currency: ctx.baseCurrency, rate: 1 };
    const grs = await ctx.db.goodsReceipt.findMany({ where: { id: { in: [...new Set(c.lines.map((l) => l.receiptId))] } }, select: { id: true, orderId: true, projectId: true } });
    const groups = new Map<string, { projectId: string | null; contractCode: string | null; inv: Prisma.Decimal; cogs: Prisma.Decimal }>();
    for (const l of c.lines) {
      const gr = grs.find((x) => x.id === l.receiptId);
      const po = await ctOf(ctx.db, 'purchaseOrder', gr?.orderId);
      const projectId = po?.projectId ?? gr?.projectId ?? null;
      const contractCode = po?.contractCode ?? null;
      const key = `${projectId}|${contractCode}`;
      const g = groups.get(key) ?? { projectId, contractCode, inv: ZERO, cogs: ZERO };
      if (l.toCogs) g.cogs = g.cogs.add(l.allocAmount);
      else g.inv = g.inv.add(l.allocAmount);
      groups.set(key, g);
    }
    const out: DraftGroup[] = [];
    for (const g of groups.values()) {
      const aux = { projectId: g.projectId, contractCode: g.contractCode };
      const debits: DraftLine[] = [];
      if (g.inv.gt(0)) debits.push(ctx.dr('到岸费用 - 计入库存成本', ctx.account('inventory'), g.inv, baseCur, aux));
      if (g.cogs.gt(0)) debits.push(ctx.dr('到岸费用 - 货已售出,计入销售成本', ctx.account('costOfSales'), g.cogs, baseCur, aux));
      if (!debits.length) continue;
      const total = g.inv.add(g.cogs);
      out.push({ projectId: g.projectId, lines: [...debits, balancing(ctx.cr('到岸费用 - 应付费用方', ctx.account('ap'), total, baseCur, { ...aux, partnerId: c.partnerId }), debits)] });
    }
    if (!out.length) return null;
    return { date: c.docDate, summary: `到岸费用分摊 ${c.docNo}`, sourceNo: c.docNo, attachments: 0, groups: out };
  },

  /**
   * 佣金结算:借 销售费用-佣金及代理费(部门 / 项目)  贷 应付账款(代理商,合同核算码取对应销售合同的 CT 码)
   * 按合同分行,按合同所属项目分组(各组借贷平衡)
   */
  commission_settlement: async (ctx, id) => {
    const c = await ctx.db.commissionSettlement.findUnique({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } } } });
    if (!c) return null;
    const cur = { currency: c.currency, rate: c.rate };
    const groups = new Map<string | null, DraftLine[]>();
    for (const l of c.lines) {
      if (!l.amount.gt(0)) continue;
      const sc = await ctOf(ctx.db, 'salesContract', l.salesContractId);
      const projectId = sc?.projectId ?? null;
      const lines = groups.get(projectId) ?? [];
      lines.push(
        ctx.dr(`销售佣金 ${c.period} ${l.contractNo}`.slice(0, 200), ctx.account('commission'), l.amount, cur, { deptId: c.deptId, projectId, contractCode: sc?.contractCode ?? null }),
        ctx.cr(`销售佣金 ${c.period} ${l.contractNo} - 应付代理商`.slice(0, 200), ctx.account('ap'), l.amount, cur, { projectId, partnerId: c.agentId, contractCode: sc?.contractCode ?? null }),
      );
      groups.set(projectId, lines);
    }
    if (!groups.size) return null;
    return { date: c.docDate, summary: `销售佣金 ${c.period}`, sourceNo: c.docNo, attachments: 0, groups: [...groups.entries()].map(([projectId, lines]) => ({ projectId, lines })) };
  },

  /**
   * 出口退税申报:借 其他应收款-应收出口退税  贷 应交税费-应交增值税(出口退税);借 主营业务成本  贷 应交税费-进项税额转出
   * 本位币;按发货单所属销售合同的项目分组(主营业务成本按项目核算)
   */
  export_refund: async (ctx, id) => {
    const r = await ctx.db.exportRefund.findUnique({ where: { id }, include: { lines: true } });
    if (!r) return null;
    const cur = { currency: ctx.baseCurrency, rate: 1 };
    const dns = await ctx.db.deliveryNote.findMany({ where: { id: { in: [...new Set(r.lines.map((l) => l.deliveryId))] } }, select: { id: true, contractId: true } });
    const byProject = new Map<string | null, { refund: Prisma.Decimal; out: Prisma.Decimal }>();
    for (const l of r.lines) {
      const sc = await ctOf(ctx.db, 'salesContract', dns.find((x) => x.id === l.deliveryId)?.contractId);
      const projectId = sc?.projectId ?? null;
      const g = byProject.get(projectId) ?? { refund: ZERO, out: ZERO };
      byProject.set(projectId, { refund: g.refund.add(l.refundAmount), out: g.out.add(l.transferOut) });
    }
    const groups: DraftGroup[] = [];
    for (const [projectId, g] of byProject) {
      const aux = { projectId };
      const lines: DraftLine[] = [];
      if (g.refund.gt(0)) lines.push(ctx.dr(`出口退税 ${r.period} - 应收退税款`, ctx.account('exportRefundReceivable'), g.refund, cur, aux), ctx.cr(`出口退税 ${r.period} - 应退税额`, ctx.account('vatExportRefund'), g.refund, cur, aux));
      if (g.out.gt(0)) lines.push(ctx.dr(`出口退税 ${r.period} - 进项税额转出计入成本`, ctx.account('costOfSales'), g.out, cur, aux), ctx.cr(`出口退税 ${r.period} - 进项税额转出`, ctx.account('vatTransferOut'), g.out, cur, aux));
      if (lines.length) groups.push({ projectId, lines });
    }
    if (!groups.length) return null;
    return { date: r.docDate, summary: `出口退税申报 ${r.period}`, sourceNo: r.docNo, attachments: 0, groups };
  },

  /** 收款:借 银行存款  贷 应收账款(按来源归到项目与合同) */
  receipt: async (ctx, id) => fundRule(ctx, id, 'receipt'),
  /** 付款:借 应付账款  贷 银行存款 */
  payment: async (ctx, id) => fundRule(ctx, id, 'payment'),

  /** 业主计量(确认工程收入):借 应收账款(净额)+ 合同资产-质保金  贷 主营业务收入-工程 */
  owner_measurement: async (ctx, id) => {
    const m = await ctx.db.ownerMeasurement.findUnique({ where: { id } });
    if (!m) return null;
    const mc = await ctx.db.mainContract.findUnique({ where: { id: m.contractId } });
    const cur = { currency: m.currency, rate: m.rate };
    const aux = { projectId: m.projectId, contractCode: mc?.contractCode ?? null, partnerId: mc?.clientId ?? null };
    // 业主签认后按签认金额确认(质保金按原比例折算);未签认按报审金额
    // ponytail: 明细工程量仍是报审量,签认差额只体现在金额上;需要按签认量回写清单时再加签认明细
    const total = m.confirmedAmount ?? m.totalAmount;
    const retention = m.confirmedAmount && m.totalAmount.gt(0) ? m.retentionAmount.mul(m.confirmedAmount).div(m.totalAmount).toDecimalPlaces(2) : m.retentionAmount;
    const net = total.sub(retention);
    const lines = [ctx.dr(`业主计量 ${m.period} - 应收工程款`, ctx.account('ar'), net, cur, aux)];
    if (retention.gt(0)) lines.push(ctx.dr(`业主计量 ${m.period} - 质保金`, ctx.account('retentionReceivable'), retention, cur, aux));
    lines.push(ctx.cr(`业主计量 ${m.period} - 工程收入`, ctx.account('revenueEng'), total, cur, { projectId: m.projectId, contractCode: aux.contractCode }));
    return { date: m.confirmedDate ?? m.docDate, summary: `业主计量 ${m.period}`, sourceNo: m.docNo, attachments: 0, groups: [{ projectId: m.projectId, lines }] };
  },

  /** 对下结算(确认分包成本):借 合同履约成本-分包  贷 应付账款(净额)+ 应付质保金 */
  sub_settlement: async (ctx, id) => {
    const s = await ctx.db.subSettlement.findUnique({ where: { id } });
    if (!s) return null;
    const sb = await ctOf(ctx.db, 'subContract', s.contractId);
    const cur = { currency: s.currency, rate: s.rate };
    const aux = { projectId: s.projectId, contractCode: sb?.contractCode ?? null };
    const lines = [
      ctx.dr(`对下结算 ${s.period}`, ctx.account('contractCost'), s.totalAmount, cur, aux),
      ctx.cr(`对下结算 ${s.period} - 应付分包款`, ctx.account('ap'), s.netAmount, cur, { ...aux, partnerId: s.subcontractorId }),
    ];
    if (s.retentionAmount.gt(0)) lines.push(ctx.cr(`对下结算 ${s.period} - 质保金`, ctx.account('retentionPayable'), s.retentionAmount, cur, { ...aux, partnerId: s.subcontractorId }));
    return { date: s.docDate, summary: `对下结算 ${s.period}`, sourceNo: s.docNo, attachments: 0, groups: [{ projectId: s.projectId, lines }] };
  },

  /**
   * 竣工结算(对上):按「审定结算金额 − 已计量」的差额调整收入与质保金。
   * 用带符号的借方金额一次算出各行(借方为正、贷方为负):应收 = 调整 − 质保金调整,合同资产-质保金 = 质保金调整,收入 = −调整;
   * 差额为负则整体反向,某一行为负时自动挪到对方方向,保证每行金额为正、借贷平衡;差额为 0 不出凭证
   */
  final_settlement: async (ctx, id) => {
    const f = await ctx.db.finalSettlement.findUnique({ where: { id } });
    if (!f) return null;
    const mc = await ctOf(ctx.db, 'mainContract', f.contractId);
    const cur = { currency: f.currency, rate: f.rate };
    const aux = { projectId: f.projectId, contractCode: mc?.contractCode ?? null, partnerId: f.partnerId };
    const s = `竣工结算 ${f.docNo}`;
    const rows: [string, string, Prisma.Decimal, Partial<DraftLine>][] = [
      [`${s} - 应收工程款`, ctx.account('ar'), f.adjustAmount.sub(f.retentionAdjust), aux],
      [`${s} - 质保金调整`, ctx.account('retentionReceivable'), f.retentionAdjust, aux],
      [`${s} - 工程收入调整`, ctx.account('revenueEng'), f.adjustAmount.neg(), { projectId: f.projectId, contractCode: aux.contractCode }],
    ];
    return signedVoucher(ctx, f, s, cur, rows);
  },

  /** 竣工结算(对下):借 合同履约成本-分包(调整)  贷 应付账款(调整 − 质保金调整)+ 应付账款-质保金;负则反向,同上带符号算法 */
  sub_final_settlement: async (ctx, id) => {
    const f = await ctx.db.finalSettlement.findUnique({ where: { id } });
    if (!f) return null;
    const sb = await ctOf(ctx.db, 'subContract', f.contractId);
    const cur = { currency: f.currency, rate: f.rate };
    const aux = { projectId: f.projectId, contractCode: sb?.contractCode ?? null };
    const s = `分包竣工结算 ${f.docNo}`;
    const rows: [string, string, Prisma.Decimal, Partial<DraftLine>][] = [
      [`${s} - 分包成本调整`, ctx.account('contractCost'), f.adjustAmount, aux],
      [`${s} - 应付分包款`, ctx.account('ap'), f.adjustAmount.sub(f.retentionAdjust).neg(), { ...aux, partnerId: f.partnerId }],
      [`${s} - 质保金调整`, ctx.account('retentionPayable'), f.retentionAdjust.neg(), { ...aux, partnerId: f.partnerId }],
    ];
    return signedVoucher(ctx, f, s, cur, rows);
  },

  /** 收回业主质保金(转为应收):借 应收账款  贷 合同资产-质保金;实际收款由收款单(来源 = 本单)冲应收 */
  retention_release: async (ctx, id) => {
    const r = await ctx.db.retentionRelease.findUnique({ where: { id } });
    if (!r) return null;
    const mc = await ctOf(ctx.db, 'mainContract', r.contractId);
    const cur = { currency: r.currency, rate: r.rate };
    const aux = { projectId: r.projectId, contractCode: mc?.contractCode ?? null, partnerId: r.partnerId };
    const lines = [ctx.dr('质保金到期 - 转应收', ctx.account('ar'), r.totalAmount, cur, aux), ctx.cr('质保金到期 - 转应收', ctx.account('retentionReceivable'), r.totalAmount, cur, aux)];
    return { date: r.docDate, summary: `收回业主质保金 ${r.docNo}`, sourceNo: r.docNo, attachments: 0, groups: [{ projectId: r.projectId, lines }] };
  },

  /** 退还分包质保金(转为应付):借 应付账款-质保金  贷 应付账款;实际付款由付款单(来源 = 本单)冲应付 */
  sub_retention_release: async (ctx, id) => {
    const r = await ctx.db.retentionRelease.findUnique({ where: { id } });
    if (!r) return null;
    const sb = await ctOf(ctx.db, 'subContract', r.contractId);
    const cur = { currency: r.currency, rate: r.rate };
    const aux = { projectId: r.projectId, contractCode: sb?.contractCode ?? null, partnerId: r.partnerId };
    const lines = [ctx.dr('质保金到期 - 转应付', ctx.account('retentionPayable'), r.totalAmount, cur, aux), ctx.cr('质保金到期 - 转应付', ctx.account('ap'), r.totalAmount, cur, aux)];
    return { date: r.docDate, summary: `退还分包质保金 ${r.docNo}`, sourceNo: r.docNo, attachments: 0, groups: [{ projectId: r.projectId, lines }] };
  },

  /** 劳务用工结算:借 合同履约成本-人工费(项目)  贷 应付账款(劳务分包单位;合同核算码取结算单号,因 2202.01 要求合同核算);班组没有分包单位时贷 其他应付款-其他单位,摘要注明班组 */
  labor_timesheet: async (ctx, id) => {
    const t = await ctx.db.laborTimesheet.findUnique({ where: { id } });
    if (!t || t.totalAmount.lte(0)) return null;
    const team = await ctx.db.laborTeam.findUnique({ where: { id: t.teamId }, select: { nameZh: true } });
    const cur = { currency: t.currency, rate: t.rate };
    const aux = { projectId: t.projectId };
    const s = `劳务用工 ${t.period}${team ? ` ${team.nameZh}` : ''}`;
    const lines = [
      ctx.dr(s, ctx.account('contractCostLabour'), t.totalAmount, cur, aux),
      t.partnerId
        ? ctx.cr(`${s} - 应付劳务款`, ctx.account('ap'), t.totalAmount, cur, { ...aux, partnerId: t.partnerId, contractCode: t.docNo })
        // 没有劳务分包单位 = 公司直接雇用的当地劳务(计日工):记应付职工薪酬(按部门核算),不挂往来单位,凭证审核不会卡辅助核算
        : ctx.cr(`${s} - 应付劳务工资(班组 ${team?.nameZh ?? ''})`, ctx.account('payrollPayable'), t.totalAmount, cur, { ...aux, deptId: t.deptId }),
    ];
    return { date: t.docDate, summary: s, sourceNo: t.docNo, attachments: 0, groups: [{ projectId: t.projectId, lines }] };
  },

  /** 设备使用(只有租赁设备行出凭证):借 合同履约成本-折旧及机械使用费(项目)  贷 应付账款(出租方,按出租方分行);自有设备只记使用量 */
  equipment_usage: async (ctx, id) => {
    const u = await ctx.db.equipmentUsage.findUnique({ where: { id }, include: { lines: true } });
    if (!u) return null;
    const byLessor = new Map<string, Prisma.Decimal>();
    for (const l of u.lines) if (l.ownership === 'rented') byLessor.set(l.lessorId ?? '', (byLessor.get(l.lessorId ?? '') ?? ZERO).add(l.amount));
    if (!byLessor.size) return null;
    const cur = { currency: u.currency, rate: u.rate };
    const aux = { projectId: u.projectId };
    const s = `设备租赁 ${u.period}`;
    const lines: DraftLine[] = [];
    for (const [lessorId, amount] of byLessor) {
      if (!amount.gt(0)) continue;
      lines.push(ctx.dr(s, ctx.account('contractCostDep'), amount, cur, aux));
      lines.push(lessorId
        ? ctx.cr(`${s} - 应付租赁费`, ctx.account('ap'), amount, cur, { ...aux, partnerId: lessorId, contractCode: u.docNo })
        : ctx.cr(`${s} - 应付租赁费(未填出租方)`, ctx.account('otherPayable'), amount, cur, aux));
    }
    if (!lines.length) return null;
    return { date: u.docDate, summary: s, sourceNo: u.docNo, attachments: 0, groups: [{ projectId: u.projectId, lines }] };
  },
};

/**
 * 竣工结算凭证:rows 为 [摘要, 科目, 带符号借方金额, 辅助核算],金额为正记借方、为负记贷方(取绝对值),为 0 的行不出;全为 0 不出凭证
 * 带符号金额之和必为 0,因此无论正负差额、哪一行变号,借贷都平衡且每行金额为正
 */
function signedVoucher(
  ctx: PostingContext, f: { docDate: Date; docNo: string; projectId: string }, summary: string,
  cur: { currency: string; rate: unknown }, rows: [string, string, Prisma.Decimal, Partial<DraftLine>][],
): DraftVoucher | null {
  const lines = rows.filter(([, , v]) => !v.isZero()).map(([text, account, v, aux]) => (v.gt(0) ? ctx.dr(text, account, v, cur, aux) : ctx.cr(text, account, v.abs(), cur, aux)));
  if (!lines.length) return null;
  return { date: f.docDate, summary, sourceNo: f.docNo, attachments: 0, groups: [{ projectId: f.projectId, lines }] };
}

/** 明细税额按税码汇总成税费分录(科目取税码的总账科目,计税依据 = 该税码明细不含税金额折本位币) */
async function taxLines(
  ctx: PostingContext, docLines: { taxCode: string | null; taxAmount: Prisma.Decimal; netAmount: Prisma.Decimal }[],
  cur: { currency: string; rate: unknown }, aux: Partial<DraftLine>, side: 'dr' | 'cr', summary: string,
): Promise<DraftLine[]> {
  const byCode = new Map<string, { tax: Prisma.Decimal; base: Prisma.Decimal }>();
  for (const l of docLines) {
    if (!l.taxCode || l.taxAmount.isZero()) continue;
    const x = byCode.get(l.taxCode) ?? { tax: ZERO, base: ZERO };
    byCode.set(l.taxCode, { tax: x.tax.add(l.taxAmount), base: x.base.add(l.netAmount) });
  }
  const out: DraftLine[] = [];
  for (const [code, x] of byCode) {
    const tc = await ctx.db.taxCode.findUnique({ where: { code } });
    if (!tc) throw new BizException('finance.taxCodeInvalid', 400, { code });
    const taxAux = { ...aux, taxCode: code, taxBase: ctx.base(x.base, cur.rate) };
    out.push(side === 'dr' ? ctx.dr(`${summary} ${tc.nameZh}`.slice(0, 200), tc.glAccountCode, x.tax, cur, taxAux) : ctx.cr(`${summary} ${tc.nameZh}`.slice(0, 200), tc.glAccountCode, x.tax, cur, taxAux));
  }
  return out;
}

/** 往来分录的本位币金额取对方分录本位币之和(原币仍为价税合计),消除逐行折算尾差 */
function balancing(line: DraftLine, others: DraftLine[]): DraftLine {
  const sum = others.reduce((s, x) => s.add(x.debit).sub(x.credit), ZERO).abs();
  return line.debit.gt(0) ? { ...line, debit: sum } : { ...line, credit: sum };
}

/** 收付款:按来源单据找到项目与合同 CT */
async function fundRule(ctx: PostingContext, id: string, kind: 'receipt' | 'payment'): Promise<DraftVoucher | null> {
  const f = await ctx.db.fundBill.findUnique({ where: { id } });
  if (!f) return null;
  let projectId: string | null = null;
  let contractCode: string | null = null;
  let payable = ctx.account('ap');
  if (f.sourceType === 'sales_contract' || f.sourceType === 'purchase_order') {
    const c = await ctOf(ctx.db, f.sourceType === 'sales_contract' ? 'salesContract' : 'purchaseOrder', f.sourceId);
    projectId = c?.projectId ?? null;
    contractCode = c?.contractCode ?? null;
  } else if (f.sourceType === 'owner_measurement') {
    const m = f.sourceId ? await ctx.db.ownerMeasurement.findUnique({ where: { id: f.sourceId } }) : null;
    projectId = m?.projectId ?? null;
    contractCode = (await ctOf(ctx.db, 'mainContract', m?.contractId))?.contractCode ?? null;
  } else if (f.sourceType === 'deposit_payment') {
    // 保证金退回:贷 其他应收款-保证金
    const dp = f.sourceId ? await ctx.db.depositPayment.findUnique({ where: { id: f.sourceId } }) : null;
    const cur = { currency: f.currency, rate: f.rate };
    const aux = { projectId: dp?.projectId ?? null, partnerId: f.partnerId };
    const lines = [ctx.dr('保证金退回', await ctx.bank(f.currency, f.bankAccountId), f.totalAmount, cur, { projectId: aux.projectId }), ctx.cr('保证金退回', ctx.account('deposit'), f.totalAmount, cur, aux)];
    return { date: f.paidDate ?? f.docDate, summary: `保证金退回 ${f.docNo}`, sourceNo: f.docNo, attachments: 0, groups: [{ projectId: aux.projectId, lines }] };
  } else if (f.sourceType === 'export_refund') {
    // 出口退税款到账:借 银行存款  贷 其他应收款-应收出口退税(往来 = 税务机关)
    const cur = { currency: f.currency, rate: f.rate };
    const lines = [ctx.dr('出口退税款到账', await ctx.bank(f.currency, f.bankAccountId), f.totalAmount, cur, {}), ctx.cr('出口退税款到账 - 冲应收退税', ctx.account('exportRefundReceivable'), f.totalAmount, cur, { partnerId: f.partnerId })];
    return { date: f.paidDate ?? f.docDate, summary: `出口退税收款 ${f.docNo}`, sourceNo: f.docNo, attachments: 0, groups: [{ projectId: null, lines }] };
  } else if (f.sourceType === 'commission_settlement') {
    return commissionPaymentRule(ctx, f);
  } else if (f.sourceType === 'sub_settlement') {
    const s = f.sourceId ? await ctx.db.subSettlement.findUnique({ where: { id: f.sourceId } }) : null;
    projectId = s?.projectId ?? null;
    contractCode = (await ctOf(ctx.db, 'subContract', s?.contractId))?.contractCode ?? null;
  } else if (f.sourceType === 'retention_release' || f.sourceType === 'sub_retention_release') {
    // 质保金退还:按退还单的项目与合同归属
    const r = f.sourceId ? await ctx.db.retentionRelease.findUnique({ where: { id: f.sourceId } }) : null;
    projectId = r?.projectId ?? null;
    contractCode = (await ctOf(ctx.db, f.sourceType === 'retention_release' ? 'mainContract' : 'subContract', r?.contractId))?.contractCode ?? null;
  } else if (f.sourceType === 'labor_timesheet') {
    // 劳务用工:按结算单的项目归属;班组没有劳务分包单位时结算单挂的是其他应付款,付款也冲其他应付款
    const t = f.sourceId ? await ctx.db.laborTimesheet.findUnique({ where: { id: f.sourceId } }) : null;
    projectId = t?.projectId ?? null;
    if (t && !t.partnerId) payable = ctx.account('payrollPayable'); // 直接雇用的劳务:结算单挂应付职工薪酬,付款也冲它
    else contractCode = t?.docNo ?? null; // 应付账款要求合同核算:劳务 / 设备结算没有合同,以结算单号作合同核算码,付款按它冲销
  } else if (f.sourceType === 'equipment_usage') {
    const u = f.sourceId ? await ctx.db.equipmentUsage.findUnique({ where: { id: f.sourceId } }) : null;
    projectId = u?.projectId ?? null;
    contractCode = u?.docNo ?? null;
  }
  const cur = { currency: f.currency, rate: f.rate };
  // 应付职工薪酬按部门核算(直接雇用劳务的工资付款)
  const aux = { projectId, contractCode, partnerId: f.partnerId, ...(payable === ctx.account('payrollPayable') ? { deptId: f.deptId } : {}) };
  const bank = await ctx.bank(f.currency, f.bankAccountId);
  // 预提税(WHT):往来按全额冲销,银行按扣税后净额收付,差额记 WHT 科目(带税码与计税依据)
  const tc = f.whtCode && f.whtAmount.gt(0) ? await ctx.db.taxCode.findUnique({ where: { code: f.whtCode } }) : null;
  const net = tc ? f.totalAmount.sub(f.whtAmount) : f.totalAmount;
  const whtAux = tc ? { partnerId: f.partnerId, projectId, taxCode: tc.code, taxBase: ctx.base(f.totalAmount, f.rate) } : {};
  const lines = kind === 'receipt'
    ? [
      ctx.dr('收款', bank, net, cur, { projectId }),
      ...(tc ? [ctx.dr(`被扣缴预提税 ${tc.nameZh}`, tc.glAccountCode, f.whtAmount, cur, whtAux)] : []),
      ctx.cr('收款 - 冲应收', ctx.account('ar'), f.totalAmount, cur, aux),
    ]
    : [
      ctx.dr('付款 - 冲应付', payable, f.totalAmount, cur, aux),
      ctx.cr('付款', bank, net, cur, { projectId }),
      ...(tc ? [ctx.cr(`代扣预提税 ${tc.nameZh}`, tc.glAccountCode, f.whtAmount, cur, whtAux)] : []),
    ];
  return { date: f.paidDate ?? f.docDate, summary: `${kind === 'receipt' ? '收款' : '付款'} ${f.docNo}`, sourceNo: f.docNo, attachments: 0, groups: [{ projectId, lines }] };
}

/**
 * 佣金付款:借 应付账款(代理商,按结算单各合同分行,合同核算码取销售合同 CT 码)  贷 银行存款;预提税(WHT)同口径按比例拆
 * 付款金额按结算单各行金额占比分摊(尾差落最后一行),按合同所属项目分组,各组借贷平衡
 */
async function commissionPaymentRule(ctx: PostingContext, f: { id: string; docNo: string; docDate: Date; paidDate: Date | null; currency: string; rate: Prisma.Decimal; totalAmount: Prisma.Decimal; whtCode: string | null; whtAmount: Prisma.Decimal; partnerId: string; sourceId: string | null; bankAccountId: string | null }): Promise<DraftVoucher | null> {
  const cs = f.sourceId ? await ctx.db.commissionSettlement.findUnique({ where: { id: f.sourceId }, include: { lines: { orderBy: { seq: 'asc' } } } }) : null;
  const rows = cs?.lines.filter((l) => l.amount.gt(0)) ?? [];
  if (!cs || !rows.length) return null;
  const cur = { currency: f.currency, rate: f.rate };
  const bank = await ctx.bank(f.currency, f.bankAccountId);
  const tc = f.whtCode && f.whtAmount.gt(0) ? await ctx.db.taxCode.findUnique({ where: { code: f.whtCode } }) : null;
  const total = rows.reduce((s, l) => s.add(l.amount), ZERO);
  let left = f.totalAmount;
  let leftWht = tc ? f.whtAmount : ZERO;
  const groups = new Map<string | null, DraftLine[]>();
  for (const [i, l] of rows.entries()) {
    const last = i === rows.length - 1;
    const share = last ? left : f.totalAmount.mul(l.amount).div(total).toDecimalPlaces(2);
    const wht = last ? leftWht : (tc ? f.whtAmount.mul(l.amount).div(total).toDecimalPlaces(2) : ZERO);
    left = left.sub(share);
    leftWht = leftWht.sub(wht);
    const sc = await ctOf(ctx.db, 'salesContract', l.salesContractId);
    const projectId = sc?.projectId ?? null;
    const lines = groups.get(projectId) ?? [];
    lines.push(ctx.dr(`付款 - 冲应付佣金 ${l.contractNo}`.slice(0, 200), ctx.account('ap'), share, cur, { projectId, partnerId: f.partnerId, contractCode: sc?.contractCode ?? null }));
    lines.push(ctx.cr('付款', bank, share.sub(wht), cur, { projectId }));
    if (tc && wht.gt(0)) lines.push(ctx.cr(`代扣预提税 ${tc.nameZh}`, tc.glAccountCode, wht, cur, { projectId, partnerId: f.partnerId, taxCode: tc.code, taxBase: ctx.base(share, f.rate) }));
    groups.set(projectId, lines);
  }
  return { date: f.paidDate ?? f.docDate, summary: `付款 ${f.docNo}`, sourceNo: f.docNo, attachments: 0, groups: [...groups.entries()].map(([projectId, lines]) => ({ projectId, lines })) };
}
