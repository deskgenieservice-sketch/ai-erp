// 行业实体的引用显示:行业包在 pack.tsx 里 registerRefKinds 注册各引用类型(如 vehicle)的显示名 / 下拉标签,
// 核心前端(基础数据缓存 refLabel、单据字段 refOptions、基础资料页)只认引用类型字符串,不出现行业实体名。
// 下拉数据来自服务端 GET /masterdata/lookups(各包 registerEntity 的 lookup)。
// 注意:本文件会被 pack.tsx 引用,而 pack.tsx 要能被自检脚本在 node 里加载,所以这里不能 import 国际化 / format,
// 取名函数 name(= format.pickName)由调用方传入。
export type NameFn = (o?: { nameZh?: string; nameEn?: string } | null) => string;

/** 下拉行:至少有 id 与名称,其余字段由各包的 lookup 决定 */
export type LookupRow = { id: string; code?: string; nameZh: string; nameEn: string; [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Lookups = Record<string, LookupRow[]>;

export interface RefKindDef {
  /** 显示名(详情 / 基础资料列表);不写 = 「编码 名称」 */
  label?: (x: LookupRow, name: NameFn) => string;
  /** 单据字段下拉的标签;不写 = label;lookups 用于取关联实体(如房型带所属门店) */
  optionLabel?: (x: LookupRow, lookups: Lookups, name: NameFn) => string;
}

const KINDS = new Map<string, RefKindDef>();

export function registerRefKinds(defs: Record<string, RefKindDef>) {
  for (const [k, d] of Object.entries(defs)) KINDS.set(k, d);
}

/** 默认标签:「编码 名称」 */
const defaultLabel = (x: LookupRow, name: NameFn) => `${x.code ? `${x.code} ` : ''}${name(x)}`;

export function refKindLabel(ref: string, x: LookupRow, name: NameFn): string {
  return (KINDS.get(ref)?.label ?? defaultLabel)(x, name);
}

export function refKindOptionLabel(ref: string, x: LookupRow, lookups: Lookups, name: NameFn): string {
  const d = KINDS.get(ref);
  return d?.optionLabel ? d.optionLabel(x, lookups, name) : (d?.label ?? defaultLabel)(x, name);
}
