// 物资追溯(需用计划全貌、批次来源 / 去向)与经营计划执行
export default {
  'zh-CN': {
    mat: {
      overview: '物资全貌', item: '物料', part: '施工部位', planned: '计划量', received: '已入库(本计划)', issued: '已领用(项目累计)', returned: '已退料(项目累计)', left: '结余(计划 − 项目净领用)', usage: '领用进度',
      chain: '相关单据', batchSource: '批次来源', batchDest: '批次去向',
      batchTip: '一次领料可来自多个入库批次(批次 = 入库单号 # 行)。默认按先进先出自动分配;保存草稿后可「指定批次」。出库成本仍按移动加权平均,批次只用于追溯数量。',
      issueQty: '领用数量', batches: '来源批次', fifo: '(先进先出预分配,审批通过时确定)', manual: '(已手工指定)', pick: '指定批次', resetFifo: '恢复先进先出',
      pickSum: '已指定 {{sum}} / 需领 {{qty}}(合计须相等)', batch: '批次', receiptDate: '入库日期', remaining: '剩余', take: '本次领用', back: '退回',
      inQty: '入库', usedQty: '已领', consumers: '领用单据',
    },
    bp: {
      current: '当前经营计划', noPlan: '该项目还没有审批通过的经营计划,只显示实际数', month: '月份',
      output: '产值', revenue: '营业额', receipt: '收款', payment: '付款', cumPlan: '累计计划', cumActual: '累计实际',
      tip: '每格上行为实际、下行为计划与完成率(偏差超过 10% 标红);实际:产值 = 业主计量;营业额 = 工程按业主签认金额(未签认按计量)、贸易按销项开票;收款 / 付款 = 收付款单按出纳到账 / 付款日期(按来源合同、计量、结算、采购订单归属项目);均为本位币。',
    },
  },
  'en-US': {
    mat: {
      overview: 'Material overview', item: 'Item', part: 'Location', planned: 'Planned', received: 'Received (this plan)', issued: 'Issued', returned: 'Returned', left: 'Balance', usage: 'Usage',
      chain: 'Related documents', batchSource: 'Batch sources', batchDest: 'Batch usage',
      batchTip: 'An issue can draw from several receipt batches (batch = receipt no. # line). FIFO by default; after saving the draft you can pick batches. Cost remains moving weighted average; batches trace quantities only.',
      issueQty: 'Issue qty', batches: 'Batches', fifo: '(FIFO preview, fixed on approval)', manual: '(picked manually)', pick: 'Pick batches', resetFifo: 'Back to FIFO',
      pickSum: 'Picked {{sum}} / required {{qty}} (must match)', batch: 'Batch', receiptDate: 'Received', remaining: 'Remaining', take: 'Take', back: 'returned',
      inQty: 'In', usedQty: 'Used', consumers: 'Used by',
    },
    bp: {
      current: 'Current plan', noPlan: 'No approved business plan yet — actuals only', month: 'Month',
      output: 'Output', revenue: 'Revenue', receipt: 'Receipts', payment: 'Payments', cumPlan: 'Cumulative plan', cumActual: 'Cumulative actual',
      tip: 'Top: actual; bottom: plan and achievement (over 10% off in red). Actual output = owner measurements, revenue = sales invoices, receipts / payments = fund bills linked to the project; base currency, approved only.',
    },
  },
};
