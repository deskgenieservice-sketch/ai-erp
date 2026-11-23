// 上线准备:组织与人员批量导入、期初库存、上线检查
export default {
  'zh-CN': {
    bulk: {
      btn: '批量导入', title: '批量导入组织与人员', template: '下载导入模板', tplFile: '组织与人员导入模板.xlsx', drop: '点击或拖入填好的 Excel(.xlsx)', running: '正在导入…',
      hint: '上线时一次导入全部部门与员工:模板有「组织」「人员」两张表。组织按编码新增或更新;人员只新增,已存在的用户名跳过;岗位不存在时自动新建。新账号生成临时密码,首次登录须修改。',
      summary: '组织新增 {{oc}}、更新 {{ou}};人员新增 {{uc}}、跳过 {{us}};{{e}} 行有问题', noRoles: '你没有「分配角色」权限,表里的角色编码未生效,请安全管理员在「用户管理」里分配角色(或给岗位配置默认角色)。',
      pwdHint: '新账号的初始密码只在这次显示,请下载清单发给员工(注意保密)。', pwdDownload: '下载初始密码清单', pwdFile: '初始密码清单.xlsx',
      sheet: '表', row: '行', problem: '问题',
    },
    golive: {
      title: '上线体检', recheck: '重新检查', summary: '通过 {{ok}} 项、警告 {{warn}} 项、未通过 {{fail}} 项', notReady: '还不能正式上线', almost: '可以上线,警告项建议处理', ready: '已具备上线条件',
      group: '类别', item: '检查项', detail: '当前情况', fix: '处理办法',
    },
    opening: {
      btn: '导入期初库存', title: '导入期初库存', date: '期初日期', template: '下载模板', tplFile: '期初库存导入模板.xlsx', drop: '点击或拖入填好的 Excel(.xlsx)', running: '正在导入…',
      hint: '上线时把各仓库现有结存录进系统:每行 仓库编码、物料编码、数量、本位币单价。期初日期一般取启用日的前一天。同一仓库同一物料已有期初的不会重复导入。',
      summary: '导入 {{c}} 行(期初日期 {{date}},金额合计 {{amt}}),跳过 {{s}} 行,{{e}} 行有问题',
      glHint: '请在「财务 → 期初余额」把库存商品科目的期初余额录成相同金额,账实才能一致。',
    },
  },
  'en-US': {
    bulk: {
      btn: 'Bulk import', title: 'Bulk import organisation & staff', template: 'Download template', tplFile: 'org-staff-import-template.xlsx', drop: 'Click or drop the filled Excel (.xlsx)', running: 'Importing…',
      hint: 'Import all departments and staff at go-live. The template has two sheets: Org and Staff. Orgs are created or updated by code; staff are only created (existing usernames are skipped); missing positions are created. New accounts get temporary passwords that must be changed at first login.',
      summary: 'Orgs created {{oc}}, updated {{ou}}; staff created {{uc}}, skipped {{us}}; {{e}} rows with problems', noRoles: 'You cannot assign roles, so role codes were ignored — ask the security administrator to assign roles (or set default roles on positions).',
      pwdHint: 'Initial passwords are shown only now — download the list and hand it to staff securely.', pwdDownload: 'Download initial passwords', pwdFile: 'initial-passwords.xlsx',
      sheet: 'Sheet', row: 'Row', problem: 'Problem',
    },
    golive: {
      title: 'Go-live check', recheck: 'Re-check', summary: '{{ok}} passed, {{warn}} warnings, {{fail}} failed', notReady: 'Not ready to go live', almost: 'Ready — warnings recommended to fix', ready: 'Ready to go live',
      group: 'Area', item: 'Check', detail: 'Status', fix: 'How to fix',
    },
    opening: {
      btn: 'Import opening stock', title: 'Import opening stock', date: 'Opening date', template: 'Download template', tplFile: 'opening-stock-template.xlsx', drop: 'Click or drop the filled Excel (.xlsx)', running: 'Importing…',
      hint: 'Enter on-hand quantities at go-live: warehouse code, item code, quantity and unit cost in base currency per row. Use the day before go-live as the opening date. Items that already have an opening balance in a warehouse are skipped.',
      summary: '{{c}} rows imported (date {{date}}, total {{amt}}), {{s}} skipped, {{e}} with problems',
      glHint: 'Enter the same amount as the opening balance of the inventory account under Finance → Opening Balances so that stock and ledger agree.',
    },
  },
};
