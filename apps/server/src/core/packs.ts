// ============================================================
// 行业包(设计见 docs/INDUSTRY-PACKS-DESIGN.md,用户 2026-11-29 定稿)
//   每个行业目录放一个 pack.ts,调用 registerPack 声明:提供哪些业务模块、属于哪个行业、
//   带哪些部门职能 / 岗位职责 / 内置角色 / 权限推荐规则、对应的 Nest 模块。
//   load-packs.ts 在应用(和 seed)最先扫描加载全部 pack.ts,之后核心各处看到的就是完整清单。
// 依赖方向:行业 → 核心;核心不 import 任何行业目录(本文件只认清单数据)。
// 单据、记账规则、基础资料、权限点仍由各模块自己注册(registerDocType / registerPostingRule / registerEntity / registerModule)。
// ============================================================
import { BIZ_MODULE_MAP, BIZ_MODULES, BizModuleDef, IndustryDef, INDUSTRIES, INDUSTRY_KEYS, MODULE_KEYS } from './biz-modules';
import type { PackDeptTemplate } from '../modules/setup/setup-templates';
import {
  DEPT_FUNCTIONS, DUTIES, DUTY_KEYS, FUNCTION_KEYS, PackRule, RECOMMEND_RULES, ROLE_FUNCTIONS, ROLE_MODULE,
} from '../modules/iam/perm-recommend';

/** 行业包声明的内置角色(启动时同步进数据库:没有就建,已有只补缺的权限,不删不改管理员的调整) */
export interface PackRole {
  code: string; nameZh: string; nameEn: string; description: string;
  permissions: string[]; dataScope: string; sort: number;
  /** 按单据类型覆盖的数据范围(如工程单据按参与项目共享:{ main_contract: 'project' }) */
  dataScopes?: Record<string, string>;
  /** 所属业务模块:公司没开通就不推荐 */
  module?: string;
  /** 只能给这些部门职能下的岗位(跨模块护栏) */
  functions?: string[];
}

/** 单据审批流模板(种子数据) */
export interface PackWorkflow { docType: string; nameZh: string; nameEn: string; steps: object[] }

export interface IndustryPack {
  /** 包名(= 目录名) */
  key: string;
  /** 排序:模块目录与行业列表按它排 */
  sort: number;
  modules: BizModuleDef[];
  industries?: (IndustryDef & { sort: number })[];
  deptFunctions?: typeof DEPT_FUNCTIONS;
  duties?: typeof DUTIES;
  roles?: PackRole[];
  rules?: PackRule[];
  /** 核心角色也可用于本行业的部门职能(如采购员、库管员在工程项目部 / 工厂 / 门店),并入跨模块护栏 ROLE_FUNCTIONS */
  roleFunctions?: Record<string, string[]>;
  /** 给核心内置角色追加的权限(如部门经理、财务、公司领导看本行业单据),同步时只补不删 */
  grants?: Record<string, string[]>;
  /** 给核心角色追加的按单据类型的数据范围(如库管员对领料单 / 生产领料单看全部),同步时只补不覆盖:角色 code → { 单据类型: 范围 } */
  grantScopes?: Record<string, Record<string, string>>;
  /** 给核心角色追加的字段权限(如库管员看不到领料单价格金额),同步时只补不覆盖:角色 code → { 'doc.field': 'hidden' | 'readonly' } */
  grantFieldPerms?: Record<string, Record<string, string>>;
  /** 本行业单据的审批流模板(seed 读取清单生成 WfDefinition,已有的不覆盖;节点构造器见 core/wf-steps) */
  workflows?: PackWorkflow[];
  /** 组织初始化(开通引导)的行业部门模板:核心合成进选项,内容与顺序按包 sort */
  setupTemplates?: PackDeptTemplate[];
  /** 对应的 Nest 模块(延迟取,seed 只读清单时不加载 Nest) */
  nest?: () => unknown;
}

const PACKS: IndustryPack[] = [];
let finalized = false;

export function registerPack(pack: IndustryPack) {
  if (finalized) throw new Error(`行业包 ${pack.key} 注册太晚:load-packs 已完成,必须在 pack.ts 里注册`);
  if (PACKS.some((p) => p.key === pack.key)) throw new Error(`行业包重复注册:${pack.key}`);
  PACKS.push(pack);
}

/** 已注册的行业包(按 sort) */
export function packs(): readonly IndustryPack[] {
  return PACKS;
}

/** 全部内置角色里来自行业包的部分(seed 与启动同步用) */
export function packRoles(): PackRole[] {
  return PACKS.flatMap((p) => p.roles ?? []);
}

/** 各行业包给核心角色追加的权限汇总:角色 code → 权限(去重) */
export function packGrants(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const p of PACKS) for (const [code, perms] of Object.entries(p.grants ?? {})) out[code] = [...new Set([...(out[code] ?? []), ...perms])];
  return out;
}

function mergeNested(pick: (p: IndustryPack) => Record<string, Record<string, string>> | undefined): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const p of PACKS) for (const [code, m] of Object.entries(pick(p) ?? {})) out[code] = { ...(out[code] ?? {}), ...m };
  return out;
}

