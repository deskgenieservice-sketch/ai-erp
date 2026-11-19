// 贸易业务与通用单据引擎词条
const pack = {
  'zh-CN': {
    doctype: {
      quotation: '销售报价单', sales_contract: '销售合同', purchase_order: '采购订单', goods_receipt: '入库单', delivery_note: '发货单', receipt: '收款单', payment: '付款单',
      expense_claim: '通用报销单',
      travel_claim: '差旅费报销单', loan_bill: '借款单',
      project_setup: '项目立项', bid: '投标报价', main_contract: '主合同', variation_order: '变更签证单', owner_measurement: '业主计量单', sub_contract: '分包合同', sub_variation: '分包变更签证', sub_settlement: '对下结算单',
    },
    eng: {
      title: '项目看板', contract: '合同额', measured: '产值(已计量)', progress: '产值进度', received: '业主已收', subSettled: '对下结算',
      subPaid: '分包已付', purchase: '采购', expense: '报销费用', cost: '成本合计', targetCost: '目标成本', margin: '毛利', marginRate: '毛利率',
      trend: '月度产值与成本', costOver: '成本已超目标', caliber: '口径:收入 = 业主计量产值;成本 = 对下结算 + 采购订单 + 报销费用;金额为本位币(人民币)',
      pickProject: '选择项目(PJ)', relationCount: '共 {{n}} 张单据', relationHint: '树形结构:项目 → 合同(CT)→ 由合同下推的后续单据(计量、结算、发货、收付款等);点击任一单据打开。',
      totalContract: '在建合同总额', totalMeasured: '累计产值', totalMargin: '累计毛利', projects: '工程项目',
    },
    biz: {
      push: '下推', pushTo: '生成下游单据', progress: '执行进度', source: '来源单据', fromSource: '由 {{docNo}} 下推生成,保存后自动关联',
      lines: '明细', export: '导出 Excel', owner: '业务员', dept: '部门', currency: '币种', rate: '汇率', totalAmount: '金额', baseAmount: '本位币金额',
      remark: '备注', docNo: '单据编号', docDate: '单据日期', status: '状态', hiddenByPerm: '无权查看', print: '打印', transfer: '转办',
      transferTo: '转办给', transferred: '已转办', scopeMine: '我的', scopeAll: '权限范围内全部',
    },
  },
  'en-US': {
    doctype: {
      quotation: 'Sales Quotation', sales_contract: 'Sales Contract', purchase_order: 'Purchase Order', goods_receipt: 'Goods Receipt', delivery_note: 'Delivery Note', receipt: 'Receipt', payment: 'Payment',
      expense_claim: 'Expense Claim',
      travel_claim: 'Travel Expense Claim', loan_bill: 'Loan Request',
      project_setup: 'Project Initiation', bid: 'Bid', main_contract: 'Main Contract', variation_order: 'Variation Order', owner_measurement: 'Owner Measurement', sub_contract: 'Subcontract', sub_variation: 'Subcontract Variation', sub_settlement: 'Subcontract Settlement',
    },
    eng: {
      title: 'Project Dashboard', contract: 'Contract', measured: 'Measured value', progress: 'Progress', received: 'Collected', subSettled: 'Subcontract settled',
      subPaid: 'Subcontract paid', purchase: 'Purchasing', expense: 'Expenses', cost: 'Total cost', targetCost: 'Target cost', margin: 'Margin', marginRate: 'Margin %',
      trend: 'Monthly value vs. cost', costOver: 'Cost exceeds target', caliber: 'Revenue = certified measurement value; Cost = subcontract settlements + purchase orders + expense claims; amounts in base currency (CNY)',
      pickProject: 'Select a project (PJ)', relationCount: '{{n}} documents', relationHint: 'Tree: project → contracts (CT) → follow-up documents generated from them (measurements, settlements, deliveries, receipts/payments); click any document to open it.',
      totalContract: 'Contracts in progress', totalMeasured: 'Total measured', totalMargin: 'Total margin', projects: 'Projects',
    },
    biz: {
      push: 'Generate', pushTo: 'Generate follow-up document', progress: 'Execution', source: 'Source', fromSource: 'Generated from {{docNo}}; it will be linked when saved',
      lines: 'Lines', export: 'Export Excel', owner: 'Owner', dept: 'Department', currency: 'Currency', rate: 'FX Rate', totalAmount: 'Amount', baseAmount: 'Base Amount',
      remark: 'Remark', docNo: 'Doc No.', docDate: 'Doc Date', status: 'Status', hiddenByPerm: 'Hidden', print: 'Print', transfer: 'Transfer',
      transferTo: 'Transfer to', transferred: 'Transferred', scopeMine: 'Mine', scopeAll: 'All in my scope',
    },
  },
};
export default pack;
