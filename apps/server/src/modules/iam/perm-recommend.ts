/**
 * 岗位权限预推荐(纯函数,不依赖框架;见 docs/ARCHITECTURE.md §18.4)
 *
 * 1. 归类:部门 → 职能(Org.function),岗位 → 职责(Position.duty)+ 层级(Position.level)。
 *    先按名称关键词(本文件的同义词表),匹配不到才由 AI 从枚举里选(见 perm-recommend.module.ts),都由人确认后保存。
 * 2. 推荐:(职能, 职责, 层级)→ 角色,每个角色带理由;只推荐当前公司已开通模块里的角色。
 * 3. 不自动生效:人在岗位编辑页或「岗位权限推荐」批量页确认后才写入 Position.roleCodes。
 *
 * 三员角色(系统 / 安全 / 审计管理员)与超级管理员从不推荐,只能由安全管理员手工指定。
 */

export interface Labeled { key: string; nameZh: string; nameEn: string }

/** 部门职能 */
export const DEPT_FUNCTIONS: (Labeled & { keywords: string[]; defaultDuty?: string })[] = [
  { key: 'management', nameZh: '管理层', nameEn: 'Management', keywords: ['总经理', '总裁', '董事', '经理办', '总经办', '管理层', '领导', 'management', 'executive', 'board', "ceo", 'general manager'] },
  { key: 'finance', nameZh: '财务', nameEn: 'Finance', defaultDuty: 'accountant', keywords: ['财务', '会计', '资金', '结算中心', '财会', 'finance', 'accounts', 'accounting', 'treasury'] },
  { key: 'hr_admin', nameZh: '人事行政', nameEn: 'HR & Admin', defaultDuty: 'hr_officer', keywords: ['人事', '人力', '行政', '综合办', '办公室', '后勤', 'hr', 'human resource', 'personnel', 'admin', 'administration', 'general affairs'] },
  { key: 'procurement', nameZh: '采购', nameEn: 'Procurement', defaultDuty: 'buyer', keywords: ['采购', '供应', '物资', '招采', 'procurement', 'purchasing', 'sourcing', 'supply'] },
  { key: 'warehouse', nameZh: '仓储', nameEn: 'Warehouse', defaultDuty: 'warehouse_keeper', keywords: ['仓库', '仓储', '库房', '物流中心', '配送', 'warehouse', 'store room', 'storeroom', 'inventory', 'distribution'] },
  { key: 'sales', nameZh: '销售 / 贸易', nameEn: 'Sales / Trading', defaultDuty: 'sales_rep', keywords: ['销售', '贸易', '营销', '业务部', '外贸', '国际贸易', '商务', 'sales', 'trading', 'trade', 'commercial', 'export'] },
  { key: 'marketing', nameZh: '市场', nameEn: 'Marketing', defaultDuty: 'marketing_officer', keywords: ['市场', '品牌', '客服', '客户服务', 'marketing', 'brand', 'customer service'] },
  { key: 'engineering', nameZh: '工程项目', nameEn: 'Engineering / Projects', defaultDuty: 'engineer', keywords: ['工程', '项目部', '项目', '施工', '技术部', '工地', '营地', 'engineering', 'project', 'construction', 'site'] },
  { key: 'production', nameZh: '生产', nameEn: 'Production', keywords: ['生产', '车间', '制造', '工厂', '厂', '质检', 'production', 'workshop', 'factory', 'plant', 'manufacturing'] },
  { key: 'store', nameZh: '门店 / 餐饮 / 酒店', nameEn: 'Stores / F&B / Hotel', defaultDuty: 'store_clerk', keywords: ['门店', '店', '超市', '餐厅', '食堂', '厨房', '酒店', '前台', '客房', 'store', 'shop', 'outlet', 'restaurant', 'canteen', 'kitchen', 'hotel', 'front desk'] },
  { key: 'fleet', nameZh: '车队 / 运输', nameEn: 'Fleet / Transport', keywords: ['车队', '运输', '物流', '调度', 'fleet', 'transport', 'haulage', 'logistics', 'dispatch'] },
  { key: 'it', nameZh: '信息技术', nameEn: 'IT', keywords: ['信息', '技术支持', '网络', '电脑', 'it', 'information', 'technology', 'digital'] },
  { key: 'other', nameZh: '其他', nameEn: 'Other', keywords: [] },
];