/** 各行业包给核心角色追加的数据范围汇总:角色 code → { 单据类型: 范围 } */
export const packGrantScopes = () => mergeNested((p) => p.grantScopes);

/** 各行业包给核心角色追加的字段权限汇总:角色 code → { 'doc.field': 权限 } */
export const packGrantFieldPerms = () => mergeNested((p) => p.grantFieldPerms);

/** 各行业包的审批流模板(按包 sort) */
export function packWorkflows(): PackWorkflow[] {
  return PACKS.flatMap((p) => p.workflows ?? []);
}

/** 各行业包的开通引导部门模板(按包 sort) */
export function packSetupTemplates(): PackDeptTemplate[] {
  return PACKS.flatMap((p) => p.setupTemplates ?? []);
}

/** 行业包对应的 Nest 模块(app.module 用) */
export function packNestModules(): unknown[] {
  return PACKS.flatMap((p) => (p.nest ? [p.nest()] : []));
}

/**
 * 全部 pack.ts 加载完后调用一次:按 sort 把各包内容并入核心清单(模块目录、行业、部门职能、职责、推荐规则、角色归属),并做一致性校验。
 * 校验不过直接抛错(启动失败),开发期就暴露。
 */
export function finalizePacks() {
  if (finalized) return;
  finalized = true;
  PACKS.sort((a, b) => a.sort - b.sort || a.key.localeCompare(b.key));
  const dup = (what: string, k: string) => new Error(`行业包 ${what} 重复:${k}`);
  for (const p of PACKS) {
    for (const m of p.modules) {
      if (BIZ_MODULE_MAP.has(m.key)) throw dup('模块', m.key);
      BIZ_MODULES.push(m);
      MODULE_KEYS.push(m.key);
      BIZ_MODULE_MAP.set(m.key, m);
    }
    for (const i of p.industries ?? []) {
      if (INDUSTRY_KEYS.includes(i.key)) throw dup('行业', i.key);
      INDUSTRIES.push(i);
    }
    for (const f of p.deptFunctions ?? []) {
      if (FUNCTION_KEYS.includes(f.key)) throw dup('部门职能', f.key);
      DEPT_FUNCTIONS.splice(DEPT_FUNCTIONS.findIndex((x) => x.key === 'other'), 0, f);
    }
    for (const d of p.duties ?? []) {
      if (DUTY_KEYS.includes(d.key)) throw dup('岗位职责', d.key);
      DUTIES.splice(DUTIES.findIndex((x) => x.key === 'staff'), 0, d);
    }
    for (const r of p.rules ?? []) {
      if (!r.fallbackFor) { RECOMMEND_RULES.push(r); continue; }
      const base = RECOMMEND_RULES.find((x) => x.key === r.fallbackFor);
      if (!base) throw new Error(`行业包 ${p.key} 的推荐规则 fallbackFor 指向不存在的规则:${r.fallbackFor}`);
      base.roles.push(...r.roles);
      base.roleWhy = { ...(base.roleWhy ?? {}), ...Object.fromEntries(r.roles.map((c) => [c, { zh: r.whyZh, en: r.whyEn }])) };
    }
    for (const [code, fns] of Object.entries(p.roleFunctions ?? {})) ROLE_FUNCTIONS[code] = [...new Set([...(ROLE_FUNCTIONS[code] ?? []), ...fns])];
    for (const r of p.roles ?? []) {
      if (r.module) ROLE_MODULE[r.code] = r.module;
      if (r.functions) ROLE_FUNCTIONS[r.code] = r.functions;
    }
  }
  // 行业列表按 sort 排(核心的「通用 / 服务」sort 最大,总在最后);派生 key 列表同步
  INDUSTRIES.sort((a, b) => ((a as { sort?: number }).sort ?? 0) - ((b as { sort?: number }).sort ?? 0));
  INDUSTRY_KEYS.splice(0, INDUSTRY_KEYS.length, ...INDUSTRIES.map((i) => i.key));
  FUNCTION_KEYS.splice(0, FUNCTION_KEYS.length, ...DEPT_FUNCTIONS.map((f) => f.key));
  DUTY_KEYS.splice(0, DUTY_KEYS.length, ...DUTIES.map((d) => d.key));

  // 一致性:依赖与行业推荐的模块都存在;角色的模块 / 职能都存在
  const errors: string[] = [];
  for (const m of BIZ_MODULES) for (const r of m.requires) if (!BIZ_MODULE_MAP.has(r)) errors.push(`模块 ${m.key} 依赖的 ${r} 不存在`);
  for (const i of INDUSTRIES) for (const m of i.modules) if (!BIZ_MODULE_MAP.has(m)) errors.push(`行业 ${i.key} 推荐的模块 ${m} 不存在`);
  for (const r of packRoles()) {
    if (r.module && !BIZ_MODULE_MAP.has(r.module)) errors.push(`角色 ${r.code} 的模块 ${r.module} 不存在`);
    for (const f of r.functions ?? []) if (!FUNCTION_KEYS.includes(f)) errors.push(`角色 ${r.code} 的职能 ${f} 不存在`);
  }
  if (errors.length) throw new Error(`行业包清单不一致:\n${errors.join('\n')}`);
}
