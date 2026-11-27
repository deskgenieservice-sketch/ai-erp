// 顶栏搜索「功能」组的数据来源:把 nav.tsx 的导航树展开成可检索的条目(单一来源,权限 / 行业过滤直接复用 visibleMenus)
// 搜得到 = 菜单里看得到:条目只由 visibleMenus 过滤后的树生成,子入口(页签)再按自己的 perm 过滤
import { pinyin } from 'pinyin-pro';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import i18n from '../i18n';
import { EXTRA_MENUS, MenuDef, NAV, SpaceDef, visibleMenus } from '../modules/nav';

export interface NavEntry {
  key: string;
  /** 跳转路径;子入口带 ?tab=<tab> */
  path: string;
  labelZh: string;
  labelEn: string;
  /** 面包屑(图标栏 > 分组 > 菜单),不含自身 */
  crumbZh: string;
  crumbEn: string;
  keywords: string[];
  /** 全拼 / 首字母:依次对应 [中文标签, ...中文关键词],已去空格转小写 */
  py: string[];
  pyInitials: string[];
  /** 是否为设置页内的页签子入口 */
  sub: boolean;
}

type Can = (perm: string) => boolean;
type T = (key: string) => string;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '');
const hasZh = (s: string) => /[一-龥]/.test(s);
const pyFull = (s: string) => norm(pinyin(s, { toneType: 'none', type: 'array' }).join(''));
const pyFirst = (s: string) => norm(pinyin(s, { pattern: 'first', toneType: 'none', type: 'array' }).join(''));

/**
 * 按权限与公司开通行业展开导航索引(纯函数,不依赖 React)。
 * spaces 传完整 NAV;modules 为当前公司开通的业务模块(undefined = 不限制)
 */
export function buildNavIndex(spaces: SpaceDef[], can: Can, modules: readonly string[] | undefined, tZh: T, tEn: T, extras = EXTRA_MENUS): NavEntry[] {
  const out: NavEntry[] = [];
  const seen = new Set<string>();

  const push = (m: MenuDef, path: string, crumbs: string[][], sub?: { labelKey: string; keywords?: string[]; key: string }) => {
    const base = [tZh(m.labelKey), tEn(m.labelKey)];
    const label = sub ? [`${base[0]} · ${tZh(sub.labelKey)}`, `${base[1]} · ${tEn(sub.labelKey)}`] : base;
    // 同一页面在多个板块出现且名称相同(如材料入库单)只留第一个
    const dedupe = `${path}|${label[0]}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    const keywords = [...(m.keywords ?? []), ...(sub?.keywords ?? [])];
    const zhTexts = [label[0], ...keywords.filter(hasZh)];
    out.push({
      key: sub ? `${m.key}#${sub.key}` : m.key, path,
      labelZh: label[0], labelEn: label[1],
      crumbZh: crumbs.map((c) => c[0]).join(' > '), crumbEn: crumbs.map((c) => c[1]).join(' > '),
      keywords, py: zhTexts.map(pyFull), pyInitials: zhTexts.map(pyFirst), sub: !!sub,
    });
  };

  const addMenu = (m: MenuDef, crumbs: string[][]) => {
    if (!m.path) return;
    push(m, m.path, crumbs);
    for (const s of m.sections ?? []) {
      if (s.perm && !can(s.perm)) continue;
      push(m, `${m.path}?tab=${s.tab}`, crumbs, s);
    }
  };

  const walk = (list: MenuDef[], crumbs: string[][]) => {
    for (const m of list) {
      if (m.children) walk(m.children, [...crumbs, [tZh(m.labelKey), tEn(m.labelKey)]]);
      else addMenu(m, crumbs);
    }
  };

  for (const s of spaces) {
    const space = [tZh(s.labelKey), tEn(s.labelKey)];
    // 没有二级菜单的空间(如消息)本身就是入口
    if (s.path) addMenu({ key: `space-${s.key}`, labelKey: s.labelKey, path: s.path, keywords: s.keywords }, []);
    if (s.menus) walk(visibleMenus(s.menus, can, modules), [space]);
  }
  // 不在左侧菜单里的页面(个人设置等):只受自身 perm 限制
  for (const { crumbKeys, menu } of extras) {
    if (menu.perm && !can(menu.perm)) continue;
    addMenu(menu, crumbKeys.map((k) => [tZh(k), tEn(k)]));
  }
  return out;
}