/** 岗位职责;scope 限定只在这些部门职能下按关键词匹配(解决「收银」「出纳」英文都叫 cashier 之类的歧义) */
export const DUTIES: (Labeled & { keywords: string[]; scope?: string[] })[] = [
  { key: 'general_manager', nameZh: '总经理 / 公司领导', nameEn: 'General Manager / Executive', keywords: ['总经理', '副总', '总裁', '董事长', '总监', 'general manager', 'gm', 'ceo', 'cfo', 'coo', 'director', 'managing director', 'president'] },
  { key: 'accountant', nameZh: '会计', nameEn: 'Accountant', keywords: ['会计', '核算', '财务专员', '财务经理', '财务主管', '税务', 'accountant', 'accounting', 'bookkeeper', 'finance officer', 'finance manager', 'tax'] },
  { key: 'cashier', nameZh: '出纳', nameEn: 'Cashier (Treasury)', keywords: ['出纳', 'cashier', 'treasury'], scope: ['finance', 'management', 'hr_admin', 'other'] },
  { key: 'hr_officer', nameZh: '人事专员', nameEn: 'HR Officer', keywords: ['人事', '人力', '招聘', '薪酬', '培训', 'hr', 'human resource', 'recruit', 'payroll officer'] },
  { key: 'admin_officer', nameZh: '行政专员', nameEn: 'Admin Officer', keywords: ['行政', '文员', '秘书', '前台文员', '后勤', '司务', 'admin', 'secretary', 'clerk', 'receptionist', 'office'] },
  { key: 'buyer', nameZh: '采购员', nameEn: 'Buyer', keywords: ['采购', '采买', '招采', 'buyer', 'purchaser', 'purchasing', 'procurement', 'sourcing'] },
  { key: 'warehouse_keeper', nameZh: '库管员', nameEn: 'Warehouse Keeper', keywords: ['库管', '仓管', '保管', '仓库', '收发', 'storekeeper', 'store keeper', 'warehouse', 'inventory'] },
  { key: 'sales_rep', nameZh: '业务员 / 销售', nameEn: 'Sales Representative', keywords: ['业务员', '销售', '业务', '跟单', '外贸', 'sales', 'merchandiser', 'account manager', 'trader'] },
  { key: 'marketing_officer', nameZh: '市场 / 客服专员', nameEn: 'Marketing / Service Officer', keywords: ['市场', '客服', '品牌', '推广', 'marketing', 'customer service', 'promotion'] },
  { key: 'project_manager', nameZh: '项目经理', nameEn: 'Project Manager', keywords: ['项目经理', '项目负责人', '项目总', 'project manager', 'pm'] },
  { key: 'engineer', nameZh: '工程技术人员', nameEn: 'Engineer', keywords: ['工程师', '技术员', '施工员', '质检员', '安全员', '资料员', '预算员', '造价', '测量', 'engineer', 'surveyor', 'quantity', 'qs', 'foreman', 'technician', 'safety officer'] },
  { key: 'planner', nameZh: '生产计划员', nameEn: 'Production Planner', keywords: ['计划员', '生产计划', '物控', 'pmc', 'planner', 'planning'] },
  { key: 'production_worker', nameZh: '生产工人', nameEn: 'Production Worker', keywords: ['工人', '操作工', '班组', '技工', '普工', 'operator', 'worker', 'fitter', 'welder'] },
  { key: 'store_manager', nameZh: '店长', nameEn: 'Store Manager', keywords: ['店长', '值班经理', '餐厅经理', '大堂经理', '前厅经理', 'store manager', 'shop manager', 'restaurant manager', 'duty manager'] },
  { key: 'store_clerk', nameZh: '店员 / 收银', nameEn: 'Store Clerk / Cashier', keywords: ['店员', '收银', '营业员', '服务员', '厨师', '前台', '接待', 'clerk', 'cashier', 'waiter', 'waitress', 'cook', 'chef', 'receptionist', 'shop assistant'], scope: ['store'] },
  { key: 'dispatcher', nameZh: '调度', nameEn: 'Dispatcher', keywords: ['调度', '车队长', 'dispatcher', 'fleet manager', 'transport officer'] },
  { key: 'driver', nameZh: '司机', nameEn: 'Driver', keywords: ['司机', '驾驶员', 'driver'] },
  { key: 'it_admin', nameZh: '信息技术 / 系统管理', nameEn: 'IT / System Admin', keywords: ['网管', '系统管理', '信息技术', '信息化', '信息安全', '网络安全', 'it', 'system admin', 'developer', 'network', 'information security'] },
  { key: 'staff', nameZh: '一般职员', nameEn: 'General Staff', keywords: [] },
];

