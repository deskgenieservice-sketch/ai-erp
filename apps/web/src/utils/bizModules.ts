// 业务模块目录(来自后端 GET /iam/orgs/biz-modules,单一来源 server core/biz-modules.ts)与依赖计算
import { api } from '../api/client';
import { useApi } from './useApi';

export interface BizModule {
  key: string;
  nameZh: string;
  nameEn: string;
  /** 分组 key:general = 通用板块;行业分组由各行业包声明,显示名词条 bizmod.group_<key> 在行业包 i18n.ts */
  group: string;
  requires: string[];
  descZh: string;
  descEn: string;
  /** 与其他板块怎么衔接 */
  linkZh?: string;
  linkEn?: string;
}
export interface BizIndustry { key: string; nameZh: string; nameEn: string; modules: string[] }
/** 常开的通用板块(所有公司都有,不可取消) */
export interface CoreFeature { key: string; nameZh: string; nameEn: string; descZh: string; descEn: string }
export interface BizCatalog { modules: BizModule[]; industries: BizIndustry[]; core: CoreFeature[] }

/** 行业板块的分组(通用板块 group = general 单独显示):取目录里出现的行业分组,按目录顺序(= 行业包 sort) */
export function industryGroups(cat: BizCatalog): string[] {
  return [...new Set(cat.modules.map((m) => m.group).filter((g) => g !== 'general'))];
}

export function useBizCatalog() {
  return useApi(() => api<BizCatalog>('/iam/orgs/biz-modules'), []);
}

/** 补齐依赖,按目录顺序返回(与后端 expandModules 同口径) */
export function expandModules(cat: BizCatalog, keys: Iterable<string>): string[] {
  const byKey = new Map(cat.modules.map((m) => [m.key, m]));
  const out = new Set<string>();
  const add = (k: string) => {
    const m = byKey.get(k);
    if (!m || out.has(k)) return;
    out.add(k);
    m.requires.forEach(add);
  };
  for (const k of keys) add(k);
  return cat.modules.filter((m) => out.has(m.key)).map((m) => m.key);
}

/** 依赖 key 的全部模块(直接或间接),用于停用时连带停用 */
export function dependentsOf(cat: BizCatalog, key: string): string[] {
  const out = new Set<string>();
  const walk = (k: string) => cat.modules.forEach((m) => {
    if (m.requires.includes(k) && !out.has(m.key)) { out.add(m.key); walk(m.key); }
  });
  walk(key);
  return cat.modules.filter((m) => out.has(m.key)).map((m) => m.key);
}

/** 所选行业的推荐模块(已补依赖) */
export function modulesForIndustries(cat: BizCatalog, industries: string[]): string[] {
  return expandModules(cat, industries.flatMap((i) => cat.industries.find((x) => x.key === i)?.modules ?? []));
}
