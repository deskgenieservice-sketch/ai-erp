// 往来核销与账龄词条(arap)
const pack = {
  'zh-CN': {
    arap: {
      tabAging: '账龄分析', tabSettle: '往来核销', party: '往来单位 / 员工', balance: '余额', unapplied: '未核销反向余额', oldest: '最早未清日期',
      seg: '{{from}}-{{to}} 天', segOver: '{{d}} 天以上', asOf: '截至日期', buckets: '账龄分段(天)', bucketInvalid: '分段须为递增的正整数,如 30,60,90,180,365',
      export: '导出 Excel', total: '合计',
      agingNote: '账龄按入账日期计算。已核销的先扣除,剩余的收款 / 付款按先进先出冲抵最早的未清款项;冲不完的列在「未核销反向余额」(如多收、预收性质的款项)。只统计已审核凭证。点名称进入核销。',
      pickPartner: '选择往来单位', pickEmployee: '选择员工', autoOne: '自动核销(本单位)', autoAll: '自动核销(全部)',
      autoAllConfirm: '对科目 {{code}} 下全部往来对象按「同合同优先、先进先出」自动核销?', autoDone: '生成 {{n}} 组核销,金额 {{amount}}',
      settleSelected: '核销所选', settled: '已核销', settleHint: '勾选左右两边的分录,可修改本次核销金额(部分核销),两边合计相等即可核销。自动核销:先在同一合同内、再在整个单位内按日期先进先出。',
      selectedSum: '已选 增加方 {{inc}} / 减少方 {{dec}}', incSide: '增加方(如应收的开票、应付的结算)', decSide: '减少方(如收款、付款、红字)',
      date: '日期', amount: '金额', open: '未核销', apply: '本次核销', history: '核销记录', lines: '核销分录', settledAt: '核销时间',
      auto: '自动', manual: '手工', unsettle: '取消核销', unsettleConfirm: '取消这组核销?',
    },
  },
  'en-US': {
    arap: {
      tabAging: 'Aging', tabSettle: 'Settlement', party: 'Partner / employee', balance: 'Balance', unapplied: 'Unapplied credits', oldest: 'Oldest open item',
      seg: '{{from}}-{{to}} days', segOver: 'Over {{d}} days', asOf: 'As of', buckets: 'Aging buckets (days)', bucketInvalid: 'Buckets must be increasing positive integers, e.g. 30,60,90,180,365',
      export: 'Export Excel', total: 'Total',
      agingNote: 'Age is counted from the posting date. Settled amounts are deducted first; remaining receipts / payments are applied first-in-first-out to the oldest open items, and any excess appears under "Unapplied credits". Approved vouchers only. Click a name to settle.',
      pickPartner: 'Select a partner', pickEmployee: 'Select an employee', autoOne: 'Auto settle (this party)', autoAll: 'Auto settle (all)',
      autoAllConfirm: 'Auto settle every party on account {{code}} (same contract first, then FIFO)?', autoDone: '{{n}} settlements, {{amount}} in total',
      settleSelected: 'Settle selected', settled: 'Settled', settleHint: 'Tick entries on both sides and adjust the amounts for partial settlement; both totals must match. Auto settlement matches within the same contract first, then first-in-first-out across the party.',
      selectedSum: 'Selected: increase {{inc}} / decrease {{dec}}', incSide: 'Increases (invoices, bills)', decSide: 'Decreases (receipts, payments, reversals)',
      date: 'Date', amount: 'Amount', open: 'Open', apply: 'Apply', history: 'Settlement history', lines: 'Entries', settledAt: 'Settled at',
      auto: 'Auto', manual: 'Manual', unsettle: 'Undo', unsettleConfirm: 'Undo this settlement?',
    },
  },
};
export default pack;