export const LEVELS: (Labeled & { keywords: string[] })[] = [
  { key: 'head', nameZh: '负责人', nameEn: 'Head', keywords: ['经理', '总监', '部长', '主任', '负责人', '店长', '车队长', '队长', '总经理', '总裁', '董事长', '厂长', 'manager', 'head', 'director', 'chief', 'lead', 'gm', 'ceo', 'cfo', 'president'] },
  { key: 'supervisor', nameZh: '主管', nameEn: 'Supervisor', keywords: ['主管', '组长', '班长', '领班', 'supervisor', 'team leader', 'foreman'] },
  { key: 'staff', nameZh: '专员 / 职员', nameEn: 'Staff', keywords: [] },
];

export const FUNCTION_KEYS = DEPT_FUNCTIONS.map((f) => f.key);
export const DUTY_KEYS = DUTIES.map((d) => d.key);
export const LEVEL_KEYS = LEVELS.map((l) => l.key);

/** 系统角色(种子)所属业务模块:公司没开通该模块就不推荐;不在表里的角色视为常开 */
export const ROLE_MODULE: Record<string, string> = {
  eng_staff: 'eng_project', mfg_staff: 'mfg', store_staff: 'store', fleet_staff: 'logistics', fleet_driver: 'logistics',
  trade_staff: 'sales', purchaser: 'scm', warehouse_keeper: 'scm',
  scm_settings: 'scm', eng_settings: 'eng_project', store_settings: 'store', fleet_settings: 'logistics',
};

/**
 * 跨模块护栏(ARCHITECTURE §21 第 3 步):业务角色 / 设置包只能给这些部门职能下的岗位(人事部门的人不能拿财务权限)。
 * 不在表里的角色(普通员工、部门经理、公司领导、三员、自定义角色)不限。
 * 例外走兼岗 / 临时授权:在对应职能的部门安排一个(限期)岗位,角色随岗位带出,即可通过检查。
 * ponytail: 自定义角色不做跨模块判断(需要时按权限点反推所属模块);部门未归类职能时不拦(先到「岗位权限推荐」归类)
 */
export const ROLE_FUNCTIONS: Record<string, string[]> = {
  finance: ['finance'], cashier: ['finance'], finance_settings: ['finance'],
  hr: ['hr_admin'], hr_settings: ['hr_admin'],
  // 采购、库管在工程项目部、工厂、门店也常见(项目材料员、车间库管、配送中心)
  purchaser: ['procurement', 'warehouse', 'engineering', 'production'],
  warehouse_keeper: ['procurement', 'warehouse', 'engineering', 'production', 'store'],
  scm_settings: ['procurement', 'warehouse'],
  trade_staff: ['sales', 'marketing'],
  eng_staff: ['engineering', 'marketing'], eng_settings: ['engineering'],
  mfg_staff: ['production'],
  store_staff: ['store'], store_settings: ['store'],
  fleet_staff: ['fleet'], fleet_driver: ['fleet'], fleet_settings: ['fleet'],
};

