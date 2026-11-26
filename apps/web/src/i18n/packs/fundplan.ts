// 资金计划与预算:合同收付款计划、资金预测、预算执行、预算控制设置(顶层 key:fplan)
export default {
  'zh-CN': {
    fplan: {
      menuForecast: '资金预测', menuBudget: '预算执行',
      // 合同收付款计划面板
      planTitle: '收付款计划', currency: '合同币种', contractAmount: '合同额', received: '已收', paid: '已付', planned: '已排计划', unplanned: '未排',
      term: '节点', dueDate: '到期日', percent: '比例', amount: '金额', settled: '已结清', remaining: '剩余', status: '状态',
      st_settled: '已结清', st_partial: '部分结清', st_overdue: '逾期', st_open: '未到期',
      noLines: '还没有收付款计划', addLine: '添加节点', applyTemplate: '套用模板', pickTemplate: '选择付款条件模板', templateApplied: '已按模板填入,请核对后保存',
      planTip: '计划不走审批,改动记入修改记录;已收付按到期先后自动冲抵(含已审批、待出纳确认的收付款单)。',
      sumOver: '计划合计 {{sum}} 超过合同额 {{total}}', termRequired: '请填写节点名称并选择到期日,金额须大于 0', unplannedTip: '未排 {{n}}',
      // 资金预测
      fcTitle: '资金预测', monthly: '按月', weekly: '按周', periods: '期数', periodUnit: '{{n}} 期',
      overdueCol: '逾期 / 马上', weekFrom: '{{d}} 起', ccy: '币种',
      opening: '期初余额', pendingIn: '+ 已批待收', pendingOut: '− 已批待付', payable: '− 应付报销款', planIn: '+ 计划收款', planOut: '− 计划付款', net: '净额', closing: '期末余额',
      gap: '{{ccy}} 将于 {{at}} 出现缺口', gapNow: '逾期 / 马上',
      beyond: '预测期外:收 {{laterIn}} / 付 {{laterOut}};未排计划的合同余额:收 {{unIn}} / 付 {{unOut}}(不计入滚动余额)',
      totalIn: '折合 {{ccy}} 合计', missingRate: '{{list}} 缺少汇率,未计入折合合计',
      detailTitle: '{{ccy}} · {{col}} · {{row}}', unschedTitle: '{{ccy}} 未排计划的合同余额', unschedIn: '未排计划收款', unschedOut: '未排计划付款',
      detailDoc: '单据', detailTerm: '节点', detailDue: '到期日', detailAmount: '金额', detailDir: '方向', dirIn: '收', dirOut: '付', clickHint: '点击带下划线的金额查看明细',
      // 预算执行
      beTitle: '预算执行', fiscalYear: '财年', asOf: '截至期间', dept: '部门', account: '科目', control: '口径', ctlYear: '年度累计', ctlMonth: '当月',
      yearBudget: '全年预算', budgetToDate: '截至本期预算', actual: '已发生', committed: '在途', available: '可用', rate: '执行率',
      beTip: '已发生 = 凭证(含待审核);在途 = 审批中 + 已审批未入账;预算调整 = 新建一版部门费用预算并审批,通过后替换旧版。',
      // 预算占用面板
      bcTitle: '预算占用', bcLabel: '预算项', bcBudget: '预算', bcActual: '已发生', bcCommitted: '在途', bcCurrent: '本单', bcAvailable: '可用', bcOver: '超支 {{n}}',
      bcStop: '拦截', bcWarn: '提醒',
      // 提交提醒
      warnTitle: '预算提醒', warnHint: '已提交,但存在以下预算提醒:',
      // 财务设置
      budgetSet: '预算控制', deptAction: '部门预算超支', projectAction: '项目预算超支', docTypes: '检查单据类型',
      actStop: '拦截', actWarn: '提醒', actNone: '不控', budgetSetHint: '拦截 = 超支不能提交;提醒 = 允许提交但提示;不控 = 不检查。',
      tplSet: '付款条件模板', tplHint: '合同收付款计划可一键套用;各节点比例合计应为 100%。', tplCode: '模板编码', tplName: '模板名称',
      addTpl: '新增模板', addTerm: '添加节点', termName: '节点名', termPercent: '比例 %', termDays: '天数(自合同日期起)', tplInvalid: '付款条件模板的编码、名称、节点名不能为空',
    },
  },
  'en-US': {
    fplan: {
      menuForecast: 'Cash Forecast', menuBudget: 'Budget Execution',
      planTitle: 'Payment Schedule', currency: 'Currency', contractAmount: 'Contract amount', received: 'Received', paid: 'Paid', planned: 'Scheduled', unplanned: 'Unscheduled',
      term: 'Milestone', dueDate: 'Due date', percent: 'Percent', amount: 'Amount', settled: 'Settled', remaining: 'Remaining', status: 'Status',
      st_settled: 'Settled', st_partial: 'Partial', st_overdue: 'Overdue', st_open: 'Not due',
      noLines: 'No payment schedule yet', addLine: 'Add milestone', applyTemplate: 'Apply template', pickTemplate: 'Pick a payment-term template', templateApplied: 'Template applied; review before saving',
      planTip: 'The schedule needs no approval; changes are logged. Receipts / payments are matched to the earliest due dates automatically (including approved receipts / payments awaiting cashier confirmation).',
      sumOver: 'Schedule total {{sum}} exceeds contract amount {{total}}', termRequired: 'Enter a milestone name and due date; amount must be greater than 0', unplannedTip: 'Unscheduled {{n}}',
      fcTitle: 'Cash Forecast', monthly: 'Monthly', weekly: 'Weekly', periods: 'Periods', periodUnit: '{{n}} periods',
      overdueCol: 'Overdue / Now', weekFrom: 'From {{d}}', ccy: 'Currency',
      opening: 'Opening balance', pendingIn: '+ Approved receipts pending', pendingOut: '− Approved payments pending', payable: '− Claims payable', planIn: '+ Scheduled receipts', planOut: '− Scheduled payments', net: 'Net', closing: 'Closing balance',
      gap: '{{ccy}} turns negative in {{at}}', gapNow: 'Overdue / Now',
      beyond: 'Beyond forecast: in {{laterIn}} / out {{laterOut}}; contract balance not scheduled: in {{unIn}} / out {{unOut}} (excluded from running balance)',
      totalIn: 'Total in {{ccy}}', missingRate: '{{list}} lack exchange rates and are excluded from the total',
      detailTitle: '{{ccy}} · {{col}} · {{row}}', unschedTitle: '{{ccy}} contract balance not scheduled', unschedIn: 'Unscheduled receipts', unschedOut: 'Unscheduled payments',
      detailDoc: 'Document', detailTerm: 'Milestone', detailDue: 'Due date', detailAmount: 'Amount', detailDir: 'Direction', dirIn: 'In', dirOut: 'Out', clickHint: 'Click an underlined amount for details',
      beTitle: 'Budget Execution', fiscalYear: 'Fiscal year', asOf: 'As of period', dept: 'Department', account: 'Account', control: 'Basis', ctlYear: 'Year to date', ctlMonth: 'Monthly',
      yearBudget: 'Annual budget', budgetToDate: 'Budget to date', actual: 'Incurred', committed: 'Committed', available: 'Available', rate: 'Used',
      beTip: 'Incurred = vouchers (including unreviewed); Committed = in approval + approved but not yet posted; to adjust a budget, create a new department expense budget and approve it - it replaces the old version.',
      bcTitle: 'Budget Usage', bcLabel: 'Budget item', bcBudget: 'Budget', bcActual: 'Incurred', bcCommitted: 'Committed', bcCurrent: 'This doc', bcAvailable: 'Available', bcOver: 'Over by {{n}}',
      bcStop: 'Blocking', bcWarn: 'Warning',
      warnTitle: 'Budget warning', warnHint: 'Submitted, but with the following budget warnings:',
      budgetSet: 'Budget control', deptAction: 'Department budget overrun', projectAction: 'Project budget overrun', docTypes: 'Document types checked',
      actStop: 'Block', actWarn: 'Warn', actNone: 'Off', budgetSetHint: 'Block = cannot submit when over budget; Warn = submit allowed with a warning; Off = no check.',
      tplSet: 'Payment-term templates', tplHint: 'Applied to contract payment schedules in one click; milestone percentages should total 100%.', tplCode: 'Template code', tplName: 'Template name',
      addTpl: 'Add template', addTerm: 'Add milestone', termName: 'Milestone', termPercent: 'Percent %', termDays: 'Days (from contract date)', tplInvalid: 'Template code, name and milestone names are required',
    },
  },
};
