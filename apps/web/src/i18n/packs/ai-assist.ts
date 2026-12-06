// AI 助手:按当前页面填写表单、上传附件识别、提醒人工补充
export default {
  'zh-CN': {
    aiset: {
      noThink: '关闭思考', noThinkHint: '本地推理模型(Qwen3 等)建议开启:回复快很多;云端模型一般关闭', preset: '填入本机 Ollama 推荐配置',
      provider: '模型来源', cloud: '云端', fetchModels: '获取模型列表', needBaseUrl: '请先填接口地址', modelsFound: '获取到 {{n}} 个模型,可在下拉里选择',
      keyFromUi: '界面保存,已加密', noKey: '未设置(本地模型不需要)', keyHint: '云端模型必填;保存后加密存储,界面只显示前后几位', keyKeep: '已保存 {{mask}};不改请留空,填写新 Key 则替换', keyLocal: '本地模型无需填写', clearKey: '清除已保存的 Key',
    },
    aia: {
      cfFilled: '已填好(标黄,请核对):\n· {{list}}', cfLines: '明细 {{n}} 行', cfNothing: '这句话里没找到能填进本单的内容。',
      cfAmbiguous: '「{{label}}」对上了多个:{{options}}。是哪一个?', cfSkipped: '这些识别到了但本单不能改:{{fields}}。',
      cfAsk: '还需要你补充:{{fields}}。直接回复我就行,我接着填。', cfDone: '必填项都齐了。请核对标黄的内容,没问题就保存或提交。',
      chatFilling: '好的,我按你说的内容填写「{{title}}」。识别结果会先给你预览,确认后才填入表单;填入的内容标黄,缺的必填项会标红提醒。',
      chatFillPh: '直接说内容我来填表,如:11月25日到12月25日休年假,交接给张三;也可以提问',
      ctxNew: '新建中', ctxEditing: '编辑中', current: '当前页面', noPage: '当前页面不是单据,可直接提问',
      cfFilledPlain: '已填好,请核对:\n· {{list}}', cfDonePlain: '必填项都齐了。请核对明细金额与科目,没问题就保存或提交。',
      expenseLines: '费用明细', lineN: '第 {{n}} 行', expenseOnlyInvoice: '{{name}}:报销单只识别发票图片或 PDF,已跳过',
      invoiceDup: '发票 {{no}} 已在报销单 {{doc}} 中使用过,请勿重复报销',
      fillTitle: '让 AI 填写本单', fillHint: '上传照片、扫描件、PDF、Word、Excel 或粘贴文字,AI 识别后填入当前表单;填入的内容标黄待核对,缺的必填项会标红提醒人工补充。',
      pick: '选择附件', textPh: '补充说明(可选),如:这是阿布贾项目的钢筋采购合同', start: '开始识别并填写', notEditing: '点单据上的「编辑」(或新建)后,AI 才能填写本单。',
      filled: '已填入 {{n}} 项(表单上黄色为待核对,请逐项确认)。', missing: '还需人工补充:{{fields}}', allFilled: '必填项已全部填写,请核对后保存。',
      checkMissing: '检查还缺什么', nothingMissing: '必填项已全部填写。', missingNow: '当前还缺:{{fields}}', configure: '去配置',
    },
  },
  'en-US': {
    aiset: {
      noThink: 'Disable thinking', noThinkHint: 'Recommended for local reasoning models (Qwen3…); usually off for cloud models', preset: 'Use local Ollama preset',
      provider: 'Provider', cloud: 'cloud', fetchModels: 'Fetch models', needBaseUrl: 'Enter the base URL first', modelsFound: '{{n}} models found — pick one from the list',
      keyFromUi: 'saved in settings, encrypted', noKey: 'Not set (not needed for local models)', keyHint: 'Required for cloud models; stored encrypted, only partially shown', keyKeep: 'Saved {{mask}}; leave blank to keep, enter a new key to replace', keyLocal: 'Not needed for local models', clearKey: 'Clear the saved key',
    },
    aia: {
      cfFilled: 'Filled (highlighted, please review):\n· {{list}}', cfLines: '{{n}} line(s)', cfNothing: 'I found nothing in that message to fill into this form.',
      cfAmbiguous: '"{{label}}" matches several: {{options}}. Which one?', cfSkipped: 'Recognised but not editable here: {{fields}}.',
      cfAsk: 'Still needed: {{fields}}. Just reply and I will keep filling.', cfDone: 'All required fields are filled. Review the highlighted values, then save or submit.',
      chatFilling: 'OK, filling "{{title}}" from what you said. You will see a preview first; nothing is filled until you confirm. Filled fields are highlighted, missing required ones are marked red.',
      chatFillPh: 'Describe it and I will fill the form, e.g. annual leave Nov 25 to Dec 25, hand over to Zhang San; or ask a question',
      ctxNew: 'new', ctxEditing: 'editing', current: 'Current page', noPage: 'This page is not a document — just ask a question',
      cfFilledPlain: 'Filled, please review:\n· {{list}}', cfDonePlain: 'All required fields are filled. Check the line amounts and accounts, then save or submit.',
      expenseLines: 'Expense lines', lineN: 'Line {{n}} ', expenseOnlyInvoice: '{{name}}: expense claims only read invoice images or PDFs — skipped',
      invoiceDup: 'Invoice {{no}} was already used in claim {{doc}} — do not claim it twice',
      fillTitle: 'Let AI fill this form', fillHint: 'Upload photos, scans, PDF, Word, Excel or paste text; AI fills the current form. Filled items are marked yellow for review, and missing required fields are highlighted for manual completion.',
      pick: 'Choose files', textPh: 'Optional note, e.g. this is the rebar purchase contract for the Abuja project', start: 'Read and fill', notEditing: 'Click Edit (or create a new document) first, then AI can fill it.',
      filled: '{{n}} items filled (yellow = to review).', missing: 'Still to fill in manually: {{fields}}', allFilled: 'All required fields are filled — review and save.',
      checkMissing: 'What is missing?', nothingMissing: 'All required fields are filled.', missingNow: 'Still missing: {{fields}}', configure: 'Configure',
    },
  },
};