/**
 * 跨模块检查:fns = 本人(或岗位)所在部门的职能(主部门、兼职部门、在任岗位所在部门);
 * 返回不符合的角色 code。所在部门都没归类职能时无法判断,不拦。
 */
export function crossModuleRoles(roleCodes: readonly string[], fns: readonly (string | null | undefined)[]): string[] {
  const known = fns.filter((f): f is string => !!f && f !== 'other');
  if (!known.length) return [];
  return [...new Set(roleCodes)].filter((r) => ROLE_FUNCTIONS[r] && !ROLE_FUNCTIONS[r].some((f) => known.includes(f)));
}
/** 永不推荐的角色 */
export const NEVER_RECOMMEND = ['super_admin', 'sysadmin', 'secadmin', 'auditor'];

const norm = (s: string) => s.toLowerCase().replace(/[\s_\-()()·.、/]+/g, ' ').trim();

/** 关键词命中:英文按整词(允许复数 s / es,避免 it 命中 kitchen),中文直接包含 */
function hit(name: string, kw: string): boolean {
  const n = norm(name);
  const k = norm(kw);
  if (!k) return false;
  if (!/^[a-z0-9 ]+$/.test(k)) return n.includes(k);
  return new RegExp(`(^|[^a-z0-9])${k}(s|es)?([^a-z0-9]|$)`).test(n);
}

/** 按名称取第一个命中的项(按关键词长度优先,长词更具体) */
function bestMatch<T extends { key: string; keywords: string[] }>(items: T[], names: string[], allow?: (x: T) => boolean): T | undefined {
  let best: { item: T; len: number } | undefined;
  for (const item of items) {
    if (allow && !allow(item)) continue;
    for (const kw of item.keywords) {
      if (names.some((n) => n && hit(n, kw)) && kw.length > (best?.len ?? 0)) best = { item, len: kw.length };
    }
  }
  return best?.item;
}

export type Source = 'saved' | 'keyword' | 'ai' | 'default';

/** 泛称:不说明具体职责的词 */
const GENERIC_WORDS = ['专员', '职员', '助理', '干事', '人员', '部门', '岗', '员', 'officer', 'staff', 'assistant', 'executive', 'department', 'dept'];

/** 去掉层级词与泛称后剩下的名称 */
function stripGeneric(name: string): string {
  let s = norm(name);
  const words = [...LEVELS.flatMap((l) => l.keywords), ...GENERIC_WORDS].map(norm).sort((a, b) => b.length - a.length);
  for (const w of words) s = /^[a-z0-9 ]+$/.test(w) ? s.replace(new RegExp(`(^|\\s)${w}(s)?(?=\\s|$)`, 'g'), ' ') : s.split(w).join(' ');
  return s.replace(/\s+/g, ' ').trim();
}

/** 部门职能归类:按部门中英文名;匹配不到返回 undefined(交给 AI 或人工) */
export function classifyDept(nameZh: string, nameEn: string): string | undefined {
  return bestMatch(DEPT_FUNCTIONS, [nameZh, nameEn])?.key;
}

