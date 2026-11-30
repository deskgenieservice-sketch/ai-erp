// 贸易业务与通用单据引擎词条
const pack = {
  'zh-CN': {
    doctype: {
      fx_revaluation: '期末调汇', manual: '手工凭证', opening: '期初余额', pl_closing: '结转损益', quotation: '销售报价单', sales_contract: '销售合同', purchase_requisition: '采购申请', purchase_inquiry: '采购询价单', purchase_order: '采购订单', goods_receipt: '入库单', delivery_note: '发货单', sales_return: '销售退货单', purchase_return: '采购退货单', stock_count: '盘点单', stock_transfer: '调拨单', landed_cost: '到岸费用分摊单', receipt: '收款单', payment: '付款单', bom: '物料清单', dorm_checkin: '宿舍入住登记单', dorm_checkout: '宿舍退宿单',
      sales_invoice: '销项发票登记', purchase_invoice: '进项发票登记',
      expense_claim: '通用报销单',
      travel_claim: '差旅费报销单', loan_bill: '借款单', payment_request: '业务支付申请', deposit_payment: '保证金付款单', fixed_asset: '固定资产卡片', asset_change: '资产变更单', payroll: '工资表', dept_budget: '部门费用预算', contract_supplement: '补充合同', contract_termination: '停止合同',
      seal_request: '用印申请', supplies_request: '办公用品申领', asset_request: '固定资产管理', leave_request: '请假审批', business_trip: '出差申请', overseas_trip: '因公出国(境)审批',
      hiring_request: '用工审批', contract_approval: '合同审批单', poa_request: '授权委托审批',
      stock_opening: '期初库存', history: '启用前出库', opportunity: '商机', marketing_activity: '市场活动', service_ticket: '客服工单',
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
      fx_revaluation: 'FX Revaluation', manual: 'Manual Voucher', opening: 'Opening Balances', pl_closing: 'P&L Closing', quotation: 'Sales Quotation', sales_contract: 'Sales Contract', purchase_requisition: 'Purchase Requisition', purchase_inquiry: 'Purchase RFQ', purchase_order: 'Purchase Order', goods_receipt: 'Goods Receipt', delivery_note: 'Delivery Note', sales_return: 'Sales Return', purchase_return: 'Purchase Return', stock_count: 'Stock Count', stock_transfer: 'Stock Transfer', landed_cost: 'Landed Cost Allocation', receipt: 'Receipt', payment: 'Payment', bom: 'Bill of Materials', dorm_checkin: 'Dorm Check-in', dorm_checkout: 'Dorm Check-out',
      sales_invoice: 'Sales Invoice Register', purchase_invoice: 'Purchase Invoice Register',
      expense_claim: 'Expense Claim',
      travel_claim: 'Travel Expense Claim', loan_bill: 'Loan Request', payment_request: 'Payment Request', deposit_payment: 'Deposit Payment', fixed_asset: 'Fixed Asset', asset_change: 'Asset Change', payroll: 'Payroll', dept_budget: 'Department Budget', contract_supplement: 'Supplementary Contract', contract_termination: 'Contract Termination',
      seal_request: 'Seal Usage Request', supplies_request: 'Office Supplies Request', asset_request: 'Fixed Asset Request', leave_request: 'Leave Request', business_trip: 'Business Trip Request', overseas_trip: 'Overseas Business Trip',
      hiring_request: 'Hiring Request', contract_approval: 'Contract Approval', poa_request: 'Power of Attorney',
      stock_opening: 'Opening Stock', history: 'Before go-live', opportunity: 'Opportunity', marketing_activity: 'Marketing Activity', service_ticket: 'Service Ticket',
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
