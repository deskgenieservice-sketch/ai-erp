// 目录选择器词条(catalog)
const pack = {
  'zh-CN': {
    catalog: {
      placeholder: '点击选择', title: '选择', search: '输入编码或名称搜索', clear: '清空', open: '打开目录', none: '没有匹配的项目',
      code: '编码', name: '名称', treeHint: '灰色粗体是上级目录,只能选下面的末级项。', listHint: '点击一行即选中。',
      account: '选择会计科目', expenseAccount: '选择费用科目', partner: '选择往来单位', item: '选择物料', project: '选择项目', payee: '选择收款人',
      employees: '员工', partners: '往来单位', bankHidden: '无权查看该员工的收款账户,请手工填写',
    },
  },
  'en-US': {
    catalog: {
      placeholder: 'Click to select', title: 'Select', search: 'Search by code or name', clear: 'Clear', open: 'Open catalog', none: 'No matches',
      code: 'Code', name: 'Name', treeHint: 'Grey bold rows are parent folders; only the items under them can be selected.', listHint: 'Click a row to select it.',
      account: 'Select GL account', expenseAccount: 'Select expense account', partner: 'Select partner', item: 'Select item', project: 'Select project', payee: 'Select payee',
      employees: 'Employees', partners: 'Partners', bankHidden: 'You cannot view this employee\'s bank details; please enter them manually',
    },
  },
};
export default pack;
