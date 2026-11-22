// AI 助手:按当前页面填写表单、上传附件识别、提醒人工补充
export default {
  'zh-CN': {
    aiset: {
      noThink: '关闭思考', noThinkHint: '本地推理模型(Qwen3 等)建议开启:回复快很多;云端模型一般关闭', preset: '填入本机 GB10 推荐配置',
      provider: '模型来源', cloud: '云端', fetchModels: '获取模型列表', needBaseUrl: '请先填接口地址', modelsFound: '获取到 {{n}} 个模型,可在下拉里选择',
      keyFromUi: '界面保存,已加密', noKey: '未设置(本地模型不需要)', keyHint: '云端模型必填;保存后加密存储,界面只显示前后几位', keyKeep: '已保存 {{mask}};不改请留空,填写新 Key 则替换', keyLocal: '本地模型无需填写', clearKey: '清除已保存的 Key',
    },
    aia: {
      ctxNew: '新建中', ctxEditing: '编辑中', current: '当前页面', noPage: '当前页面不是单据,可直接提问',
      fillTitle: '让 AI 填写本单', fillHint: '上传照片、扫描件、PDF、Word、Excel 或粘贴文字,AI 识别后填入当前表单;填入的内容标黄待核对,缺的必填项会标红提醒人工补充。',
      pick: '选择附件', textPh: '补充说明(可选),如:这是阿布贾项目的钢筋采购合同', start: '开始识别并填写', notEditing: '点单据上的「编辑」(或新建)后,AI 才能填写本单。',
      filled: '已填入 {{n}} 项(表单上黄色为待核对,请逐项确认)。', missing: '还需人工补充:{{fields}}', allFilled: '必填项已全部填写,请核对后保存。',
      checkMissing: '检查还缺什么', nothingMissing: '必填项已全部填写。', missingNow: '当前还缺:{{fields}}', configure: '去配置',
    },
  },
  'en-US': {
    aiset: {
      noThink: 'Disable thinking', noThinkHint: 'Recommended for local reasoning models (Qwen3…); usually off for cloud models', preset: 'Use local GB10 preset',
      provider: 'Provider', cloud: 'cloud', fetchModels: 'Fetch models', needBaseUrl: 'Enter the base URL first', modelsFound: '{{n}} models found — pick one from the list',
      keyFromUi: 'saved in settings, encrypted', noKey: 'Not set (not needed for local models)', keyHint: 'Required for cloud models; stored encrypted, only partially shown', keyKeep: 'Saved {{mask}}; leave blank to keep, enter a new key to replace', keyLocal: 'Not needed for local models', clearKey: 'Clear the saved key',
    },
    aia: {
      ctxNew: 'new', ctxEditing: 'editing', current: 'Current page', noPage: 'This page is not a document — just ask a question',
      fillTitle: 'Let AI fill this form', fillHint: 'Upload photos, scans, PDF, Word, Excel or paste text; AI fills the current form. Filled items are marked yellow for review, and missing required fields are highlighted for manual completion.',
      pick: 'Choose files', textPh: 'Optional note, e.g. this is the rebar purchase contract for the Abuja project', start: 'Read and fill', notEditing: 'Click Edit (or create a new document) first, then AI can fill it.',
      filled: '{{n}} items filled (yellow = to review).', missing: 'Still to fill in manually: {{fields}}', allFilled: 'All required fields are filled — review and save.',
      checkMissing: 'What is missing?', nothingMissing: 'All required fields are filled.', missingNow: 'Still missing: {{fields}}', configure: 'Configure',
    },
  },
};
