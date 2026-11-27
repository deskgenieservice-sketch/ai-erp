// 合同商法:合同类型、合同范本库、合同发起第一栏
export default {
  'zh-CN': {
    contract: {
      cat_income: '收入类', cat_expense: '支出类', cat_none: '无金额类',
      pickType: '先选择合同类型', pickTypeFirst: '请先选择合同类型', pickTemplate: '选择该类型的现行范本', noTemplate: '该类型暂无现行范本,可到「合同范本库」查看或联系法务',
      downloadTemplate: '下载范本',
      menuTemplates: '合同范本库', menuTypes: '合同类型', menuManage: '合同管理', secLegal: '合同商法',
      tplTitle: '合同范本库', newTemplate: '新建范本', editTemplate: '修改范本',
      tplTip: '范本按合同类型归档,所有人可浏览和下载。合同发起时「选用范本」只列「现行」范本;系统起草的初稿为「待律师审核」,经当地律师确认后改为现行。已被合同引用的范本不能删除,不再使用请改为「已废止」。',
      type: '合同类型', tplName: '范本名称', tplNameZh: '范本名称(中文)', tplNameEn: '范本名称(英文)', language: '语言', version: '版本', status: '状态',
      effectiveDate: '生效日期', files: '范本文件', noFile: '尚未上传文件', updated: '最近更新', note: '适用说明', file: '范本文件', addFile: '追加文件(新版本文件)', pickFile: '选择文件',
      uploadFile: '上传文件', uploaded: '文件已上传', deleted: '已删除', deleteConfirm: '删除这个范本?已被合同引用的不能删除,请改为「已废止」。',
      allTypes: '全部合同类型', allStatus: '全部状态', searchTpl: '搜索范本名称 / 说明',
      st_pending: '待律师审核', st_active: '现行', st_obsolete: '已废止', statusHint: '只有「现行」范本能在合同发起时选用',
      lang_zh: '中文', lang_en: '英文', lang_bilingual: '中英双语', lang_other: '其他',
    },
  },
  'en-US': {
    contract: {
      cat_income: 'Income', cat_expense: 'Expense', cat_none: 'No amount',
      pickType: 'Choose the contract type first', pickTypeFirst: 'Choose the contract type first', pickTemplate: 'Choose a current template of this type', noTemplate: 'No current template for this type; see Contract Templates or ask Legal',
      downloadTemplate: 'Download',
      menuTemplates: 'Contract Templates', menuTypes: 'Contract Types', menuManage: 'Contract Management', secLegal: 'Contracts & Legal',
      tplTitle: 'Contract Templates', newTemplate: 'New template', editTemplate: 'Edit template',
      tplTip: 'Templates are filed by contract type; everyone can browse and download them. Only "Current" templates can be chosen when starting a contract. Drafts prepared by the system are "Pending legal review" until a local lawyer confirms them. A template used by a contract cannot be deleted; mark it obsolete instead.',
      type: 'Contract type', tplName: 'Template', tplNameZh: 'Name (Chinese)', tplNameEn: 'Name (English)', language: 'Language', version: 'Version', status: 'Status',
      effectiveDate: 'Effective', files: 'Files', noFile: 'No file yet', updated: 'Last updated', note: 'Notes', file: 'Template file', addFile: 'Add a file (new version)', pickFile: 'Choose file',
      uploadFile: 'Upload file', uploaded: 'File uploaded', deleted: 'Deleted', deleteConfirm: 'Delete this template? Templates used by a contract cannot be deleted; mark them obsolete instead.',
      allTypes: 'All contract types', allStatus: 'All statuses', searchTpl: 'Search name / notes',
      st_pending: 'Pending legal review', st_active: 'Current', st_obsolete: 'Obsolete', statusHint: 'Only "Current" templates can be chosen for new contracts',
      lang_zh: 'Chinese', lang_en: 'English', lang_bilingual: 'Bilingual', lang_other: 'Other',
    },
  },
};
