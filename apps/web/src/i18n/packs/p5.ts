// 第 4、5 期词条:文件对比、AI 填表、经办结果识别、凭证草稿、银行流水匹配建议(顶层 key:p5)
const pack = {
  'zh-CN': {
    p5: {
      ai: {
        btn: 'AI 填表', title: 'AI 填表', hint: '粘贴描述文字,或上传合同 / 发票 / 水单等文件(最多 {{n}} 个,单个不超过 15MB;支持 PDF、图片、Word、Excel、文本),识别出的内容只是草稿,填入后须逐个核对。',
        textPh: '例如:向华信公司采购水泥 200 吨,单价 480 元,下月 10 日前交货', pickFiles: '选择文件', start: '开始识别',
        running: '正在识别,已用 {{s}} 秒…', runningHint: '本地模型处理约需 15–60 秒(扫描件、多文件更久),请勿关闭本窗口。',
        needInput: '请输入描述文字或上传文件', fileTooBig: '{{name}} 超过 15MB', maxFiles: '最多上传 {{n}} 个文件', nothingPicked: '没有可填入的内容(请勾选并选好候选项)',
        pickCandidate: '请选择', manualNeeded: '需手工填写', field: '字段', suggest: '建议值', evidence: '依据', confidence: '把握', statusCol: '状态',
        status: { filled: '已识别', ambiguous: '需选择', unmatched: '未匹配', invalid: '无效' },
        warnings: '请注意', headerTitle: '表头字段', linesTitle: '明细行(勾选要填入的行)', apply: '填入表单',
        afterApply: '填入后字段会标黄并显示「待核对」,逐个勾选核对(手动修改也算已核对)后才能保存。',
        checked: '已核对', toCheck: '待核对', checkCol: '核对',
        unconfirmed: '以下 AI 填入的内容还没核对:{{fields}}', applied: '已填入 {{n}} 项,请逐个核对', skipped: '以下字段当前不可编辑,未填入:{{fields}}', needManual: '还需人工补充:{{fields}}(已标红)',
      },
      stageAi: {
        btn: '智能识别', hint: '从上面已上传的文件识别结果字段,填入后须核对再提交', needFile: '请先在上面上传本次办理的结果文件',
        done: '已识别并填入 {{n}} 项,请核对后再提交', miss: '以下字段未能识别,请手工填写:{{fields}}', none: '没有识别出可填的内容',
      },
      cmp: {
        btn: '文件对比', unavailable: '对比服务不可用', records: '对比记录', noRecords: '还没有对比记录', type: '类型', files: '对比文件', result: '结果',
        view: '查看差异', report: '下载报告', diffTitle: '差异明细', similarity: '相似度', noDiff: '没有差异', empty: '(无)',
        kind: { signed_vs_body: '签署版 vs 正文', body_vs_template: '正文 vs 范本', manual: '手动' },
        status: { done: '已完成', failed: '对比失败', unavailable: '服务不可用' },
        diffKind: { critical: '关键', wording: '表述', missing: '缺失', added: '新增' },
        pickTwo: '请选择 A、B 两份附件', sameFile: 'A、B 不能是同一份文件', start: '开始对比', needTwo: '本单据附件不足两份,无法对比',
        aHint: '基准,默认最新正文', bHint: '被比对,默认最新签署版 / 范本', running: '正在对比,扫描件可能需要几十秒,请稍候…',
        noticeFailed: '签署版与正文的对比未完成:{{reason}}', noticeCritical: '签署版与审批时的正文有 {{n}} 处关键差异 / 缺失条款', noticeSame: '签署版与正文一致,无关键差异',
        noticeCheck: '请先点「查看差异」逐条核对,确认无误再办理。', noticeMeta: '相似度 {{sim}} · 对比时间 {{time}}',
      },
      vch: {
        title: 'AI 生成分录', ph: '用一句话描述业务,例如:计提本月办公室房租 12000 元', gen: '生成分录', running: '正在生成,约需 15–60 秒…',
        needText: '请输入业务描述', applied: '已填入分录,请核对科目与金额后再保存', noAccount: '科目不存在', balanced: '借贷平衡', unbalanced: '借贷不平',
        apply: '填入凭证', applyHint: '会替换下方现有明细;不会自动保存',
      },
      bank: {
        btn: '智能匹配建议', title: '智能匹配建议', hint: '这些银行流水还没勾兑,但金额等信息能对上「已审批、等出纳登记付款」的单据。点单据号打开单据登记付款,登记后再回来勾兑。',
        empty: '没有可建议的匹配', stmt: '银行流水', candidates: '候选单据', score: '匹配度',
      },
    },
  },
  'en-US': {
    p5: {
      ai: {
        btn: 'AI fill', title: 'AI fill', hint: 'Paste a description, or upload contracts / invoices / bank slips (up to {{n}} files, 15MB each; PDF, images, Word, Excel, text). Results are drafts: review every filled field.',
        textPh: 'e.g. Buy 200 tons of cement from Huaxin at 480 per ton, delivery before the 10th next month', pickFiles: 'Choose files', start: 'Recognize',
        running: 'Recognizing, {{s}}s elapsed…', runningHint: 'The local model takes about 15–60 seconds (longer for scans or many files). Keep this window open.',
        needInput: 'Enter a description or upload a file', fileTooBig: '{{name}} exceeds 15MB', maxFiles: 'At most {{n}} files', nothingPicked: 'Nothing to fill in (tick items and pick candidates)',
        pickCandidate: 'Select', manualNeeded: 'Fill in manually', field: 'Field', suggest: 'Suggested', evidence: 'Evidence', confidence: 'Confidence', statusCol: 'Status',
        status: { filled: 'Found', ambiguous: 'Choose', unmatched: 'Unmatched', invalid: 'Invalid' },
        warnings: 'Please note', headerTitle: 'Header fields', linesTitle: 'Lines (tick the rows to fill in)', apply: 'Fill into form',
        afterApply: 'Filled fields are highlighted and marked "To check". Tick each one after review (editing it also counts) before saving.',
        checked: 'Checked', toCheck: 'To check', checkCol: 'Check',
        unconfirmed: 'These AI-filled items have not been checked: {{fields}}', applied: '{{n}} items filled in, please review each one', skipped: 'These fields are not editable and were skipped: {{fields}}', needManual: 'Still to be filled in manually: {{fields}} (highlighted)',
      },
      stageAi: {
        btn: 'Smart recognize', hint: 'Reads the result fields from the files uploaded above; check them before submitting', needFile: 'Upload the result file for this task above first',
        done: '{{n}} items recognized and filled in, please check before submitting', miss: 'Could not recognize, fill in manually: {{fields}}', none: 'Nothing could be recognized',
      },
      cmp: {
        btn: 'Compare files', unavailable: 'Compare service unavailable', records: 'Comparisons', noRecords: 'No comparisons yet', type: 'Type', files: 'Files', result: 'Result',
        view: 'View diffs', report: 'Download report', diffTitle: 'Differences', similarity: 'Similarity', noDiff: 'No differences', empty: '(none)',
        kind: { signed_vs_body: 'Signed vs text', body_vs_template: 'Text vs template', manual: 'Manual' },
        status: { done: 'Done', failed: 'Failed', unavailable: 'Service unavailable' },
        diffKind: { critical: 'Critical', wording: 'Wording', missing: 'Missing', added: 'Added' },
        pickTwo: 'Select attachments A and B', sameFile: 'A and B must be different files', start: 'Compare', needTwo: 'This document has fewer than two attachments',
        aHint: 'baseline, default: latest text', bHint: 'compared, default: latest signed copy / template', running: 'Comparing; scanned files may take tens of seconds…',
        noticeFailed: 'Signed copy vs text comparison did not finish: {{reason}}', noticeCritical: 'The signed copy has {{n}} critical differences / missing clauses against the approved text', noticeSame: 'Signed copy matches the text, no critical differences',
        noticeCheck: 'Click "View diffs" and check them one by one before proceeding.', noticeMeta: 'Similarity {{sim}} · compared {{time}}',
      },
      vch: {
        title: 'AI voucher draft', ph: 'Describe the transaction in a sentence, e.g. accrue office rent of 12000 for this month', gen: 'Generate', running: 'Generating, about 15–60 seconds…',
        needText: 'Describe the transaction', applied: 'Entries filled in; check accounts and amounts before saving', noAccount: 'Unknown account', balanced: 'Balanced', unbalanced: 'Unbalanced',
        apply: 'Fill into voucher', applyHint: 'Replaces the lines below; nothing is saved automatically',
      },
      bank: {
        btn: 'Match suggestions', title: 'Match suggestions', hint: 'These statement lines are unmatched, but look like approved documents waiting for payment registration. Open a document to register payment, then come back to match.',
        empty: 'No suggestions', stmt: 'Statement line', candidates: 'Candidate documents', score: 'Match',
      },
    },
  },
};
export default pack;
