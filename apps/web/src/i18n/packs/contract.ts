// 合同台账与往来单位风险提示词条(顶层 key:ctr)
const pack = {
  'zh-CN': {
    ctr: {
      menuLedger: '合同台账', title: '合同台账',
      riskLevel: { normal: '正常', watch: '关注', high: '高风险', blacklist: '黑名单' },
      riskWatch: '该单位为「关注」级别,请谨慎合作', riskHigh: '该单位为「高风险」级别,请评估后再签约', riskBlacklist: '该单位为「黑名单」,黑名单单位不能提交',
      summaryBtn: '履约概况', summaryTitle: '往来单位履约概况', summaryEmpty: '未找到该单位', fillCredit: '填入资信说明', filled: '已填入资信说明',
      creditFallback: '历史合同 {{n}} 份,合计 {{amount}}(本位币)', creditFallbackNone: '暂无历史合同',
      regNo: '注册号', taxNo: '税号', country: '国家', qualificationExpiry: '资质到期', creditNote: '资信说明', riskLabel: '风险等级',
      byType: '各类合同', recent: '最近合同', docType: '类型', count: '数量', baseAmount: '本位币金额', docNo: '编号', status: '状态', docDate: '单据日期',
      eventDim: '时间维度', evDocDate: '单据日期', evSubmitted: '提交', evApproved: '批复', evSigned: '签订', evFiled: '备案', evCompleted: '完结',
      types: '合同类型', partner: '往来单位', status2: '状态', keywordPh: '编号 / 标题 / 合同编码', query: '查询', exportExcel: '导出 Excel',
      statCount: '合同数', statTotal: '合同总额(本位币)', statIncome: '收入类', statExpense: '支出类', statSigned: '已签订', statUnsigned: '已批未签',
      byTypeTotal: '按类型小计', unit: '份',
      colType: '类型', colDocNo: '编号', colCode: '合同编码', colTitle: '标题', colPartner: '相对方', colDirection: '方向', colCurrency: '币种', rangeNeeded: '按里程碑时间筛选须选择日期区间', colAmount: '币种金额', colBase: '本位币金额',
      colStatus: '状态', colApproved: '批复时间', colSigned: '签订日期', colFiled: '备案时间', colEnd: '到期日', colExecuted: '执行金额', colInvoiced: '已开票',
      dir: { income: '收入', expense: '支出', none: '无' },
      expired: '已过期', expiring: '{{n}} 天内到期',
    },
  },
  'en-US': {
    ctr: {
      menuLedger: 'Contract Ledger', title: 'Contract Ledger',
      riskLevel: { normal: 'Normal', watch: 'Watch', high: 'High risk', blacklist: 'Blacklisted' },
      riskWatch: 'This party is on the watch list. Proceed with caution.', riskHigh: 'This party is high risk. Assess before signing.', riskBlacklist: 'This party is blacklisted. Blacklisted parties cannot be submitted.',
      summaryBtn: 'Performance summary', summaryTitle: 'Partner Performance Summary', summaryEmpty: 'Partner not found', fillCredit: 'Fill credit note', filled: 'Credit note filled',
      creditFallback: '{{n}} historical contract(s), total {{amount}} (base currency)', creditFallbackNone: 'No historical contracts',
      regNo: 'Reg. No.', taxNo: 'Tax No.', country: 'Country', qualificationExpiry: 'Qualification expiry', creditNote: 'Credit note', riskLabel: 'Risk level',
      byType: 'Contracts by type', recent: 'Recent contracts', docType: 'Type', count: 'Count', baseAmount: 'Base amount', docNo: 'No.', status: 'Status', docDate: 'Doc date',
      eventDim: 'Date basis', evDocDate: 'Document date', evSubmitted: 'Submitted', evApproved: 'Approved', evSigned: 'Signed', evFiled: 'Filed', evCompleted: 'Completed',
      types: 'Contract types', partner: 'Partner', status2: 'Status', keywordPh: 'No. / title / contract code', query: 'Search', exportExcel: 'Export Excel',
      statCount: 'Contracts', statTotal: 'Total (base currency)', statIncome: 'Income', statExpense: 'Expense', statSigned: 'Signed', statUnsigned: 'Approved, unsigned',
      byTypeTotal: 'Subtotal by type', unit: '',
      colType: 'Type', colDocNo: 'No.', colCode: 'Contract code', colTitle: 'Title', colPartner: 'Counterparty', colDirection: 'Direction', colCurrency: 'Currency', rangeNeeded: 'Select a date range when filtering by milestone', colAmount: 'Amount', colBase: 'Base amount',
      colStatus: 'Status', colApproved: 'Approved at', colSigned: 'Signed date', colFiled: 'Filed at', colEnd: 'End date', colExecuted: 'Executed', colInvoiced: 'Invoiced',
      dir: { income: 'Income', expense: 'Expense', none: 'None' },
      expired: 'Expired', expiring: 'Due in {{n}} days',
    },
  },
};

export default pack;
