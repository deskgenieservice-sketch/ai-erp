// 演示数据:组织 / 角色(三员分立 + 业务角色)/ 人员 / 主数据 / 审批流 / 近 6 个月报销单
// 用法:pnpm db:seed(可重复执行:组织、角色、人员、主数据按唯一键 upsert;演示单据只在没有时生成)
// 正式上线(全新空库):pnpm db:seed:prod —— 只建系统必需的内容:一家公司、管理员、角色权限、审批流、会计科目、税码、币种与帐套,
//   不建演示人员 / 项目 / 往来单位 / 物料 / 仓库 / 单据。可用环境变量:
//   INIT_COMPANY_NAME(公司中文名,默认「本公司」)、INIT_COMPANY_NAME_EN、INIT_BASE_CURRENCY(本位币,默认 CNY)、
//   INIT_ADMIN_PASSWORD(管理员初始密码,不填则随机生成并打印一次;首次登录强制修改)
// 演示账号密码统一为 Demo@123,仅限开发环境
// 说明:使用说明导入知识库、检索索引重建在服务启动时自动完成(见 KbModule / MaintenanceModule)
import { config } from 'dotenv';
import { resolve } from 'node:path';
config({ path: resolve(__dirname, '../../../.env') });

import { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';

import { seedOrg } from './seed-org';
import { MODULE_KEYS, modulesForIndustries } from '../src/core/biz-modules';

const prisma = new PrismaClient();
/** 正式上线模式:不建任何演示数据 */
const PROD = process.env.SEED_MODE === 'prod' || process.argv.includes('--prod');
const D = (n: number) => new Prisma.Decimal(n);

// ---------------- 角色 ----------------
// 员工可发起的申请:报销、差旅、借款、业务支付、保证金,以及行政 / 人事 / 法务申请
// 「数据」板块(数据中心 / 分析看板 / 查数)只给超级管理员(权限 *),不进任何角色;需要时管理员可在角色权限里单独授予
const EMP = ['expense:claim:view', 'expense:claim:create', 'kb:view', 'iam:permreq:view', 'iam:permreq:create', ...['finance:travel', 'finance:loan', 'finance:payreq', 'finance:deposit', 'oa:seal', 'oa:supplies', 'oa:asset', 'hr:leave', 'hr:btrip', 'hr:trip', 'hr:hiring', 'legal:contract', 'legal:supp', 'legal:stop', 'legal:poa'].flatMap((p) => [`${p}:view`, `${p}:create`])];
// 人事单据:入职 / 调岗 / 离职
const HR_DOCS_ALL = ['hr:onboard', 'hr:transfer', 'hr:resign'].flatMap((p) => [`${p}:view`, `${p}:create`]);
const FIN_ALL = ['finance:voucher:view', 'finance:voucher:manage', 'finance:cashier', 'finance:asset:view', 'finance:asset:create'];
// 资金计划与预算:财务编预算、维护全部合同收付款计划、看资金预测;部门经理可编本部门预算、看执行;领导看
const FUND_ALL = ['finance:budget:view', 'finance:budget:create', 'finance:fundplan:view', 'finance:fundplan:edit'];
const FUND_MANAGER = ['finance:budget:view', 'finance:budget:create'];
const FUND_VIEW = ['finance:budget:view', 'finance:fundplan:view'];
/** 数据空间(查数、数据中心、数据分析):部门负责人看本部门及下级,公司领导看全公司(范围取角色的数据范围) */
const DATA_VIEW = ['ask:use', 'data:center', 'analytics:view'];
// 发票登记:业务员可登记销项 / 进项发票(财务审核),领导只看
const INVOICE_ALL = ['finance:invoice:view', 'finance:invoice:create'];
const TRADE_DOCS = ['qt', 'sc', 'pq', 'rq', 'po', 'gr', 'dn', 'sr', 'pt', 'pd', 'tr', 'lc', 'yj', 'ts', 'receipt', 'payment'];
const TRADE_VIEW = [...TRADE_DOCS.map((d) => `trade:${d}:view`), 'trade:stock:view'];
const TRADE_ALL = [...TRADE_VIEW, ...TRADE_DOCS.map((d) => `trade:${d}:create`)];
const ENG_DOCS = ['ps', 'bid', 'mc', 'vo', 'om', 'sub', 'svo', 'ss', 'mp', 'mi', 'mr', 'sp', 'pr', 'cl', 'qi', 'si', 'bp', 'fs', 'sfs', 'rr', 'srr', 'cb', 'lg', 'tb'];
const ENG_DOC_TYPES = ['project_setup', 'bid', 'main_contract', 'variation_order', 'owner_measurement', 'sub_contract', 'sub_variation', 'sub_settlement', 'material_plan', 'material_issue', 'material_return', 'schedule_plan', 'progress_report', 'construction_log', 'quality_inspection', 'safety_inspection', 'business_plan', 'final_settlement', 'sub_final_settlement', 'retention_release', 'sub_retention_release', 'cost_budget', 'labor_timesheet', 'equipment_usage'];
const ENG_VIEW = [...ENG_DOCS.map((d) => `eng:${d}:view`), 'eng:dashboard:view'];
// 项目人员不含项目看板(含毛利等经营数据,只给部门经理、财务、领导)
const ENG_ALL = [...ENG_DOCS.map((d) => `eng:${d}:view`), ...ENG_DOCS.map((d) => `eng:${d}:create`)];
// 制造:BOM、生产工单、生产领料、完工入库(缺料分析随生产工单查看权限)
const MFG_DOCS = ['bom', 'mo', 'll', 'tl', 'wg', 'bg', 'ft'];
const MFG_DOC_TYPES = ['bom', 'production_order', 'production_issue', 'production_return', 'production_receipt', 'work_report', 'cost_allocation'];
const MFG_VIEW = MFG_DOCS.map((d) => `mfg:${d}:view`);
const MFG_ALL = [...MFG_VIEW, ...MFG_DOCS.map((d) => `mfg:${d}:create`)];
// 门店运营底座(零售 / 餐饮 / 酒店 / 运输):销售日结单、会员储值单;门店日报;会员档案维护
const STORE_DOCS = ['rj', 'cz'];
const STORE_VIEW = [...STORE_DOCS.map((d) => `store:${d}:view`), 'store:report:view'];
const STORE_ALL = [...STORE_VIEW, ...STORE_DOCS.map((d) => `store:${d}:create`), 'store:member:manage'];
// 零售(零售 / 餐饮):调价单、促销单、门店要货单;商品毛利
const RETAIL_DOCS = ['tj', 'cx', 'yh'];
const RETAIL_VIEW = [...RETAIL_DOCS.map((d) => `retail:${d}:view`), 'retail:report:view'];
const RETAIL_ALL = [...RETAIL_VIEW, ...RETAIL_DOCS.map((d) => `retail:${d}:create`)];
// 餐饮(餐饮 / 酒店):中央厨房加工单、厨房领用单、团餐结算单;餐饮成本分析;团餐餐标维护
const CAT_DOCS = ['jg', 'ly', 'tc'];
const CAT_VIEW = [...CAT_DOCS.map((d) => `catering:${d}:view`), 'catering:report:view'];
const CAT_ALL = [...CAT_VIEW, ...CAT_DOCS.map((d) => `catering:${d}:create`)];
// 酒店(酒店):夜审日报;酒店经营指标;客房房型维护
const HOTEL_VIEW = ['hotel:ys:view', 'hotel:report:view'];
const HOTEL_ALL = [...HOTEL_VIEW, 'hotel:ys:create'];
// 员工宿舍(各行业通用):入住登记、退宿;床位看板与住宿费清单;宿舍房间维护
const DORM_VIEW = ['dorm:rz:view', 'dorm:ts:view', 'dorm:report:view'];
const DORM_ALL = [...DORM_VIEW, 'dorm:rz:create', 'dorm:ts:create'];
// 运输:运单、派车单、回单签收单、出车费用单、车辆维修保养单;车队看板与单车单趟利润;车辆 / 证照 / 运价维护
const LOG_DOCS = ['yd', 'pc', 'hd', 'fy', 'by'];
const LOG_VIEW = [...LOG_DOCS.map((d) => `logistics:${d}:view`), 'logistics:report:view'];
const LOG_ALL = [...LOG_VIEW, ...LOG_DOCS.map((d) => `logistics:${d}:create`)];
// 市场运营:商机、市场活动、客服工单(工程 / 贸易业务人员都可发起,部门经理与领导查看)
const MARKET_DOCS = ['opp', 'act', 'svc'];
const MARKET_VIEW = MARKET_DOCS.map((d) => `market:${d}:view`);
const MARKET_ALL = [...MARKET_VIEW, ...MARKET_DOCS.map((d) => `market:${d}:create`)];
// 库管员看不到入库/发货单的价格与金额、库存台账的结存单价与金额(字段权限示例)
const KEEPER_FIELDS = Object.fromEntries([
  ...['goods_receipt', 'delivery_note'].flatMap((d) => ['price', 'amount', 'totalAmount', 'baseAmount'].map((f) => [`${d}.${f}`, 'hidden'])),
  ['stock.avgCost', 'hidden'], ['stock.amount', 'hidden'],
  ...['material_issue', 'material_return'].flatMap((d) => ['price', 'amount', 'totalAmount', 'baseAmount'].map((f) => [`${d}.${f}`, 'hidden'])),
  // 退货 / 盘点 / 调拨 / 到岸费用:同样看不到价格金额与成本类列
  ...['production_issue', 'production_return', 'production_receipt'].flatMap((d) => ['price', 'amount', 'totalAmount', 'baseAmount', 'materialCost', 'labourCost', 'overheadCost'].map((f) => [`${d}.${f}`, 'hidden'])),
  ...['sales_return', 'purchase_return', 'stock_count', 'stock_transfer', 'landed_cost'].flatMap((d) => ['price', 'amount', 'totalAmount', 'baseAmount', 'netAmount', 'taxAmount', 'goodsValue', 'allocAmount', 'unitCost', 'diffAmount', 'gainAmount', 'lossAmount'].map((f) => [`${d}.${f}`, 'hidden'])),
]);
// 采购员:采购申请、询价、采购订单、采购退货、到岸费用;只看入库与库存(下单与验收分离)
const PURCHASER = [...['pq', 'rq', 'po', 'pt', 'lc'].flatMap((d) => [`trade:${d}:view`, `trade:${d}:create`]), 'trade:gr:view', 'trade:stock:view', 'masterdata:view'];
const ROLES = [
  { code: 'super_admin', nameZh: '超级管理员', nameEn: 'Super Administrator', description: '仅用于演示与初始化,生产环境应停用', permissions: ['*'], dataScope: 'all', sort: 0 },
  { code: 'sysadmin', nameZh: '系统管理员', nameEn: 'System Administrator', description: '三员之一:组织、用户、基础数据、系统配置、备份维护', permissions: ['system:org:manage', 'system:user:manage', 'system:theme', 'system:ai', 'system:integration', 'system:maintenance', 'system:workflow', 'system:coderule', 'system:print', 'system:customfield', 'masterdata:view', 'masterdata:manage', 'scm:settings', 'eng:settings', 'store:settings', 'retail:settings', 'kb:view', 'kb:manage'], dataScope: 'self', sort: 1 },
  { code: 'secadmin', nameZh: '安全管理员', nameEn: 'Security Administrator', description: '三员之一:定义角色、为用户分配角色', permissions: ['system:role:manage', 'system:role:assign'], dataScope: 'self', sort: 2 },
  { code: 'auditor', nameZh: '审计管理员', nameEn: 'Auditor', description: '三员之一:只读审计日志', permissions: ['system:audit'], dataScope: 'self', sort: 3 },
  { code: 'employee', nameZh: '普通员工', nameEn: 'Employee', description: '填报本人单据', permissions: EMP, dataScope: 'self', sort: 10 },
  { code: 'dept_manager', nameZh: '部门经理', nameEn: 'Department Manager', description: '审批并查看本部门及下级数据(含数据空间)', permissions: [...EMP, ...FUND_MANAGER, ...TRADE_VIEW, ...ENG_VIEW, ...MFG_VIEW, ...STORE_VIEW, ...RETAIL_VIEW, ...CAT_VIEW, ...HOTEL_VIEW, ...DORM_VIEW, ...LOG_VIEW, ...MARKET_VIEW, ...DATA_VIEW, 'eng:member:manage'], dataScope: 'deptTree', sort: 11 },
  { code: 'finance', nameZh: '财务人员', nameEn: 'Finance Staff', description: '财务审核,收付款,查看全部报销(设置类权限在「财务设置」包)', permissions: [...EMP, ...TRADE_VIEW, ...ENG_VIEW, ...MFG_VIEW, ...STORE_VIEW, ...RETAIL_VIEW, ...CAT_VIEW, ...HOTEL_VIEW, ...DORM_VIEW, ...LOG_VIEW, 'store:member:manage', 'trade:receipt:create', 'trade:payment:create', 'trade:yj:create', 'trade:ts:create', 'mfg:ft:create', ...FIN_ALL, ...FUND_ALL, ...INVOICE_ALL, 'masterdata:view', 'hr:payroll:view', 'payroll:manage'], dataScope: 'company', dataScopes: { expense_claim: 'all', travel_claim: 'all', loan_bill: 'all', payment_request: 'all', deposit_payment: 'all' }, sort: 12 },
  // 出纳:管钱不管账——日记账、银行对账、收付款,能看凭证但不能审核(不相容岗位分离)
  { code: 'cashier', nameZh: '出纳', nameEn: 'Cashier', description: '资金日报、日记账、银行流水导入与对账、收付款;不能审核凭证', permissions: [...EMP, 'trade:receipt:view', 'trade:receipt:create', 'trade:payment:view', 'trade:payment:create', 'finance:cashier', 'finance:voucher:view', 'masterdata:view'], dataScope: 'company', sort: 12 },
  { code: 'hr', nameZh: '人事专员', nameEn: 'HR Officer', description: '维护员工工资档案、生成并提交工资表、标记发放、导出银行文件;入职/调岗/离职、岗位任职、员工证件、印章台账;员工宿舍入住退宿', permissions: [...DORM_ALL, ...EMP, ...HR_DOCS_ALL, 'hr:employee:manage', 'office:seal:manage', 'hr:payroll:view', 'hr:payroll:create', 'payroll:manage', 'masterdata:view'], dataScope: 'self', dataScopes: Object.fromEntries(['payroll', 'hiring_request', 'leave_request', 'business_trip', 'overseas_trip', 'hr_onboard', 'hr_transfer', 'hr_resign'].map((d) => [d, 'all'])), sort: 15 },
  { code: 'executive', nameZh: '公司领导', nameEn: 'Executive', description: '查看全公司数据与分析', permissions: [...EMP, ...FUND_VIEW, ...TRADE_VIEW, ...ENG_VIEW, ...MFG_VIEW, ...STORE_VIEW, ...RETAIL_VIEW, ...CAT_VIEW, ...HOTEL_VIEW, ...DORM_VIEW, ...LOG_VIEW, ...MARKET_VIEW, ...DATA_VIEW, 'finance:voucher:view', 'finance:invoice:view'], dataScope: 'all', sort: 13 },
  // 工程单据按「参与项目」共享(项目成员互相可见,不论所在部门);其他单据(如报销)仍只看本人
  {
    code: 'eng_staff', nameZh: '工程项目人员', nameEn: 'Project Staff', description: '立项、投标、合同、计量、变更签证、分包结算、领料与进度;工程单据在项目成员间共享',
    permissions: [...ENG_ALL, ...MARKET_ALL, 'trade:pq:view', 'trade:pq:create', 'trade:gr:view', 'trade:gr:create', 'trade:stock:view', 'masterdata:view'], dataScope: 'self',
    dataScopes: Object.fromEntries([...ENG_DOC_TYPES, 'purchase_requisition', 'goods_receipt'].map((d) => [d, 'project'])), sort: 16,
  },
  // 生产计划员:编 BOM、开工单、领料、完工入库、看缺料并提采购申请;制造单据在项目成员间共享
  {
    code: 'mfg_staff', nameZh: '生产计划员', nameEn: 'Production Planner', description: '物料清单、生产工单、生产领料、完工入库、缺料分析与采购申请;制造单据在项目成员间共享',
    permissions: [...MFG_ALL, 'trade:pq:view', 'trade:pq:create', 'trade:po:view', 'trade:gr:view', 'trade:stock:view', 'masterdata:view'], dataScope: 'self',
    dataScopes: Object.fromEntries([...MFG_DOC_TYPES, 'purchase_requisition'].map((d) => [d, 'project'])), sort: 17,
  },
  // 门店店员:做日结、收储值、维护会员、看门店日报与库存;日结 / 储值单在本部门共享
  {
    code: 'store_staff', nameZh: '门店店员', nameEn: 'Store Staff', description: '销售日结、会员储值与会员档案、门店日报、库存查询;调价、促销、门店要货与调拨、商品毛利;菜品配方、中央厨房加工、厨房领用、团餐结算、餐饮成本分析',
    permissions: [...STORE_ALL, ...RETAIL_ALL, ...CAT_ALL, ...HOTEL_ALL, 'mfg:bom:view', 'mfg:bom:create', 'trade:stock:view', 'trade:tr:view', 'trade:tr:create', 'trade:pd:view', 'trade:pd:create', 'masterdata:view'], dataScope: 'dept', sort: 18,
  },
  // 车队调度:运单、派车、回单、出车费用、维修保养,维护车辆 / 证照 / 运价;运输单据在本部门共享
  {
    code: 'fleet_staff', nameZh: '车队调度', nameEn: 'Fleet Dispatcher', description: '运单、派车、回单签收、出车费用、车辆维修保养;车辆 / 证照 / 运价维护;车队看板与单车单趟利润',
    permissions: [...LOG_ALL, 'masterdata:view'], dataScope: 'dept', sort: 19,
  },
  // 司机:只记出车费用(冲借支 / 垫付报销),看本人单据
  { code: 'fleet_driver', nameZh: '司机', nameEn: 'Driver', description: '记出车费用(油费、路桥费等)', permissions: ['logistics:fy:view', 'logistics:fy:create', 'logistics:pc:view'], dataScope: 'self', sort: 20 },
  { code: 'trade_staff', nameZh: '贸易业务员', nameEn: 'Trade Staff', description: '报价、销售合同、采购、出入库、收付款全流程', permissions: [...TRADE_ALL, ...MARKET_ALL, ...INVOICE_ALL, 'masterdata:view'], dataScope: 'self', sort: 14 },
  { code: 'purchaser', nameZh: '采购员', nameEn: 'Buyer', description: '采购申请、询价、采购订单、采购退货、到岸费用;查看入库与库存(下单与验收分离)', permissions: [...EMP, ...PURCHASER], dataScope: 'self', sort: 22 },
  { code: 'warehouse_keeper', nameZh: '库管员', nameEn: 'Warehouse Keeper', description: '出入库、工程领料发料确认与库存查询;看不到价格金额(字段权限)', permissions: ['trade:gr:view', 'trade:gr:create', 'trade:dn:view', 'trade:dn:create', 'trade:sr:view', 'trade:pt:view', 'trade:pd:view', 'trade:pd:create', 'trade:tr:view', 'trade:tr:create', 'trade:stock:view', 'eng:mi:view', 'eng:mr:view', 'mfg:ll:view', 'mfg:tl:view', 'mfg:wg:view'], dataScope: 'dept', dataScopes: { material_issue: 'all', material_return: 'all', production_issue: 'all', production_return: 'all', production_receipt: 'all' }, fieldPerms: KEEPER_FIELDS, sort: 15 },
  // —— 设置包(权限分层 ARCHITECTURE §21 第 3 步):各模块的设置权限单独成包,不放进日常业务角色;
  //    岗位权限推荐只推荐给该模块部门的负责人 / 主管层级,管理员确认后生效。数据范围 self(看数范围取本人其他角色)
  { code: 'finance_settings', nameZh: '财务设置', nameEn: 'Finance Settings', description: '设置包:会计科目、资金账户、币种汇率、税码、国家参数、帐套与对接;往来单位 / 物料 / 项目档案维护(推荐给财务部门负责人 / 主管)', permissions: ['finance:settings', 'masterdata:view', 'masterdata:manage'], dataScope: 'self', sort: 30 },
  { code: 'hr_settings', nameZh: '人事行政设置', nameEn: 'HR & Admin Settings', description: '设置包:工资参数与工资档案、宿舍房间、合同类型与范本、知识库维护(推荐给人事行政部门负责人 / 主管)', permissions: ['payroll:settings', 'dorm:master:manage', 'legal:template:manage', 'kb:manage', 'masterdata:view'], dataScope: 'self', sort: 31 },
  { code: 'scm_settings', nameZh: '供应链设置', nameEn: 'Supply Chain Settings', description: '设置包:仓库、期初库存导入;往来单位 / 物料 / 项目档案维护(推荐给采购 / 仓储部门负责人 / 主管)', permissions: ['scm:settings', 'masterdata:view', 'masterdata:manage', 'trade:stock:view'], dataScope: 'self', sort: 32 },
  { code: 'eng_settings', nameZh: '工程设置', nameEn: 'Engineering Settings', description: '设置包:劳务班组、机械设备(推荐给工程项目部门负责人 / 主管)', permissions: ['eng:settings', 'masterdata:view'], dataScope: 'self', sort: 33 },
  { code: 'store_settings', nameZh: '门店设置', nameEn: 'Store Settings', description: '设置包:门店、收款渠道、门店商品上下限、团餐餐标、客房房型(推荐给门店 / 餐饮 / 酒店负责人 / 主管)', permissions: ['store:settings', 'retail:settings', 'catering:master:manage', 'hotel:master:manage', 'masterdata:view'], dataScope: 'self', sort: 34 },
  { code: 'fleet_settings', nameZh: '运输设置', nameEn: 'Transport Settings', description: '设置包:车辆、车辆与司机证照、运价(推荐给车队负责人 / 主管)', permissions: ['logistics:master:manage', 'masterdata:view'], dataScope: 'self', sort: 35 },
];

// ---------------- 人员 ----------------
const USERS = [
  { username: 'admin', nameZh: '超级管理员', nameEn: 'Super Admin', dept: 'OFF', position: '管理员', roles: ['super_admin'] },
  { username: 'sysadmin', nameZh: '系统管理员', nameEn: 'Sys Admin', dept: 'OFF', position: '信息化专员', roles: ['sysadmin'] },
  { username: 'secadmin', nameZh: '安全管理员', nameEn: 'Sec Admin', dept: 'OFF', position: '信息安全专员', roles: ['secadmin'] },
  { username: 'auditor', nameZh: '审计管理员', nameEn: 'Auditor', dept: 'OFF', position: '内审专员', roles: ['auditor'] },
  { username: 'zhoushi', nameZh: '周十', nameEn: 'Zhou Shi', dept: 'OFF', position: '总经理', roles: ['executive'] },
  { username: 'zhangsan', nameZh: '张三', nameEn: 'Zhang San', dept: 'ENG', position: '项目工程师', roles: ['employee', 'eng_staff'] },
  { username: 'lisi', nameZh: '李四', nameEn: 'Li Si', dept: 'ENG', position: '部门经理', roles: ['dept_manager', 'eng_staff'] },
  { username: 'chenba', nameZh: '陈八', nameEn: 'Chen Ba', dept: 'ENG-ABJ', position: '现场工程师', roles: ['employee', 'eng_staff'] },
  { username: 'wangwu', nameZh: '王五', nameEn: 'Wang Wu', dept: 'FIN', position: '财务主管', roles: ['finance', 'finance_settings'] },
  { username: 'qianqi', nameZh: '钱七', nameEn: 'Qian Qi', dept: 'FIN', position: '会计', roles: ['finance'] },
  { username: 'liushier', nameZh: '刘十二', nameEn: 'Liu Shier', dept: 'FIN', position: '出纳', roles: ['cashier'] },
  { username: 'zhaoliu', nameZh: '赵六', nameEn: 'Zhao Liu', dept: 'TRD', position: '贸易经理', roles: ['dept_manager', 'trade_staff'] },
  { username: 'sunjiu', nameZh: '孙九', nameEn: 'Sun Jiu', dept: 'TRD', position: '外贸业务员', roles: ['employee', 'trade_staff'] },
  { username: 'chenshisan', nameZh: '陈十三', nameEn: 'Chen Shisan', dept: 'OFF', position: '人事专员', roles: ['employee', 'hr', 'hr_settings'] },
  { username: 'zhengshiyi', nameZh: '郑十一', nameEn: 'Zheng Shiyi', dept: 'TRD', position: '库管员', roles: ['employee', 'warehouse_keeper'] },
  // 制造公司(独立公司,不在集团下):生产部经理审批,公司自己的会计做财务审核
  { username: 'fengshiwu', nameZh: '冯十五', nameEn: 'Feng Shiwu', dept: 'CTMFG-PRD', position: '生产计划员', roles: ['employee', 'mfg_staff'] },
  { username: 'chushiliu', nameZh: '褚十六', nameEn: 'Chu Shiliu', dept: 'CTMFG-PRD', position: '生产部经理', roles: ['dept_manager', 'mfg_staff'] },
  { username: 'weishiqi', nameZh: '卫十七', nameEn: 'Wei Shiqi', dept: 'CTMFG-FIN', position: '会计', roles: ['finance'] },
  // 商业公司(零售 + 餐饮,独立公司):店长审批,公司自己的会计做财务审核
  { username: 'yanshiba', nameZh: '严十八', nameEn: 'Yan Shiba', dept: 'CTSVC-STORE', position: '店长', roles: ['dept_manager', 'store_staff', 'store_settings'] },
  { username: 'huashijiu', nameZh: '华十九', nameEn: 'Hua Shijiu', dept: 'CTSVC-STORE', position: '店员', roles: ['employee', 'store_staff'] },
  { username: 'jinershi', nameZh: '金二十', nameEn: 'Jin Ershi', dept: 'CTSVC-FIN', position: '会计', roles: ['finance'] },
  { username: 'wuershiyi', nameZh: '吴二十一', nameEn: 'Wu Ershiyi', dept: 'CTSVC-STORE', position: '配送中心库管', roles: ['employee', 'warehouse_keeper'] },
  // 运输公司(独立公司):车队长审批,公司自己的会计做财务审核
  { username: 'shenershier', nameZh: '沈二十二', nameEn: 'Shen Ershier', dept: 'CTLOG-FLEET', position: '车队长', roles: ['dept_manager', 'fleet_staff', 'fleet_settings'] },
  { username: 'hanershisan', nameZh: '韩二十三', nameEn: 'Han Ershisan', dept: 'CTLOG-FLEET', position: '调度员', roles: ['employee', 'fleet_staff'] },
  { username: 'yangershisi', nameZh: '杨二十四', nameEn: 'Yang Ershisi', dept: 'CTLOG-FLEET', position: '司机', roles: ['employee', 'fleet_driver'] },
  { username: 'zhuershiwu', nameZh: '朱二十五', nameEn: 'Zhu Ershiwu', dept: 'CTLOG-FIN', position: '会计', roles: ['finance'] },
];

async function main() {
  if (PROD) return mainProd();
  const pwd = await bcrypt.hash('Demo@123', 10);

  // —— 组织:集团 + 工程公司 + 贸易公司(各自独立记账);财务部、综合办公室为集团共享服务 ——
  const group = await prisma.org.upsert({
    where: { code: 'GROUP' }, update: {},
    create: { code: 'GROUP', type: 'company', industries: [], modules: MODULE_KEYS, nameZh: '示例集团', nameEn: 'Demo Group', sort: 0 },
  });
  const company = await prisma.org.upsert({
    where: { code: 'HQ' }, update: {},
    create: { code: 'HQ', type: 'company', industries: ['engineering'], modules: modulesForIndustries(['engineering']), nameZh: '示例国际工程有限公司', nameEn: 'Demo International Engineering Co., Ltd.', parentId: group.id, sort: 1 },
  });
  const tradeCo = await prisma.org.upsert({
    where: { code: 'TRDCO' }, update: {},
    create: { code: 'TRDCO', type: 'company', industries: ['trade'], modules: modulesForIndustries(['trade']), nameZh: '示例国际贸易有限公司', nameEn: 'Demo International Trading Co., Ltd.', parentId: group.id, sort: 2 },
  });
  // 制造公司:独立法人(不挂集团),多公司隔离的演示数据(company-test 复用同一编码)
  const mfgCo = await prisma.org.upsert({
    where: { code: 'CTMFG' }, update: {},
    create: { code: 'CTMFG', type: 'company', industries: ['manufacturing'], modules: modulesForIndustries(['manufacturing']), nameZh: '示例制造有限公司', nameEn: 'Demo Manufacturing Co., Ltd.', sort: 50 },
  });
  const svcCo = await prisma.org.upsert({
    where: { code: 'CTSVC' }, update: {},
    create: { code: 'CTSVC', type: 'company', industries: ['retail', 'catering'], modules: modulesForIndustries(['retail', 'catering']), nameZh: '示例商业有限公司', nameEn: 'Demo Retail & Catering Co., Ltd.', sort: 60 },
  });
  const logCo = await prisma.org.upsert({
    where: { code: 'CTLOG' }, update: {},
    create: { code: 'CTLOG', type: 'company', industries: ['logistics'], modules: modulesForIndustries(['logistics']), nameZh: '示例物流运输有限公司', nameEn: 'Demo Haulage & Logistics Co., Ltd.', sort: 70 },
  });
  const deptDefs = [
    { code: 'ENG', nameZh: '海外工程部', nameEn: 'Overseas Engineering Dept.', sort: 1, parent: 'HQ' },
    { code: 'ENG-ABJ', nameZh: '阿布贾项目部', nameEn: 'Abuja Project Office', sort: 1, parent: 'ENG' },
    { code: 'TRD', nameZh: '国际贸易部', nameEn: 'International Trade Dept.', sort: 2, parent: 'TRDCO' },
    { code: 'FIN', nameZh: '财务部', nameEn: 'Finance Dept.', sort: 3, parent: 'GROUP' },
    { code: 'OFF', nameZh: '综合办公室', nameEn: 'General Office', sort: 4, parent: 'GROUP' },
    { code: 'CTMFG-PRD', nameZh: '生产部', nameEn: 'Production', sort: 1, parent: 'CTMFG' },
    { code: 'CTMFG-FIN', nameZh: '财务部', nameEn: 'Finance', sort: 2, parent: 'CTMFG' },
    { code: 'CTSVC-STORE', nameZh: '门店运营部', nameEn: 'Store Operations', sort: 1, parent: 'CTSVC' },
    { code: 'CTSVC-FIN', nameZh: '财务部', nameEn: 'Finance', sort: 2, parent: 'CTSVC' },
    { code: 'CTLOG-FLEET', nameZh: '车队', nameEn: 'Fleet', sort: 1, parent: 'CTLOG' },
    { code: 'CTLOG-FIN', nameZh: '财务部', nameEn: 'Finance', sort: 2, parent: 'CTLOG' },
  ];
  const org: Record<string, string> = { GROUP: group.id, HQ: company.id, TRDCO: tradeCo.id, CTMFG: mfgCo.id, CTSVC: svcCo.id, CTLOG: logCo.id };
  for (const d of deptDefs) {
    const { parent, ...data } = d;
    const o = await prisma.org.upsert({ where: { code: d.code }, update: { parentId: org[parent] }, create: { ...data, type: 'dept', parentId: org[parent] } });
    org[d.code] = o.id;
  }

  // —— 角色 ——
  for (const r of ROLES) {
    const data = { ...r, dataScopes: (r as { dataScopes?: object }).dataScopes ?? {}, fieldPerms: (r as { fieldPerms?: object }).fieldPerms ?? {}, isSystem: true };
    await prisma.role.upsert({ where: { code: r.code }, update: data, create: data });
  }
  // 旧版本(P0)的角色编码,迁移后删除
  await prisma.role.deleteMany({ where: { code: { in: ['admin'] } } });

  // —— 人员 ——
  const uid: Record<string, string> = {};
  for (const u of USERS) {
    const row = await prisma.user.upsert({
      where: { username: u.username },
      update: { deptId: org[u.dept], position: u.position, nameZh: u.nameZh, nameEn: u.nameEn },
      create: { username: u.username, passwordHash: pwd, nameZh: u.nameZh, nameEn: u.nameEn, position: u.position, deptId: org[u.dept] },
    });
    uid[u.username] = row.id;
    // 演示收款银行卡(只给还没有卡的人补一张 CNY 默认卡,不覆盖已维护的)
    if (!['admin', 'sysadmin', 'secadmin', 'auditor'].includes(u.username) && !(await prisma.userBankCard.count({ where: { userId: row.id } }))) {
      const n = String(Object.keys(uid).length).padStart(2, '0');
      await prisma.userBankCard.create({ data: { userId: row.id, currency: 'CNY', bankName: '中国工商银行天津分行', accountName: u.nameZh, accountNo: `6222 0203 1000 00${n}`, isDefault: true } });
    }
    const roleRows = await prisma.role.findMany({ where: { code: { in: u.roles } } });
    await prisma.userRole.deleteMany({ where: { userId: row.id } });
    await prisma.userRole.createMany({ data: roleRows.map((r) => ({ userId: row.id, roleId: r.id })) });
  }
  const leaders: Record<string, string> = { GROUP: 'zhoushi', HQ: 'zhoushi', TRDCO: 'zhaoliu', ENG: 'lisi', 'ENG-ABJ': 'lisi', TRD: 'zhaoliu', FIN: 'wangwu', OFF: 'zhoushi', CTMFG: 'chushiliu', 'CTMFG-PRD': 'chushiliu', 'CTMFG-FIN': 'weishiqi', CTSVC: 'yanshiba', 'CTSVC-STORE': 'yanshiba', 'CTSVC-FIN': 'jinershi', CTLOG: 'shenershier', 'CTLOG-FLEET': 'shenershier', 'CTLOG-FIN': 'zhuershiwu' };
  for (const [code, user] of Object.entries(leaders)) await prisma.org.update({ where: { id: org[code] }, data: { leaderId: uid[user] } });

  // —— 币种(汇率为演示值)——
  const currencies = [
    { code: 'CNY', nameZh: '人民币', nameEn: 'Chinese Yuan', symbol: '¥', rateToBase: 1, isBase: true, sort: 1 },
    { code: 'USD', nameZh: '美元', nameEn: 'US Dollar', symbol: '$', rateToBase: 7.1, sort: 2 },
    { code: 'EUR', nameZh: '欧元', nameEn: 'Euro', symbol: '€', rateToBase: 7.7, sort: 3 },
    { code: 'NGN', nameZh: '尼日利亚奈拉', nameEn: 'Nigerian Naira', symbol: '₦', rateToBase: 0.0046, sort: 4 },
    { code: 'GHS', nameZh: '加纳塞地', nameEn: 'Ghanaian Cedi', symbol: '₵', rateToBase: 0.46, sort: 5 },
  ];
  for (const c of currencies) await prisma.currency.upsert({ where: { code: c.code }, update: {}, create: c });
  await seedRest(org, uid);
}

/** 演示与正式两种模式共用:角色之后的审批流等 */
async function seedRest(org: Record<string, string>, uid: Record<string, string>) {


  if (!PROD) {
  // —— 项目 ——
  // 项目统一编码 PJ + 年份 + 流水;老版本的 PRJ-xxx 编码首次运行时改为 PJ 编码
  const projects = [
    { code: 'PJ20260001', old: 'PRJ-ENG-001', nameZh: '阿布贾住宅总承包项目', nameEn: 'Abuja Residential EPC Project', kind: 'engineering' },
    { code: 'PJ20260002', old: 'PRJ-ENG-002', nameZh: '拉各斯物流仓储项目', nameEn: 'Lagos Logistics Warehouse Project', kind: 'engineering' },
    { code: 'PJ20260003', old: 'PRJ-TRD-001', nameZh: '钢材出口贸易(2026)', nameEn: 'Steel Export Trade (2026)', kind: 'trade' },
    { code: 'PJ20260004', old: 'PRJ-TRD-002', nameZh: '工程机械进口代理', nameEn: 'Construction Machinery Import Agency', kind: 'trade' },
  ];
  for (const { old, ...p } of projects) {
    const legacy = await prisma.project.findUnique({ where: { code: old } });
    if (legacy) await prisma.project.update({ where: { id: legacy.id }, data: { code: p.code } });
    else await prisma.project.upsert({ where: { code: p.code }, update: {}, create: p });
  }
  // 其他非 PJ 编码的项目(早期测试数据)依次补发 PJ 编码
  let pjSeq = Math.max(4, ...(await prisma.project.findMany({ where: { code: { startsWith: 'PJ2026' } } })).map((p) => Number(p.code.slice(6)) || 0));
  for (const p of await prisma.project.findMany({ where: { NOT: { code: { startsWith: 'PJ' } } }, orderBy: { createdAt: 'asc' } })) {
    pjSeq += 1;
    await prisma.project.update({ where: { id: p.id }, data: { code: `PJ2026${String(pjSeq).padStart(4, '0')}` } });
  }
  // 制造项目(生产工单挂这里核算成本);按名称判断是否已建,编号顺延
  const mfgProject = { nameZh: '配电箱批量生产(2026)', nameEn: 'Distribution Box Production (2026)', kind: 'manufacturing' };
  // 门店经营项目(门店日结、储值的凭证挂这里核算)
  const storeProject = { nameZh: '阿布贾一号店经营', nameEn: 'Abuja Store 1 Operations', kind: 'store' };
  // 运输经营项目(车队的运费收入与运输成本挂这里核算)
  const fleetProject = { nameZh: '阿布贾车队运输经营', nameEn: 'Abuja Fleet Operations', kind: 'logistics' };
  // 餐饮经营项目:中餐厅、工地食堂(团餐)
  const restProject = { nameZh: '阿布贾中餐厅经营', nameEn: 'Abuja Chinese Restaurant Operations', kind: 'store' };
  const canteenProject = { nameZh: '工地食堂团餐经营', nameEn: 'Site Canteen Operations', kind: 'store' };
  const hotelProject = { nameZh: '阿布贾商务酒店经营', nameEn: 'Abuja Business Hotel Operations', kind: 'store' };
  for (const p of [mfgProject, storeProject, fleetProject, restProject, canteenProject, hotelProject]) {
    if (await prisma.project.findFirst({ where: { nameZh: p.nameZh, kind: p.kind } })) continue;
    pjSeq += 1;
    await prisma.project.create({ data: { ...p, code: `PJ2026${String(pjSeq).padStart(4, '0')}` } });
  }
  await prisma.docSequence.upsert({ where: { key: 'PJ2026' }, create: { key: 'PJ2026', value: pjSeq }, update: { value: pjSeq } });

  // —— 往来单位 / 物料 ——
  const partners = [
    { code: 'C-NG-001', nameZh: '阿布贾联邦首都区开发署', nameEn: 'FCT Development Authority, Abuja', kinds: ['customer'], country: 'Nigeria', contact: 'Musa Ibrahim' },
    { code: 'C-GH-001', nameZh: '阿克拉建材贸易公司', nameEn: 'Accra Building Materials Trading Ltd.', kinds: ['customer'], country: 'Ghana', contact: 'Kwame Mensah' },
    { code: 'S-CN-001', nameZh: '唐山钢铁集团有限公司', nameEn: 'Tangshan Iron & Steel Group Co., Ltd.', kinds: ['supplier'], country: 'China', contact: '刘经理' },
    { code: 'S-NG-001', nameZh: '拉各斯本地劳务分包公司', nameEn: 'Lagos Local Labour Subcontractor Ltd.', kinds: ['subcontractor', 'supplier'], country: 'Nigeria', contact: 'Chinedu Okafor' },
    // 销售佣金:代理商;出口退税:收款单的付款方(税务机关,收款单付款方必填)
    { code: 'A-NG-001', nameZh: '拉各斯销售代理公司', nameEn: 'Lagos Sales Agency Ltd.', kinds: ['agent'], country: 'Nigeria', contact: 'Tunde Bello' },
    { code: 'TAX-REFUND', nameZh: '国家税务局(出口退税)', nameEn: 'State Taxation Administration (export VAT refund)', kinds: ['customer', 'supplier'], country: 'China' },
  ];
  for (const p of partners) await prisma.partner.upsert({ where: { code: p.code }, update: {}, create: p });
  const items = [
    { code: 'M-STL-001', nameZh: '热轧带肋钢筋 HRB400', nameEn: 'Hot-rolled Ribbed Rebar HRB400', spec: 'Φ12mm', uom: 't', category: '钢材', hsCode: '7214200000', refundRate: 13 },
    { code: 'M-CEM-001', nameZh: '普通硅酸盐水泥 P.O 42.5', nameEn: 'Ordinary Portland Cement P.O 42.5', spec: '50kg/袋', uom: 'bag', category: '水泥', hsCode: '2523290000' },
    { code: 'M-EQP-001', nameZh: '履带式液压挖掘机', nameEn: 'Crawler Hydraulic Excavator', spec: '20t', uom: 'set', category: '工程机械', hsCode: '8429521200' },
    { code: 'M-ELE-001', nameZh: '铜芯电力电缆 YJV', nameEn: 'Copper Power Cable YJV', spec: '3×95+1×50', uom: 'm', category: '电气', hsCode: '8544492100', refundRate: 13 },

    // 制造演示:产品配电箱 = 钢板箱体 + 断路器 + 铜排(BOM 在界面编制)
    { code: 'P-DB-001', nameZh: '低压配电箱 XL-21', nameEn: 'LV Distribution Box XL-21', spec: '800×600×250', uom: 'set', category: '产成品', hsCode: '8537109090', refundRate: 13 },
    { code: 'M-STL-002', nameZh: '冷轧钢板', nameEn: 'Cold-rolled Steel Sheet', spec: '1.5mm', uom: 'kg', category: '钢材', hsCode: '7209170000' },
    { code: 'M-BRK-001', nameZh: '塑壳断路器', nameEn: 'Moulded Case Circuit Breaker', spec: '250A 3P', uom: 'pc', category: '电气', hsCode: '8536200000' },
    // 门店演示:零售商品 + 不管库存的服务项目
    { code: 'R-WAT-001', nameZh: '瓶装饮用水', nameEn: 'Bottled Water', spec: '500ml', uom: 'btl', category: '零售商品' },
    { code: 'R-RCE-001', nameZh: '大米', nameEn: 'Rice', spec: '5kg', uom: 'bag', category: '零售商品' },
    { code: 'SV-DEL-001', nameZh: '送货服务费', nameEn: 'Delivery Service Fee', uom: 'time', category: '服务', isService: true },
    { code: 'M-CUB-001', nameZh: '铜排', nameEn: 'Copper Busbar', spec: 'TMY 40×4', uom: 'kg', category: '电气', hsCode: '7407100000' },
  ];
  for (const it of items) await prisma.item.upsert({ where: { code: it.code }, update: {}, create: it });
  }

  await seedFinance();

  // —— 项目成员:按立项单补齐(立项人 + 项目经理),可重复执行 ——
  for (const ps of await prisma.projectSetup.findMany({ where: { status: 'approved', projectId: { not: null } }, select: { projectId: true, createdById: true } })) {
    await prisma.projectMember.upsert({ where: { projectId_userId: { projectId: ps.projectId!, userId: ps.createdById } }, create: { projectId: ps.projectId!, userId: ps.createdById }, update: {} });
  }
  for (const p of await prisma.project.findMany({ where: { managerId: { not: null } }, select: { id: true, managerId: true } })) {
    await prisma.projectMember.upsert({ where: { projectId_userId: { projectId: p.id, userId: p.managerId! } }, create: { projectId: p.id, userId: p.managerId!, role: 'manager' }, update: { role: 'manager' } });
  }
  // 演示:阿布贾项目部的陈八参与阿布贾住宅项目
  const abujaProject = await prisma.project.findUnique({ where: { code: 'PJ20260001' } });
  const chenba = await prisma.user.findUnique({ where: { username: 'chenba' } });
  if (abujaProject && chenba) {
    await prisma.projectMember.upsert({ where: { projectId_userId: { projectId: abujaProject.id, userId: chenba.id } }, create: { projectId: abujaProject.id, userId: chenba.id }, update: {} });
  }

  // —— 仓库 ——
  if (!PROD) {
  const warehouses = [
    { code: 'WH-TJ', nameZh: '天津港保税仓', nameEn: 'Tianjin Port Bonded Warehouse', location: '天津市滨海新区' },
    { code: 'WH-LOS', nameZh: '拉各斯仓库', nameEn: 'Lagos Warehouse', location: 'Apapa, Lagos, Nigeria' },
    { code: 'WH-ABJ-S1', nameZh: '阿布贾一号店仓', nameEn: 'Abuja Store 1 Stockroom', location: 'Wuse 2, Abuja, Nigeria' },
    { code: 'WH-ABJ-DC', nameZh: '阿布贾配送中心', nameEn: 'Abuja Distribution Centre', location: 'Idu Industrial Area, Abuja, Nigeria' },
    { code: 'WH-ABJ-R1', nameZh: '中餐厅厨房仓', nameEn: 'Restaurant Kitchen Store', location: 'Maitama, Abuja, Nigeria' },
    { code: 'WH-ABJ-CK', nameZh: '中央厨房', nameEn: 'Central Kitchen', location: 'Idu Industrial Area, Abuja, Nigeria' },
  ];
  for (const w of warehouses) await prisma.warehouse.upsert({ where: { code: w.code }, update: {}, create: w });

  // —— 门店运营:演示门店与收款渠道(清算科目:现金 1001、刷卡 / 移动支付 1012 收单待结算、转账 1002)——
  const storeWh = await prisma.warehouse.findUnique({ where: { code: 'WH-ABJ-S1' } });
  const storePj = await prisma.project.findFirst({ where: { nameZh: '阿布贾一号店经营', kind: 'store' } });
  if (storeWh && storePj && org['CTSVC-STORE']) {
    await prisma.store.upsert({
      where: { code: 'ST001' }, update: {},
      create: { code: 'ST001', nameZh: '阿布贾一号店', nameEn: 'Abuja Store 1', kind: 'retail', deptId: org['CTSVC-STORE'], warehouseId: storeWh.id, projectId: storePj.id, consume: 'item', address: 'Wuse 2, Abuja' },
    });
  }
  // —— 餐饮:中餐厅(日结按配方扣原料)、工地食堂(团餐,与中央厨房共用仓库)、团餐客户与餐标 ——
  const restWh = await prisma.warehouse.findUnique({ where: { code: 'WH-ABJ-R1' } });
  const kitchenWh = await prisma.warehouse.findUnique({ where: { code: 'WH-ABJ-CK' } });
  const restPj = await prisma.project.findFirst({ where: { nameZh: '阿布贾中餐厅经营', kind: 'store' } });
  const canteenPj = await prisma.project.findFirst({ where: { nameZh: '工地食堂团餐经营', kind: 'store' } });
  if (restWh && kitchenWh && restPj && canteenPj && org['CTSVC-STORE']) {
    await prisma.store.upsert({
      where: { code: 'REST01' }, update: {},
      create: { code: 'REST01', nameZh: '阿布贾中餐厅', nameEn: 'Abuja Chinese Restaurant', kind: 'catering', deptId: org['CTSVC-STORE'], warehouseId: restWh.id, projectId: restPj.id, consume: 'recipe', address: 'Maitama, Abuja' },
    });
    const canteen = await prisma.store.upsert({
      where: { code: 'CANTEEN01' }, update: {},
      create: { code: 'CANTEEN01', nameZh: '工地食堂', nameEn: 'Site Canteen', kind: 'canteen', deptId: org['CTSVC-STORE'], warehouseId: kitchenWh.id, projectId: canteenPj.id, consume: 'none', address: 'Idu, Abuja' },
    });
    const camp = await prisma.partner.upsert({
      where: { code: 'C-NG-011' }, update: {},
      create: { code: 'C-NG-011', nameZh: '阿布贾项目营地(团餐客户)', nameEn: 'Abuja Project Camp', kinds: ['customer'], country: 'Nigeria', contact: '营地行政' },
    });
    if (!(await prisma.mealRate.count({ where: { customerId: camp.id } }))) {
      await prisma.mealRate.createMany({
        data: [['breakfast', 1500], ['lunch', 3000], ['dinner', 3000]].map(([mealType, price]) => ({ customerId: camp.id, storeId: canteen.id, mealType: String(mealType), price: Number(price), currency: 'NGN', startDate: new Date('2026-01-01') })),
      });
    }
  }
  // —— 酒店:商业公司加开酒店行业;演示酒店、房费服务项目、房型 ——
  const svcOrg = await prisma.org.findUnique({ where: { code: 'CTSVC' } });
  if (svcOrg && !svcOrg.industries.includes('hospitality')) await prisma.org.update({ where: { id: svcOrg.id }, data: { industries: [...svcOrg.industries, 'hospitality'], modules: modulesForIndustries([...svcOrg.industries, 'hospitality']) } });
  const hotelPj = await prisma.project.findFirst({ where: { nameZh: '阿布贾商务酒店经营', kind: 'store' } });
  if (hotelPj && org['CTSVC-STORE']) {
    const hotel = await prisma.store.upsert({
      where: { code: 'HOTEL01' }, update: {},
      create: { code: 'HOTEL01', nameZh: '阿布贾商务酒店', nameEn: 'Abuja Business Hotel', kind: 'hotel', deptId: org['CTSVC-STORE'], projectId: hotelPj.id, consume: 'none', address: 'Central Business District, Abuja' },
    });
    const types = [
      { code: 'STD', nameZh: '标准间', nameEn: 'Standard Room', roomCount: 40, rackRate: 65000, sort: 1 },
      { code: 'DLX', nameZh: '豪华间', nameEn: 'Deluxe Room', roomCount: 12, rackRate: 95000, sort: 2 },
      { code: 'STE', nameZh: '套房', nameEn: 'Suite', roomCount: 4, rackRate: 180000, sort: 3 },
    ];
    for (const t of types) {
      const item = await prisma.item.upsert({
        where: { code: `RM-${t.code}` }, update: {},
        create: { code: `RM-${t.code}`, nameZh: `${t.nameZh}房费`, nameEn: `${t.nameEn} Charge`, uom: 'night', isService: true },
      });
      await prisma.roomType.upsert({ where: { storeId_code: { storeId: hotel.id, code: t.code } }, update: {}, create: { ...t, storeId: hotel.id, itemId: item.id } });
    }
  }
  // —— 员工宿舍:阿布贾营地 A 栋(综合办公室管理)——
  if (org.OFF && !(await prisma.dormRoom.count())) {
    await prisma.dormRoom.createMany({
      data: [['A101', 4, 'male'], ['A102', 4, 'male'], ['A103', 2, 'female']].map(([roomNo, beds, gender]) => ({
        building: '阿布贾营地 A 栋', roomNo: String(roomNo), beds: Number(beds), gender: String(gender), monthlyRate: 30000, currency: 'NGN', deptId: org.OFF,
      })),
    });
  }
  const channels = [
    { code: 'CASH', nameZh: '现金', nameEn: 'Cash', kind: 'cash', accountCode: '1001', feeRate: 0, sort: 1 },
    { code: 'POS', nameZh: '刷卡(POS 机)', nameEn: 'Card (POS terminal)', kind: 'card', accountCode: '1012', feeRate: 0.5, sort: 2 },
    { code: 'TRANSFER', nameZh: '银行转账', nameEn: 'Bank Transfer', kind: 'transfer', accountCode: '1002', feeRate: 0, sort: 3 },
    { code: 'MOBILE', nameZh: '移动支付', nameEn: 'Mobile Payment', kind: 'mobile', accountCode: '1012', feeRate: 0.3, sort: 4 },
    { code: 'CREDIT', nameZh: '挂账(企业客户)', nameEn: 'On Account', kind: 'credit', accountCode: null, feeRate: 0, sort: 5 },
    { code: 'MEMBER', nameZh: '会员储值', nameEn: 'Member Balance', kind: 'prepaid', accountCode: null, feeRate: 0, sort: 6 },
  ];
  for (const c of channels) await prisma.paymentChannel.upsert({ where: { code: c.code }, update: {}, create: c });

  // —— 运输:演示车辆(2 台自有 + 1 台外协)、证照、运价、客户与修理厂 ——
  const fleetPj = await prisma.project.findFirst({ where: { nameZh: '阿布贾车队运输经营', kind: 'logistics' } });
  if (fleetPj && org['CTLOG-FLEET']) {
    const owner = await prisma.partner.upsert({
      where: { code: 'S-NG-010' }, update: {},
      create: { code: 'S-NG-010', nameZh: 'Musa 个体车主', nameEn: 'Musa Haulage (owner-driver)', kinds: ['supplier'], country: 'Nigeria', contact: 'Musa Ibrahim' },
    });
    await prisma.partner.upsert({
      where: { code: 'S-NG-011' }, update: {},
      create: { code: 'S-NG-011', nameZh: '阿布贾卡车修理厂', nameEn: 'Abuja Truck Workshop', kinds: ['supplier'], country: 'Nigeria', contact: 'Emeka Obi' },
    });
    const shipper = await prisma.partner.upsert({
      where: { code: 'C-NG-010' }, update: {},
      create: { code: 'C-NG-010', nameZh: '阿布贾水泥经销公司', nameEn: 'Abuja Cement Distributors Ltd.', kinds: ['customer'], country: 'Nigeria', contact: 'Aisha Bello' },
    });
    const driver = await prisma.user.findUnique({ where: { username: 'yangershisi' } });
    const vehicles = [
      { code: 'VH001', plateNo: 'ABJ-123-XA', nameZh: '30 吨货车 1 号', nameEn: '30t Truck No.1', vehicleType: 'truck', capacity: 30, ownership: 'own', driverId: driver?.id ?? null, odometer: 85200, nextServiceKm: 90000 },
      { code: 'VH002', plateNo: 'ABJ-456-XB', nameZh: '30 吨货车 2 号', nameEn: '30t Truck No.2', vehicleType: 'truck', capacity: 30, ownership: 'own', driverId: null, odometer: 41000, nextServiceKm: 45000 },
      { code: 'VH003', plateNo: 'KAN-789-ZC', nameZh: '外协平板车(Musa)', nameEn: 'Hired Flatbed (Musa)', vehicleType: 'flatbed', capacity: 40, ownership: 'hired', ownerPartnerId: owner.id, driverId: null, odometer: 0 },
    ];
    for (const v of vehicles) await prisma.vehicle.upsert({ where: { code: v.code }, update: {}, create: { ...v, deptId: org['CTLOG-FLEET'], projectId: fleetPj.id } });
    const vh1 = await prisma.vehicle.findUnique({ where: { code: 'VH001' } });
    if (vh1 && !(await prisma.vehicleLicense.count())) {
      const inDays = (n: number) => new Date(`${new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)}T00:00:00.000Z`);
      await prisma.vehicleLicense.createMany({
        data: [
          { vehicleId: vh1.id, kind: 'insurance', number: 'AXA-2026-00871', expiryDate: inDays(20) },
          { vehicleId: vh1.id, kind: 'roadworthiness', number: 'RW-FCT-55120', expiryDate: inDays(160) },
          ...(driver ? [{ driverId: driver.id, kind: 'driver_license', number: 'FRSC-ABJ-998877', expiryDate: inDays(-3) }] : []),
        ],
      });
    }
    if (!(await prisma.freightRate.count())) {
      await prisma.freightRate.createMany({
        data: [
          { origin: 'Obajana', destination: 'Abuja', chargeUnit: 'ton', price: 18000, currency: 'NGN', startDate: new Date('2026-01-01') },
          { customerId: shipper.id, origin: 'Obajana', destination: 'Abuja', chargeUnit: 'ton', price: 16500, currency: 'NGN', startDate: new Date('2026-01-01') },
          { origin: 'Lagos', destination: 'Abuja', chargeUnit: 'trip', price: 1350000, currency: 'NGN', startDate: new Date('2026-01-01') },
        ],
      });
    }
  }

  // —— 劳务班组与机械设备(演示):班组挂阿布贾住宅项目,一个关联劳务分包单位;设备 1 台自有 + 2 台租赁(出租方为机械租赁公司)——
  const lessor = await prisma.partner.upsert({
    where: { code: 'S-NG-002' }, update: {},
    create: { code: 'S-NG-002', nameZh: '阿布贾工程机械租赁公司', nameEn: 'Abuja Plant Hire Ltd.', kinds: ['supplier'], country: 'Nigeria', contact: 'Ngozi Eze' },
  });
  const labourSub = await prisma.partner.findUnique({ where: { code: 'S-NG-001' } });
  const demoProject = await prisma.project.findUnique({ where: { code: 'PJ20260001' } });
  const teams = [
    { code: 'LT001', nameZh: '钢筋班组', nameEn: 'Rebar Gang', leaderName: 'Chinedu Okafor', projectId: demoProject?.id, partnerId: labourSub?.id, payMode: 'daily', dailyRate: 15000, currency: 'NGN', headcount: 18 },
    { code: 'LT002', nameZh: '混凝土班组', nameEn: 'Concrete Gang', leaderName: '王建国', projectId: demoProject?.id, payMode: 'monthly', dailyRate: 120, currency: 'CNY', headcount: 12 },
  ];
  for (const t of teams) await prisma.laborTeam.upsert({ where: { code: t.code }, update: {}, create: t });
  const equipments = [
    { code: 'EQ001', nameZh: '20 吨履带挖掘机', nameEn: '20t Crawler Excavator', model: 'CAT 320', ownership: 'own', rateUnit: 'shift', rate: 2800, currency: 'CNY', projectId: demoProject?.id, status: 'working' },
    { code: 'EQ002', nameZh: '塔吊 QTZ63', nameEn: 'Tower Crane QTZ63', model: 'QTZ63', ownership: 'rented', ownerPartnerId: lessor.id, rateUnit: 'month', rate: 4500000, currency: 'NGN', projectId: demoProject?.id, status: 'working' },
    { code: 'EQ003', nameZh: '混凝土泵车', nameEn: 'Concrete Pump Truck', model: '37m', ownership: 'rented', ownerPartnerId: lessor.id, rateUnit: 'hour', rate: 35000, currency: 'NGN', status: 'idle' },
  ];
  for (const e of equipments) await prisma.equipment.upsert({ where: { code: e.code }, update: {}, create: e });
  // 自动编码的流水从演示数据之后接续,避免新建时撞 LT001 / EQ001
  for (const [key, n] of [['LT', teams.length], ['EQ', equipments.length]] as const) {
    await prisma.docSequence.upsert({ where: { key }, create: { key, value: n }, update: {} });
  }
  }

  // —— 贸易审批流(条件节点示例:金额超过阈值才经总经理)——
  const leader = { key: 'leader', nameZh: '部门负责人审批', nameEn: 'Department Head', assignee: { type: 'deptLeader' } };
  const fin = { key: 'finance', nameZh: '财务审核', nameEn: 'Finance Review', assignee: { type: 'role', value: 'finance', mode: 'any' } };
  const ceo = (amount: number) => ({ key: 'ceo', nameZh: '总经理审批', nameEn: 'General Manager', assignee: { type: 'role', value: 'executive', mode: 'any' }, condition: { field: 'baseAmount', op: '>', value: amount } });
  // 经办节点:默认由发起人办理(可在流程配置里改为岗位 / 指定人)
  const handle = (stage: string, nameZh: string, nameEn: string, actionZh: string, actionEn: string, extra: object = {}) =>
    ({ key: stage, nameZh, nameEn, kind: 'handle', stage, actionZh, actionEn, assignee: { type: 'initiator' }, ...extra });
  // 质量 / 安全检查:负责人确认 →(重大问题经总经理)→ 有问题时现场整改 → 负责人复查备案(不合格退回重办)
  const hasIssue = { field: 'issueCount', op: '>', value: 0 };
  const inspectFlow = (safety: boolean) => [
    { ...leader, nameZh: '项目负责人确认', nameEn: 'Project Lead Review' },
    ...(safety ? [{ ...ceo(0), condition: { field: 'maxLevel', op: '==', value: 'critical' } }] : []),
    handle('rectify', '现场整改', 'Rectify', '提交整改', 'Submit Rectification', { condition: hasIssue }),
    { key: 'recheck', nameZh: '复查', nameEn: 'Re-inspect', kind: 'file', stage: 'recheck', actionZh: '复查合格', actionEn: 'Passed', assignee: { type: 'deptLeader' }, condition: hasIssue },
  ];
  const tradeFlows: [string, string, string, object[]][] = [
    ['quotation', '报价单审批', 'Quotation Approval', [leader]],
    ['purchase_requisition', '采购申请审批', 'Purchase Requisition Approval', [leader]],
    ['payment_request', '业务支付审批', 'Payment Request Approval', [leader, fin, ceo(200_000)]],
    ['deposit_payment', '保证金付款审批', 'Deposit Payment Approval', [leader, fin, ceo(500_000)]],
    ['seal_request', '用印审批', 'Seal Usage Approval', [leader, { ...ceo(0), condition: { field: 'sealType', op: '==', value: 'company' } }]],
    ['supplies_request', '办公用品申领审批', 'Office Supplies Approval', [leader]],
    ['asset_request', '固定资产审批', 'Fixed Asset Approval', [leader, fin, { ...ceo(0), condition: { field: 'estimate', op: '>', value: 50_000 } }]],
    ['leave_request', '请假审批', 'Leave Approval', [leader, { ...ceo(0), condition: { field: 'leaveDays', op: '>', value: 3 } }]],
    ['business_trip', '出差申请审批', 'Business Trip Approval', [leader, { ...ceo(0), condition: { field: 'tripDays', op: '>', value: 5 } }, handle('trip_back', '返回销差', 'Trip Closure', '确认返回', 'Returned')]],
    ['overseas_trip', '因公出国(境)审批', 'Overseas Trip Approval', [leader, fin, { ...ceo(0), condition: null }]],
    ['hiring_request', '用工审批', 'Hiring Approval', [leader, { ...ceo(0), condition: null }]],
    ['contract_approval', '合同审批', 'Contract Approval', [leader, fin, ceo(500_000)]],
    ['contract_supplement', '补充合同', 'Supplementary Contract', [leader, fin, ceo(500_000)]],
    ['contract_termination', '停止合同', 'Contract Termination', [leader, { key: 'legal', nameZh: '法务审核', nameEn: 'Legal Review', assignee: { type: 'deptLeaderOf', value: 'OFF' } }, fin]],
    ['poa_request', '授权委托审批', 'Power of Attorney Approval', [leader, { ...ceo(0), condition: null }]],
    ['purchase_inquiry', '采购询价比价审批', 'Purchase RFQ Approval', [leader, fin]],
    ['sales_contract', '销售合同审批', 'Sales Contract Approval', [leader, ceo(1_000_000)]],
    ['purchase_order', '采购订单审批', 'Purchase Order Approval', [leader, fin, ceo(500_000)]],
    ['goods_receipt', '入库审批', 'Goods Receipt Approval', [leader]],
    ['delivery_note', '发货审批', 'Delivery Approval', [leader]],
    ['sales_return', '销售退货审批', 'Sales Return Approval', [leader, { key: 'keeper', nameZh: '库管员收货确认', nameEn: 'Warehouse Receipt', assignee: { type: 'role', value: 'warehouse_keeper', mode: 'any' } }]],
    ['purchase_return', '采购退货审批', 'Purchase Return Approval', [leader, { key: 'keeper', nameZh: '库管员出库确认', nameEn: 'Warehouse Issue', assignee: { type: 'role', value: 'warehouse_keeper', mode: 'any' } }]],
    ['stock_count', '盘点审批', 'Stock Count Approval', [leader, fin]],
    ['stock_transfer', '调拨审批', 'Stock Transfer Approval', [leader, { key: 'keeper', nameZh: '库管员确认', nameEn: 'Warehouse Confirmation', assignee: { type: 'role', value: 'warehouse_keeper', mode: 'any' } }]],
    ['landed_cost', '到岸费用分摊审批', 'Landed Cost Approval', [leader, fin]],
    ['commission_settlement', '佣金结算审批', 'Commission Settlement Approval', [leader, fin]],
    ['export_refund', '出口退税申报审批', 'Export Refund Declaration Approval', [leader, fin]],
    ['bom', '物料清单审批', 'BOM Approval', [leader]],
    ['production_order', '生产工单审批', 'Production Order Approval', [leader]],
    ['production_issue', '生产领料审批', 'Production Issue Approval', [leader]],
    ['production_return', '生产退料审批', 'Production Return Approval', [leader]],
    ['daily_settlement', '销售日结审批', 'Daily Settlement Approval', [leader, fin]],
    ['member_topup', '会员储值审批', 'Member Top-up Approval', [leader]],
    ['price_change', '调价审批', 'Price Change Approval', [leader, fin]],
    ['promotion', '促销审批', 'Promotion Approval', [leader]],
    ['store_requisition', '门店要货审批', 'Store Requisition Approval', [leader]],
    ['kitchen_production', '中央厨房加工审批', 'Kitchen Production Approval', [leader]],
    ['kitchen_issue', '厨房领用审批', 'Kitchen Issue Approval', [leader]],
    ['group_meal', '团餐结算审批', 'Group Meal Billing Approval', [leader, fin]],
    ['night_audit', '夜审日报审批', 'Night Audit Approval', [leader]],
    ['dorm_checkin', '宿舍入住审批', 'Dorm Check-in Approval', [leader]],
    ['dorm_checkout', '宿舍退宿审批', 'Dorm Check-out Approval', [leader]],
    ['waybill', '运单审批', 'Waybill Approval', [leader]],
    ['trip', '派车审批', 'Dispatch Approval', [leader]],
    ['trip_pod', '回单签收审批', 'Proof of Delivery Approval', [leader, fin]],
    ['trip_expense', '出车费用审批', 'Trip Expense Approval', [leader, fin]],
    ['vehicle_service', '车辆维修保养审批', 'Vehicle Service Approval', [leader, fin]],
    ['work_report', '报工审批', 'Work Report Approval', [leader]],
    ['cost_allocation', '成本分摊审批', 'Cost Allocation Approval', [leader]],
    ['production_receipt', '完工入库审批', 'Production Receipt Approval', [leader, fin]],
    ['receipt', '收款确认', 'Receipt Confirmation', [fin]],
    ['payment', '付款审批', 'Payment Approval', [leader, fin, ceo(200_000)]],
    ['project_setup', '项目立项审批', 'Project Initiation Approval', [leader, ceo(0)]],
    ['bid', '投标报价审批', 'Bid Approval', [leader, ceo(0)]],
    ['main_contract', '主合同审批', 'Main Contract Approval', [leader, fin, ceo(0)]],
    ['variation_order', '变更签证审批', 'Variation Order Approval', [leader, fin, ceo(200_000)]],
    ['owner_measurement', '业主计量审批', 'Owner Measurement Approval', [leader, fin]],
    ['sub_contract', '分包合同审批', 'Subcontract Approval', [leader, fin, ceo(1_000_000)]],
    ['material_issue', '工程领料审批', 'Material Issue Approval', [leader, { key: 'keeper', nameZh: '库管员发料确认', nameEn: 'Warehouse Issue', assignee: { type: 'role', value: 'warehouse_keeper', mode: 'any' } }]],
    ['material_plan', '材料需用计划审批', 'Material Plan Approval', [leader, fin]],
    ['material_return', '退料审批', 'Material Return Approval', [leader, { key: 'keeper', nameZh: '库管员收料确认', nameEn: 'Warehouse Receipt', assignee: { type: 'role', value: 'warehouse_keeper', mode: 'any' } }]],
    ['schedule_plan', '进度计划审批', 'Schedule Plan Approval', [leader]],
    ['progress_report', '进度填报审批', 'Progress Report Approval', [leader]],
    ['business_plan', '项目经营计划审批', 'Business Plan Approval', [leader, fin]],
    ['final_settlement', '竣工结算审批', 'Final Settlement Approval', [leader, fin, ceo(0)]],
    ['sub_final_settlement', '分包竣工结算审批', 'Subcontract Final Settlement Approval', [leader, fin, ceo(0)]],
    ['retention_release', '收回业主质保金审批', 'Retention Recovery Approval', [leader, fin]],
    ['sub_retention_release', '退还分包质保金审批', 'Subcontract Retention Release Approval', [leader, fin]],
    ['cost_budget', '成本预算审批', 'Cost Budget Approval', [leader, fin, ceo(0)]],
    // 部门费用预算:部门负责人 → 财务 → 总经理(新版本审批通过即替换旧版 = 预算调整)
    ['dept_budget', '部门费用预算审批', 'Department Budget Approval', [leader, fin, ceo(0)]],
    ['labor_timesheet', '劳务用工结算审批', 'Labour Timesheet Approval', [leader, fin]],
    ['equipment_usage', '设备使用记录审批', 'Equipment Usage Approval', [leader, fin]],
    ['construction_log', '施工日志审阅', 'Construction Log Review', [{ ...leader, nameZh: '项目负责人审阅', nameEn: 'Project Lead Review' }]],
    ['quality_inspection', '质量检查', 'Quality Inspection', inspectFlow(false)],
    ['safety_inspection', '安全检查', 'Safety Inspection', inspectFlow(true)],
    ['opportunity', '商机审批', 'Opportunity Approval', [leader, handle('close', '商机结单', 'Close Opportunity', '确认结单', 'Close')]],
    ['marketing_activity', '市场活动审批', 'Marketing Activity Approval', [leader, ceo(50_000), handle('summary', '活动总结', 'Activity Review', '提交总结', 'Submit Review')]],
    ['service_ticket', '客服工单', 'Service Ticket', [{ ...leader, nameZh: '负责人确认派单', nameEn: 'Confirm & Dispatch' }, handle('resolve', '处理完成', 'Resolve', '确认已处理', 'Resolved')]],
    ['sub_variation', '分包变更签证审批', 'Subcontract Variation Approval', [leader, fin, ceo(200_000)]],
    ['sub_settlement', '对下结算审批', 'Settlement Approval', [leader, fin]],
    ['loan_bill', '借款审批', 'Loan Approval', [leader, fin]],
    ['fixed_asset', '固定资产入账审批', 'Fixed Asset Approval', [fin]],
    ['asset_change', '资产变更审批', 'Asset Change Approval', [fin]],
    ['travel_claim', '差旅报销审批', 'Travel Claim Approval', [leader, fin]],
    ['sales_invoice', '销项发票登记审核', 'Sales Invoice Review', [fin]],
    ['purchase_invoice', '进项发票登记审核', 'Purchase Invoice Review', [fin]],
    ['payroll', '工资表审批', 'Payroll Approval', [fin, { ...ceo(0), condition: null }]],
  ];
  for (const [docType, nameZh, nameEn, steps] of tradeFlows) {
    await prisma.wfDefinition.upsert({ where: { docType }, update: {}, create: { docType, nameZh, nameEn, steps: steps as Prisma.InputJsonValue } });
  }

  // —— 审批流:权限申请 = 部门负责人 → 安全管理员 ——
  await prisma.wfDefinition.upsert({
    where: { docType: 'perm_request' }, update: {},
    create: {
      docType: 'perm_request', nameZh: '权限申请审批', nameEn: 'Access Request Approval',
      steps: [leader, { key: 'secadmin', nameZh: '安全管理员审批', nameEn: 'Security Administrator', assignee: { type: 'role', value: 'secadmin', mode: 'any' } }] as Prisma.InputJsonValue,
    },
  });

  // —— 审批流:报销单 = 部门负责人 → 财务审核 ——
  await prisma.wfDefinition.upsert({
    where: { docType: 'expense_claim' }, update: {},
    create: {
      docType: 'expense_claim', nameZh: '通用报销单审批', nameEn: 'Expense Claim Approval',
      steps: [
        { key: 'leader', nameZh: '部门负责人审批', nameEn: 'Department Head', assignee: { type: 'deptLeader' } },
        { key: 'finance', nameZh: '财务审核', nameEn: 'Finance Review', assignee: { type: 'role', value: 'finance' } },
      ],
    },
  });

  if (PROD) return;
  await seedPayrollProfiles(uid);
  await seedDemoClaims(uid, org);
  console.log('种子数据完成。演示账号密码均为 Demo@123:');
  console.log('  业务:zhangsan/chenba/sunjiu(员工) lisi/zhaoliu(部门经理) wangwu(财务) zhoushi(总经理)');
  console.log('  三员:sysadmin(系统) secadmin(安全) auditor(审计);admin 为超级管理员');
}

/** 正式上线初始化:一家公司 + 管理员(首次登录强制改密)+ 系统角色 + 币种,其余同演示模式的系统配置 */
async function mainProd() {
  if (await prisma.user.count({ where: { username: { not: 'admin' } } })) {
    throw new Error('数据库里已有人员数据。正式初始化只能在全新空库上执行(防止与演示 / 历史数据混在一起)。');
  }
  const co = await prisma.org.upsert({
    where: { code: 'CO' }, update: {},
    create: { code: 'CO', type: 'company', industries: [], modules: [], nameZh: process.env.INIT_COMPANY_NAME || '本公司', nameEn: process.env.INIT_COMPANY_NAME_EN || 'Our Company', sort: 0 },
  });
  for (const r of ROLES) {
    const data = { ...r, dataScopes: (r as { dataScopes?: object }).dataScopes ?? {}, fieldPerms: (r as { fieldPerms?: object }).fieldPerms ?? {}, isSystem: true };
    await prisma.role.upsert({ where: { code: r.code }, update: data, create: data });
  }
  const plain = process.env.INIT_ADMIN_PASSWORD || `Init-${randomBytes(6).toString('base64url')}`;
  const admin = await prisma.user.upsert({
    where: { username: 'admin' }, update: {},
    create: { username: 'admin', passwordHash: await bcrypt.hash(plain, 10), mustChangePwd: true, nameZh: '系统管理员', nameEn: 'Administrator', deptId: co.id },
  });
  const sa = await prisma.role.findUniqueOrThrow({ where: { code: 'super_admin' } });
  await prisma.userRole.upsert({ where: { userId_roleId: { userId: admin.id, roleId: sa.id } }, update: {}, create: { userId: admin.id, roleId: sa.id } });
  // 币种:本位币按 INIT_BASE_CURRENCY;汇率为参考值,上线前在「币种 / 日期汇率」里按实际维护
  const base = (process.env.INIT_BASE_CURRENCY || 'CNY').toUpperCase();
  const list = [
    ['CNY', '人民币', 'Chinese Yuan', '¥'], ['USD', '美元', 'US Dollar', '$'], ['EUR', '欧元', 'Euro', '€'], ['NGN', '尼日利亚奈拉', 'Nigerian Naira', '₦'], ['GHS', '加纳塞地', 'Ghanaian Cedi', '₵'],
  ] as const;
  for (const [i, [code, nameZh, nameEn, symbol]] of list.entries()) {
    await prisma.currency.upsert({ where: { code }, update: {}, create: { code, nameZh, nameEn, symbol, rateToBase: code === base ? 1 : 0, isBase: code === base, sort: i + 1 } });
  }
  await seedRest({ CO: co.id }, { admin: admin.id });
  // 全新系统:业务模块先不开(只有常开功能),管理员首次登录进入「开通引导」逐步设置(见 src/modules/setup)
  await prisma.setting.upsert({ where: { key: 'setup' }, update: {}, create: { key: 'setup', value: { state: 'pending', skipped: [] } } });
  console.log('正式初始化完成。');
  console.log(`  公司:${co.nameZh}(编码 CO,可在「组织架构」里改名);本位币:${base}`);
  if (!process.env.INIT_ADMIN_PASSWORD) console.log(`  管理员账号 admin,初始密码 ${plain}(只显示这一次,首次登录须修改)`);
  console.log('  下一步:用 admin 登录,按「开通引导」逐步设置公司、业务模块、部门、岗位、人员与财务底座。');
}

/** 演示工资档案(只补没有的,不覆盖已维护的) */
async function seedPayrollProfiles(uid: Record<string, string>) {
  const ng = { taxScheme: 'NG_PAYE', payCurrency: 'NGN', housing: 150000, transport: 50000, annualRent: 1200000 };
  const profiles = [
    { u: 'zhangsan', empNo: 'E001', ...ng, basic: 300000 },
    { u: 'lisi', empNo: 'E002', ...ng, basic: 450000, housing: 200000, transport: 70000 },
    { u: 'chenba', empNo: 'E003', ...ng, basic: 250000, housing: 120000, transport: 40000 },
    { u: 'sunjiu', empNo: 'E004', ...ng, basic: 350000, housing: 160000, transport: 60000 },
    { u: 'zhaoliu', empNo: 'E005', ...ng, basic: 500000, housing: 250000, transport: 80000 },
    { u: 'qianqi', empNo: 'E006', taxScheme: 'CN_IIT', payCurrency: 'CNY', basic: 20000, cnSocialEE: 2000, cnSpecialDeduction: 3000, pensionEnabled: false, nhfEnabled: false },
  ];
  for (const { u, ...data } of profiles) {
    if (!uid[u]) continue;
    await prisma.employeeProfile.upsert({ where: { userId: uid[u] }, update: {}, create: { userId: uid[u], joinDate: new Date('2025-01-01'), ...data } });
  }
}

/** 财务:会计科目表、默认公司帐套、费用科目 → 会计科目映射、历史合同补 CT 编码 */
async function seedFinance() {
  // [编码, 名称, 英文, 类别, 方向, 末级, 辅助核算(d 部门 p 项目 b 往来 e 员工 c 合同)]
  const A: [string, string, string, string, string, boolean, string][] = [
    ['1001', '库存现金', 'Cash on hand', 'asset', 'debit', true, ''],
    ['1012', '其他货币资金-收单待结算', 'Card & mobile settlements in transit', 'asset', 'debit', true, ''],
    ['2205', '合同负债-会员储值', 'Contract liabilities - member balances', 'liability', 'credit', true, ''],
    ['6001.03', '主营业务收入-门店经营', 'Revenue - store operations', 'income', 'credit', true, 'p'],
    ['6001.04', '主营业务收入-运输', 'Revenue - transport', 'income', 'credit', true, 'p'],
    ['6601.09', '销售费用-会员赠送', 'Selling - member bonuses', 'expense', 'debit', true, 'd'],
    ['1002', '银行存款', 'Bank deposits', 'asset', 'debit', true, ''],
    ['1122', '应收账款', 'Accounts receivable', 'asset', 'debit', true, 'pbc'],
    ['1123', '预付账款', 'Prepayments', 'asset', 'debit', true, 'pbc'],
    ['1125', '合同资产-质保金', 'Contract asset - retention', 'asset', 'debit', true, 'pbc'],
    ['1221', '其他应收款', 'Other receivables', 'asset', 'debit', false, ''],
    ['1221.01', '其他应收款-员工借款', 'Employee advances', 'asset', 'debit', true, 'e'],
    ['1221.04', '其他应收款-应收出口退税', 'Export VAT refund receivable', 'asset', 'debit', true, ''],
    ['1405', '库存商品', 'Inventory', 'asset', 'debit', true, 'p'],
    ['1901', '待处理财产损溢', 'Pending asset gains and losses', 'asset', 'debit', true, ''],
    ['1199', '内部往来', 'Inter-unit current account', 'asset', 'debit', true, 'p'],
    ['2202', '应付账款', 'Accounts payable', 'liability', 'credit', false, ''],
    ['2202.01', '应付账款-货款及分包款', 'AP - trade & subcontract', 'liability', 'credit', true, 'pbc'],
    ['2202.02', '应付账款-质保金', 'AP - retention', 'liability', 'credit', true, 'pbc'],
    ['2203', '预收账款', 'Advances from customers', 'liability', 'credit', true, 'pbc'],
    ['2211', '应付职工薪酬', 'Payroll payable', 'liability', 'credit', true, 'd'],
    ['2221', '应交税费', 'Taxes payable', 'liability', 'credit', false, ''],
    ['2221.01', '应交税费-应交增值税(进项税额)', 'VAT - input (PRC)', 'liability', 'credit', true, ''],
    ['2221.02', '应交税费-应交增值税(销项税额)', 'VAT - output (PRC)', 'liability', 'credit', true, ''],
    ['2221.03', '应交税费-应交增值税(进项税额转出)', 'VAT - input tax transferred out', 'liability', 'credit', true, ''],
    ['2221.04', '应交税费-未交增值税', 'VAT payable (PRC)', 'liability', 'credit', true, ''],
    ['2221.05', '应交税费-应交增值税(出口退税)', 'VAT - export refund', 'liability', 'credit', true, ''],
    ['2221.10', '应交税费-尼日利亚 VAT 销项', 'Output VAT (Nigeria)', 'liability', 'credit', true, ''],
    ['2221.11', '应交税费-尼日利亚 VAT 进项', 'Input VAT (Nigeria)', 'liability', 'credit', true, ''],
    ['2221.12', '应交税费-尼日利亚 VAT 应缴净额', 'VAT payable - net (Nigeria)', 'liability', 'credit', true, ''],
    ['2221.13', '应交税费-代扣预提税 WHT', 'WHT payable (Nigeria)', 'liability', 'credit', true, 'b'],
    ['2221.99', '应交税费-其他', 'Other taxes payable', 'liability', 'credit', true, ''],
    ['1221.03', '其他应收款-被扣缴预提税 WHT', 'WHT receivable (credit notes)', 'asset', 'debit', true, 'b'],
    ['2241', '其他应付款', 'Other payables', 'liability', 'credit', false, ''],
    ['2241.01', '其他应付款-员工报销', 'Employee reimbursements payable', 'liability', 'credit', true, 'e'],
    ['4001', '实收资本', 'Paid-in capital', 'equity', 'credit', true, ''],
    ['5001', '生产成本', 'Production cost', 'cost', 'debit', false, ''],
    ['5001.01', '生产成本-直接材料', 'Production cost - direct materials', 'cost', 'debit', true, 'p'],
    ['5001.02', '生产成本-直接人工', 'Production cost - direct labour', 'cost', 'debit', true, 'p'],
    ['5001.03', '生产成本-制造费用', 'Production cost - overhead applied', 'cost', 'debit', true, 'p'],
    ['5101', '制造费用', 'Manufacturing overhead', 'cost', 'debit', true, 'd'],
    ['1408', '委托加工物资', 'Materials at subcontractors', 'asset', 'debit', true, 'pb'],
    ['5401', '合同履约成本', 'Contract fulfilment cost', 'cost', 'debit', false, ''],
    ['5401.01', '合同履约成本-分包成本', 'Contract cost - subcontract', 'cost', 'debit', true, 'pc'],
    ['5401.02', '合同履约成本-其他直接费', 'Contract cost - other direct', 'cost', 'debit', true, 'p'],
    ['5401.03', '合同履约成本-材料费', 'Contract cost - materials', 'cost', 'debit', true, 'p'],
    ['1221.02', '其他应收款-保证金', 'Deposits paid', 'asset', 'debit', true, 'pb'],
    ['6001', '主营业务收入', 'Revenue', 'income', 'credit', false, ''],
    ['6001.01', '主营业务收入-贸易', 'Revenue - trading', 'income', 'credit', true, 'pc'],
    ['6001.02', '主营业务收入-工程', 'Revenue - construction', 'income', 'credit', true, 'pc'],
    ['6401', '主营业务成本', 'Cost of sales', 'expense', 'debit', true, 'p'],
    ['6602', '管理费用', 'Administrative expenses', 'expense', 'debit', false, ''],
    ['6602.01', '管理费用-差旅费', 'Travel', 'expense', 'debit', true, 'd'],
    ['6602.02', '管理费用-交通费', 'Local transport', 'expense', 'debit', true, 'd'],
    ['6602.03', '管理费用-办公费', 'Office expenses', 'expense', 'debit', true, 'd'],
    ['6602.04', '管理费用-业务招待费', 'Entertainment', 'expense', 'debit', true, 'd'],
    ['6602.05', '管理费用-通讯费', 'Telecom', 'expense', 'debit', true, 'd'],
    ['6602.06', '管理费用-会议费', 'Meetings', 'expense', 'debit', true, 'd'],
    ['6602.07', '管理费用-培训费', 'Training', 'expense', 'debit', true, 'd'],
    ['6602.08', '管理费用-签证及外事费', 'Visa & foreign affairs', 'expense', 'debit', true, 'd'],
    ['6602.09', '管理费用-快递物流费', 'Courier & logistics', 'expense', 'debit', true, 'd'],
    ['1601', '固定资产', 'Fixed assets', 'asset', 'debit', true, 'd'],
    ['1602', '累计折旧', 'Accumulated depreciation', 'asset', 'credit', true, 'd'],
    ['1603', '固定资产减值准备', 'Impairment provision - PPE', 'asset', 'credit', true, 'd'],
    ['1606', '固定资产清理', 'Fixed assets in disposal', 'asset', 'debit', true, ''],
    ['6701', '资产减值损失', 'Impairment losses', 'expense', 'debit', true, 'd'],
    ['6602.10', '管理费用-折旧费', 'Depreciation', 'expense', 'debit', true, 'd'],
    ['5401.04', '合同履约成本-折旧及机械使用费', 'Contract cost - depreciation & plant', 'cost', 'debit', true, 'p'],
    ['2241.02', '其他应付款-其他单位', 'Other payables - third parties', 'liability', 'credit', true, 'b'],
    ['6602.11', '管理费用-职工薪酬', 'Admin expense - staff costs', 'expense', 'debit', true, 'd'],
    ['5401.05', '合同履约成本-人工费', 'Contract cost - labour', 'cost', 'debit', true, 'p'],
    ['2221.14', '应交税费-代扣个人所得税(PAYE / IIT)', 'PAYE / IIT withheld', 'liability', 'credit', true, ''],
    ['2241.03', '其他应付款-养老金', 'Pension payable', 'liability', 'credit', true, ''],
    ['2241.04', '其他应付款-住房基金 NHF', 'NHF payable', 'liability', 'credit', true, ''],
    ['2241.05', '其他应付款-NSITF', 'NSITF payable', 'liability', 'credit', true, ''],
    ['2241.06', '其他应付款-代扣社保公积金', 'Social insurance withheld', 'liability', 'credit', true, ''],
    ['2001', '短期借款', 'Short-term borrowings', 'liability', 'credit', true, ''],
    ['4103', '本年利润', 'Current year profit', 'equity', 'credit', true, ''],
    ['4104', '利润分配', 'Profit distribution', 'equity', 'credit', false, ''],
    ['4104.01', '利润分配-未分配利润', 'Retained earnings', 'equity', 'credit', true, ''],
    ['6051', '其他业务收入', 'Other operating income', 'income', 'credit', true, 'p'],
    ['6301', '营业外收入', 'Non-operating income', 'income', 'credit', true, ''],
    ['6403', '税金及附加', 'Taxes and surcharges', 'expense', 'debit', true, ''],
    ['6601', '销售费用', 'Selling expenses', 'expense', 'debit', false, ''],
    ['6601.01', '销售费用-差旅费', 'Selling - travel', 'expense', 'debit', true, 'd'],
    ['6601.02', '销售费用-业务招待费', 'Selling - entertainment', 'expense', 'debit', true, 'd'],
    ['6601.03', '销售费用-广告宣传费', 'Selling - advertising & promotion', 'expense', 'debit', true, 'd'],
    ['6601.04', '销售费用-展览费', 'Selling - exhibitions', 'expense', 'debit', true, 'd'],
    ['6601.05', '销售费用-运输及物流费', 'Selling - freight & logistics', 'expense', 'debit', true, 'd'],
    ['6601.06', '销售费用-样品及包装费', 'Selling - samples & packaging', 'expense', 'debit', true, 'd'],
    ['6601.07', '销售费用-佣金及代理费', 'Selling - commissions & agency fees', 'expense', 'debit', true, 'd'],
    ['6601.08', '销售费用-职工薪酬', 'Selling - staff costs', 'expense', 'debit', true, 'd'],
    ['6601.99', '销售费用-其他', 'Selling - other', 'expense', 'debit', true, 'd'],
    ['6602.12', '管理费用-租赁费', 'Admin - rent', 'expense', 'debit', true, 'd'],
    ['6602.13', '管理费用-水电及燃料费', 'Admin - utilities & fuel', 'expense', 'debit', true, 'd'],
    ['6602.14', '管理费用-修理费', 'Admin - repairs & maintenance', 'expense', 'debit', true, 'd'],
    ['6602.15', '管理费用-车辆费用', 'Admin - vehicle expenses', 'expense', 'debit', true, 'd'],
    ['6602.16', '管理费用-咨询及中介费', 'Admin - consulting & professional fees', 'expense', 'debit', true, 'd'],
    ['6602.17', '管理费用-保险费', 'Admin - insurance', 'expense', 'debit', true, 'd'],
    ['6602.18', '管理费用-物业及安保费', 'Admin - property management & security', 'expense', 'debit', true, 'd'],
    ['6602.19', '管理费用-劳动保护费', 'Admin - protective equipment', 'expense', 'debit', true, 'd'],
    ['6602.20', '管理费用-福利费', 'Admin - staff welfare', 'expense', 'debit', true, 'd'],
    ['6602.21', '管理费用-招聘费', 'Admin - recruitment', 'expense', 'debit', true, 'd'],
    ['6602.22', '管理费用-网络及软件服务费', 'Admin - internet & software services', 'expense', 'debit', true, 'd'],
    ['6602.99', '管理费用-其他', 'Admin - other', 'expense', 'debit', true, 'd'],
    ['6711', '营业外支出', 'Non-operating expenses', 'expense', 'debit', true, ''],
    ['6801', '所得税费用', 'Income tax expense', 'expense', 'debit', true, ''],
    ['6603', '财务费用', 'Finance costs', 'expense', 'debit', false, ''],
    ['6603.01', '财务费用-汇兑损益', 'Exchange gains and losses', 'expense', 'debit', true, 'p'],
    ['6603.02', '财务费用-手续费', 'Bank charges', 'expense', 'debit', true, ''],
    ['6603.03', '财务费用-利息收支', 'Interest income and expense', 'expense', 'debit', true, ''],
  ];
  for (const [i, [code, nameZh, nameEn, category, direction, isLeaf, aux]] of A.entries()) {
    const data = {
      nameZh, nameEn, category, direction, isLeaf, parentCode: code.includes('.') ? code.split('.')[0] : null, sort: i,
      auxDept: aux.includes('d'), auxProject: aux.includes('p'), auxPartner: aux.includes('b'), auxEmployee: aux.includes('e'), auxContract: aux.includes('c'),
    };
    await prisma.account.upsert({ where: { code }, update: {}, create: { code, ...data } });
  }
  // 应交税费拆明细科目(早期版本 2221 是末级):改为上级科目,「科目设置」里的税费科目改到 2221.99
  await prisma.account.update({ where: { code: '2221' }, data: { isLeaf: false } });
  // 销售费用拆明细科目(早期版本 6601 是末级,未被使用过)
  await prisma.account.update({ where: { code: '6601' }, data: { isLeaf: false, reimbursable: false } });
  const fin = await prisma.setting.findUnique({ where: { key: 'finance' } });
  const finVal = fin?.value as { accounts?: Record<string, string> } | undefined;
  if (finVal?.accounts?.taxPayable === '2221') {
    await prisma.setting.update({ where: { key: 'finance' }, data: { value: { ...finVal, accounts: { ...finVal.accounts, taxPayable: '2221.99' } } } });
  }
  // 税码:中国增值税、尼日利亚 VAT(7.5%)与预提税 WHT(付款方代扣,收款方取得抵税凭证)
  const taxCodes = [
    ['CN-VAT13-OUT', '增值税销项 13%', 'PRC VAT output 13%', 'CN', 'vat_output', 13, '2221.02'],
    ['CN-VAT9-OUT', '增值税销项 9%(建筑服务等)', 'PRC VAT output 9%', 'CN', 'vat_output', 9, '2221.02'],
    ['CN-VAT6-OUT', '增值税销项 6%(现代服务)', 'PRC VAT output 6%', 'CN', 'vat_output', 6, '2221.02'],
    ['CN-VAT13-IN', '增值税进项 13%', 'PRC VAT input 13%', 'CN', 'vat_input', 13, '2221.01'],
    ['CN-VAT9-IN', '增值税进项 9%', 'PRC VAT input 9%', 'CN', 'vat_input', 9, '2221.01'],
    ['CN-VAT6-IN', '增值税进项 6%', 'PRC VAT input 6%', 'CN', 'vat_input', 6, '2221.01'],
    ['NG-VAT-OUT', '尼日利亚 VAT 销项 7.5%', 'Nigeria output VAT 7.5%', 'NG', 'vat_output', 7.5, '2221.10'],
    ['NG-VAT-IN', '尼日利亚 VAT 进项 7.5%', 'Nigeria input VAT 7.5%', 'NG', 'vat_input', 7.5, '2221.11'],
    ['NG-WHT5-PAY', 'WHT 代扣 5%(咨询 / 专业 / 管理服务)', 'WHT deducted 5% (consultancy / professional / management)', 'NG', 'wht_payable', 5, '2221.13'],
    ['NG-WHT10-PAY', 'WHT 代扣 10%(股息 / 利息 / 租金 / 特许权)', 'WHT deducted 10% (dividends / interest / rent / royalties)', 'NG', 'wht_payable', 10, '2221.13'],
    ['NG-WHT2.5-PAY', 'WHT 代扣 2.5%(建筑施工)', 'WHT deducted 2.5% (construction)', 'NG', 'wht_payable', 2.5, '2221.13'],
    ['NG-WHT5-REC', 'WHT 被扣缴 5%(咨询 / 专业 / 管理服务)', 'WHT credit 5% (consultancy / professional / management)', 'NG', 'wht_receivable', 5, '1221.03'],
    ['NG-WHT10-REC', 'WHT 被扣缴 10%(股息 / 利息 / 租金 / 特许权)', 'WHT credit 10% (dividends / interest / rent / royalties)', 'NG', 'wht_receivable', 10, '1221.03'],
    ['NG-WHT2.5-REC', 'WHT 被扣缴 2.5%(建筑施工)', 'WHT credit 2.5% (construction)', 'NG', 'wht_receivable', 2.5, '1221.03'],
    // 零税率 / 免税码:销售出口、无票采购等行上显式选择,覆盖物料或设置里的默认税码
    ['CN-VAT0-OUT', '增值税销项 0%(出口零税率 / 免税)', 'PRC VAT output 0% (export / exempt)', 'CN', 'vat_output', 0, '2221.02'],
    ['CN-VAT0-IN', '增值税进项 0%(无票 / 免税采购)', 'PRC VAT input 0%', 'CN', 'vat_input', 0, '2221.01'],
    ['NG-VAT0-OUT', '尼日利亚 VAT 0%(零税率 / 免税)', 'Nigeria VAT 0% (zero-rated / exempt)', 'NG', 'vat_output', 0, '2221.10'],
    ['NG-VAT0-IN', '尼日利亚 VAT 进项 0%(非增值税供应商)', 'Nigeria input VAT 0% (non-VAT supplier)', 'NG', 'vat_input', 0, '2221.11'],
  ] as const;
  // 尼日利亚预提税按 2024 年预提税条例(2025-01-01 起)校正:旧 2.5% 码设失效日但保留(历史单据仍引用);已有库由迁移 20261126200000_country_pack_ng 处理
  const whtEffective: Record<string, { effectiveFrom?: Date; effectiveTo?: Date }> = {
    'NG-WHT5-PAY': { effectiveFrom: new Date('2025-01-01') }, 'NG-WHT10-PAY': { effectiveFrom: new Date('2025-01-01') },
    'NG-WHT5-REC': { effectiveFrom: new Date('2025-01-01') }, 'NG-WHT10-REC': { effectiveFrom: new Date('2025-01-01') },
    'NG-WHT2.5-PAY': { effectiveTo: new Date('2024-12-31') }, 'NG-WHT2.5-REC': { effectiveTo: new Date('2024-12-31') },
  };
  for (const [i, [code, nameZh, nameEn, jurisdiction, kind, rate, glAccountCode]] of taxCodes.entries()) {
    await prisma.taxCode.upsert({ where: { code }, update: {}, create: { code, nameZh, nameEn, jurisdiction, kind, rate, glAccountCode, sort: i, ...whtEffective[code] } });
  }
  const whtNew = [
    ['NG-WHT2-PAY', 'WHT 代扣 2%(货物 / 其他服务 / 主要建造)', 'WHT deducted 2% (goods / other services / major construction)', 'wht_payable', 2, '2221.13', '2024 年预提税条例'],
    ['NG-WHT5NR-PAY', 'WHT 代扣 5%(非居民:其他服务 / 主要建造)', 'WHT deducted 5% (non-resident: other services / major construction)', 'wht_payable', 5, '2221.13', '2024 年预提税条例,非居民'],
    ['NG-WHT10NR-PAY', 'WHT 代扣 10%(非居民:咨询 / 专业)', 'WHT deducted 10% (non-resident: consultancy / professional)', 'wht_payable', 10, '2221.13', '2024 年预提税条例,非居民'],
    ['NG-WHT2-REC', 'WHT 被扣缴 2%(货物 / 其他服务 / 主要建造)', 'WHT credit 2% (goods / other services / major construction)', 'wht_receivable', 2, '1221.03', '2024 年预提税条例'],
  ] as const;
  for (const [i, [code, nameZh, nameEn, kind, rate, glAccountCode, remark]] of whtNew.entries()) {
    await prisma.taxCode.upsert({ where: { code }, update: {}, create: { code, nameZh, nameEn, jurisdiction: 'NG', kind, rate, glAccountCode, effectiveFrom: new Date('2025-01-01'), sort: 20 + i, remark } });
  }

  // 银行存款不强制项目辅助核算(公司级收付款没有项目;有项目的分录仍会带上项目)
  await prisma.account.update({ where: { code: '1002' }, data: { auxProject: false } });
  // 期末调汇的货币性科目(外币原币余额按期末汇率重估)
  await prisma.account.updateMany({ where: { code: { in: ['1002', '1122', '1123', '1221.02', '2202.01', '2202.02', '2203'] } }, data: { fxRevalue: true } });
  // 可报销科目:报销单 / 业务支付的费用科目下拉直接列这些会计科目(项目现场费用记合同履约成本)
  // 职工薪酬、折旧、汇兑损益、利息等由系统自动记账的科目不列为可报销;只补勾不取消,财务在「会计科目」里改过的保留
  const REIMBURSABLE = [
    ...Object.values(DEMO_ACCOUNT),
    '6601.01', '6601.02', '6601.03', '6601.04', '6601.05', '6601.06', '6601.07', '6601.99',
    '6602.12', '6602.13', '6602.14', '6602.15', '6602.16', '6602.17', '6602.18', '6602.19', '6602.20', '6602.21', '6602.22', '6602.99',
    '6603.02', '6711',
    // 合同履约成本:材料费、折旧及机械使用费、人工费可直接报销(须挂项目);分包成本走分包结算(要合同),不开放
    '5401.03', '5401.04', '5401.05',
    // 车间水电、机物料、维修等记制造费用(按部门),完工入库时分配进产品成本
    '5101',
  ];
  await prisma.account.updateMany({ where: { code: { in: REIMBURSABLE }, reimbursable: false }, data: { reimbursable: true } });

  if (PROD) {
    // 正式模式:为唯一的公司建默认帐套,银行账户上线后在「资金账户」里按实际维护
    const co = await prisma.org.findFirst({ where: { type: 'company', parentId: null }, orderBy: { sort: 'asc' } });
    await prisma.accountBook.upsert({
      where: { code: 'MAIN' }, update: {},
      create: { code: 'MAIN', nameZh: `${co?.nameZh ?? '本公司'}帐套`, nameEn: `${co?.nameEn ?? 'Company'} Ledger`, type: 'company', isDefault: true, companyId: co?.id, startPeriod: new Date().toISOString().slice(0, 7) },
    });
    return;
  }
  await prisma.accountBook.upsert({
    where: { code: 'HQ' }, update: {},
    create: { code: 'HQ', nameZh: '工程公司帐套', nameEn: 'Engineering Co. Ledger', type: 'company', isDefault: true, companyId: (await prisma.org.findUnique({ where: { code: 'HQ' } }))?.id, startPeriod: '2026-01' },
  });
  // 每家公司一个默认帐套:集团(共享服务部门的费用)、贸易公司
  for (const [code, nameZh, nameEn] of [['GROUP', '集团帐套', 'Group Ledger'], ['TRDCO', '贸易公司帐套', 'Trading Co. Ledger'], ['CTMFG', '制造公司帐套', 'Manufacturing Co. Ledger'], ['CTSVC', '商业公司帐套', 'Retail & Catering Co. Ledger'], ['CTLOG', '运输公司帐套', 'Transport Co. Ledger']]) {
    await prisma.accountBook.upsert({
      where: { code }, update: {},
      create: { code, nameZh, nameEn, type: 'company', isDefault: true, companyId: (await prisma.org.findUnique({ where: { code } }))?.id, startPeriod: '2026-01' },
    });
  }

  // —— 资金账户:每币种一个银行户对应 1002(同币种多户时请建 1002.xx 明细科目),现金对应 1001 ——
  const bankAccounts = [
    { code: 'BOC-CNY', nameZh: '中国银行基本户', nameEn: 'Bank of China - CNY', kind: 'bank', bankName: '中国银行天津分行', accountNo: '1234 5678 9012', currency: 'CNY', glAccountCode: '1002', sort: 1 },
    { code: 'BOC-USD', nameZh: '中国银行美元户', nameEn: 'Bank of China - USD', kind: 'bank', bankName: '中国银行天津分行', accountNo: '1234 5678 9013', currency: 'USD', glAccountCode: '1002', sort: 2 },
    { code: 'ZEN-NGN', nameZh: 'Zenith 奈拉户', nameEn: 'Zenith Bank - NGN', kind: 'bank', bankName: 'Zenith Bank Abuja', accountNo: '1012345678', currency: 'NGN', glAccountCode: '1002', sort: 3 },
    { code: 'CASH-CNY', nameZh: '人民币现金', nameEn: 'Petty Cash - CNY', kind: 'cash', currency: 'CNY', glAccountCode: '1001', sort: 10 },
  ];
  for (const b of bankAccounts) await prisma.bankAccount.upsert({ where: { code: b.code }, update: {}, create: b });

  // 历史数据:已审批的合同补 CT 编码;无项目的贸易合同归到贸易项目下
  const tradeProject = await prisma.project.findUnique({ where: { code: 'PJ20260003' } });
  if (tradeProject) {
    await prisma.salesContract.updateMany({ where: { projectId: null }, data: { projectId: tradeProject.id } });
    await prisma.purchaseOrder.updateMany({ where: { projectId: null }, data: { projectId: tradeProject.id } });
  }
  let ct = (await prisma.docSequence.findUnique({ where: { key: 'CT2026' } }))?.value ?? 0;
  const models = ['salesContract', 'purchaseOrder', 'mainContract', 'subContract'] as const;
  for (const m of models) {
    const delegate = prisma[m] as unknown as { findMany(a: object): Promise<{ id: string }[]>; update(a: object): Promise<unknown> };
    for (const row of await delegate.findMany({ where: { status: 'approved', contractCode: null }, orderBy: { createdAt: 'asc' }, select: { id: true } })) {
      ct += 1;
      await delegate.update({ where: { id: row.id }, data: { contractCode: `CT2026${String(ct).padStart(4, '0')}` } });
    }
  }
  await prisma.docSequence.upsert({ where: { key: 'CT2026' }, create: { key: 'CT2026', value: ct }, update: { value: ct } });
}

/** 近 6 个月的演示报销单(已存在 30 张以上则跳过),用于数据分析看板 */
/** 演示报销数据里的费用类别 → 会计科目 */
const DEMO_ACCOUNT: Record<string, string> = {
  '6601': '6602.01', '6602': '6602.02', '6603': '6602.03', '6604': '6602.04', '6605': '6602.05',
  '6606': '6602.06', '6607': '6602.07', '6608': '6602.08', '6609': '5401.02', '6610': '6602.09',
};

async function seedDemoClaims(uid: Record<string, string>, org: Record<string, string>) {
  if ((await prisma.expenseClaim.count()) >= 30) return;
  const projects = Object.fromEntries((await prisma.project.findMany()).map((p) => [p.code, p.id]));
  const rates: Record<string, number> = { CNY: 1, USD: 7.1, NGN: 0.0046, GHS: 0.46, EUR: 7.7 };
  const def = await prisma.wfDefinition.findUniqueOrThrow({ where: { docType: 'expense_claim' } });

  // 固定种子的伪随机数,保证每次生成结果一致
  let seed = 20261119;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = <T>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];

  const people = [
    { u: 'zhangsan', dept: 'ENG', proj: ['PRJ-ENG-001', 'PRJ-ENG-002'], leader: 'lisi' },
    { u: 'chenba', dept: 'ENG-ABJ', proj: ['PRJ-ENG-001'], leader: 'lisi' },
    { u: 'lisi', dept: 'ENG', proj: ['PRJ-ENG-001', 'PRJ-ENG-002'], leader: 'zhoushi' },
    { u: 'sunjiu', dept: 'TRD', proj: ['PRJ-TRD-001', 'PRJ-TRD-002'], leader: 'zhaoliu' },
    { u: 'zhaoliu', dept: 'TRD', proj: ['PRJ-TRD-001'], leader: 'zhoushi' },
  ];
  const templates = [
    { reason: '项目现场考察差旅', lines: [['6601', 'USD', 380, 520, '往返机票'], ['6601', 'NGN', 120000, 260000, '酒店住宿'], ['6602', 'NGN', 8000, 30000, '当地交通']] },
    { reason: '业主协调会议及接待', lines: [['6604', 'NGN', 60000, 180000, '业主工作餐'], ['6602', 'NGN', 5000, 15000, '会议往返交通']] },
    { reason: '签证及工作许可办理', lines: [['6608', 'USD', 150, 420, '签证费'], ['6610', 'CNY', 60, 260, '材料快递']] },
    { reason: '现场办公用品采购', lines: [['6603', 'NGN', 25000, 90000, '办公用品'], ['6605', 'NGN', 10000, 30000, '通讯费']] },
    { reason: '客户拜访及展会', lines: [['6601', 'USD', 300, 700, '机票'], ['6606', 'USD', 200, 600, '展会费用'], ['6604', 'GHS', 400, 1500, '客户接待']] },
    { reason: '项目现场临时费用', lines: [['6609', 'NGN', 50000, 250000, '现场临时用工'], ['6610', 'NGN', 8000, 40000, '物资转运']] },
  ];

  const today = new Date('2026-11-19');
  for (let i = 0; i < 64; i++) {
    const p = pick(people);
    const t = pick(templates);
    const docDate = new Date(today.getTime() - Math.floor(rnd() * 175) * 86_400_000);
    const ymd = docDate.toISOString().slice(0, 10).replaceAll('-', '');
    const seqRow = await prisma.docSequence.upsert({ where: { key: `BX${ymd}` }, create: { key: `BX${ymd}`, value: 1 }, update: { value: { increment: 1 } } });
    const docNo = `BX${ymd}${String(seqRow.value).padStart(4, '0')}`;

    const projectCode = pick(p.proj);
    const lines = t.lines.map(([code, cur, min, max, desc], idx) => {
      const amount = Math.round((Number(min) + rnd() * (Number(max) - Number(min))) * 100) / 100;
      const rate = rates[String(cur)];
      return {
        seq: idx + 1, accountCode: DEMO_ACCOUNT[String(code)], projectId: projects[projectCode], costDeptId: org[p.dept],
        occurDate: docDate, currency: String(cur), rate: D(rate), amount: D(amount), baseAmount: D(Math.round(amount * rate * 100) / 100),
        description: String(desc),
      };
    });
    const total = lines.reduce((s, l) => s.add(l.baseAmount), D(0));

    // 状态分布:近两周多为审批中,早期多为已完成,少量驳回
    const ageDays = (today.getTime() - docDate.getTime()) / 86_400_000;
    const r = rnd();
    const status = ageDays < 14 && r < 0.6 ? 'approving' : r < 0.08 ? 'rejected' : 'approved';

    const claim = await prisma.expenseClaim.create({
      data: {
        docNo, docDate, companyId: org.HQ, deptId: org[p.dept], claimantId: uid[p.u], handlerId: uid[p.u], createdById: uid[p.u],
        reason: `${t.reason}-${projectCode}`, attachmentCount: 1 + Math.floor(rnd() * 6), currency: 'CNY',
        totalAmount: total, payAmount: total, status, lines: { create: lines },
      },
    });

    // 审批轨迹:提交 → 部门负责人(4~40 小时)→ 财务(2~30 小时)
    const submitAt = new Date(docDate.getTime() + 9 * 3_600_000);
    const t1 = new Date(submitAt.getTime() + (4 + rnd() * 36) * 3_600_000);
    const t2 = new Date(t1.getTime() + (2 + rnd() * 28) * 3_600_000);
    const inst = await prisma.wfInstance.create({
      data: {
        docType: 'expense_claim', docId: claim.id, docNo, title: claim.reason, amount: total, currency: 'CNY',
        initiatorId: uid[p.u], status: status === 'approving' ? 'running' : status, currentStep: status === 'approving' ? 0 : 1,
        steps: { deptId: org[p.dept], list: def.steps } as Prisma.InputJsonValue, createdAt: submitAt,
        finishedAt: status === 'approved' ? t2 : status === 'rejected' ? t1 : null,
      },
    });
    const leaderTask = {
      instanceId: inst.id, stepIndex: 0, stepNameZh: '部门负责人审批', stepNameEn: 'Department Head', assigneeId: uid[p.leader], createdAt: submitAt,
    };
    if (status === 'approving') {
      await prisma.wfTask.create({ data: { ...leaderTask, status: 'pending' } });
    } else if (status === 'rejected') {
      await prisma.wfTask.create({ data: { ...leaderTask, status: 'rejected', comment: '事由不清晰,请补充项目说明', actedAt: t1 } });
    } else {
      await prisma.wfTask.create({ data: { ...leaderTask, status: 'approved', comment: '同意', actedAt: t1 } });
      await prisma.wfTask.create({ data: { instanceId: inst.id, stepIndex: 1, stepNameZh: '财务审核', stepNameEn: 'Finance Review', assigneeId: uid.wangwu, status: 'approved', comment: '审核通过', createdAt: t1, actedAt: t2 } });
    }
    await prisma.expenseClaim.update({ where: { id: claim.id }, data: { wfInstanceId: inst.id } });
  }
}

main()
  .then(() => seedOrg(prisma))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
