// 工程行业包清单(行业包推广,设计见 docs/INDUSTRY-PACKS-DESIGN.md):core/load-packs 启动时最先加载。
// 只放清单数据;单据(*.defs.ts)、记账规则(eng.posting.ts)、基础资料(eng.entities.ts)、权限点仍由工程模块自己注册。
import { join } from 'node:path';
import { registerPack } from '../../core/packs';
import { p } from '../setup/setup-templates';
import { leader, fin, ceo, handle, keeper } from '../../core/wf-steps';

const DOCS = ['ps', 'bid', 'mc', 'vo', 'om', 'sub', 'svo', 'ss', 'mp', 'mi', 'mr', 'sp', 'pr', 'cl', 'qi', 'si', 'bp', 'fs', 'sfs', 'rr', 'srr', 'cb', 'lg', 'tb'];
const DOC_TYPES = ['project_setup', 'bid', 'main_contract', 'variation_order', 'owner_measurement', 'sub_contract', 'sub_variation', 'sub_settlement', 'material_plan', 'material_issue', 'material_return', 'schedule_plan', 'progress_report', 'construction_log', 'quality_inspection', 'safety_inspection', 'business_plan', 'final_settlement', 'sub_final_settlement', 'retention_release', 'sub_retention_release', 'cost_budget', 'labor_timesheet', 'equipment_usage'];
const VIEW = [...DOCS.map((d) => `eng:${d}:view`), 'eng:dashboard:view'];
// 项目人员不含项目看板(含毛利等经营数据,只给部门经理、财务、领导)
const ALL = [...DOCS.map((d) => `eng:${d}:view`), ...DOCS.map((d) => `eng:${d}:create`)];
// 市场运营(商机、市场活动、客服工单):工程业务人员可发起
const MARKET_DOCS = ['opp', 'act', 'svc'];
const MARKET_ALL = [...MARKET_DOCS.map((d) => `market:${d}:view`), ...MARKET_DOCS.map((d) => `market:${d}:create`)];

// 质量 / 安全检查:负责人确认 →(重大问题经总经理)→ 有问题时现场整改 → 负责人复查备案(不合格退回重办)
const hasIssue = { field: 'issueCount', op: '>', value: 0 };
const inspectFlow = (safety: boolean) => [
  { ...leader, nameZh: '项目负责人确认', nameEn: 'Project Lead Review' },
  ...(safety ? [{ ...ceo(0), condition: { field: 'maxLevel', op: '==', value: 'critical' } }] : []),
  handle('rectify', '现场整改', 'Rectify', '提交整改', 'Submit Rectification', { condition: hasIssue }),
  { key: 'recheck', nameZh: '复查', nameEn: 'Re-inspect', kind: 'file', stage: 'recheck', actionZh: '复查合格', actionEn: 'Passed', assignee: { type: 'deptLeader' }, condition: hasIssue },
];