/** 岗位职责与层级归类;部门职能用于消歧与兜底(如财务部的「专员」= 会计) */
export function classifyPosition(nameZh: string, nameEn: string, deptFunction?: string | null): { duty?: string; dutySource?: Source; level: string } {
  const names = [nameZh, nameEn];
  const level = bestMatch(LEVELS, names)?.key ?? 'staff';
  const duty = bestMatch(DUTIES, names, (d) => !d.scope || !deptFunction || d.scope.includes(deptFunction));
  if (duty) return { duty: duty.key, dutySource: 'keyword', level };
  // 名称里只有层级词(如「经理」「专员」):按部门职能的默认职责兜底
  // 只在名称没有别的信息时兜底:去掉层级词与「专员 / 助理」等泛称后为空,或剩下的就是部门职能本身的词(如「贸易经理」)
  const fn = DEPT_FUNCTIONS.find((f) => f.key === deptFunction);
  const rest = stripGeneric(nameZh || nameEn);
  const generic = !rest || (fn?.keywords.some((k) => hit(rest, k)) ?? false);
  if (generic && fn?.defaultDuty) return { duty: fn.defaultDuty, dutySource: 'default', level };
  if (generic && deptFunction === 'management' && level === 'head') return { duty: 'general_manager', dutySource: 'default', level };
  return { level };
}

export interface RoleReason { role: string; reasonZh: string; reasonEn: string }

interface Rule {
  /** 命中条件:不写 = 不限 */
  duty?: string[];
  fn?: string[];
  level?: string[];
  /** 候选角色:按顺序取第一个「角色存在且所属模块已开通」的 */
  roles: string[];
  whyZh: string;
  whyEn: string;
}

