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
  group: 'general' | 'engineering' | 'sales' | 'manufacturing' | 'store' | 'logistics';
  /** 依赖的模块:开通本模块时自动带上 */
  requires: string[];
  descZh: string;
  descEn: string;
}

export const BIZ_MODULES: BizModuleDef[] = [
  { key: 'scm', group: 'general', nameZh: '供应链', nameEn: 'Supply Chain', requires: [], descZh: '采购申请、询价、采购订单、入库、退货、调拨、盘点、库存', descEn: 'Purchasing, receipts, transfers, stock counts, inventory' },
  { key: 'market', group: 'general', nameZh: '市场运营', nameEn: 'Marketing', requires: [], descZh: '商机、营销活动、客服工单', descEn: 'Opportunities, campaigns, service tickets' },
  { key: 'payroll', group: 'general', nameZh: '工资', nameEn: 'Payroll', requires: [], descZh: '工资表、薪资档案、工资条', descEn: 'Payroll runs, salary profiles, payslips' },
  { key: 'dorm', group: 'general', nameZh: '员工公寓', nameEn: 'Staff Housing', requires: [], descZh: '宿舍房间、入住与退宿、床位看板', descEn: 'Dorm rooms, check-in / check-out, bed board' },

  { key: 'eng_project', group: 'engineering', nameZh: '工程项目经营', nameEn: 'Project Business', requires: ['scm'], descZh: '立项、投标、主合同与分包、计量结算、变更签证、经营计划、进度、物资计划与领料', descEn: 'Project setup, bids, main / sub contracts, measurement, variations, plans, schedule, materials' },
  { key: 'eng_site', group: 'engineering', nameZh: '现场管理', nameEn: 'Site Management', requires: ['eng_project'], descZh: '施工日志、质量检查、安全检查', descEn: 'Construction logs, quality and safety inspections' },
  { key: 'eng_closeout', group: 'engineering', nameZh: '竣工与质保金', nameEn: 'Close-out & Retention', requires: ['eng_project'], descZh: '竣工结算、质保金退还与台账、成本预算', descEn: 'Final settlement, retention release, cost budget' },
  { key: 'eng_resources', group: 'engineering', nameZh: '劳务与机械', nameEn: 'Labor & Equipment', requires: ['eng_project'], descZh: '劳务班组与用工结算、机械设备与使用记录', descEn: 'Labor teams and timesheets, equipment usage' },

  { key: 'sales', group: 'sales', nameZh: '销售', nameEn: 'Sales', requires: ['scm'], descZh: '报价、销售合同、发货、销售退货', descEn: 'Quotations, sales contracts, deliveries, returns' },
  { key: 'trade_intl', group: 'sales', nameZh: '外贸', nameEn: 'Export Trade', requires: ['sales'], descZh: '佣金结算、出口退税', descEn: 'Commissions, export tax refunds' },

  { key: 'bom', group: 'manufacturing', nameZh: '物料清单 / 配方', nameEn: 'BOM / Recipes', requires: ['scm'], descZh: '产品物料清单,餐饮作菜品配方', descEn: 'Bills of materials, also used as recipes' },
  { key: 'mfg', group: 'manufacturing', nameZh: '生产', nameEn: 'Production', requires: ['bom'], descZh: '生产工单、领料退料、完工入库、缺料分析、委外加工', descEn: 'Work orders, issues / returns, completion, MRP, subcontracting' },
  { key: 'mfg_cost', group: 'manufacturing', nameZh: '生产成本', nameEn: 'Production Costing', requires: ['mfg'], descZh: '报工、成本分摊', descEn: 'Work reports, cost allocation' },

  { key: 'store', group: 'store', nameZh: '门店运营', nameEn: 'Store Operations', requires: ['scm'], descZh: '门店、收款渠道、会员、销售日结、会员储值、门店日报', descEn: 'Stores, payment channels, members, daily settlement, top-ups' },
  { key: 'retail', group: 'store', nameZh: '零售', nameEn: 'Retail', requires: ['store'], descZh: '价格表、调价、促销、门店要货、商品毛利', descEn: 'Price lists, promotions, store requisitions, item margin' },
  { key: 'catering', group: 'store', nameZh: '餐饮', nameEn: 'Catering', requires: ['store', 'bom'], descZh: '中央厨房加工、厨房领用、团餐结算、餐饮成本', descEn: 'Central kitchen, kitchen issues, group meals, food cost' },
  { key: 'hotel', group: 'store', nameZh: '酒店', nameEn: 'Hotel', requires: ['store'], descZh: '房型、夜审日报、经营指标', descEn: 'Room types, night audit, hotel KPIs' },

  { key: 'logistics', group: 'logistics', nameZh: '运输车队', nameEn: 'Fleet & Haulage', requires: [], descZh: '车辆证照、运价、运单派车回单、出车费用、维修保养', descEn: 'Vehicles, rates, waybills, trips, PODs, trip expenses, maintenance' },
];

export const MODULE_KEYS = BIZ_MODULES.map((m) => m.key);
export const BIZ_MODULE_MAP = new Map(BIZ_MODULES.map((m) => [m.key, m]));
const BY_KEY = BIZ_MODULE_MAP;

export interface IndustryDef {
  key: string;
  nameZh: string;
  nameEn: string;
  /** 推荐模块(依赖由 expandModules 补齐,不必列) */
  modules: string[];
}

/** 行业 → 推荐模块。新建公司时按所选行业的并集预勾选,用户可再加减 */
export const INDUSTRIES: IndustryDef[] = [
  { key: 'engineering', nameZh: '工程', nameEn: 'Engineering', modules: ['eng_project', 'eng_site', 'eng_closeout', 'eng_resources', 'market', 'payroll', 'dorm'] },
  { key: 'trade', nameZh: '贸易', nameEn: 'Trading', modules: ['sales', 'trade_intl', 'market', 'payroll'] },
  { key: 'manufacturing', nameZh: '制造', nameEn: 'Manufacturing', modules: ['sales', 'mfg', 'mfg_cost', 'payroll'] },
  { key: 'retail', nameZh: '零售', nameEn: 'Retail', modules: ['retail', 'payroll'] },
  { key: 'catering', nameZh: '餐饮', nameEn: 'Catering', modules: ['catering', 'retail', 'payroll'] },
  { key: 'hospitality', nameZh: '酒店', nameEn: 'Hospitality', modules: ['hotel', 'catering', 'payroll', 'dorm'] },
  { key: 'logistics', nameZh: '运输', nameEn: 'Logistics', modules: ['logistics', 'payroll'] },
  { key: 'general', nameZh: '通用 / 服务', nameEn: 'General / Services', modules: ['payroll'] },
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
 * 模块是否可用。
 * @param need 单据 / 菜单 / 应用标的模块;不填 = 常开
 * @param enabled 公司开通的模块;null = 不限制(管理员「全部公司」)
 */
export function moduleOn(need: string | undefined, enabled: readonly string[] | null | undefined): boolean {
  return !need || enabled == null || enabled.includes(need);
}
