// 语言包合并(i18n/index.ts 与前端自检脚本共用,不依赖 Vite):词条包按命名空间合并,
// 同名命名空间(行业包把 nav / doctype / bizmod 等的行业词条拆到 modules/<包>/i18n.ts)逐键深度合并;叶子(字符串)后者覆盖前者
export type Dict = Record<string, unknown>;
export type Pack = { 'zh-CN': Dict; 'en-US': Dict };

const isObj = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);

export function deepMerge(a: Dict, b: Dict): Dict {
  const out: Dict = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = isObj(out[k]) && isObj(v) ? deepMerge(out[k] as Dict, v) : v;
  return out;
}

/** 公共词条 + 各词条包(按顺序)合并成一个字典 */
export function mergePacks(base: object, packs: Pack[], lang: keyof Pack): Dict {
  return packs.reduce<Dict>((acc, p) => deepMerge(acc, p[lang]), { ...(base as Dict) });
}
