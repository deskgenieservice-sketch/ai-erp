// ============================================================
// 单据填写提示:表头「内容简介」(原备注)的灰色提示语,以及重要字段的提示语
// 提示只在输入框为空时以灰色显示,不保存;新增单据时在这里补一行即可
// ============================================================
export type Hint = { zh: string; en: string };
export const h = (zh: string, en: string): Hint => ({ zh, en });

const CONTRACT = h('合同背景、合同主要内容(范围、价款、工期 / 交货期、付款条件)、合同风险及应对', 'Background, main terms (scope, price, schedule / delivery, payment) and risks with mitigation');

/** 「内容简介」提示语(按单据类型) */
export const SUMMARY_HINTS: Record<string, Hint> = {
  // 合同
  sales_contract: CONTRACT,
  contract_approval: CONTRACT,
  // 市场
  opportunity: h('客户背景、需求来源、决策人与关系、竞争情况、下一步计划', 'Customer background, source, decision makers, competition, next steps'),
  marketing_activity: h('活动背景、目标客户、预期效果', 'Background, target audience, expected outcome'),
  service_ticket: h('客户诉求要点、已沟通情况、处理难点', 'Key customer requests, communication so far, difficulties'),
  quotation: h('询价背景、报价依据、价格有效期内的风险(汇率 / 运费)', 'Inquiry background, pricing basis, risks within validity (FX / freight)'),
  // 工程
  // 采购与贸易
  purchase_requisition: h('采购原因、用途、到货时间要求', 'Reason, use, required delivery date'),
  purchase_inquiry: h('询价范围、比价结论与推荐理由', 'Scope, comparison result and recommendation'),
  purchase_order: h('采购背景、供应商选择理由、交货与付款条件', 'Background, supplier selection, delivery and payment terms'),
  goods_receipt: h('到货情况、质量与数量差异', 'Arrival condition, quality / quantity differences'),
  delivery_note: h('发货安排、运输方式与注意事项', 'Shipping arrangements and notes'),
  sales_return: h('退货原因、货物状态、与客户的处理约定', 'Return reason, goods condition, agreement with the customer'),
  purchase_return: h('退货原因、与供应商的处理约定', 'Return reason, agreement with the supplier'),
  stock_count: h('盘点范围、盘点方式、差异原因初步说明', 'Scope, method and preliminary explanation of differences'),
  stock_transfer: h('调拨原因与运输安排', 'Reason and transport arrangement'),
  landed_cost: h('费用性质、对应的货运 / 报关单据、分摊口径说明', 'Nature of the cost, related freight / customs documents, allocation basis'),
  bom: h('产品结构说明、与上一版的差异、损耗率依据', 'Product structure, changes from the previous version, basis of loss rates'),
  dorm_checkin: h('入住原因(新入职 / 出差 / 调动)、特殊安排', 'Reason (new hire / visit / transfer), special arrangements'),
  dorm_checkout: h('退宿原因、物品交接情况', 'Reason, handover of items'),
  receipt: h('收款事由、对应合同 / 发票', 'Purpose, related contract / invoice'),
  payment: h('付款事由、对应合同 / 发票、是否已到付款节点', 'Purpose, related contract / invoice, milestone reached'),
  // 财务
  loan_bill: h('借款用途、预计还款 / 报销时间', 'Purpose, expected repayment / claim date'),
  travel_claim: h('出差事由、行程与主要成果', 'Purpose, itinerary and outcomes'),
  payment_request: h('付款事由、依据(合同 / 发票 / 审批)、收款方信息核对情况', 'Purpose, basis (contract / invoice / approval), payee details checked'),
  deposit_payment: h('保证金用途、对应项目 / 投标、预计退回时间', 'Purpose, related project / tender, expected refund date'),
  fixed_asset: h('资产来源、使用部门与存放地点', 'Source, user department and location'),
  asset_change: h('变更原因与依据', 'Reason and basis'),
  sales_invoice: h('开票依据(合同 / 发货 / 计量)', 'Basis (contract / delivery / measurement)'),
  purchase_invoice: h('对应采购合同 / 入库', 'Related purchase order / receipt'),
  payroll: h('本月特殊调整说明(补发、扣款、新入职 / 离职)', 'Adjustments this month (back pay, deductions, joiners / leavers)'),
  // 行政人事
  seal_request: h('用印文件的主要内容、对方单位、是否已经法务审核', 'Document content, counterparty, legal review status'),
  supplies_request: h('申领用途', 'Purpose'),
  asset_request: h('申请原因、使用人与存放地点', 'Reason, user and location'),
  leave_request: h('工作交接安排', 'Handover arrangements'),
  business_trip: h('出差事由、行程安排', 'Purpose and itinerary'),
  overseas_trip: h('出访目的、日程安排、预期成果', 'Purpose, schedule, expected outcome'),
  hiring_request: h('用工原因、岗位职责、到岗时间要求', 'Reason, duties, required start date'),
  poa_request: h('授权背景、授权范围与期限、风险控制', 'Background, scope and term, risk control'),
  hr_onboard: h('入职安排(设备、账号、导师)', 'Onboarding arrangements (equipment, accounts, mentor)'),
  hr_transfer: h('调岗原因与交接安排', 'Reason and handover'),
  hr_resign: h('离职原因与交接安排', 'Reason and handover'),
  perm_request: h('申请原因与使用期限', 'Reason and period'),
};

