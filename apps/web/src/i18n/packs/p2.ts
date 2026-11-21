// 第 2 期通用能力词条:办理/备案节点、意见栏、流程图、暂存稿、修改记录、提醒规则、个人签名(顶层 key:p2)
const pack = {
  'zh-CN': {
    p2: {
      tabForm: '表单', tabFlow: '流程图', tabAttach: '附件', tabChanges: '修改记录',
      // 意见栏 / 流程图
      opinionTitle: '审批意见', delegateFor: '代 {{name}}', initiator: '发起人',
      act: { approved: '同意', rejected: '驳回', handled: '办理', filed: '备案', returned: '退回重办', transferred: '转办', consult: '征询', delegated: '代理' },
      kind: { approve: '审批', handle: '经办', file: '备案' },
      assigneeType: { deptLeader: '部门负责人', role: '角色', user: '指定人员', position: '岗位', superior: '直属上级', initiator: '发起人' },
      legendDone: '已完成', legendCurrent: '当前', legendFuture: '未到达', flowEmpty: '该单据尚未走流程',
      milestones: '办理里程碑', noMilestone: '暂无里程碑', approvalRecord: '审批记录', handling: '办理中:{{name}}',
      ms: {
        submitted: '提交', approved: '批复', rejected: '驳回', withdrawn: '撤回', completed: '完结', returned: '退回重办', handled: '办理确认',
        replied: '行政批复', sealed: '用印', filed: '备案', signed: '签订', paid: '付款', confirmed: '签认', received: '签收', voided: '作废',
      },
      // 办理 / 备案面板
      handleTitle: '待您办理:{{name}}', fileTitle: '待您备案:{{name}}', btnHandle: '提交办理', btnFile: '确认备案', sendBack: '退回重办',
      sendBackNeedComment: '退回重办须填写意见', handleComment: '办理意见', handleCommentPh: '办理意见(选填;退回重办时必填)',
      handleOk: '已提交', sendBackOk: '已退回重办', noStageFile: '暂未上传',
      // 附件
      otherAttach: '其他附件', needSaveFirst: '保存或暂存后可上传附件', uploadTo: '上传', noFiles: '暂无文件',
      // 修改记录
      chgEmpty: '暂无修改记录', chgField: '字段', chgFrom: '原值', chgTo: '新值', chgBlank: '(空)', aiFill: 'AI 填写',
      chgAct: { create: '创建', update: '修改', submit: '提交', withdraw: '撤回', approve: '审批通过', reject: '驳回', delete: '删除' },
      // 暂存稿 / 未完成填报
      draftBtn: '暂存', draftSaved: '已暂存', draftMissing: '已暂存,还缺 {{n}} 项必填:{{fields}}',
      askDraftTitle: '必填项未填完', askDraftContent: '必填项未填完,是否先暂存?', askDraftOk: '暂存',
      draftNotFound: '暂存稿不存在或已被转为正式单据', draftLoadFail: '暂存稿读取失败',
      tabDrafts: '未完成填报', blockDrafts: '暂存稿', blockUnsubmitted: '已保存未提交', draftDelConfirm: '确定删除该暂存稿吗?',
      docType: '单据类型', title: '标题', missing: '缺少的必填项', updatedAt: '更新时间', docNo: '编号', status: '状态',
      keepFilling: '继续填写', open: '打开', moreN: '等 {{n}} 项', noTitle: '(无标题)',
      // 流程配置 / 提醒规则
      nodeKind: '节点类型', stage: '办理阶段', stageNone: '(不指定)', btnZh: '按钮文字(中)', btnEn: '按钮文字(英)', btnPh: '空 = 默认文字',
      tabRules: '提醒规则', ruleName: '规则', ruleEnabled: '启用', ruleDays: '触发天数', ruleRepeat: '重复间隔(天)', ruleMax: '最多次数',
      ruleTip: '触发天数:未完成类为「停留多少天后提醒」,到期类为「到期前多少天开始提醒」。重复间隔与最多次数控制再次提醒的频率。',
      ruleRun: '立即执行', ruleRunOk: '已执行,各规则发送条数:{{detail}}', ruleRunNone: '没有需要提醒的内容', ruleRunRow: '立即扫描',
      // 个人签名
      mySignature: '我的签名', sigTip: '上传一张签名图片(PNG / JPG),打印单据的审批意见处会显示它。', sigUpload: '上传签名', sigReplace: '更换签名',
      sigCurrent: '当前签名', sigNone: '尚未上传签名', sigFormat: '仅支持 PNG / JPG 图片', sigSize: '图片不能超过 2 MB', sigOk: '签名已更新',
      // 打印
      printOpinions: '审批意见', printHandle: '办理记录', printNode: '节点', printPerson: '处理人', printSign: '签名', printEvent: '事件', printDetail: '内容',
    },
  },
  'en-US': {
    p2: {
      tabForm: 'Form', tabFlow: 'Flow chart', tabAttach: 'Attachments', tabChanges: 'Change log',
      opinionTitle: 'Approval opinions', delegateFor: 'on behalf of {{name}}', initiator: 'Initiator',
      act: { approved: 'Approved', rejected: 'Rejected', handled: 'Handled', filed: 'Filed', returned: 'Sent back', transferred: 'Transferred', consult: 'Consulted', delegated: 'Delegate' },
      kind: { approve: 'Approve', handle: 'Handle', file: 'File' },
      assigneeType: { deptLeader: 'Dept. head', role: 'Role', user: 'Specified user', position: 'Position', superior: 'Direct superior', initiator: 'Initiator' },
      legendDone: 'Done', legendCurrent: 'Current', legendFuture: 'Upcoming', flowEmpty: 'This document has not entered a workflow',
      milestones: 'Milestones', noMilestone: 'No milestones yet', approvalRecord: 'Approval record', handling: 'In handling: {{name}}',
      ms: {
        submitted: 'Submitted', approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn', completed: 'Completed', returned: 'Sent back', handled: 'Handled',
        replied: 'Admin reply', sealed: 'Sealed', filed: 'Filed', signed: 'Signed', paid: 'Paid', confirmed: 'Confirmed', received: 'Received', voided: 'Voided',
      },
      handleTitle: 'Your action: {{name}}', fileTitle: 'Your filing: {{name}}', btnHandle: 'Submit', btnFile: 'Confirm filing', sendBack: 'Send back',
      sendBackNeedComment: 'A comment is required when sending back', handleComment: 'Comment', handleCommentPh: 'Comment (optional; required when sending back)',
      handleOk: 'Submitted', sendBackOk: 'Sent back', noStageFile: 'Nothing uploaded',
      otherAttach: 'Other attachments', needSaveFirst: 'Save or keep as draft first to upload attachments', uploadTo: 'Upload', noFiles: 'No files',
      chgEmpty: 'No changes recorded', chgField: 'Field', chgFrom: 'From', chgTo: 'To', chgBlank: '(empty)', aiFill: 'Filled by AI',
      chgAct: { create: 'Created', update: 'Updated', submit: 'Submitted', withdraw: 'Withdrawn', approve: 'Approved', reject: 'Rejected', delete: 'Deleted' },
      draftBtn: 'Keep draft', draftSaved: 'Draft kept', draftMissing: 'Draft kept, {{n}} required field(s) missing: {{fields}}',
      askDraftTitle: 'Required fields missing', askDraftContent: 'Required fields are incomplete. Keep as a draft first?', askDraftOk: 'Keep draft',
      draftNotFound: 'Draft not found or already converted', draftLoadFail: 'Failed to load the draft',
      tabDrafts: 'Unfinished', blockDrafts: 'Drafts', blockUnsubmitted: 'Saved, not submitted', draftDelConfirm: 'Delete this draft?',
      docType: 'Document type', title: 'Title', missing: 'Missing required fields', updatedAt: 'Updated', docNo: 'No.', status: 'Status',
      keepFilling: 'Continue', open: 'Open', moreN: '+{{n}} more', noTitle: '(untitled)',
      nodeKind: 'Node type', stage: 'Handling stage', stageNone: '(none)', btnZh: 'Button text (ZH)', btnEn: 'Button text (EN)', btnPh: 'Empty = default',
      tabRules: 'Reminder rules', ruleName: 'Rule', ruleEnabled: 'Enabled', ruleDays: 'Trigger days', ruleRepeat: 'Repeat every (days)', ruleMax: 'Max times',
      ruleTip: 'Trigger days: for unfinished items, remind after this many days; for due-date items, start reminding this many days before due. Repeat interval and max times control follow-up reminders.',
      ruleRun: 'Run now', ruleRunOk: 'Done. Sent per rule: {{detail}}', ruleRunNone: 'Nothing to remind', ruleRunRow: 'Scan now',
      mySignature: 'My signature', sigTip: 'Upload a signature image (PNG / JPG); it is shown in the approval opinions when printing.', sigUpload: 'Upload signature', sigReplace: 'Replace signature',
      sigCurrent: 'Current signature', sigNone: 'No signature uploaded', sigFormat: 'Only PNG / JPG images are supported', sigSize: 'Image must be under 2 MB', sigOk: 'Signature updated',
      printOpinions: 'Approval opinions', printHandle: 'Handling record', printNode: 'Step', printPerson: 'Handler', printSign: 'Signature', printEvent: 'Event', printDetail: 'Details',
    },
  },
};

export default pack;
