// 加签 / 超时提醒 / 批量改派 / Webhook 投递记录 词条(顶层 key:wfx)
const pack = {
  'zh-CN': {
    wfx: {
      addSign: '加签', addSignTitle: '加签', mode: '加签方式', before: '先征询他人意见(前加签)', after: '同意并请他人会签(后加签)',
      beforeTip: '您的待办进入「等待征询」,被加签人全部通过后回到您手上继续审批;任一人驳回则整单驳回。',
      afterTip: '您的意见记为同意,本节点须被加签人也全部通过才会流转到下一节点。',
      users: '加签人员', usersHint: '最多选择 10 人', comment: '加签说明', commentPh: '说明希望对方关注的内容(选填)', addSignOk: '已加签',
      kindBefore: '征询', kindAfter: '会签加签', waitingConsult: '等待征询',
      tabDefs: '流程定义', tabReminder: '催办设置', tabReassign: '待办改派',
      timeoutHours: '超时提醒(小时)', timeoutPh: '空 = 使用全局设置',
      remindEnabled: '启用超时催办', remindHours: '待办停留多久提醒(小时)', remindRepeat: '再次提醒间隔(小时)', remindMax: '最多提醒次数',
      remindTip: '待办超过时限后提醒处理人,首次提醒同时告知发起人;节点上单独设置的「超时提醒」优先于这里的全局小时数。系统每 10 分钟扫描一次。',
      remindNow: '立即执行一次', remindNowOk: '已执行,本次提醒 {{n}} 条待办',
      fromUser: '原处理人', toUser: '新处理人', pickFrom: '选择原处理人', pickTo: '选择新处理人', load: '查询在途待办',
      docNo: '单据编号', docType: '单据类型', step: '节点', waited: '停留(小时)', taskStatus: '状态', statusPending: '待处理', statusWaiting: '等待征询',
      reassign: '改派选中', reassignAll: '全部改派', reassignOk: '已改派 {{n}} 条待办', reassignConfirm: '确认把 {{n}} 条待办改派给 {{name}}?',
      reassignTip: '改派后待办的计时重新开始;改派记录写入审计日志。人员离职、调岗时使用。', noTasks: '该用户没有在途待办', selectFirst: '请先选择原处理人、新处理人',
      hook: {
        menu: '集成与 Webhook', title: '集成与 Webhook', tabConfig: 'Webhook 配置', tabDeliveries: '投递记录',
        url: '接收地址', events: '订阅事件', eventsPh: '输入事件名后回车,* 表示全部', enabled: '启用', add: '新增 Webhook', configTip: '事件先写入发件箱再投递,失败按指数退避重试(最多 8 次),请求头带 X-Erp-Signature 签名与 X-Erp-Delivery 投递编号(接收方可据此幂等)。',
        time: '时间', event: '事件', status: '状态', attempts: '次数', last: '最后状态码 / 错误', next: '下次重试', retry: '重试', retryOk: '已重新排队',
        purge: '清理 30 天前已成功的记录', purgeConfirm: '确认删除 30 天前已成功投递的记录?', purged: '已清理 {{n}} 条', deliverNow: '立即投递',
        st: { pending: '待投递', sent: '已送达', dead: '已放弃' }, allStatus: '全部状态',
      },
    },
  },
  'en-US': {
    wfx: {
      addSign: 'Add Approver', addSignTitle: 'Add Approver', mode: 'Mode', before: 'Consult others first (add before)', after: 'Approve and ask others to co-sign (add after)',
      beforeTip: 'Your task waits for their opinions and returns to you once all of them approve; any rejection rejects the document.',
      afterTip: 'Your approval is recorded; the step only advances once the added approvers have all approved.',
      users: 'Users', usersHint: 'Up to 10 people', comment: 'Note', commentPh: 'What should they look at (optional)', addSignOk: 'Approvers added',
      kindBefore: 'Consult', kindAfter: 'Co-sign', waitingConsult: 'Awaiting consult',
      tabDefs: 'Definitions', tabReminder: 'Reminders', tabReassign: 'Reassign Tasks',
      timeoutHours: 'Overdue reminder (hours)', timeoutPh: 'Empty = global setting',
      remindEnabled: 'Enable overdue reminders', remindHours: 'Remind after (hours)', remindRepeat: 'Repeat interval (hours)', remindMax: 'Max reminders',
      remindTip: 'Remind the approver when a task stays too long; the initiator is told on the first reminder. A step-level timeout overrides the global hours. Scanned every 10 minutes.',
      remindNow: 'Run now', remindNowOk: 'Done, {{n}} task(s) reminded',
      fromUser: 'Current approver', toUser: 'New approver', pickFrom: 'Pick current approver', pickTo: 'Pick new approver', load: 'Load open tasks',
      docNo: 'Doc No.', docType: 'Type', step: 'Step', waited: 'Waited (h)', taskStatus: 'Status', statusPending: 'Pending', statusWaiting: 'Awaiting consult',
      reassign: 'Reassign selected', reassignAll: 'Reassign all', reassignOk: '{{n}} task(s) reassigned', reassignConfirm: 'Reassign {{n}} task(s) to {{name}}?',
      reassignTip: 'The wait timer restarts after reassignment and the change is written to the audit log. Use it when someone leaves or changes role.', noTasks: 'No open tasks for this user', selectFirst: 'Pick both the current and the new approver first',
      hook: {
        menu: 'Integrations & Webhooks', title: 'Integrations & Webhooks', tabConfig: 'Webhooks', tabDeliveries: 'Deliveries',
        url: 'Endpoint URL', events: 'Events', eventsPh: 'Type an event name and press Enter; * = all', enabled: 'Enabled', add: 'Add webhook', configTip: 'Events are queued in an outbox first and retried with exponential backoff (up to 8 attempts). Requests carry X-Erp-Signature and X-Erp-Delivery (use it for idempotency).',
        time: 'Time', event: 'Event', status: 'Status', attempts: 'Attempts', last: 'Last status / error', next: 'Next retry', retry: 'Retry', retryOk: 'Re-queued',
        purge: 'Purge sent records older than 30 days', purgeConfirm: 'Delete records delivered more than 30 days ago?', purged: '{{n}} record(s) removed', deliverNow: 'Deliver now',
        st: { pending: 'Pending', sent: 'Sent', dead: 'Dead' }, allStatus: 'All statuses',
      },
    },
  },
};
export default pack;
