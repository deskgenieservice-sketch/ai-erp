// 自定义字段(设置 → 系统管理 → 自定义字段)词条
const pack = {
  'zh-CN': {
    cfield: {
      menu: '自定义字段', title: '自定义字段', add: '新增字段', edit: '编辑字段', pickDocType: '选择单据类型',
      labelZh: '中文名称', labelEn: '英文名称', type: '类型', options: '下拉选项', required: '必填', showInList: '列表显示', sort: '排序',
      active: '启用', inactive: '已停用', activate: '启用', deactivate: '停用',
      typeHint: '类型保存后不能修改', optionsHint: '输入后回车,可输入多个',
      note: '给单据加表头字段,不用改代码。加上后自动出现在该单据的表单、导出、打印、全局搜索里,勾选「列表显示」会出现在列表;数字、金额、下拉、是否四种类型可在审批流程里作为条件。不再需要时停用,已填的数据保留。',
      types: { text: '单行文本', textarea: '多行文本', number: '数字', money: '金额', date: '日期', select: '下拉', boolean: '是 / 否' },
      section: '放在哪个区块', afterKey: '排在哪个字段之后', span: '宽度', position: '位置', atEnd: '区块最后', afterField: '在「{{name}}」之后',
      spans: { 6: '1/4 行', 12: '半行', 24: '整行' },
    },
  },
  'en-US': {
    cfield: {
      menu: 'Custom Fields', title: 'Custom Fields', add: 'Add Field', edit: 'Edit Field', pickDocType: 'Select a document type',
      labelZh: 'Chinese Label', labelEn: 'English Label', type: 'Type', options: 'Options', required: 'Required', showInList: 'Show in List', sort: 'Order',
      active: 'Active', inactive: 'Inactive', activate: 'Activate', deactivate: 'Deactivate',
      typeHint: 'The type cannot be changed after saving', optionsHint: 'Press Enter after each option',
      note: 'Add header fields to a document without code. They appear on the form, export, print and global search; tick "Show in List" to add a list column. Number, money, select and yes/no fields can be used as approval conditions. Deactivate fields you no longer need; existing data is kept.',
      types: { text: 'Text', textarea: 'Long Text', number: 'Number', money: 'Money', date: 'Date', select: 'Select', boolean: 'Yes / No' },
      section: 'Section', afterKey: 'Place after', span: 'Width', position: 'Position', atEnd: 'End of section', afterField: 'After "{{name}}"',
      spans: { 6: 'Quarter', 12: 'Half', 24: 'Full row' },
    },
  },
};
export default pack;
