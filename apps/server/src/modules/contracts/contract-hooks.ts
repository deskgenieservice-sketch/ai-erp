// 合同台账的注册接口:行业包在模块加载时注册自己的合同类单据(工程:主合同 / 分包合同),核心不反向认行业单据。
//   registerContractKind:合同台账来源(相对方字段、执行金额字段、到期字段、收支方向)+ 合同类型「审批后生成的业务单」选项
// 合同审批单下推到行业合同的目标走 trade/trade-hooks 的 registerExtraPush

/** 合同类单据在台账里的口径:相对方字段、执行金额字段(已收 / 已付)、到期字段 */
export interface ContractKindCfg {
  code: string;
  partner: string;
  executed?: string;
  invoiced?: string;
  end?: string;
  direction: 'income' | 'expense' | 'mixed';
  /** 台账里排在哪个已注册合同之后;不写排最后 */
  after?: string;
  /** 合同类型(基础资料)「审批后生成的业务单」选项;sort 小的在前 */
  bizDoc?: { nameZh: string; nameEn: string; sort: number };
}

type Option = { value: string; labelZh: string; labelEn: string };

/** 核心自带:销售合同、采购订单、合同审批单 */
const KINDS: ContractKindCfg[] = [
  { code: 'sales_contract', partner: 'customerId', executed: 'receivedAmount', invoiced: 'invoicedAmount', end: 'endDate', direction: 'income', bizDoc: { nameZh: '销售合同', nameEn: 'Sales Contract', sort: 30 } },
  { code: 'purchase_order', partner: 'supplierId', executed: 'paidAmount', invoiced: 'invoicedAmount', direction: 'expense', bizDoc: { nameZh: '采购订单', nameEn: 'Purchase Order', sort: 40 } },
  { code: 'contract_approval', partner: 'counterpartyId', executed: 'settledAmount', end: 'endDate', direction: 'mixed' },
];

/** 合同类型「审批后生成的业务单」选项(活数组:注册时就地重排,字段定义里直接引用它) */
export const CONTRACT_BIZ_DOC_OPTIONS: Option[] = [];

function refreshBizDocs() {
  const list = KINDS.filter((k) => k.bizDoc).sort((a, b) => a.bizDoc!.sort - b.bizDoc!.sort);
  CONTRACT_BIZ_DOC_OPTIONS.splice(0, CONTRACT_BIZ_DOC_OPTIONS.length, ...list.map((k) => ({ value: k.code, labelZh: k.bizDoc!.nameZh, labelEn: k.bizDoc!.nameEn })));
}
refreshBizDocs();

/** 注册合同类单据;重复注册报错 */
export function registerContractKind(cfg: ContractKindCfg) {
  if (KINDS.some((k) => k.code === cfg.code)) throw new Error(`contract kind already registered: ${cfg.code}`);
  const at = cfg.after ? KINDS.findIndex((k) => k.code === cfg.after) : -1;
  if (cfg.after && at < 0) throw new Error(`contract kind anchor not found: ${cfg.after}`);
  KINDS.splice(at < 0 ? KINDS.length : at + 1, 0, cfg);
  refreshBizDocs();
}

/** 台账里的合同类单据(按台账顺序) */
export function contractKinds(): readonly ContractKindCfg[] {
  return KINDS;
}

/** 审批后可生成业务执行单的合同类单据编码(不含合同审批单本身) */
export function contractBizDocCodes(): string[] {
  return KINDS.filter((k) => k.code !== 'contract_approval').map((k) => k.code);
}

/** 合同类型的 businessDocType 取值(按选项顺序) */
export function contractBizDocValues(): [string, ...string[]] {
  return CONTRACT_BIZ_DOC_OPTIONS.map((o) => o.value) as [string, ...string[]];
}
