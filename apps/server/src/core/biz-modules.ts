/**
 * 业务模块目录(单一来源):公司按模块开通功能,行业只用来推荐模块。
 *
 * - 常开部分(总账与资金、组织人事、流程与 OA、消息、合同台账、知识库与 AI、国家包)不在目录里,永远可用
 * - 单据用 DocDef.module、应用目录用 AppEntry.module、前端菜单用 MenuDef.module 标注所属模块
 * - 公司开通的模块存 Org.modules;保存时自动补齐依赖(expandModules)
 * - 停用模块:入口隐藏、新建 / 提交 / 下推被拦(引擎 assertModule),已有单据照常查看、在途审批照常走完
 *
 * 本文件不依赖任何框架,seed.ts 也直接引用。
 */

export interface BizModuleDef {
  key: string;
  nameZh: string;
  nameEn: string;
  /** 分组(界面按组展示) */
  group: string;
  /** 依赖的模块:开通本模块时自动带上 */
  requires: string[];
  descZh: string;
  descEn: string;
  /** 与其他板块怎么衔接(数据从哪来、流到哪去) */
  linkZh?: string;
  linkEn?: string;
}

export const BIZ_MODULES: BizModuleDef[] = [
  { key: 'scm', group: 'general', nameZh: '供应链', nameEn: 'Supply Chain', requires: [], descZh: '采购申请、询价、采购订单、入库、退货、调拨、盘点、库存', descEn: 'Purchasing, receipts, transfers, stock counts, inventory', linkZh: '入库、出库按移动加权算成本并自动出凭证;各行业的领料、发货、门店扣库存都用这里的库存', linkEn: 'Receipts / issues cost at moving average and post vouchers; every industry draws on this stock' },
  { key: 'market', group: 'general', nameZh: '市场运营', nameEn: 'Marketing', requires: [], descZh: '商机、营销活动、客服工单', descEn: 'Opportunities, campaigns, service tickets', linkZh: '往来单位在这里维护,合同、采购、销售、收付款都引用;商机可转报价 / 投标', linkEn: 'Maintains business partners used by contracts, purchasing, sales and payments; opportunities lead to quotes / bids' },
  { key: 'payroll', group: 'general', nameZh: '工资', nameEn: 'Payroll', requires: [], descZh: '工资表、薪资档案、工资条', descEn: 'Payroll runs, salary profiles, payslips', linkZh: '人员与部门取自组织人事;工资表审批后出凭证,挂项目的工资计入项目成本', linkEn: 'Uses HR staff and departments; approved payroll posts vouchers, project payroll goes to project cost' },
  { key: 'dorm', group: 'general', nameZh: '员工宿舍', nameEn: 'Staff Dormitory', requires: [], descZh: '宿舍房间、入住与退宿、床位看板', descEn: 'Dorm rooms, check-in / check-out, bed board', linkZh: '入住人员取自组织人事;住宿费清单供财务核算', linkEn: 'Residents come from HR; lodging charge lists feed finance' },

  { key: 'vehicle', group: 'general', nameZh: '车辆与用车', nameEn: 'Vehicles & Car Use', requires: [], descZh: '车辆档案与证照、用车申请(审批、派车、还车)、派车看板与用车统计', descEn: 'Vehicle register & licences, car-use requests (approval, dispatch, return), dispatch board and usage report', linkZh: '车辆证照与保养到期自动提醒;运输包、工程机械设备台账引用这里的车辆档案', linkEn: 'Licence and service due reminders; the transport pack and the engineering equipment ledger reference these vehicles' },

  { key: 'attendance', group: 'general', nameZh: '考勤', nameEn: 'Attendance', requires: [], descZh: '考勤组与节假日、网页 / 手机打卡与考勤机导入、补卡与加班申请、月度考勤汇总与结账', descEn: 'Attendance groups & holidays, web / mobile punch and time-clock import, correction and overtime requests, monthly summary and close', linkZh: '请假、出差审批后自动计入出勤;结账后的缺勤与加班小时带入工资草稿(缺勤扣款、加班费)', linkEn: 'Approved leave and trips count as attendance; closed-month absences and overtime hours flow into payroll drafts (absence deduction, overtime pay)' },

  { key: 'sales', group: 'general', nameZh: '销售', nameEn: 'Sales', requires: ['scm'], descZh: '报价、销售合同、发货、销售退货', descEn: 'Quotations, sales contracts, deliveries, returns', linkZh: '发货扣供应链库存并结转成本;收款走财务;报价可从市场商机来', linkEn: 'Deliveries reduce supply-chain stock and post cost of sales; receipts flow through finance' },

  { key: 'bom', group: 'general', nameZh: '物料清单 / 配方', nameEn: 'BOM / Recipes', requires: ['scm'], descZh: '产品物料清单,餐饮作菜品配方', descEn: 'Bills of materials, also used as recipes', linkZh: '物料取自供应链物料档案;生产工单与餐饮配方都用它展开用料', linkEn: 'Uses supply-chain items; production orders and recipes explode materials from it' },
];

