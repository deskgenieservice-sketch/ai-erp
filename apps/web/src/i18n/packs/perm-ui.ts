// 岗位归类与推荐角色、用户权限明细、权限树搜索
export default {
  'zh-CN': {
    permui: {
      duty: '职责', level: '层级', dutyPh: '不选则按岗位名称自动判断', levelPh: '不选则按岗位名称自动判断',
      suggest: '建议:{{name}}({{source}})', adopt: '采用',
      src_saved: '已确认', src_keyword: '名称关键词', src_default: '部门职能', src_ai: 'AI 建议',
      recTitle: '推荐角色', recAdopt: '采用推荐', recEmpty: '暂无推荐角色', recLoading: '计算中…',
      sodTitle: '保存成功,但有职责冲突提醒',
      detail: '权限明细', detailTitle: '权限明细 · {{name}}', company: '所属公司', loadFail: '加载失败',
      conflictBlock: '存在不允许的职责冲突', conflictWarn: '存在职责冲突提醒',
      rolesAndSource: '角色与来源', roleName: '角色', source: '来源', dataScope: '数据范围', scopeOverride: '{{n}} 项资源单独设置',
      manual: '直接分配', position: '岗位:{{name}}', partTime: '兼岗', until: '至 {{date}}', superAll: '全部权限',
      funcPerms: '功能权限', searchPerm: '按权限名称搜索', fromRoles: '来自:{{roles}}', noPerm: '没有功能权限',
      fieldPerms: '字段权限', fieldKey: '字段', fieldAccess: '限制', hidden: '隐藏', readonly: '只读', fromRole: '来自角色',
      previewMenu: '按他的权限预览菜单', hideMenu: '收起菜单预览', previewHint: '只按权限与公司模块计算,不需要登录他的账号', noMenu: '没有可见菜单',
      searchPermTree: '按权限名称搜索',
    },
  },
  'en-US': {
    permui: {
      duty: 'Duty', level: 'Level', dutyPh: 'Auto-detected from the position name if empty', levelPh: 'Auto-detected from the position name if empty',
      suggest: 'Suggested: {{name}} ({{source}})', adopt: 'Apply',
      src_saved: 'confirmed', src_keyword: 'name keyword', src_default: 'department function', src_ai: 'AI suggestion',
      recTitle: 'Recommended roles', recAdopt: 'Apply recommendation', recEmpty: 'No recommended roles', recLoading: 'Calculating…',
      sodTitle: 'Saved, but there are segregation-of-duties warnings',
      detail: 'Permissions', detailTitle: 'Permissions · {{name}}', company: 'Company', loadFail: 'Failed to load',
      conflictBlock: 'Prohibited segregation-of-duties conflicts found', conflictWarn: 'Segregation-of-duties warnings',
      rolesAndSource: 'Roles and sources', roleName: 'Role', source: 'Source', dataScope: 'Data scope', scopeOverride: '{{n}} resource override(s)',
      manual: 'Assigned directly', position: 'Position: {{name}}', partTime: 'Concurrent', until: 'until {{date}}', superAll: 'All permissions',
      funcPerms: 'Function permissions', searchPerm: 'Search by permission name', fromRoles: 'From: {{roles}}', noPerm: 'No function permissions',
      fieldPerms: 'Field permissions', fieldKey: 'Field', fieldAccess: 'Restriction', hidden: 'Hidden', readonly: 'Read-only', fromRole: 'From role',
      previewMenu: 'Preview menus with his/her permissions', hideMenu: 'Hide menu preview', previewHint: 'Calculated from permissions and company modules only; no need to sign in as this user', noMenu: 'No visible menus',
      searchPermTree: 'Search by permission name',
    },
  },
};