/**
 * 匹配并打分,返回按分数降序的条目;忽略大小写和空格。
 * 顺序:标签包含 > 关键词包含 > 首字母(前缀 / 包含) > 全拼包含;标签开头命中加分
 * ponytail: 每次按键线性扫描整个索引(几百条,足够快);条目上千再换前缀树
 */
export function searchNav(index: NavEntry[], q: string, limit = Infinity): NavEntry[] {
  const nq = norm(q);
  if (!nq) return [];
  const ascii = /^[a-z0-9]+$/.test(nq);
  const scored: { e: NavEntry; score: number; i: number }[] = [];
  index.forEach((e, i) => {
    let score = 0;
    const labels = [norm(e.labelZh), norm(e.labelEn)];
    const kws = e.keywords.map(norm);
    if (labels.some((l) => l.startsWith(nq))) score = 100;
    else if (labels.some((l) => l.includes(nq))) score = 90;
    else if (kws.some((k) => k.startsWith(nq))) score = 75;
    else if (kws.some((k) => k.includes(nq))) score = 70;
    else if (ascii && e.pyInitials.some((p) => p.startsWith(nq))) score = 60;
    else if (ascii && e.pyInitials.some((p) => p.includes(nq))) score = 50;
    else if (ascii && e.py.some((p) => p.startsWith(nq))) score = 40;
    else if (ascii && e.py.some((p) => p.includes(nq))) score = 30;
    if (!score) return;
    // 子入口略后于所属菜单;标签越短越贴近
    scored.push({ e, score: score - (e.sub ? 5 : 0) - Math.min(e.labelZh.length, 20) / 100, i });
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.slice(0, limit).map((x) => x.e);
}

/**
 * 从一句话里找提到的功能(给 AI 助手做链接候选):与 searchNav 相反,判断「菜单名 / 同义词是否出现在这句话里」。
 * 例:「差旅费怎么报销」命中「差旅费报销单」的同义词「差旅」、「报销」。匹配越长越靠前;同一页面只留一条
 * ponytail: 纯子串匹配,不做分词;2 个字的泛词(如「申请」)也会命中,靠长度排序把具体功能排在前面
 */
export function matchNavInText(index: NavEntry[], text: string, limit = 8): NavEntry[] {
  const nt = norm(text);
  if (!nt) return [];
  const scored: { e: NavEntry; score: number }[] = [];
  for (const e of index) {
    let best = 0;
    // 菜单名整段出现最可信,加权;英文名太短(如 Tax)容易误中,至少 4 个字符
    for (const l of [e.labelZh, e.labelEn]) {
      const n = norm(l);
      if (n.length >= (hasZh(l) ? 2 : 4) && nt.includes(n)) best = Math.max(best, n.length + 10);
    }
    // 口语说法:「差旅费怎么报销」→「差旅费报销单」,「请假单」→「请假审批」。
    // 中文名去掉末尾的 单 / 单据 / 审批 / 申请 / 表 后取核心词,与问题的最长公共片段 ≥ 2 字且覆盖核心词一半以上才算
    if (!best && hasZh(e.labelZh)) {
      const core = norm(e.labelZh).replace(/(单据|审批|申请|单|表)$/, '');
      const common = longestCommon(core, nt);
      if (common >= 2 && common * 2 >= core.length) best = common;
    }
    for (const k of e.keywords) {
      const n = norm(k);
      if (n.length >= (hasZh(k) ? 2 : 4) && nt.includes(n)) best = Math.max(best, n.length);
    }
    if (best) scored.push({ e, score: best - (e.sub ? 1 : 0) });
  }
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  return scored.map((x) => x.e).filter((e) => !seen.has(e.path) && !!seen.add(e.path)).slice(0, limit);
}

/** 两个短字符串的最长公共子串长度(菜单名 ≤ 20 字,逐格动态规划足够快) */
function longestCommon(a: string, b: string): number {
  let best = 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) { cur[j] = prev[j - 1] + 1; if (cur[j] > best) best = cur[j]; }
    }
    prev = cur;
  }
  return best;
}

/** 当前用户 / 公司 / 语言下的导航索引 */
export function useNavIndex(): NavEntry[] {
  const { me, can } = useAuth();
  const { i18n: inst } = useTranslation();
  return useMemo(
    () => buildNavIndex(NAV, can, me?.modules, i18n.getFixedT('zh-CN') as T, i18n.getFixedT('en-US') as T),
    // me 变化(切公司 / 改权限)或词条语言包切换时重算;can 随 me 变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me, inst.language],
  );
}