export const MODULE_KEYS = BIZ_MODULES.map((m) => m.key);

/** 常开的通用板块(不在可选目录里,所有公司都有;引导与模块调整里显示为「已包含」) */
export const CORE_FEATURES = [
  { key: 'finance', nameZh: '财务', nameEn: 'Finance', descZh: '总账与凭证、资金与出纳、报销借款、固定资产、税务、报表与结账;各板块单据审批后自动出凭证', descEn: 'GL & vouchers, cash, claims, fixed assets, tax, statements; every module posts vouchers here' },
  { key: 'org', nameZh: '组织人事', nameEn: 'Organization & HR', descZh: '公司、部门、岗位、人员、入转调离、员工证件;权限随岗位带出', descEn: 'Companies, departments, positions, staff lifecycle; permissions follow positions' },
  { key: 'workflow', nameZh: '审批流程与 OA', nameEn: 'Workflow & OA', descZh: '所有单据走同一套审批;请假、出差、用印、办公用品等行政申请', descEn: 'One approval engine for all documents; leave, travel, seals, supplies' },
  { key: 'contracts', nameZh: '合同台账', nameEn: 'Contract Ledger', descZh: '各板块的合同统一归集、到期提醒与归档', descEn: 'Contracts from every module in one ledger with reminders' },
  { key: 'collab', nameZh: '消息协同', nameEn: 'Messaging', descZh: '待办提醒、单据内沟通、即时消息', descEn: 'To-dos, in-document discussion, chat' },
  { key: 'kb', nameZh: '知识库与 AI', nameEn: 'Knowledge Base & AI', descZh: '制度手册、AI 填单与审核、自然语言查询', descEn: 'Policies and manuals, AI filling / review, natural-language queries' },
];
export const BIZ_MODULE_MAP = new Map(BIZ_MODULES.map((m) => [m.key, m]));
const BY_KEY = BIZ_MODULE_MAP;

export interface IndustryDef {
  key: string;
  nameZh: string;
  nameEn: string;
  /** 列表排序(行业包的行业按同一口径插入;「通用 / 服务」999 总在最后) */
  sort?: number;
    /** 推荐模块(依赖由 expandModules 补齐,不必列) */
  modules: string[];
}

/** 行业 → 推荐模块。新建公司时按所选行业的并集预勾选,用户可再加减 */
export const INDUSTRIES: IndustryDef[] = [
  { key: 'general', nameZh: '通用 / 服务', nameEn: 'General / Services', modules: ['payroll'], sort: 999 },
];

export const INDUSTRY_KEYS = INDUSTRIES.map((i) => i.key);

/** 补齐依赖、去掉未知 key,按目录顺序返回 */
export function expandModules(keys: Iterable<string>): string[] {
  const out = new Set<string>();
  const add = (k: string) => {
    const def = BY_KEY.get(k);
    if (!def || out.has(k)) return;
    out.add(k);
    def.requires.forEach(add);
  };
  for (const k of keys) add(k);
  return MODULE_KEYS.filter((k) => out.has(k));
}

/** 所选行业的推荐模块(已补依赖) */
export function modulesForIndustries(industries: Iterable<string>): string[] {
  const keys: string[] = [];
  for (const i of industries) keys.push(...(INDUSTRIES.find((x) => x.key === i)?.modules ?? []));
  return expandModules(keys);
}

/**
 * 当前视图下可用的模块:选了某家公司 = 该公司开通的模块;管理员「全部公司」= 各公司开通模块的并集
 * (不再是「全部模块」,否则只开了工程的公司,管理员也会看到所有行业板块)。
 * 菜单、搜索按它显示;单据拦截仍按单据所属的当前公司(assertModule)。
 */
export async function visibleModules(
  db: { org: { findMany(args: { where: object; select: { modules: true } }): Promise<{ modules: string[] }[]> } },
  u: { companyId?: string | null; companyIds: string[] },
): Promise<string[]> {
  const where = u.companyId ? { id: u.companyId } : u.companyIds.length ? { id: { in: u.companyIds } } : { type: 'company' };
  const rows = await db.org.findMany({ where, select: { modules: true } });
  return expandModules(rows.flatMap((r) => r.modules));
}

/**
 * 模块是否可用。
 * @param need 单据 / 菜单 / 应用标的模块;不填 = 常开
 * @param enabled 公司开通的模块;null = 不限制(管理员「全部公司」)
 */
export function moduleOn(need: string | undefined, enabled: readonly string[] | null | undefined): boolean {
  return !need || enabled == null || enabled.includes(need);
}
