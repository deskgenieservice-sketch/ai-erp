// 权限申请(工作台上锁功能的申请弹窗)
export default {
  'zh-CN': {
    access: {
      title: '申请开通:{{name}}', submit: '提交申请', position: '临时兼任岗位', period: '使用期限', reason: '申请理由',
      tip: '审批顺序:部门负责人 → 安全管理员。通过后在期限内兼任所选岗位,获得该岗位的功能权限,到期自动收回。',
      noPosition: '暂无可开通该功能的岗位,请联系系统管理员。',
      tooLong: '期限最长 {{days}} 天', submitted: '已提交,审批通过后生效', lockedTag: '未开通',
    },
  },
  'en-US': {
    access: {
      title: 'Request access: {{name}}', submit: 'Submit request', position: 'Position to hold', period: 'Period', reason: 'Reason',
      tip: 'Approval: department head → security administrator. Once approved you hold the selected position for the period and get its permissions; access ends automatically.',
      noPosition: 'No position grants this feature. Please contact the system administrator.',
      tooLong: 'At most {{days}} days', submitted: 'Submitted. Access starts after approval.', lockedTag: 'Locked',
    },
  },
};
