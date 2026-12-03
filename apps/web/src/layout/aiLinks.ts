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
  const src = (streaming ? text.replace(PARTIAL_MARK, '') : text)
    // 模型有时把候选名称用方括号再写一遍(「[差旅费报销单(业务 > 报账)] [[nav:…]]」),链接本身会显示名称,去掉重复的方括号文字
    .replace(/\[[^\[\]\n]{1,80}\]\s*(?=\[\[(?:nav|doc):)/g, '');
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

/** 从提问里取单号(如 XF202611260060、CC202611270012),用来给 AI 找单据候选 */
export function extractDocNos(text: string): string[] {
  return [...new Set(text.toUpperCase().match(/\b[A-Z]{2,4}\d{8,}\b/g) ?? [])].slice(0, 5);
}

// 不对用户展示的系统内部信息:页面路由的一级目录(与前端路由一致)
const ROUTE_ROOTS = 'api|biz|flow|finance|admin|masterdata|print|drafts|space|me|im|kb|apps|setup|workbench|payroll|hr|office|contracts|eng|trade|mfg|store|hotel|dorm|attendance|retail|catering|logistics|search|profile|account|expense|messages|roadmap|ask|data|market|gantt';
const ROUTE_PATH = new RegExp(`(^|[\\s\`'"(（「:：,，])\\/(?:${ROUTE_ROOTS})(?:\\/[\\w:.-]+)*\\/?(?:\\?[^\\s\`'")）」]*)?(?=$|[\\s\`'")）」,，。;；!！?？])`, 'gim');
// 权限码(如 finance:voucher:view):三段及以上才算,避免误伤普通「a:b」写法
const PERM_CODE = /\b[a-z]+(?::[a-z_]+){2,}\b/g;
// 蛇形内部代码(如 leave_request、dept_budget)
const SNAKE = /\b[a-z]+(?:_[a-z0-9]+)+\b/g;
// 反引号里的驼峰字段名(如 `reasonCategory`)
const CODE_CAMEL = /`[a-z]+[A-Z][A-Za-z0-9]*`/g;

/**
 * 显示 AI 回答前抹掉系统内部信息:页面路径 / 接口地址、权限码、内部代码与字段名。
 * 只处理纯文本,站内跳转一律用受控标记 [[nav:…]] / [[doc:…]](不含这些模式,不受影响);
 * 抹掉后留下的空反引号、空括号一并清理
 */
export function redactInternals(text: string): string {
  // 受控标记(单据标记里本身带 leave_request 这类代码)原样保留,只处理标记之间的文字
  return text.split(/(\[\[(?:nav|doc):[^\]]*\]\])/).map((part, i) => (i % 2 ? part : part
    .replace(ROUTE_PATH, '$1')
    .replace(PERM_CODE, '')
    .replace(CODE_CAMEL, '')
    .replace(SNAKE, '')
    .replace(/``/g, '')
    // 地址被抹掉的 Markdown 链接 [文字]() 还原成纯文字
    .replace(/\[([^\]\n]+)\]\(\s*\)/g, '$1')
    .replace(/[（(]\s*[)）]/g, '')
    .replace(/[ \t]{2,}/g, ' '))).join('');
}
