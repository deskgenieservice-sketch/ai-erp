// 财务预警(顶层 key:falert);财务设置里的「预警阈值」一节也在这里
export default {
  'zh-CN': {
    falert: {
      menu: '财务预警', title: '财务预警',
      critical: '严重', warn: '警告', info: '提示', openCount: '未处理',
      digestTitle: '今日摘要', digestAi: 'AI 解读', digestTemplate: '模板摘要', digestEmpty: '今天还没有生成摘要', regenerate: '重新生成', scanNow: '立即扫描',
      scanDone: '扫描完成:新增 {{created}} 条,重开 {{reopened}} 条,自动关闭 {{closed}} 条', scanFailed: '以下规则执行失败:{{rules}}',
      status: '状态', level: '级别', rule: '规则', company: '公司', titleCol: '标题', firstAt: '首次', lastAt: '最近', actions: '操作', note: '备注',
      st_open: '待处理', st_ack: '已确认', st_closed: '已关闭', st_active: '未关闭',
      rule_voucher_failure: '凭证生成失败', rule_reconcile: '账实核对', rule_cash_gap: '资金缺口', rule_budget: '预算执行', rule_plan_overdue: '收付款逾期', rule_fx_pending: '汇率待确认', rule_tax_deadline: '税务申报截止', rule_einvoice_missing: '电子发票未完成', rule_contract_over_receipt: '合同超收',
      ack: '确认', close: '关闭', reopen: '重开', notePlaceholder: '处理备注(可选)', ackTitle: '确认预警', closeTitle: '关闭预警', jump: '查看单据',
      done: '已处理',
      // 财务设置
      setTitle: '预警阈值', voucherFailureDays: '凭证失败升为严重(天)', cashGapWeeks: '资金缺口向前看(周)', budgetWarnPct: '预算执行率预警(%)',
      planOverdueDays: '收付款逾期预警(天)', planCriticalDays: '收付款逾期升为严重(天)', taxDueDays: '税务申报提前预警(天)', s_reconcile: '上月账实核对差异预警', s_fxPending: '汇率待确认预警', s_digestAi: '每日摘要用 AI 解读',
      setHint: '预警每小时扫描一次,条件消失自动关闭;AI 只解读代码算好的清单,失败时回退为模板摘要。',
    },
  },
  'en-US': {
    falert: {
      menu: 'Finance Alerts', title: 'Finance Alerts',
      critical: 'Critical', warn: 'Warning', info: 'Info', openCount: 'Open',
      digestTitle: 'Today\'s digest', digestAi: 'AI summary', digestTemplate: 'Template summary', digestEmpty: 'No digest generated today', regenerate: 'Regenerate', scanNow: 'Scan now',
      scanDone: 'Scan done: {{created}} new, {{reopened}} reopened, {{closed}} auto-closed', scanFailed: 'These rules failed: {{rules}}',
      status: 'Status', level: 'Level', rule: 'Rule', company: 'Company', titleCol: 'Title', firstAt: 'First seen', lastAt: 'Last seen', actions: 'Actions', note: 'Note',
      st_open: 'Open', st_ack: 'Acknowledged', st_closed: 'Closed', st_active: 'Not closed',
      rule_voucher_failure: 'Voucher failure', rule_reconcile: 'Reconciliation', rule_cash_gap: 'Cash gap', rule_budget: 'Budget', rule_plan_overdue: 'Payment overdue', rule_fx_pending: 'FX rate pending', rule_tax_deadline: 'Tax filing deadline', rule_einvoice_missing: 'E-invoice incomplete', rule_contract_over_receipt: 'Contract over-received',
      ack: 'Acknowledge', close: 'Close', reopen: 'Reopen', notePlaceholder: 'Note (optional)', ackTitle: 'Acknowledge alert', closeTitle: 'Close alert', jump: 'Open document',
      done: 'Done',
      setTitle: 'Alert thresholds', voucherFailureDays: 'Voucher failure becomes critical after (days)', cashGapWeeks: 'Cash gap look-ahead (weeks)', budgetWarnPct: 'Budget execution warning (%)',
      planOverdueDays: 'Payment plan overdue warning (days)', planCriticalDays: 'Payment plan overdue critical (days)', taxDueDays: 'Tax filing early warning (days)', s_reconcile: 'Alert on last month\'s reconciliation differences', s_fxPending: 'Alert on FX rates pending confirmation', s_digestAi: 'Use AI to summarise the daily digest',
      setHint: 'Alerts are scanned hourly and close automatically once the condition clears. AI only interprets the list computed by code and falls back to a template when unavailable.',
    },
  },
};
