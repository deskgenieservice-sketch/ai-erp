// 明细导入(工程量清单)与自定义列
export default {
  'zh-CN': {
    li: {
      btn: '导入清单', title: '导入明细 / 工程量清单', style: '清单格式', styleCn: '国内清单', styleIntl: '国外清单(BOQ)', template: '下载模板',
      drop: '点击或拖入 Excel / CSV 文件', parsing: '正在识别…', dropHint: '按模板填写的直接读取;其他格式自动识别表头,认不出时由 AI 认列(数字由系统按列读取,不经 AI)',
      apply: '确认导入 {{n}} 行', applied: '已导入 {{n}} 行,请核对后保存', rows: '共 {{n}} 行',
      summary: '共 {{n}} 行明细(跳过小计 / 空行 {{skipped}} 行,{{sheets}} 张工作表)', aiHint: '表头由 AI 识别,请展开「列对应关系」核对后再导入',
      mode: { template: '标准模板', auto: '自动识别表头', ai: 'AI 认列' },
      section: '章节', items: '条数', subtotal: '小计',
      issues: '{{n}} 处需要确认', issueTip: '合价不一致的按 工程量 × 单价 计算;导入后可在明细里修改', row: '第 {{n}} 行',
      kind: { amountMismatch: '合价不一致', noUnit: '缺单位(已填「项」)', badNumber: '数字无效(已跳过)', dupCode: '编码重复', noName: '缺名称(已跳过)' },
      extraCols: '以下列作为自定义列带入:', mapping: '列对应关系', sheet: '工作表', column: '列', header: '表头', field: '对应字段', custom: '自定义列', ignored: '不导入',
      replace: '替换现有明细', append: '追加到末尾',
      addCol: '自定义列', colName: '列名,如:图号、部位、品牌', addColHint: '自定义列随明细保存、打印和导出,不参与金额计算',
    },
  },
  'en-US': {
    li: {
      btn: 'Import BOQ', title: 'Import lines / BOQ', style: 'Format', styleCn: 'Chinese BOQ', styleIntl: 'International BOQ', template: 'Download template',
      drop: 'Click or drop an Excel / CSV file', parsing: 'Reading…', dropHint: 'Template files are read directly; other layouts are recognised by header, with AI mapping the columns when needed (numbers are read by the system, never by AI)',
      apply: 'Import {{n}} lines', applied: '{{n}} lines imported — check them and save', rows: '{{n}} lines',
      summary: '{{n}} lines (skipped {{skipped}} subtotal / empty rows, {{sheets}} sheets)', aiHint: 'Columns were mapped by AI — expand "Column mapping" to check before importing',
      mode: { template: 'Standard template', auto: 'Header recognised', ai: 'AI column mapping' },
      section: 'Section', items: 'Items', subtotal: 'Subtotal',
      issues: '{{n}} items to check', issueTip: 'Where Amount differs, Qty × Rate is used; you can edit the lines after importing', row: 'row {{n}}',
      kind: { amountMismatch: 'Amount mismatch', noUnit: 'No unit (set to "item")', badNumber: 'Invalid number (skipped)', dupCode: 'Duplicate code', noName: 'No description (skipped)' },
      extraCols: 'Imported as custom columns: ', mapping: 'Column mapping', sheet: 'Sheet', column: 'Col', header: 'Header', field: 'Field', custom: 'Custom column', ignored: 'Not imported',
      replace: 'Replace existing lines', append: 'Append',
      addCol: 'Custom column', colName: 'Column name, e.g. drawing no., location, brand', addColHint: 'Custom columns are saved, printed and exported with the lines; they do not affect amounts',
    },
  },
};
