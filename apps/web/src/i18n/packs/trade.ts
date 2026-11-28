// 贸易业务与通用单据引擎词条
const pack = {
  'zh-CN': {
    doctype: {
      fx_revaluation: '期末调汇', manual: '手工凭证', opening: '期初余额', pl_closing: '结转损益', quotation: '销售报价单', sales_contract: '销售合同', purchase_requisition: '采购申请', purchase_inquiry: '采购询价单', purchase_order: '采购订单', goods_receipt: '入库单', delivery_note: '发货单', sales_return: '销售退货单', purchase_return: '采购退货单', stock_count: '盘点单', stock_transfer: '调拨单', landed_cost: '到岸费用分摊单', commission_settlement: '佣金结算单', export_refund: '出口退税申报单', receipt: '收款单', payment: '付款单', bom: '物料清单', production_order: '生产工单', production_issue: '生产领料单', production_return: '生产退料单', production_receipt: '完工入库单', work_report: '报工单', cost_allocation: '成本分摊单', daily_settlement: '销售日结单', member_topup: '会员储值单', price_change: '调价单', promotion: '促销单', store_requisition: '门店要货单', night_audit: '夜审日报', dorm_checkin: '宿舍入住登记单', dorm_checkout: '宿舍退宿单', kitchen_production: '中央厨房加工单', kitchen_issue: '厨房领用单', group_meal: '团餐结算单', waybill: '运单', trip: '派车单', trip_pod: '回单签收单', trip_expense: '出车费用单', vehicle_service: '车辆维修保养单',
      sales_invoice: '销项发票登记', purchase_invoice: '进项发票登记',
      expense_claim: '通用报销单',
      travel_claim: '差旅费报销单', loan_bill: '借款单', payment_request: '业务支付申请', deposit_payment: '保证金付款单', fixed_asset: '固定资产卡片', asset_change: '资产变更单', payroll: '工资表', dept_budget: '部门费用预算', contract_supplement: '补充合同', contract_termination: '停止合同',
      seal_request: '用印申请', supplies_request: '办公用品申领', asset_request: '固定资产管理', leave_request: '请假审批', business_trip: '出差申请', overseas_trip: '因公出国(境)审批',
      hiring_request: '用工审批', contract_approval: '合同审批单', poa_request: '授权委托审批',
      project_setup: '项目立项', bid: '投标报价', main_contract: '主合同', variation_order: '变更签证单', owner_measurement: '业主计量单', sub_contract: '分包合同', sub_variation: '分包变更签证', sub_settlement: '对下结算单', material_plan: '材料需用计划', material_issue: '工程领料单', material_return: '退料单', schedule_plan: '进度计划', progress_report: '进度填报', business_plan: '项目经营计划', final_settlement: '竣工结算单', sub_final_settlement: '分包竣工结算单', retention_release: '收回业主质保金', sub_retention_release: '退还分包质保金', cost_budget: '成本预算', labor_timesheet: '劳务用工结算单', equipment_usage: '设备使用记录', stock_opening: '期初库存', history: '启用前出库', construction_log: '施工日志', quality_inspection: '质量检查', safety_inspection: '安全检查', opportunity: '商机', marketing_activity: '市场活动', service_ticket: '客服工单',
    },
    eng: {
      title: '项目看板', contract: '合同额', measured: '产值(已计量)', progress: '产值进度', received: '业主已收', subSettled: '对下结算',
      subPaid: '分包已付', purchase: '采购已下单(参考)', material: '材料(领料)', expense: '报销费用', labor: '劳务用工', equipment: '租赁设备', schedule: '进度(计划 / 实际)', behind: '滞后', noPlan: '未编计划', cost: '成本合计', targetCost: '目标成本', margin: '毛利', marginRate: '毛利率',
      trend: '月度产值与成本', costOver: '成本已超目标', caliber: '口径:收入 = 业主计量产值;成本 = 对下结算 + 工程领料 + 报销费用(采购入库先进库存,领用到项目才计成本);金额为本位币(人民币)',
      members: '项目成员', addMember: '添加成员', memberUser: '人员', memberRole: '项目角色', memberPick: '请选择人员', role: { manager: '项目经理', member: '成员' },
      membersHint: '项目成员可查看本项目的全部工程单据(角色数据范围为「参与项目」时生效)。项目经理或有「项目成员管理」权限的人可以维护;立项人与项目经理自动加入。',
      pickProject: '选择项目(PJ)', relationCount: '共 {{n}} 张单据', relationHint: '树形结构:项目 → 合同(CT)→ 由合同下推的后续单据(计量、结算、发货、收付款等);点击任一单据打开。',
      totalContract: '在建合同总额', totalMeasured: '累计产值', totalMargin: '累计毛利', projects: '工程项目',
    },
    ship: {
      title: '物流跟踪', record: '记录节点', editInfo: '更正物流信息', nodeLabel: '节点', at: '日期', location: '地点', note: '说明', empty: '还没有物流节点记录',
      blNo: '提单号', vessel: '船名航次', destPort: '目的港', etd: '预计开船', atd: '实际开船', eta: '预计到港', ata: '实际到港', customsDeclNo: '报关单号',
      overdue: '逾期', overdueCol: '到港逾期', infoTip: '物流信息只是业务信息,不影响审批与过账;发货单补报关单号后才能申报出口退税。',
      node: { booked: '订舱', loaded: '装柜', departed: '开船', arrived: '到港', cleared: '清关放行', delivered: '送达' },
      docNo: '单号', direction: '方向', partner: '供应商 / 客户', current: '当前节点', noNode: '尚无节点',
      dir: { all: '全部', in: '进口', out: '出口' }, statusTransit: '在途', statusAll: '全部',
      tip: '进口 = 已审批的采购订单,出口 = 已审批的发货单(有提单号或已记录节点)。在途:进口不含已到港且已清关的,出口不含已送达的;今天已过预计到港日且未到港的标红。',
    },
    biz: {
      push: '下推', pushTo: '生成下游单据', progress: '执行进度', source: '来源单据', fromSource: '由 {{docNo}} 下推生成,保存后自动关联',
      lines: '明细', export: '导出 Excel', owner: '业务员', dept: '部门', currency: '币种', rate: '汇率', totalAmount: '金额', baseAmount: '本位币金额',
      remark: '内容简介', docNo: '单据编号', docDate: '单据日期', status: '状态', hiddenByPerm: '无权查看', print: '打印', transfer: '转办',
      transferTo: '转办给', transferred: '已转办', scopeMine: '我的', scopeAll: '权限范围内全部',
    },
  },
  'en-US': {
    doctype: {
      fx_revaluation: 'FX Revaluation', manual: 'Manual Voucher', opening: 'Opening Balances', pl_closing: 'P&L Closing', quotation: 'Sales Quotation', sales_contract: 'Sales Contract', purchase_requisition: 'Purchase Requisition', purchase_inquiry: 'Purchase RFQ', purchase_order: 'Purchase Order', goods_receipt: 'Goods Receipt', delivery_note: 'Delivery Note', sales_return: 'Sales Return', purchase_return: 'Purchase Return', stock_count: 'Stock Count', stock_transfer: 'Stock Transfer', landed_cost: 'Landed Cost Allocation', commission_settlement: 'Commission Settlement', export_refund: 'Export VAT Refund Declaration', receipt: 'Receipt', payment: 'Payment', bom: 'Bill of Materials', production_order: 'Production Order', production_issue: 'Production Issue', production_return: 'Production Return', production_receipt: 'Production Receipt', work_report: 'Work Report', cost_allocation: 'Cost Allocation', daily_settlement: 'Daily Sales Settlement', member_topup: 'Member Top-up', price_change: 'Price Change', promotion: 'Promotion', store_requisition: 'Store Requisition', night_audit: 'Night Audit Report', dorm_checkin: 'Dorm Check-in', dorm_checkout: 'Dorm Check-out', kitchen_production: 'Kitchen Production', kitchen_issue: 'Kitchen Issue', group_meal: 'Group Meal Billing', waybill: 'Waybill', trip: 'Dispatch / Trip', trip_pod: 'Proof of Delivery', trip_expense: 'Trip Expenses', vehicle_service: 'Vehicle Service',
      sales_invoice: 'Sales Invoice Register', purchase_invoice: 'Purchase Invoice Register',
      expense_claim: 'Expense Claim',
      travel_claim: 'Travel Expense Claim', loan_bill: 'Loan Request', payment_request: 'Payment Request', deposit_payment: 'Deposit Payment', fixed_asset: 'Fixed Asset', asset_change: 'Asset Change', payroll: 'Payroll', dept_budget: 'Department Budget', contract_supplement: 'Supplementary Contract', contract_termination: 'Contract Termination',
      seal_request: 'Seal Usage Request', supplies_request: 'Office Supplies Request', asset_request: 'Fixed Asset Request', leave_request: 'Leave Request', business_trip: 'Business Trip Request', overseas_trip: 'Overseas Business Trip',
      hiring_request: 'Hiring Request', contract_approval: 'Contract Approval', poa_request: 'Power of Attorney',
      project_setup: 'Project Initiation', bid: 'Bid', main_contract: 'Main Contract', variation_order: 'Variation Order', owner_measurement: 'Owner Measurement', sub_contract: 'Subcontract', sub_variation: 'Subcontract Variation', sub_settlement: 'Subcontract Settlement', material_plan: 'Material Plan', material_issue: 'Material Issue', material_return: 'Material Return', schedule_plan: 'Schedule Plan', progress_report: 'Progress Report', business_plan: 'Project Business Plan', final_settlement: 'Final Settlement', sub_final_settlement: 'Subcontract Final Settlement', retention_release: 'Retention Recovery (Client)', sub_retention_release: 'Retention Release (Subcontractor)', cost_budget: 'Cost Budget', labor_timesheet: 'Labour Timesheet', equipment_usage: 'Equipment Usage', stock_opening: 'Opening Stock', history: 'Before go-live', construction_log: 'Construction Log', quality_inspection: 'Quality Inspection', safety_inspection: 'Safety Inspection', opportunity: 'Opportunity', marketing_activity: 'Marketing Activity', service_ticket: 'Service Ticket',
    },
    eng: {
      title: 'Project Dashboard', contract: 'Contract', measured: 'Measured value', progress: 'Progress', received: 'Collected', subSettled: 'Subcontract settled',
      subPaid: 'Subcontract paid', purchase: 'POs placed (ref.)', material: 'Materials issued', expense: 'Expenses', labor: 'Labour', equipment: 'Rented equipment', schedule: 'Schedule (plan / actual)', behind: 'Behind', noPlan: 'No plan', cost: 'Total cost', targetCost: 'Target cost', margin: 'Margin', marginRate: 'Margin %',
      trend: 'Monthly value vs. cost', costOver: 'Cost exceeds target', caliber: 'Revenue = certified measurement value; Cost = subcontract settlements + materials issued + expense claims (purchases go to inventory and become cost when issued); amounts in base currency (CNY)',
      members: 'Project Members', addMember: 'Add member', memberUser: 'User', memberRole: 'Project role', memberPick: 'Please select a user', role: { manager: 'Project manager', member: 'Member' },
      membersHint: 'Members can see all engineering documents of this project (for roles whose data scope is "My projects"). The project manager or users with the member-management permission can edit; the initiator and project manager are added automatically.',
      pickProject: 'Select a project (PJ)', relationCount: '{{n}} documents', relationHint: 'Tree: project → contracts (CT) → follow-up documents generated from them (measurements, settlements, deliveries, receipts/payments); click any document to open it.',
      totalContract: 'Contracts in progress', totalMeasured: 'Total measured', totalMargin: 'Total margin', projects: 'Projects',
    },
    ship: {
      title: 'Logistics Tracking', record: 'Record node', editInfo: 'Edit shipping info', nodeLabel: 'Node', at: 'Date', location: 'Location', note: 'Note', empty: 'No logistics nodes recorded yet',
      blNo: 'B/L No.', vessel: 'Vessel / Voyage', destPort: 'Destination Port', etd: 'ETD', atd: 'ATD', eta: 'ETA', ata: 'ATA', customsDeclNo: 'Customs Decl. No.',
      overdue: 'Overdue', overdueCol: 'Arrival overdue', infoTip: 'Shipping info is business information only and does not affect approval or posting. Add the customs declaration number on a delivery note before declaring its export refund.',
      node: { booked: 'Booked', loaded: 'Loaded', departed: 'Departed', arrived: 'Arrived', cleared: 'Customs cleared', delivered: 'Delivered' },
      docNo: 'Doc No.', direction: 'Direction', partner: 'Supplier / Customer', current: 'Current node', noNode: 'No node yet',
      dir: { all: 'All', in: 'Import', out: 'Export' }, statusTransit: 'In transit', statusAll: 'All',
      tip: 'Import = approved purchase orders, export = approved delivery notes (with a B/L number or any logged node). In transit excludes imports already arrived and cleared and exports already delivered; rows past ETA without arrival are red.',
    },
    biz: {
      push: 'Generate', pushTo: 'Generate follow-up document', progress: 'Execution', source: 'Source', fromSource: 'Generated from {{docNo}}; it will be linked when saved',
      lines: 'Lines', export: 'Export Excel', owner: 'Owner', dept: 'Department', currency: 'Currency', rate: 'FX Rate', totalAmount: 'Amount', baseAmount: 'Base Amount',
      remark: 'Summary', docNo: 'Doc No.', docDate: 'Doc Date', status: 'Status', hiddenByPerm: 'Hidden', print: 'Print', transfer: 'Transfer',
      transferTo: 'Transfer to', transferred: 'Transferred', scopeMine: 'Mine', scopeAll: 'All in my scope',
    },
  },
};
export default pack;
