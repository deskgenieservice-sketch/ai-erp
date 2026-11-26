// AI 助手回答里的受控站内链接(纯函数,不依赖 React)
// 原则:链接只能来自系统给模型的候选(标记 [[nav:key]] / [[doc:type:id]]),显示时再逐个校验;
//       校验不过的只显示文字,模型自编的网址 / 路径 / javascript: 一律不当链接。
import type { NavEntry } from './navIndex';

export const NAV_SCHEME = 'erp-nav:';
export const DOC_SCHEME = 'erp-doc:';

const NAV_MARK = /\[\[nav:([\w.:-]{1,64})\]\]/g;
const DOC_MARK = /\[\[doc:([\w.-]{1,64}):([\w.:-]{1,64})\]\]/g;
// 流式中尚未写完的标记前缀(如 "[[na" "[[doc:abc:12" "[[nav:xx]"),先不显示
const PARTIAL_MARK = /\[\[?(?:n(?:a(?:v(?::[\w.:-]*)?)?)?|d(?:o(?:c(?::[\w.:-]*)?)?)?)?\]?$/;

/**
 * 把完整的标记转成 Markdown 链接:链接文字留空,由渲染层按索引 / 解析结果填入名称。
 * streaming 为真时,末尾没写完的半截标记先去掉
 */
export function transformMarkers(text: string, streaming = false): string {
  const src = streaming ? text.replace(PARTIAL_MARK, '') : text;
  return src
    .replace(NAV_MARK, (_, key: string) => `[](${NAV_SCHEME}${key})`)
    .replace(DOC_MARK, (_, type: string, id: string) => `[](${DOC_SCHEME}${type}:${id})`);
}

/**
 * react-markdown 的 urlTransform:只放行 http(s)、mailto、erp-nav、erp-doc 和站内相对路径(/ 开头,仍需 resolveRelative 校验);
 * javascript: / data: 等一律丢弃(返回 null → 不生成链接)
 */
export function safeUrl(url: string): string | null {
  const u = url.trim();
  if (/^https?:\/\//i.test(u) || /^mailto:/i.test(u)) return u;
  if (u.toLowerCase().startsWith(NAV_SCHEME) || u.toLowerCase().startsWith(DOC_SCHEME)) return u;
  if (u.startsWith('/') && !u.startsWith('//') && !u.startsWith('/\\')) return u;
  return null;
}

export type ParsedHref =
  | { kind: 'nav'; key: string }
  | { kind: 'doc'; docType: string; docId: string }
  | { kind: 'rel'; path: string }
  | { kind: 'ext'; href: string }
  | { kind: 'none' };

const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** 解析链接地址(已过 safeUrl):区分功能入口 / 单据 / 站内相对路径 / 外链 */
export function parseHref(href: string | undefined | null): ParsedHref {
  const h = safeUrl(href ?? '');
  if (!h) return { kind: 'none' };
  if (h.toLowerCase().startsWith(NAV_SCHEME)) {
    const key = dec(h.slice(NAV_SCHEME.length));
    return /^[\w.:-]{1,64}$/.test(key) ? { kind: 'nav', key } : { kind: 'none' };
  }
  if (h.toLowerCase().startsWith(DOC_SCHEME)) {
    const m = /^([\w.-]{1,64}):([\w.:-]{1,64})$/.exec(dec(h.slice(DOC_SCHEME.length)));
    return m ? { kind: 'doc', docType: m[1], docId: m[2] } : { kind: 'none' };
  }
  if (h.startsWith('/')) return { kind: 'rel', path: h };
  return { kind: 'ext', href: h };
}

/**
 * 功能入口传给模型 / 出现在标记里的短编号:索引 key 形如 /finance/settings#accounts,含 / 和 #,
 * 不符合标记与接口的字符集,所以取 key 的 32 位 FNV-1a 哈希(n + 8 位十六进制),两端按同一算法对应
 * ponytail: 32 位哈希在几百条里碰撞概率可忽略;万一碰撞,查到的是索引里靠前的那条,仍是用户有权限的入口
 */
export function navId(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  return `n${h.toString(16).padStart(8, '0')}`;
}

/** 按短编号查索引条目 */
export const findNavById = (index: NavEntry[], id: string) => index.find((e) => navId(e.key) === id);

/**
 * 模型写的站内相对路径:忽略 query 后必须和索引某条 path 完全一致才算(优先取 query 也一致的条目);
 * 返回索引里的条目(跳转用条目自己的 path,不信任模型给的 query),不在索引里返回 undefined
 */
export function resolveRelative(index: NavEntry[], href: string): NavEntry | undefined {
  const base = (p: string) => p.split(/[?#]/)[0];
  const want = dec(href).replace(/#.*$/, '');
  const exact = index.find((e) => e.path === want);
  if (exact) return exact;
  const p = base(want);
  return index.find((e) => base(e.path) === p && !e.sub) ?? index.find((e) => base(e.path) === p);
}
