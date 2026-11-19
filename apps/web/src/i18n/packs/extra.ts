// 审批流程配置、库存查询、单据打印、主数据导入导出词条
const pack = {
  'zh-CN': {
    wfcfg: {
      title: '审批流程配置', configured: '已配置', notConfigured: '未配置', enabled: '启用', disabled: '停用',
      snapshotTip: '修改只影响之后提交的单据,审批中的单据按提交时的流程快照继续',
      nameZh: '流程名称(中文)', nameEn: '流程名称(英文)', steps: '审批节点', addStep: '新增节点', newStep: '新节点',
      stepNameZh: '节点名称(中文)', stepNameEn: '节点名称(英文)', assigneeType: '审批人类型',
      deptLeader: '部门负责人', role: '角色', user: '指定人员', pickRole: '请选择角色', pickUser: '请选择人员',
      modeAny: '或签(任一人)', modeAll: '会签(全部)', condition: '条件(满足时才经过此节点)',
      preview: '{{field}} {{op}} {{value}} 时才经过此节点',
      nameRequired: '请填写流程中英文名称', needStep: '请至少添加一个审批节点', stepInvalid: '第 {{row}} 个节点信息不完整',
    },
    stock: {
      title: '库存查询', keywordHint: '物料编码 / 名称', itemCode: '物料编码', itemName: '物料名称', spec: '规格', uom: '单位',
      warehouse: '仓库', qty: '结存数量', lastMove: '最近变动', avgCost: '结存单价', amount: '结存金额', unitCost: '单价', moveAmount: '金额', moves: '流水', moveDate: '日期', docType: '单据类型',
      inQty: '入库数量', outQty: '出库数量',
    },
    print: {
      print: '打印', amountCn: '金额大写:', approvals: '审批记录', step: '环节', approver: '审批人', result: '结果',
      maker: '制单人', reviewer: '审核', sigApprove: '批准', date: '日期',
      st: { approved: '同意', rejected: '驳回', pending: '待处理', cancelled: '已取消', transferred: '已转办' },
    },
    ask: {
      hint: '用一句话描述想看的数据,系统会理解成统计条件(数据集、指标、分组、筛选)并显示出来,请核对口径。只统计你有权查看的数据,默认只统计已审批单据。',
      placeholder: '例:今年每个月各项目的对下结算金额', ask: '查询', thinking: '正在理解问题并查询,本地模型约需 20 秒……',
      dataset: '数据', groupBy: '按', allStatus: '包含全部状态(草稿 / 审批中等)', noData: '没有符合条件的数据', showSpec: '查看查询描述(JSON)',
      chart: { table: '表格', bar: '柱状图', line: '折线图', pie: '饼图' },
    },
    invoice: {
      title: '识别发票', scan: '识别发票', hint: '上传发票照片 / 截图(JPG、PNG)或电子发票 PDF,识别后核对再追加到明细。识别结果不自动保存。',
      drop: '点击或拖入发票文件', recognizing: '正在识别……', duplicate: '该发票已在报销单 {{docNo}} 中报销,不能重复报销', no: '发票号码', date: '开票日期',
      seller: '销售方', amount: '金额(不含税)', tax: '税额', total: '价税合计', items: '项目', pickSubject: '未识别,追加后请选择', noAmount: '没有识别出金额,请手工录入',
    },
    gantt: {
      task: '任务', plan: '计划', actual: '实际完成', done: '完成', shouldBe: '按计划应完成', today: '今天', noPlan: '该项目还没有审批通过的进度计划',
      plannedToDate: '截至今天计划', legend: '灰条为计划工期,绿色为实际完成比例(落后计划 10 个百分点以上显示红色),红色竖线为今天。悬停任务条查看计划与实际日期。',
    },
    ptpl: {
      customized: '已定制', reset: '恢复默认', resetConfirm: '恢复为系统默认版式?', resetDone: '已恢复默认',
      hint: '按单据类型调整打印版式,对所有人生效。表头字段与明细列可隐藏(如对外打印时隐藏成本);字段权限隐藏的内容始终不打印。',
      title: '打印标题(留空用单据名称)', orientation: '纸张方向', portrait: 'A4 纵向', landscape: 'A4 横向',
      showApprovals: '打印审批记录', showAmountInWords: '打印金额大写', hiddenFields: '不打印的表头字段', hiddenColumns: '不打印的明细列',
      signatures: '签字栏', signaturesHint: '输入后回车添加,最多 8 个;留空使用默认(制单人 / 审核 / 批准 / 日期)',
      headerNote: '页眉说明(标题下方)', footerNote: '页脚说明(如「本单一式两联」)',
    },
    mdx: {
      export: '导出', template: '下载模板', import: '导入', templateSuffix: '导入模板', importResult: '导入结果',
      created: '新增', updated: '更新', failed: '失败', row: '行号', reason: '失败原因',
    },
  },
  'en-US': {
    wfcfg: {
      title: 'Approval Workflow', configured: 'Configured', notConfigured: 'Not set', enabled: 'Enabled', disabled: 'Disabled',
      snapshotTip: 'Changes only affect documents submitted afterwards; documents under approval continue with the workflow snapshot taken at submission',
      nameZh: 'Workflow name (ZH)', nameEn: 'Workflow name (EN)', steps: 'Approval steps', addStep: 'Add step', newStep: 'New step',
      stepNameZh: 'Step name (ZH)', stepNameEn: 'Step name (EN)', assigneeType: 'Approver type',
      deptLeader: 'Department head', role: 'Role', user: 'Specific user', pickRole: 'Select a role', pickUser: 'Select a user',
      modeAny: 'Any one approves', modeAll: 'All must approve', condition: 'Condition (step applies only when met)',
      preview: 'This step applies only when {{field}} {{op}} {{value}}',
      nameRequired: 'Please enter the workflow name in both languages', needStep: 'Add at least one approval step', stepInvalid: 'Step {{row}} is incomplete',
    },
    stock: {
      title: 'Stock Inquiry', keywordHint: 'Item code / name', itemCode: 'Item Code', itemName: 'Item Name', spec: 'Specification', uom: 'UoM',
      warehouse: 'Warehouse', qty: 'On-hand Qty', lastMove: 'Last Movement', avgCost: 'Average Cost', amount: 'Stock Value', unitCost: 'Unit Cost', moveAmount: 'Amount', moves: 'Movements', moveDate: 'Date', docType: 'Document Type',
      inQty: 'Qty In', outQty: 'Qty Out',
    },
    print: {
      print: 'Print', amountCn: 'Amount in words (CN): ', approvals: 'Approval Records', step: 'Step', approver: 'Approver', result: 'Result',
      maker: 'Prepared by', reviewer: 'Reviewed by', sigApprove: 'Approved by', date: 'Date',
      st: { approved: 'Approved', rejected: 'Rejected', pending: 'Pending', cancelled: 'Cancelled', transferred: 'Transferred' },
    },
    ask: {
      hint: 'Describe the figures you want in one sentence. The system shows how it understood the question (dataset, measures, grouping, filters) so you can check it. Only data you can see is counted; by default only approved documents.',
      placeholder: 'e.g. monthly subcontract settlements by project this year', ask: 'Ask', thinking: 'Understanding the question and querying; the local model takes about 20 s…',
      dataset: 'Data', groupBy: 'By', allStatus: 'Include all statuses (draft, in approval…)', noData: 'No matching data', showSpec: 'Show query spec (JSON)',
      chart: { table: 'Table', bar: 'Bar', line: 'Line', pie: 'Pie' },
    },
    invoice: {
      title: 'Recognize Invoice', scan: 'Scan invoice', hint: 'Upload an invoice photo / screenshot (JPG, PNG) or an e-invoice PDF, check the result, then append it to the lines. Nothing is saved automatically.',
      drop: 'Click or drop the invoice file', recognizing: 'Recognizing…', duplicate: 'This invoice was already claimed in {{docNo}}', no: 'Invoice No.', date: 'Invoice date',
      seller: 'Seller', amount: 'Amount (excl. tax)', tax: 'Tax', total: 'Total', items: 'Items', pickSubject: 'Not recognized; choose after appending', noAmount: 'No amount recognized; enter it manually',
    },
    gantt: {
      task: 'Task', plan: 'Plan', actual: 'Actual', done: 'Done', shouldBe: 'should be', today: 'Today', noPlan: 'This project has no approved schedule plan yet',
      plannedToDate: 'Planned to date', legend: 'Grey bars are planned durations; green is actual progress (red when more than 10 points behind plan); the red line is today. Hover a bar for dates.',
    },
    ptpl: {
      customized: 'Customized', reset: 'Reset to default', resetConfirm: 'Reset to the default layout?', resetDone: 'Reset to default',
      hint: 'Adjust the print layout per document type for everyone. Header fields and line columns can be hidden (e.g. hide costs on external copies); content hidden by field permissions is never printed.',
      title: 'Print title (blank = document name)', orientation: 'Paper orientation', portrait: 'A4 portrait', landscape: 'A4 landscape',
      showApprovals: 'Print approval records', showAmountInWords: 'Print amount in words', hiddenFields: 'Header fields not printed', hiddenColumns: 'Line columns not printed',
      signatures: 'Signature boxes', signaturesHint: 'Press Enter to add, up to 8; leave empty for the default (Prepared / Reviewed / Approved / Date)',
      headerNote: 'Header note (under the title)', footerNote: 'Footer note (e.g. "two copies")',
    },
    mdx: {
      export: 'Export', template: 'Download Template', import: 'Import', templateSuffix: 'import-template', importResult: 'Import Result',
      created: 'Created', updated: 'Updated', failed: 'Failed', row: 'Row', reason: 'Reason',
    },
  },
};
export default pack;
