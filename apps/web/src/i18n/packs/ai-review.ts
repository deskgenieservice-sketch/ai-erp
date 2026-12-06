// 审批面板「系统核对」与 AI 设置页的备用模型、使用统计
export default {
  'zh-CN': {
    rf: { title: '系统核对', hint: '按系统数据自动计算', risk: '风险:', warn: '需关注:', ok: '正常:' },
    aiu: {
      fbTitle: '备用模型', fbDesc: '主模型连不上或报错时自动改用备用模型(流式回答只在还没输出内容时切换)。建议主模型用本机 Ollama,备用选一个云端厂商。',
      fbEnabled: '启用备用模型', fbStatus: '当前备用', fbNone: '未启用',
      usageTitle: 'AI 使用统计(近 30 天)', usageDesc: '每次调用都会记录用途、耗时与成败(不保存对话内容);「采纳」= 用户把审核建议填入意见,或确认把识别结果填进表单。',
      kind: '用途', calls: '调用次数', okRate: '成功率', avgMs: '平均耗时', fallbackN: '走备用', adopted: '采纳',
      byDoc: '按单据', doc: '单据', review: 'AI 审核', fill: 'AI 填单', none: '近 30 天还没有调用记录',
      kinds: { chat: 'AI 助手对话', review: 'AI 审核', fill: 'AI 填单', invoice: '发票识别', contract: '合同审查', translate: '翻译', hs: 'HS 编码建议', import: '明细导入识别列', ask: '自然语言查数', kb: '知识库问答', voucher: '凭证草稿', analytics: '数据分析解读', im: '消息摘要', test: '连接测试', other: '其他' },
    },
  },
  'en-US': {
    rf: { title: 'System checks', hint: 'calculated from system data', risk: 'Risk: ', warn: 'Attention: ', ok: 'OK: ' },
    aiu: {
      fbTitle: 'Fallback model', fbDesc: 'Used automatically when the primary model is unreachable or fails (streamed answers switch only before any text is shown). Suggested: local Ollama as primary, a cloud provider as fallback.',
      fbEnabled: 'Enable fallback', fbStatus: 'Current fallback', fbNone: 'Disabled',
      usageTitle: 'AI usage (last 30 days)', usageDesc: 'Every call logs purpose, duration and outcome (no conversation content). "Adopted" = a reviewer used the AI suggestion as the comment, or a user confirmed AI-filled values.',
      kind: 'Purpose', calls: 'Calls', okRate: 'Success', avgMs: 'Avg time', fallbackN: 'Fallback', adopted: 'Adopted',
      byDoc: 'By document', doc: 'Document', review: 'AI review', fill: 'AI fill', none: 'No calls in the last 30 days',
      kinds: { chat: 'Assistant chat', review: 'AI review', fill: 'AI form fill', invoice: 'Invoice OCR', contract: 'Contract review', translate: 'Translation', hs: 'HS code hints', import: 'Line import mapping', ask: 'Ask your data', kb: 'Knowledge base Q&A', voucher: 'Voucher draft', analytics: 'Analytics insight', im: 'Message summary', test: 'Connection test', other: 'Other' },
    },
  },
};