export const DEFAULT_SUMMARY_HINT = h('简要说明事由、主要内容和需要审批人关注的事项', 'Briefly describe the purpose, main content and points for the approvers');

/** 重要字段的提示语:单据类型 → 字段 → 提示 */
export const FIELD_HINTS: Record<string, Record<string, Hint>> = {
  seal_request: { purpose: h('用于什么事项、提交给哪家单位', 'What it is for and to whom it is submitted') },
  contract_approval: { contractName: h('与合同正文标题一致', 'Same as the contract title') },
  opportunity: {
    requirement: h('客户要什么:范围 / 数量 / 规格、时间要求、预算', 'What the customer needs: scope / quantity / spec, timing, budget'),
    nextAction: h('谁、什么时候、做什么', 'Who does what by when'),
  },
  marketing_activity: { goal: h('活动目的、形式、参与人员、预期线索数', 'Objective, format, participants, expected leads') },
  service_ticket: { description: h('发生了什么、什么时候、影响范围、客户期望', 'What happened, when, impact, customer expectation') },
  payment_request: { purpose: h('付什么钱、依据是什么', 'What is being paid and on what basis') },
  loan_bill: { purpose: h('借款用途', 'Purpose') },
  business_trip: { purpose: h('出差目的与主要工作', 'Purpose and main tasks'), fromPlace: h('如 阿布贾', 'e.g. Abuja'), toPlace: h('如 拉各斯', 'e.g. Lagos'), companions: h('多人用顿号分隔', 'Separate names with commas') },
  overseas_trip: { purpose: h('出访目的与主要任务', 'Purpose and main tasks') },
  hiring_request: { reason: h('为什么要招:新增业务 / 替补离职 / 项目需要', 'Why: new work / replacement / project need') },
  leave_request: { reason: h('请假原因', 'Reason') },
};

/** 行业包注册自己单据的提示语:内容简介(单据编码 → 提示)与重要字段(单据编码 → 字段 → 提示);同一单据重复注册报错 */
export function registerDocHints(summary: Record<string, Hint>, fields: Record<string, Record<string, Hint>> = {}) {
  for (const k of Object.keys(summary)) if (SUMMARY_HINTS[k]) throw new Error(`doc summary hint already registered: ${k}`);
  for (const k of Object.keys(fields)) if (FIELD_HINTS[k]) throw new Error(`doc field hints already registered: ${k}`);
  Object.assign(SUMMARY_HINTS, summary);
  Object.assign(FIELD_HINTS, fields);
}