/** 推荐规则表(按顺序全部匹配,结果取并集) */
const RULES: Rule[] = [
  { roles: ['employee'], whyZh: '所有员工都能填报本人的报销、请假等申请', whyEn: 'Every employee files their own claims and requests' },
  { duty: ['general_manager'], roles: ['executive'], whyZh: '职责 = 总经理 / 公司领导 → 查看全公司数据', whyEn: 'Duty = general manager → company-wide read access' },
  { fn: ['management'], level: ['head'], roles: ['executive'], whyZh: '管理层负责人 → 查看全公司数据', whyEn: 'Head of management → company-wide read access' },
  { level: ['head'], roles: ['dept_manager'], whyZh: '层级 = 负责人 → 审批并查看本部门及下级数据', whyEn: 'Level = head → approves and sees own department and below' },
  { duty: ['accountant'], roles: ['finance'], whyZh: '职责 = 会计 → 凭证、财务审核、税务;出纳另设', whyEn: 'Duty = accountant → vouchers, finance review, tax' },
  { duty: ['cashier'], roles: ['cashier'], whyZh: '职责 = 出纳 → 收付款、日记账、银行对账;不能审核凭证(管钱不管账)', whyEn: 'Duty = cashier → receipts / payments, journals, bank reconciliation; cannot approve vouchers' },
  { duty: ['hr_officer'], roles: ['hr'], whyZh: '职责 = 人事专员 → 工资、入转调离、员工证件', whyEn: 'Duty = HR officer → payroll, onboarding / transfers, employee documents' },
  { duty: ['buyer'], roles: ['purchaser'], whyZh: '职责 = 采购员 → 采购申请、询价、采购订单、采购退货', whyEn: 'Duty = buyer → requisitions, inquiries, purchase orders, returns' },
  { duty: ['warehouse_keeper'], roles: ['warehouse_keeper'], whyZh: '职责 = 库管 → 出入库、盘点调拨;看不到价格金额', whyEn: 'Duty = warehouse keeper → stock in / out, counts, transfers; prices hidden' },
  { duty: ['sales_rep'], roles: ['trade_staff'], whyZh: '职责 = 业务员 → 报价、销售合同、发货、收款', whyEn: 'Duty = sales rep → quotations, sales contracts, deliveries, receipts' },
  { duty: ['marketing_officer'], roles: ['trade_staff', 'eng_staff'], whyZh: '职责 = 市场 / 客服 → 商机、市场活动、客服工单(随公司业务取贸易或工程业务角色)', whyEn: 'Duty = marketing → opportunities, campaigns, tickets (via the trade or project role)' },
  { duty: ['project_manager', 'engineer'], roles: ['eng_staff'], whyZh: '职责 = 项目经理 / 工程技术 → 工程单据,按参与项目共享', whyEn: 'Duty = project manager / engineer → project documents shared among project members' },
  { fn: ['engineering'], duty: ['staff'], roles: ['eng_staff'], whyZh: '工程项目部门的职员 → 工程单据', whyEn: 'Staff in a project department → project documents' },
  { duty: ['planner'], roles: ['mfg_staff'], whyZh: '职责 = 生产计划 → BOM、工单、领料、完工、缺料分析', whyEn: 'Duty = planner → BOM, work orders, issues, completion, MRP' },
  { duty: ['store_manager', 'store_clerk'], roles: ['store_staff'], whyZh: '职责 = 店长 / 店员 → 日结、会员、门店要货', whyEn: 'Duty = store staff → daily settlement, members, store requisitions' },
  { duty: ['dispatcher'], roles: ['fleet_staff'], whyZh: '职责 = 调度 → 运单、派车、回单、车辆维护', whyEn: 'Duty = dispatcher → waybills, trips, PODs, vehicles' },
  { duty: ['driver'], roles: ['fleet_driver'], whyZh: '职责 = 司机 → 记出车费用', whyEn: 'Duty = driver → trip expenses' },
  // 设置包:只推荐给该模块部门的负责人 / 主管(普通职员只办业务,不改设置)
  { fn: ['finance'], level: ['head', 'supervisor'], roles: ['finance_settings'], whyZh: '财务部门负责人 / 主管 → 财务设置(科目、资金账户、币种汇率、税码、帐套与对接)', whyEn: 'Finance head / supervisor → finance settings' },
  { fn: ['hr_admin'], level: ['head', 'supervisor'], roles: ['hr_settings'], whyZh: '人事行政负责人 / 主管 → 薪酬、宿舍、合同类型与范本、知识库维护', whyEn: 'HR & admin head / supervisor → payroll, dorm, contract and knowledge-base settings' },
  { fn: ['procurement', 'warehouse'], level: ['head', 'supervisor'], roles: ['scm_settings'], whyZh: '采购 / 仓储负责人 / 主管 → 供应链设置(仓库、期初库存)', whyEn: 'Procurement / warehouse head / supervisor → supply chain settings' },
  { fn: ['engineering'], level: ['head', 'supervisor'], roles: ['eng_settings'], whyZh: '工程项目负责人 / 主管 → 工程设置(劳务班组、机械设备)', whyEn: 'Engineering head / supervisor → engineering settings' },
  { fn: ['store'], level: ['head', 'supervisor'], roles: ['store_settings'], whyZh: '门店 / 餐饮 / 酒店负责人 / 主管 → 门店设置(门店、收款渠道、上下限、餐标、房型)', whyEn: 'Store / F&B / hotel head / supervisor → store settings' },
  { fn: ['fleet'], level: ['head', 'supervisor'], roles: ['fleet_settings'], whyZh: '车队负责人 / 主管 → 运输设置(车辆、证照、运价)', whyEn: 'Fleet head / supervisor → transport settings' },
];

/**
 * 推荐角色。
 * @param existing 库里存在的角色 code(自定义删掉了某个系统角色时跳过)
 * @param modules 岗位所属公司开通的模块;null = 不限制
 */
