// 岗位 / 通讯录 / 印章台账 / 员工证件 / 审批代理 词条
const pack = {
  'zh-CN': {
    org2: {
      menuPositions: '岗位管理', menuDirectory: '通讯录', menuSeals: '印章台账', menuDocs: '员工证件',
      // 岗位管理
      posTitle: '岗位', posDeptHint: '请在左侧选择部门', allDepts: '全部部门', code: '编码', name: '名称', nameZh: '中文名称', nameEn: '英文名称',
      dept: '所属部门', reportsTo: '汇报上级岗位', noReportsTo: '无(顶级岗位)', headcount: '编制', occupied: '在编', vacancy: '空缺',
      roleCodes: '默认角色', roleCodesHint: '任职人自动带出这些角色(修改需安全管理员权限)', holders: '任职人', active: '启用', sort: '排序',
      description: '说明', newPos: '新增岗位', editPos: '编辑岗位', primaryTag: '主岗', noHolders: '空缺',
      // 通讯录
      dirTitle: '通讯录', dirOrgs: '组织', dirAll: '全部', dirSearchPh: '姓名 / 电话 / 邮箱 / 岗位', dirMe: '我', dirPartTimeShort: '兼', dirModeTree: '层级显示(集团 → 分公司 → 部门 → 人员)', dirModeFlat: '平铺显示(按部门全部展开)', dirName: '姓名', dirPosition: '岗位',
      dirPhone: '电话', dirEmail: '邮箱', dirPrimary: '主岗', dirPartTime: '兼岗', dirCount: '共 {{n}} 人',
      // 印章台账
      sealTitle: '印章台账', sealCode: '编码', sealName: '印章名称', sealKind: '类型', sealCompany: '所属公司', sealKeeperPos: '保管岗位',
      sealKeepers: '当前保管人', sealRemark: '备注', sealActive: '启用', newSeal: '新增印章', editSeal: '编辑印章', noKeeper: '无人在岗',
      sealKinds: { company: '公章', contract: '合同专用章', finance: '财务专用章', legal: '法人章', project: '项目章' },
      // 员工证件
      docTitle: '员工证件', docUser: '人员', docKind: '证件类型', docNo: '证件号码', docCountry: '国家', docIssuedAt: '签发日期', docExpiresAt: '到期日期',
      docDaysLeft: '剩余天数', docRemark: '备注', docExpired: '已过期', docDays: '{{n}} 天', docExpiring: '90 天内到期', newDoc: '新增证件', editDoc: '编辑证件',
      docAttach: '附件', docAttachTitle: '证件附件', docReadOnlyHint: '无人事管理权限,仅显示本人证件',
      docKinds: { passport: '护照', visa: '签证', work_permit: '工作许可', cerpac: 'CERPAC 居住卡', residence: '居留许可', id_card: '身份证', driver: '驾照', other: '其他' },
      // 审批代理
      delTab: '审批代理', delMine: '我委托的', delToMe: '委托我的', delAll: '全部(管理员)', delFrom: '委托人', delTo: '代理人', delRange: '起止时间',
      delDocTypes: '单据类型', delAllTypes: '全部单据', delReason: '事由', delStatus: '状态', delEffective: '生效中', delPending: '未生效', delEnded: '已结束',
      delCancelled: '已取消', delNew: '新增代理', delCancel: '取消代理', delCancelConfirm: '确定取消该代理吗?', delCancelled2: '已取消代理', delSelf: '代理人不能是自己',
      delTypesHint: '留空表示全部单据类型', delSource: '来源', delSourceManual: '手动设置', delSourceAuto: '系统自动',
      // 用户管理 / 流程配置
      userPositions: '岗位', assignPos: '任职', assignPosTitle: '任职调整', primaryPos: '主岗', otherPos: '兼岗', primaryPosHint: '主岗决定人员所属部门的汇报关系',
      roleFromPos: '岗位带出', posAssigned: '任职已更新',
      wfPosition: '岗位', wfSuperior: '直属上级', wfInitiator: '发起人本人', pickPosition: '请选择岗位',
      wfDeptLeaderOf: '指定部门负责人', wfSealKeeper: '印章保管人', pickDept: '请选择部门', pickSealKind: '请选择印章类型',
    },
  },
  'en-US': {
    org2: {
      menuPositions: 'Positions', menuDirectory: 'Directory', menuSeals: 'Seal Register', menuDocs: 'Employee Documents',
      posTitle: 'Positions', posDeptHint: 'Select a department on the left', allDepts: 'All departments', code: 'Code', name: 'Name', nameZh: 'Name (ZH)', nameEn: 'Name (EN)',
      dept: 'Department', reportsTo: 'Reports to', noReportsTo: 'None (top position)', headcount: 'Headcount', occupied: 'Filled', vacancy: 'Vacant',
      roleCodes: 'Default roles', roleCodesHint: 'Holders get these roles automatically (changing requires the security administrator)', holders: 'Holders', active: 'Active', sort: 'Sort',
      description: 'Description', newPos: 'New Position', editPos: 'Edit Position', primaryTag: 'Primary', noHolders: 'Vacant',
      dirTitle: 'Directory', dirOrgs: 'Organization', dirAll: 'All', dirSearchPh: 'Name / phone / email / position', dirMe: 'Me', dirPartTimeShort: 'PT', dirModeTree: 'Hierarchy (group → company → dept → people)', dirModeFlat: 'Flat (all departments expanded)', dirName: 'Name', dirPosition: 'Position',
      dirPhone: 'Phone', dirEmail: 'Email', dirPrimary: 'Primary', dirPartTime: 'Concurrent', dirCount: '{{n}} people',
      sealTitle: 'Seal Register', sealCode: 'Code', sealName: 'Seal name', sealKind: 'Type', sealCompany: 'Company', sealKeeperPos: 'Custodian position',
      sealKeepers: 'Current custodians', sealRemark: 'Remark', sealActive: 'Active', newSeal: 'New Seal', editSeal: 'Edit Seal', noKeeper: 'Nobody in post',
      sealKinds: { company: 'Company seal', contract: 'Contract seal', finance: 'Finance seal', legal: 'Legal representative seal', project: 'Project seal' },
      docTitle: 'Employee Documents', docUser: 'Employee', docKind: 'Document type', docNo: 'Document no.', docCountry: 'Country', docIssuedAt: 'Issued', docExpiresAt: 'Expires',
      docDaysLeft: 'Days left', docRemark: 'Remark', docExpired: 'Expired', docDays: '{{n}} days', docExpiring: 'Expiring within 90 days', newDoc: 'New Document', editDoc: 'Edit Document',
      docAttach: 'Files', docAttachTitle: 'Document attachments', docReadOnlyHint: 'No HR permission: only your own documents are shown',
      docKinds: { passport: 'Passport', visa: 'Visa', work_permit: 'Work permit', cerpac: 'CERPAC', residence: 'Residence permit', id_card: 'ID card', driver: 'Driver licence', other: 'Other' },
      delTab: 'Delegations', delMine: 'Delegated by me', delToMe: 'Delegated to me', delAll: 'All (admin)', delFrom: 'Delegator', delTo: 'Delegate', delRange: 'Period',
      delDocTypes: 'Document types', delAllTypes: 'All documents', delReason: 'Reason', delStatus: 'Status', delEffective: 'In effect', delPending: 'Not started', delEnded: 'Ended',
      delCancelled: 'Cancelled', delNew: 'New Delegation', delCancel: 'Cancel delegation', delCancelConfirm: 'Cancel this delegation?', delCancelled2: 'Delegation cancelled', delSelf: 'Delegate cannot be yourself',
      delTypesHint: 'Leave empty for all document types', delSource: 'Source', delSourceManual: 'Manual', delSourceAuto: 'System',
      userPositions: 'Positions', assignPos: 'Assign', assignPosTitle: 'Position assignment', primaryPos: 'Primary position', otherPos: 'Concurrent positions', primaryPosHint: 'The primary position decides the reporting line',
      roleFromPos: 'From position', posAssigned: 'Assignment updated',
      wfPosition: 'Position', wfSuperior: 'Direct Superior', wfInitiator: 'Initiator', pickPosition: 'Select a position',
      wfDeptLeaderOf: 'Head of a Department', wfSealKeeper: 'Seal Custodian', pickDept: 'Select a department', pickSealKind: 'Select a seal type',
    },
  },
};
export default pack;
