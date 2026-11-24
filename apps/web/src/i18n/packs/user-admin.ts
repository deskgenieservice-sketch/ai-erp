// 用户管理:账号编码 / VIP 号段 / 启用停用(管理员密码确认)/ 限时启用(顶层 key:usr)
const pack = {
  'zh-CN': {
    usr: {
      account: '账号', name: '姓名', accountMode: '账号', autoCode: '系统生成 7 位编码', vipCode: 'VIP 号段',
      autoHint: '保存后自动生成,与临时密码一起显示', vipPick: '选择空闲的 VIP 号', vipHint: 'VIP 号段 {{min}}–{{max}},剩余 {{n}} 个空号',
      enableTitle: '启用账号', disableTitle: '停用账号', expiryTitle: '设置有效期',
      term: '有效期', forever: '长期有效', until: '限时至',
      untilHint: '到期当天结束后自动封存:不能登录、不再接收待办;单据、审批记录等数据全部保留,可随时重新启用',
      disableWarn: '停用后立即退出登录、不能再登录;单据、审批记录等数据全部保留,可随时重新启用',
      adminPwd: '管理员密码', adminPwdHint: '请输入您(当前登录的管理员)的登录密码确认此操作', pickDate: '请选择到期日期',
      expired: '到期封存', untilShort: '至 {{d}}', setExpiry: '设置有效期', enabledOk: '已启用', disabledOk: '已停用', expirySaved: '有效期已更新',
      createdAccount: '账号:{{u}}',
    },
  },
  'en-US': {
    usr: {
      account: 'Account', name: 'Name', accountMode: 'Account', autoCode: 'Generate a 7-digit code', vipCode: 'VIP range',
      autoHint: 'Generated on save and shown together with the temporary password', vipPick: 'Pick a free VIP code', vipHint: 'VIP range {{min}}–{{max}}, {{n}} free',
      enableTitle: 'Enable account', disableTitle: 'Disable account', expiryTitle: 'Set validity',
      term: 'Validity', forever: 'No expiry', until: 'Valid until',
      untilHint: 'Sealed automatically after that day: cannot sign in or receive tasks; documents and approval records are kept and the account can be re-enabled any time',
      disableWarn: 'The user is signed out immediately and cannot sign in; documents and approval records are kept and the account can be re-enabled any time',
      adminPwd: 'Administrator password', adminPwdHint: 'Enter your own (current administrator) password to confirm', pickDate: 'Pick an expiry date',
      expired: 'Expired (sealed)', untilShort: 'until {{d}}', setExpiry: 'Set validity', enabledOk: 'Enabled', disabledOk: 'Disabled', expirySaved: 'Validity updated',
      createdAccount: 'Account: {{u}}',
    },
  },
};
export default pack;
