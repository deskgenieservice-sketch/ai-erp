// 运输行业包清单(行业包试点,设计见 docs/INDUSTRY-PACKS-DESIGN.md):core/load-packs 启动时最先加载。
// 只放清单数据;单据、记账规则(logistics.posting.ts)、基础资料(logistics.entities.ts)、权限点仍由运输模块自己注册。
import { join } from 'node:path';
import { registerPack } from '../../core/packs';
import { p } from '../setup/setup-templates';
import { leader, fin } from '../../core/wf-steps';

const DOCS = ['yd', 'pc', 'hd', 'fy', 'by']; // 运单、派车、回单、出车费用、维修保养
const VIEW = [...DOCS.map((d) => `logistics:${d}:view`), 'logistics:report:view'];
const ALL = [...VIEW, ...DOCS.map((d) => `logistics:${d}:create`)];

registerPack({
  key: 'logistics',
  sort: 70,
  modules: [
    {
      key: 'logistics', group: 'logistics', nameZh: '运输车队', nameEn: 'Fleet & Haulage', requires: ['vehicle'],
      descZh: '车辆证照、运价、运单派车回单、出车费用、维修保养', descEn: 'Vehicles, rates, waybills, trips, PODs, trip expenses, maintenance',
      linkZh: '回单签收确认运费收入,出车费用冲司机借支,维修保养计入车辆成本,都自动出凭证',
      linkEn: 'PODs recognise freight revenue, trip expenses clear driver advances, maintenance goes to vehicle cost, all with vouchers',
    },
  ],
  industries: [{ key: 'logistics', nameZh: '运输', nameEn: 'Logistics', modules: ['logistics', 'vehicle', 'attendance', 'payroll'], sort: 70 }],
  deptFunctions: [
    { key: 'fleet', nameZh: '车队 / 运输', nameEn: 'Fleet / Transport', keywords: ['车队', '运输', '物流', '调度', 'fleet', 'transport', 'haulage', 'logistics', 'dispatch'] },
  ],
  duties: [
    { key: 'dispatcher', nameZh: '调度', nameEn: 'Dispatcher', keywords: ['调度', '车队长', 'dispatcher', 'fleet manager', 'transport officer'] },
    { key: 'driver', nameZh: '司机', nameEn: 'Driver', keywords: ['司机', '驾驶员', 'driver'] },
  ],
  roles: [
    // 车队调度:运单、派车、回单、出车费用、维修保养;运输单据在本部门共享
    {
      code: 'fleet_staff', nameZh: '车队调度', nameEn: 'Fleet Dispatcher', description: '运单、派车、回单签收、出车费用、车辆维修保养;车辆 / 证照 / 运价维护;车队看板与单车单趟利润',
      permissions: [...ALL, 'vehicle:master:manage', 'masterdata:view'], dataScope: 'dept', sort: 19, module: 'logistics', functions: ['fleet'],
    },
    // 司机:只记出车费用(冲借支 / 垫付报销),看本人单据
    {
      code: 'fleet_driver', nameZh: '司机', nameEn: 'Driver', description: '记出车费用(油费、路桥费等)',
      permissions: ['logistics:fy:view', 'logistics:fy:create', 'logistics:pc:view'], dataScope: 'self', sort: 20, module: 'logistics', functions: ['fleet'],
    },
    {
      code: 'fleet_settings', nameZh: '运输设置', nameEn: 'Transport Settings', description: '设置包:车辆、车辆与司机证照、运价(推荐给车队负责人 / 主管)',
      permissions: ['logistics:master:manage', 'vehicle:master:manage', 'masterdata:view'], dataScope: 'self', sort: 35, module: 'logistics', functions: ['fleet'],
    },
  ],
  // 部门经理、财务、公司领导能看运输单据与报表(原写在 seed 核心角色里)
  grants: { dept_manager: VIEW, finance: VIEW, executive: VIEW },
  rules: [
    { duty: ['dispatcher'], roles: ['fleet_staff'], whyZh: '职责 = 调度 → 运单、派车、回单、车辆维护', whyEn: 'Duty = dispatcher → waybills, trips, PODs, vehicles' },
    { duty: ['driver'], roles: ['fleet_driver'], whyZh: '职责 = 司机 → 记出车费用', whyEn: 'Duty = driver → trip expenses' },
    { fn: ['fleet'], level: ['head', 'supervisor'], roles: ['fleet_settings'], whyZh: '车队负责人 / 主管 → 运输设置(车辆、证照、运价)', whyEn: 'Fleet head / supervisor → transport settings' },
  ],
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  // 按运行时路径取,打包工具(前端自检脚本)不会把整个 Nest 模块拖进来
  // 审批流模板(seed 读取清单生成 WfDefinition)
  workflows: [
    { docType: 'waybill', nameZh: '运单审批', nameEn: 'Waybill Approval', steps: [leader] },
    { docType: 'trip', nameZh: '派车审批', nameEn: 'Dispatch Approval', steps: [leader] },
    { docType: 'trip_pod', nameZh: '回单签收审批', nameEn: 'Proof of Delivery Approval', steps: [leader, fin] },
    { docType: 'trip_expense', nameZh: '出车费用审批', nameEn: 'Trip Expense Approval', steps: [leader, fin] },
    { docType: 'vehicle_service', nameZh: '车辆维修保养审批', nameEn: 'Vehicle Service Approval', steps: [leader, fin] },
  ],
  // 开通引导的推荐部门(核心合成,紧跟在 after 指定的部门之后)
  setupTemplates: [
    {
      code: 'FLT', nameZh: '车队', nameEn: 'Fleet', function: 'fleet', need: ['logistics'], after: 'HTL',
      positions: [p('FLT-MGR', '车队长', 'Fleet Manager', 'dispatcher', 'head'), p('FLT-DSP', '调度员', 'Dispatcher', 'dispatcher'), p('FLT-DRV', '司机', 'Driver', 'driver')],
    },
  ],
  nest: () => require(join(__dirname, 'logistics.module')).LogisticsModule,
});