export function recommendRoles(
  c: { fn?: string | null; duty?: string | null; level?: string | null },
  rolePerms: ReadonlyMap<string, readonly string[]>,
  modules: readonly string[] | null,
): { roles: string[]; reasons: RoleReason[]; notes: { zh: string; en: string }[] } {
  const out = new Map<string, RoleReason>();
  const notes: { zh: string; en: string }[] = [];
  const existing = { has: (r: string) => rolePerms.has(r) };
  const ok = (r: string) => existing.has(r) && !NEVER_RECOMMEND.includes(r) && (!ROLE_MODULE[r] || modules == null || modules.includes(ROLE_MODULE[r]));
  for (const rule of RULES) {
    if (rule.duty && !rule.duty.includes(c.duty ?? '')) continue;
    if (rule.fn && !rule.fn.includes(c.fn ?? '')) continue;
    if (rule.level && !rule.level.includes(c.level ?? '')) continue;
    const role = rule.roles.find(ok);
    if (role) {
      if (!out.has(role)) out.set(role, { role, reasonZh: rule.whyZh, reasonEn: rule.whyEn });
    } else if (rule.roles.some((r) => existing.has(r) && ROLE_MODULE[r])) {
      notes.push({ zh: `${rule.whyZh.split(' → ')[0]},但公司未开通对应模块,未推荐业务角色`, en: `${rule.whyEn.split(' → ')[0]}, but the company has not enabled the module, so no business role is recommended` });
    }
  }
  // 其他推荐角色已包含普通员工的全部权限时,不再单列普通员工
  const emp = rolePerms.get('employee') ?? [];
  if (out.size > 1 && [...out.keys()].some((r) => r !== 'employee' && emp.every((p) => rolePerms.get(r)?.includes(p)))) out.delete('employee');
  if (c.duty === 'it_admin') notes.push({ zh: '系统 / 安全 / 审计管理员(三员)不自动推荐,需安全管理员手工指定', en: 'The three admin roles are never recommended; the security admin assigns them manually' });
  return { roles: [...out.keys()], reasons: [...out.values()], notes };
}

// ---------------- 职责冲突(不相容岗位分离) ----------------

export interface SodRule {
  key: string;
  level: 'block' | 'warn';
  /** 每组至少有一个权限点命中才算拥有该职责;全部组都拥有 = 冲突 */
  groups: string[][];
  nameZh: string;
  nameEn: string;
}

/** 三员:系统管理员 / 安全管理员 / 审计管理员两两互斥 */
const SYS = ['system:org:manage', 'system:user:manage'];
const SEC = ['system:role:manage', 'system:role:assign'];
const AUD = ['system:audit'];

export const SOD_RULES: SodRule[] = [
  { key: 'sys_sec', level: 'block', groups: [SYS, SEC], nameZh: '系统管理员与安全管理员不能是同一人(三员分立)', nameEn: 'System admin and security admin must be different people' },
  { key: 'sys_aud', level: 'block', groups: [SYS, AUD], nameZh: '系统管理员与审计管理员不能是同一人(三员分立)', nameEn: 'System admin and auditor must be different people' },
  { key: 'sec_aud', level: 'block', groups: [SEC, AUD], nameZh: '安全管理员与审计管理员不能是同一人(三员分立)', nameEn: 'Security admin and auditor must be different people' },
  { key: 'cash_voucher', level: 'warn', groups: [['finance:cashier'], ['finance:voucher:manage']], nameZh: '出纳同时能审核凭证(管钱又管账)', nameEn: 'Cashier can also approve vouchers' },
  { key: 'po_gr', level: 'warn', groups: [['trade:po:create'], ['trade:gr:create']], nameZh: '采购下单同时能做入库验收', nameEn: 'Same person can place purchase orders and receive goods' },
  { key: 'voucher_pay', level: 'warn', groups: [['finance:voucher:manage'], ['trade:payment:create']], nameZh: '能审核凭证的人同时能发起付款', nameEn: 'Voucher approver can also raise payments' },
  { key: 'payroll_cash', level: 'warn', groups: [['hr:payroll:create'], ['finance:cashier']], nameZh: '做工资表的人同时管出纳付款', nameEn: 'Payroll preparer also handles cash payments' },
];

const matchPerm = (granted: string, need: string) =>
  granted === '*' || granted === need || (granted.endsWith(':*') && need.startsWith(granted.slice(0, -1)));

/** 按最终权限集合检查职责冲突;超级管理员(*)不检查 */
export function checkSod(perms: readonly string[]): SodRule[] {
  if (perms.includes('*')) return [];
  return SOD_RULES.filter((r) => r.groups.every((g) => g.some((need) => perms.some((p) => matchPerm(p, need)))));
}
