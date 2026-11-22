// AI 助手:按当前页面填写表单、上传附件识别、提醒人工补充
export default {
  'zh-CN': {
    aiset: { noThink: '关闭思考', noThinkHint: '本地推理模型(Qwen3、DeepSeek 等)建议开启:回复快很多,填表与问答不需要长推理', preset: '填入本机 GB10 推荐配置' },
    aia: {
      ctxNew: '新建中', ctxEditing: '编辑中', current: '当前页面', noPage: '当前页面不是单据,可直接提问',
      fillTitle: '让 AI 填写本单', fillHint: '上传照片、扫描件、PDF、Word、Excel 或粘贴文字,AI 识别后填入当前表单;填入的内容标黄待核对,缺的必填项会标红提醒人工补充。',
      pick: '选择附件', textPh: '补充说明(可选),如:这是阿布贾项目的钢筋采购合同', start: '开始识别并填写', notEditing: '点单据上的「编辑」(或新建)后,AI 才能填写本单。',
      filled: '已填入 {{n}} 项(表单上黄色为待核对,请逐项确认)。', missing: '还需人工补充:{{fields}}', allFilled: '必填项已全部填写,请核对后保存。',
      checkMissing: '检查还缺什么', nothingMissing: '必填项已全部填写。', missingNow: '当前还缺:{{fields}}', configure: '去配置',
    },
  },
  'en-US': {
    aiset: { noThink: 'Disable thinking', noThinkHint: 'Recommended for local reasoning models (Qwen3, DeepSeek…): much faster replies', preset: 'Use local GB10 preset' },
    aia: {
      ctxNew: 'new', ctxEditing: 'editing', current: 'Current page', noPage: 'This page is not a document — just ask a question',
      fillTitle: 'Let AI fill this form', fillHint: 'Upload photos, scans, PDF, Word, Excel or paste text; AI fills the current form. Filled items are marked yellow for review, and missing required fields are highlighted for manual completion.',
      pick: 'Choose files', textPh: 'Optional note, e.g. this is the rebar purchase contract for the Abuja project', start: 'Read and fill', notEditing: 'Click Edit (or create a new document) first, then AI can fill it.',
      filled: '{{n}} items filled (yellow = to review).', missing: 'Still to fill in manually: {{fields}}', allFilled: 'All required fields are filled — review and save.',
      checkMissing: 'What is missing?', nothingMissing: 'All required fields are filled.', missingNow: 'Still missing: {{fields}}', configure: 'Configure',
    },
  },
};