registerPack({
  key: 'engineering',
  sort: 10,
  modules: [
    { key: 'eng_project', group: 'engineering', nameZh: '工程项目经营', nameEn: 'Project Business', requires: ['scm'], descZh: '立项、投标、主合同与分包、计量结算、变更签证、经营计划、进度、物资计划与领料', descEn: 'Project setup, bids, main / sub contracts, measurement, variations, plans, schedule, materials', linkZh: '材料入库、领料走供应链库存;计量收款、分包付款走财务收付款并自动出凭证;合同进合同台账', linkEn: 'Material receipts / issues use supply-chain stock; billing and subcontract payments flow through finance with vouchers; contracts join the contract ledger' },
    { key: 'eng_site', group: 'engineering', nameZh: '现场管理', nameEn: 'Site Management', requires: ['eng_project'], descZh: '施工日志、质量检查、安全检查', descEn: 'Construction logs, quality and safety inspections', linkZh: '挂在工程项目上,整改照片与检查记录随项目归档', linkEn: 'Attached to projects; inspections and photos archive with the project' },
    { key: 'eng_closeout', group: 'engineering', nameZh: '竣工与质保金', nameEn: 'Close-out & Retention', requires: ['eng_project'], descZh: '竣工结算、质保金退还与台账、成本预算', descEn: 'Final settlement, retention release, cost budget', linkZh: '竣工结算锁定合同;质保金台账与到期提醒,收回 / 退还走财务收付款', linkEn: 'Final settlement locks the contract; retention ledger and reminders; releases flow through finance' },
    { key: 'eng_resources', group: 'engineering', nameZh: '劳务与机械', nameEn: 'Labor & Equipment', requires: ['eng_project'], descZh: '劳务班组与用工结算、机械设备与使用记录', descEn: 'Labor teams and timesheets, equipment usage', linkZh: '劳务结算记应付或应付职工薪酬,设备使用费计入项目成本', linkEn: 'Labour settlements post payables / payroll liabilities; equipment usage goes to project cost' },
  ],
  industries: [
    { key: 'engineering', nameZh: '工程', nameEn: 'Engineering', modules: ['eng_project', 'eng_site', 'eng_closeout', 'eng_resources', 'market', 'vehicle', 'attendance', 'payroll', 'dorm'], sort: 10 },
  ],
  deptFunctions: [
    { key: 'engineering', nameZh: '工程项目', nameEn: 'Engineering / Projects', defaultDuty: 'engineer', keywords: ['工程', '项目部', '项目', '施工', '技术部', '工地', '营地', 'engineering', 'project', 'construction', 'site'] },
  ],
  duties: [
    { key: 'engineer', nameZh: '工程技术人员', nameEn: 'Engineer', keywords: ['工程师', '技术员', '施工员', '质检员', '安全员', '资料员', '预算员', '造价', '测量', 'engineer', 'surveyor', 'quantity', 'qs', 'foreman', 'technician', 'safety officer'] },
  ],
  roles: [
    // 工程单据按「参与项目」共享(项目成员互相可见,不论所在部门);其他单据(如报销)仍只看本人
    {
      code: 'eng_staff', nameZh: '工程项目人员', nameEn: 'Project Staff', description: '立项、投标、合同、计量、变更签证、分包结算、领料与进度;工程单据在项目成员间共享',
      permissions: [...ALL, ...MARKET_ALL, 'trade:pq:view', 'trade:pq:create', 'trade:gr:view', 'trade:gr:create', 'trade:stock:view', 'masterdata:view'], dataScope: 'self',
      dataScopes: Object.fromEntries([...DOC_TYPES, 'purchase_requisition', 'goods_receipt'].map((d) => [d, 'project'])), sort: 16, module: 'eng_project', functions: ['engineering', 'marketing'],
    },
    {
      code: 'eng_settings', nameZh: '工程设置', nameEn: 'Engineering Settings', description: '设置包:劳务班组、机械设备(推荐给工程项目部门负责人 / 主管)',
      permissions: ['eng:settings', 'masterdata:view'], dataScope: 'self', sort: 33, module: 'eng_project', functions: ['engineering'],
    },
  ],
  // 采购员、库管员在工程项目部也常见(项目材料员)
  roleFunctions: { purchaser: ['engineering'], warehouse_keeper: ['engineering'] },
  // 部门经理、财务、公司领导看工程单据与项目看板(原写在 seed 核心角色里);部门经理另管项目成员;系统管理员维护工程设置;库管员看领料 / 退料单
  grants: {
    dept_manager: [...VIEW, 'eng:member:manage'], finance: VIEW, executive: VIEW,
    sysadmin: ['eng:settings'], warehouse_keeper: ['eng:mi:view', 'eng:mr:view'],
  },
  rules: [
    // 市场 / 客服:公司没开贸易业务时取工程业务角色(接在核心 marketing 规则的候选列表后面,理由用本条)
    { fallbackFor: 'marketing', duty: ['marketing_officer'], roles: ['eng_staff'], whyZh: '职责 = 市场 / 客服 → 商机、市场活动、客服工单(随公司业务取工程业务角色)', whyEn: 'Duty = marketing → opportunities, campaigns, tickets (via the project role)' },
    { duty: ['project_manager', 'engineer'], roles: ['eng_staff'], whyZh: '职责 = 项目经理 / 工程技术 → 工程单据,按参与项目共享', whyEn: 'Duty = project manager / engineer → project documents shared among project members' },
    { fn: ['engineering'], duty: ['staff'], roles: ['eng_staff'], whyZh: '工程项目部门的职员 → 工程单据', whyEn: 'Staff in a project department → project documents' },
    { fn: ['engineering'], level: ['head', 'supervisor'], roles: ['eng_settings'], whyZh: '工程项目负责人 / 主管 → 工程设置(劳务班组、机械设备)', whyEn: 'Engineering head / supervisor → engineering settings' },
  ],
  // 库管员:领料 / 退料单看全部,且看不到价格金额(核心角色 warehouse_keeper 的数据范围与字段权限)
  grantScopes: { warehouse_keeper: { material_issue: 'all', material_return: 'all' } },
  grantFieldPerms: {
    warehouse_keeper: Object.fromEntries(['material_issue', 'material_return'].flatMap((d) => ['price', 'amount', 'totalAmount', 'baseAmount'].map((f) => [`${d}.${f}`, 'hidden']))),
  },
  // 审批流模板(seed 读取清单生成 WfDefinition)
  workflows: [
    { docType: 'project_setup', nameZh: '项目立项审批', nameEn: 'Project Initiation Approval', steps: [leader, ceo(0)] },
    { docType: 'bid', nameZh: '投标报价审批', nameEn: 'Bid Approval', steps: [leader, ceo(0)] },
    { docType: 'main_contract', nameZh: '主合同审批', nameEn: 'Main Contract Approval', steps: [leader, fin, ceo(0)] },
    { docType: 'variation_order', nameZh: '变更签证审批', nameEn: 'Variation Order Approval', steps: [leader, fin, ceo(200_000)] },
    { docType: 'owner_measurement', nameZh: '业主计量审批', nameEn: 'Owner Measurement Approval', steps: [leader, fin] },
    { docType: 'sub_contract', nameZh: '分包合同审批', nameEn: 'Subcontract Approval', steps: [leader, fin, ceo(1_000_000)] },
    { docType: 'material_issue', nameZh: '工程领料审批', nameEn: 'Material Issue Approval', steps: [leader, keeper('库管员发料确认', 'Warehouse Issue')] },
    { docType: 'material_plan', nameZh: '材料需用计划审批', nameEn: 'Material Plan Approval', steps: [leader, fin] },
    { docType: 'material_return', nameZh: '退料审批', nameEn: 'Material Return Approval', steps: [leader, keeper('库管员收料确认', 'Warehouse Receipt')] },
    { docType: 'schedule_plan', nameZh: '进度计划审批', nameEn: 'Schedule Plan Approval', steps: [leader] },
    { docType: 'progress_report', nameZh: '进度填报审批', nameEn: 'Progress Report Approval', steps: [leader] },
    { docType: 'business_plan', nameZh: '项目经营计划审批', nameEn: 'Business Plan Approval', steps: [leader, fin] },
    { docType: 'final_settlement', nameZh: '竣工结算审批', nameEn: 'Final Settlement Approval', steps: [leader, fin, ceo(0)] },
    { docType: 'sub_final_settlement', nameZh: '分包竣工结算审批', nameEn: 'Subcontract Final Settlement Approval', steps: [leader, fin, ceo(0)] },
    { docType: 'retention_release', nameZh: '收回业主质保金审批', nameEn: 'Retention Recovery Approval', steps: [leader, fin] },
    { docType: 'sub_retention_release', nameZh: '退还分包质保金审批', nameEn: 'Subcontract Retention Release Approval', steps: [leader, fin] },
    { docType: 'cost_budget', nameZh: '成本预算审批', nameEn: 'Cost Budget Approval', steps: [leader, fin, ceo(0)] },
    { docType: 'labor_timesheet', nameZh: '劳务用工结算审批', nameEn: 'Labour Timesheet Approval', steps: [leader, fin] },
    { docType: 'equipment_usage', nameZh: '设备使用记录审批', nameEn: 'Equipment Usage Approval', steps: [leader, fin] },
    { docType: 'construction_log', nameZh: '施工日志审阅', nameEn: 'Construction Log Review', steps: [{ ...leader, nameZh: '项目负责人审阅', nameEn: 'Project Lead Review' }] },
    { docType: 'quality_inspection', nameZh: '质量检查', nameEn: 'Quality Inspection', steps: inspectFlow(false) },
    { docType: 'safety_inspection', nameZh: '安全检查', nameEn: 'Safety Inspection', steps: inspectFlow(true) },
    { docType: 'sub_variation', nameZh: '分包变更签证审批', nameEn: 'Subcontract Variation Approval', steps: [leader, fin, ceo(200_000)] },
    { docType: 'sub_settlement', nameZh: '对下结算审批', nameEn: 'Settlement Approval', steps: [leader, fin] },
  ],
  // 开通引导的推荐部门(核心合成,紧跟在 after 指定的部门之后)
  setupTemplates: [
    {
      code: 'ENG', nameZh: '工程部', nameEn: 'Engineering Department', function: 'engineering', need: ['eng_project'], after: 'FIN',
      positions: [p('ENG-MGR', '工程部经理', 'Engineering Manager', 'project_manager', 'head'), p('ENG-PM', '项目经理', 'Project Manager', 'project_manager', 'supervisor'), p('ENG-ENG', '工程师', 'Engineer', 'engineer')],
    },
  ],
  // 按运行时路径取,打包工具(前端自检脚本)不会把整个 Nest 模块拖进来
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  nest: () => require(join(__dirname, 'eng.module')).EngineeringModule,
});
