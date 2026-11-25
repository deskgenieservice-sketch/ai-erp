// ============================================================
// 单据填写提示:表头「内容简介」(原备注)的灰色提示语,以及重要字段的提示语
// 提示只在输入框为空时以灰色显示,不保存;新增单据时在这里补一行即可
// ============================================================
type Hint = { zh: string; en: string };
const h = (zh: string, en: string): Hint => ({ zh, en });

const CONTRACT = h('合同背景、合同主要内容(范围、价款、工期 / 交货期、付款条件)、合同风险及应对', 'Background, main terms (scope, price, schedule / delivery, payment) and risks with mitigation');

/** 「内容简介」提示语(按单据类型) */
export const SUMMARY_HINTS: Record<string, Hint> = {
  // 合同
  main_contract: CONTRACT,
  sub_contract: h('分包背景、分包范围与界面划分、价款与结算方式、工期、主要风险(质量 / 安全 / 劳务纠纷)', 'Background, scope and interfaces, price and settlement, schedule, key risks (quality / safety / labour)'),
  sales_contract: CONTRACT,
  contract_approval: CONTRACT,
  // 市场
  opportunity: h('客户背景、需求来源、决策人与关系、竞争情况、下一步计划', 'Customer background, source, decision makers, competition, next steps'),
  marketing_activity: h('活动背景、目标客户、预期效果', 'Background, target audience, expected outcome'),
  service_ticket: h('客户诉求要点、已沟通情况、处理难点', 'Key customer requests, communication so far, difficulties'),
  bid: h('招标背景、投标策略、报价依据、主要风险', 'Tender background, bidding strategy, pricing basis, key risks'),
  quotation: h('询价背景、报价依据、价格有效期内的风险(汇率 / 运费)', 'Inquiry background, pricing basis, risks within validity (FX / freight)'),
  // 工程
  project_setup: h('项目背景、业主情况、承包范围、预计收益与主要风险', 'Background, client, scope, expected return and key risks'),
  variation_order: h('变更原因、依据(指令 / 图纸 / 会议纪要)、对工期和造价的影响', 'Reason, basis (instruction / drawings / minutes), impact on time and cost'),
  sub_variation: h('变更原因、依据、对分包工期和价款的影响', 'Reason, basis, impact on subcontract time and price'),
  owner_measurement: h('本期完成的主要工程内容、与业主核对情况', 'Main works this period, agreement status with the client'),
  sub_settlement: h('本期结算范围、扣款情况、与分包核对情况', 'Scope this period, deductions, agreement with the subcontractor'),
  material_plan: h('用料部位、需用时间、特殊要求', 'Where used, when needed, special requirements'),
  material_issue: h('领用部位与用途', 'Location and purpose'),
  material_return: h('退料原因与材料状态', 'Reason and material condition'),
  final_settlement: h('竣工验收情况、与业主审定结算的依据(审定书 / 会议纪要)、与已计量的差异原因、质保期安排', 'Completion acceptance, basis of the agreed final account, reasons for difference from measured value, warranty arrangement'),
  sub_final_settlement: h('分包完工验收情况、审定结算依据、与已结算的差异原因、质保期安排', 'Completion acceptance, basis of the agreed account, reasons for difference from settled value, warranty arrangement'),
  retention_release: h('质保期满情况、业主验收 / 缺陷整改情况、收回安排', 'Warranty expiry, client acceptance / defect rectification, recovery arrangement'),
  sub_retention_release: h('质保期满情况、缺陷整改情况、退还安排', 'Warranty expiry, defect rectification, release arrangement'),
  cost_budget: h('编制依据(合同、报价、分包询价)、与上一版本的主要变化', 'Basis (contract, bid, subcontract quotes), main changes from the previous version'),
  labor_timesheet: h('本月用工情况:施工部位、工种、考勤确认依据、与施工日志出勤的差异说明', 'Labour this month: work area, trades, attendance basis, differences from the site logs'),
  equipment_usage: h('设备使用情况:使用部位、租赁合同 / 台班确认依据、停用与维修说明', 'Equipment use: work area, rental contract / shift confirmation, idle and repair notes'),
  schedule_plan: h('编制依据、关键线路、主要假设', 'Basis, critical path, key assumptions'),
  progress_report: h('本期完成情况、滞后原因与赶工措施', 'Progress this period, delay causes and recovery measures'),
  construction_log: h('其他需要记录的事项(来访、会议、指令、变更、事故)', 'Other events (visits, meetings, instructions, changes, incidents)'),
  quality_inspection: h('检查总体情况与整改要求', 'Overall findings and rectification requirements'),
  safety_inspection: h('检查总体情况与整改要求', 'Overall findings and rectification requirements'),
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
  commission_settlement: h('代理协议依据、本期结算的合同与佣金计算口径、与代理商的确认情况', 'Agency agreement basis, contracts settled this period and calculation basis, confirmation from the agent'),
  bom: h('产品结构说明、与上一版的差异、损耗率依据', 'Product structure, changes from the previous version, basis of loss rates'),
  production_order: h('生产任务来源(销售合同 / 备货)、交期要求、特殊工艺', 'Source of the order (sales contract / stock), due date, special processes'),
  production_issue: h('领料用途、工序或班组', 'Purpose of the issue, operation or team'),
  production_return: h('退料原因(多领、换料、质量问题)', 'Reason for the return (over-issued, substitution, quality)'),
  price_change: h('调价依据(进价变动、竞品价格、清库存)', 'Basis for the change (cost change, competitor prices, clearance)'),
  promotion: h('促销目的、预计销量与让利预算', 'Purpose, expected volume and discount budget'),
  store_requisition: h('要货原因、特殊配送要求', 'Reason and delivery requirements'),
  daily_settlement: h('营业概况、现金差异(长短款)说明、异常退单', 'Trading summary, cash over / short, unusual refunds'),
  member_topup: h('储值活动名称、赠送依据', 'Top-up promotion and basis for the bonus'),
  night_audit: h('当日经营概况、维修房原因、异常房价说明', 'Summary of the day, reasons for out-of-order rooms, unusual rates'),
  dorm_checkin: h('入住原因(新入职 / 出差 / 调动)、特殊安排', 'Reason (new hire / visit / transfer), special arrangements'),
  dorm_checkout: h('退宿原因、物品交接情况', 'Reason, handover of items'),
  kitchen_production: h('加工批次、出成率异常说明', 'Batch, notes on unusual yield'),
  kitchen_issue: h('领用用途;报损请写明原因', 'Purpose; for waste, the reason'),
  group_meal: h('报餐依据(客户签认的报餐表)、加餐 / 退餐说明', 'Basis (meal counts signed by the customer), extra / cancelled meals'),
  waybill: h('货物特性(重量 / 包装 / 危险品)、装卸要求、运价依据', 'Cargo details (weight / packing / hazardous), loading requirements, rate basis'),
  trip: h('装货地点与联系人、路线、注意事项', 'Loading point and contact, route, precautions'),
  trip_pod: h('签收情况、货损短少原因与处理(索赔 / 司机赔付)', 'Delivery result, reasons for loss / shortage and how it is handled'),
  trip_expense: h('费用发生经过;无票费用请写明收费单位与地点', 'What the costs were for; for costs without receipts, who charged and where'),
  vehicle_service: h('故障现象、维修内容、是否在保修期', 'Fault, work done, under warranty or not'),
  work_report: h('班次、工序完成情况、异常停机', 'Shift, operations completed, downtime'),
  cost_allocation: h('分摊口径(按工时)、本月车间费用构成、需说明的异常', 'Allocation basis (hours), composition of workshop costs, anything unusual'),
  production_receipt: h('完工批次、质检结论、人工与制造费用的分摊口径', 'Batch completed, inspection result, basis for labour and overhead allocation'),
  export_refund: h('申报所属期、报关与进项发票齐备情况、退税率依据', 'Declaration period, completeness of customs and input invoices, basis of refund rates'),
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
  construction_log: {
    workArea: h('如 1# 楼二层梁板', 'e.g. Block 1, 2nd floor slab'),
    problems: h('停工 / 窝工原因、需要协调的事项', 'Stoppages and items needing coordination'),
  },
  quality_inspection: { summary: h('总体评价、主要问题、整改要求', 'Overall assessment, main issues, requirements') },
  safety_inspection: { summary: h('总体评价、主要隐患、整改要求', 'Overall assessment, main hazards, requirements') },
  payment_request: { purpose: h('付什么钱、依据是什么', 'What is being paid and on what basis') },
  loan_bill: { purpose: h('借款用途', 'Purpose') },
  business_trip: { purpose: h('出差目的与主要工作', 'Purpose and main tasks'), fromPlace: h('如 阿布贾', 'e.g. Abuja'), toPlace: h('如 拉各斯', 'e.g. Lagos'), companions: h('多人用顿号分隔', 'Separate names with commas') },
  overseas_trip: { purpose: h('出访目的与主要任务', 'Purpose and main tasks') },
  hiring_request: { reason: h('为什么要招:新增业务 / 替补离职 / 项目需要', 'Why: new work / replacement / project need') },
  leave_request: { reason: h('请假原因', 'Reason') },
  progress_report: { summary: h('滞后任务、原因与赶工措施', 'Delayed tasks, causes and recovery') },
};
