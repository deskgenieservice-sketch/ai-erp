// 进度甘特图(类 MS Project)
export default {
  'zh-CN': {
    gt: {
      pickProject: '选择项目', pickVersion: '选择计划版本', noPlan: '该项目还没有进度计划,可点「新建版本」或导入 MS Project', unsaved: '未保存', active: '当前执行',
      newVersion: '新建版本', copyVersion: '复制当前计划为新版本', blankVersion: '空白计划', importMsp: '导入 MS Project',
      importTip: '在 MS Project 里「文件 → 另存为 → XML 格式」后导入;导入后生成新的计划草稿,可继续编辑',
      edit: '编辑计划', toSubmit: '提交审批', report: '填报进度', toReport: '生成进度填报单', export: '导出',
      pdfA3: 'PDF(A3 横版)', pdfA4: 'PDF(A4 横版)', msp: 'MS Project(.xml)', day: '日', week: '周', month: '月',
      discard: '有未保存的修改,确定放弃?', empty: '计划里没有任务', newTask: '新任务',
      addTask: '新增任务', addChild: '新增子任务', indent: '降级', outdent: '升级', autoWeight: '按工期分配权重', weighted: '已按工期分配末级任务权重',
      weightSum: '末级任务权重合计 {{n}}(须为 100)', badPred: '前置任务 {{wbs}} 不存在',
      editTip: '直接在下方甘特图里编辑:双击单元格改名称、开始、工期、权重、前置任务(如 1.2、1.3SS+2);拖动横道改日期、拖右端改工期,从任务条端点拖到另一任务连依赖线;右键可新增 / 删除 / 升级 / 降级任务。汇总任务的日期与权重由下级自动汇总。改完点「保存」,再「提交审批」。', revert: '撤销修改',
      task: '任务名称', wbs: 'WBS', duration: '工期', start: '开始', finish: '完成', preds: '前置', done: '完成%', weight: '权重', milestone: '里程碑',
      reportDate: '填报日期(数据截止日)', reportTip: '只填有变化的末级任务;完成 % 只能往大填。提交后生成「进度填报」单走审批,批准后计划的完成 % 与实际开始 / 完成日期按填报日期更新。',
      shouldBe: '应完成', prev: '上次', now: '本次累计', prCreated: '已生成进度填报单,请核对后提交审批',
      planTitle: '进度计划', status: '状态', span: '计划工期', asOf: '截至 {{date}}', plannedPct: '计划完成', actualPct: '实际完成',
      lgPlan: '计划', lgDone: '已完成', lgBehind: '落后计划', page: '第 {{n}} / {{total}} 页', printedAt: '打印于 {{date}}',
    },
  },
  'en-US': {
    gt: {
      pickProject: 'Select project', pickVersion: 'Select plan version', noPlan: 'No schedule yet — create a version or import from MS Project', unsaved: 'Unsaved', active: 'Current',
      newVersion: 'New version', copyVersion: 'Copy current plan as new version', blankVersion: 'Blank plan', importMsp: 'Import MS Project',
      importTip: 'In MS Project use File → Save As → XML, then import; a new draft plan is created for editing',
      edit: 'Edit plan', toSubmit: 'Submit for approval', report: 'Report progress', toReport: 'Create progress report', export: 'Export',
      pdfA3: 'PDF (A3 landscape)', pdfA4: 'PDF (A4 landscape)', msp: 'MS Project (.xml)', day: 'Day', week: 'Week', month: 'Month',
      discard: 'Discard unsaved changes?', empty: 'The plan has no tasks', newTask: 'New task',
      addTask: 'Add task', addChild: 'Add subtask', indent: 'Indent', outdent: 'Outdent', autoWeight: 'Weight by duration', weighted: 'Leaf task weights set by duration',
      weightSum: 'Leaf weights total {{n}} (must be 100)', badPred: 'Predecessor {{wbs}} not found',
      editTip: 'Edit directly in the chart: double-click a cell to change name, start, duration, weight or predecessors (e.g. 1.2, 1.3SS+2); drag bars to move, drag the right end to change duration, drag between bar ends to link; right-click to add / delete / indent / outdent. Summary dates and weights roll up automatically. Save, then submit for approval.', revert: 'Revert changes',
      task: 'Task', wbs: 'WBS', duration: 'Days', start: 'Start', finish: 'Finish', preds: 'Pred.', done: 'Done', weight: 'Weight', milestone: 'Milestone',
      reportDate: 'Report date (data date)', reportTip: 'Fill only changed leaf tasks; progress can only increase. A progress report is created for approval; once approved, progress and actual dates are updated as of the report date.',
      shouldBe: 'Planned', prev: 'Last', now: 'Now', prCreated: 'Progress report created — review and submit it',
      planTitle: 'Schedule', status: 'Status', span: 'Planned span', asOf: 'As of {{date}}', plannedPct: 'planned', actualPct: 'actual',
      lgPlan: 'Plan', lgDone: 'Done', lgBehind: 'Behind', page: 'Page {{n}} / {{total}}', printedAt: 'Printed {{date}}',
    },
  },
};
