// 消息页扩展:删除 / 解散 / 退出、音视频通话、发邮件
export default {
  'zh-CN': {
    imx: {
      inputShort: '输入消息', saveAs: '另存为', copy: '复制', copied: '已复制',
      more: '更多', callPrev: '[通话]', mailPrev: '[邮件]', recall: '撤回', delConv: '删除会话', delConvTip: '删除后本人不再看到此前的聊天记录', delMsg: '删除', delMsgTip: '仅对自己删除这条消息?', delAll: '删除(所有人)', delAllTip: '将对所有成员删除这条消息,确定吗?',
      msgDeleted: '该消息已被群主删除', dissolve: '解散群聊', dissolveTip: '解散后所有成员不能再发言,确定解散吗?', leave: '退出群聊', leaveTip: '退出后将不再收到该群消息,确定退出吗?',
      dissolved: '已解散', dissolvedTip: '该群聊已解散', ok: '确定', cancel: '取消',
      audio: '语音', video: '视频', audioCall: '语音通话', videoCall: '视频通话', mail: '发邮件', noCall: '未配置音视频通话服务', noMail: '未配置发信邮箱', join: '加入', ignore: '忽略',
      mailSent: '发送了邮件《{{subject}}》', mailTo: '收件人:{{list}}', mailMore: '等 {{n}} 人',
      callInvite: '{{name}} 邀请你{{media}}通话', callUnknown: '有人',
      to: '收件人', cc: '抄送', subject: '主题', body: '正文', attach: '附件', addAll: '添加全部成员', mailPh: '输入邮箱后回车',
      testMode: '测试模式:邮件只保存为本机文件,不会真正发出', needTo: '请至少填写一个收件人', badEmail: '邮箱格式不正确:{{v}}', needSubject: '请填写主题',
      dropHere: '松开即可添加文件', pendingMax: '最多同时添加 {{n}} 个文件', removeFile: '移除', sendingProgress: '正在发送 {{i}}/{{n}}', sendFail: '文件「{{name}}」发送失败:{{msg}}',
      open: '打开', download: '下载', fileTip: '点击打开 · 拖到桌面保存', dragWait: '请稍候再拖', linkFail: '获取文件链接失败',
      sendMail: '发送', mailOk: '邮件已发送', noAttach: '当前会话没有可选的文件',
      emoji: '表情', plus: '更多', fileImage: '文件 / 图片', document: '单据',
    },
  },
  'en-US': {
    imx: {
      inputShort: 'Message', saveAs: 'Save as', copy: 'Copy', copied: 'Copied',
      more: 'More', callPrev: '[Call]', mailPrev: '[Email]', recall: 'Recall', delConv: 'Delete chat', delConvTip: 'After deletion you will no longer see earlier messages of this chat', delMsg: 'Delete', delMsgTip: 'Delete this message for yourself only?', delAll: 'Delete for everyone', delAllTip: 'This deletes the message for all members. Continue?',
      msgDeleted: 'This message was deleted by the group owner', dissolve: 'Dissolve group', dissolveTip: 'Nobody can post after dissolving. Continue?', leave: 'Leave group', leaveTip: 'You will stop receiving messages from this group. Continue?',
      dissolved: 'Dissolved', dissolvedTip: 'This group has been dissolved', ok: 'OK', cancel: 'Cancel',
      audio: 'voice', video: 'video', audioCall: 'Voice call', videoCall: 'Video call', mail: 'Send email', noCall: 'Audio/video call service is not configured', noMail: 'Sender mailbox is not configured', join: 'Join', ignore: 'Dismiss',
      mailSent: 'Sent an email "{{subject}}"', mailTo: 'To: {{list}}', mailMore: 'and {{n}} more',
      callInvite: '{{name}} invites you to a {{media}} call', callUnknown: 'Someone',
      to: 'To', cc: 'Cc', subject: 'Subject', body: 'Body', attach: 'Attachments', addAll: 'Add all members', mailPh: 'Type an email and press Enter',
      testMode: 'Test mode: emails are only saved as local files and will not be sent', needTo: 'Enter at least one recipient', badEmail: 'Invalid email: {{v}}', needSubject: 'Subject is required',
      dropHere: 'Drop to add files', pendingMax: 'At most {{n}} files at a time', removeFile: 'Remove', sendingProgress: 'Sending {{i}}/{{n}}', sendFail: 'Failed to send "{{name}}": {{msg}}',
      open: 'Open', download: 'Download', fileTip: 'Click to open · drag to desktop to save', dragWait: 'Please wait a moment, then drag', linkFail: 'Failed to get file link',
      sendMail: 'Send', mailOk: 'Email sent', noAttach: 'No files in this chat',
      emoji: 'Emoji', plus: 'More', fileImage: 'File / Image', document: 'Document',
    },
  },
};
