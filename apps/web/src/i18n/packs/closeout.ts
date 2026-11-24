// 工程收尾:质保金台账与成本预算执行页
export default {
  'zh-CN': {
    closeout: {
      kind: '类别', main: '对上(业主)', sub: '对下(分包)', onlyBalance: '只看有余额', project: '项目', contract: '合同', partner: '往来单位',
      rate: '质保金比例', held: '累计扣留', adjust: '结算调整', released: '已退还', balance: '余额', endDate: '质保期满日', status: '状态',
      cleared: '已退清', none: '质保期未确定', notDue: '未到期', soon: '30 天内到期', overdue: '已到期未退', daysLeft: '剩余 {{n}} 天', daysOver: '已超 {{n}} 天',
      ledgerTip: '余额 = 累计扣留 + 竣工结算调整 − 已退还;原币种金额。红色 = 已到期仍有余额,橙色 = 30 天内到期。',
      pickProject: '选择项目', noBudget: '该项目还没有审批通过的成本预算,只显示总账实际数', currentBudget: '当前成本预算',
      costItem: '成本项', budget: '预算', actual: '实际', diff: '差额(预算 − 实际)', execRate: '执行率', committed: '已承诺未发生',
      budgetTip: '均为本位币。实际 = 总账中该项目、该成本科目已审核 / 已过账凭证的借方减贷方;已承诺未发生(仅分包成本)= 已审批分包合同额 − 已审批对下结算,仅供参考。超预算标红。',
      over: '超预算', createRelease: '去办理',
    },
  },
  'en-US': {
    closeout: {
      kind: 'Type', main: 'Client', sub: 'Subcontractor', onlyBalance: 'Balance only', project: 'Project', contract: 'Contract', partner: 'Counterparty',
      rate: 'Retention %', held: 'Held to date', adjust: 'Final adj.', released: 'Released', balance: 'Balance', endDate: 'Warranty ends', status: 'Status',
      cleared: 'Cleared', none: 'Warranty not fixed', notDue: 'Not due', soon: 'Due within 30 days', overdue: 'Overdue, unpaid', daysLeft: '{{n}} days left', daysOver: '{{n}} days overdue',
      ledgerTip: 'Balance = held + final-settlement adjustment − released; contract currency. Red = overdue with balance, orange = due within 30 days.',
      pickProject: 'Select a project', noBudget: 'No approved cost budget for this project yet — actuals only', currentBudget: 'Current cost budget',
      costItem: 'Cost item', budget: 'Budget', actual: 'Actual', diff: 'Variance (budget − actual)', execRate: 'Used', committed: 'Committed, not incurred',
      budgetTip: 'Base currency. Actual = debits minus credits of the project on that cost account in approved / posted vouchers. Committed (subcontract only) = approved subcontract value − approved settlements, for reference. Over-budget in red.',
      over: 'Over budget', createRelease: 'Handle',
    },
  },
};
