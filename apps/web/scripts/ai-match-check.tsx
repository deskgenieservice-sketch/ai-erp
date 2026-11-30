// AI 助手链接候选自检:口语提问 → navCandidatesFor(与 AiAssistant 同一函数)→ 应出现的功能是否在候选里。
// 用法(仓库根目录):
//   pnpm ai:check                                 只测 ① 字面 / 同义词匹配(不需要服务端)
//   pnpm ai:check --api http://127.0.0.1:3100/api  再加 ② 语义检索到的手册章节(POST /ai/related,admin / Demo@123),与线上一致
//   pnpm ai:check --dump                          列出全部功能条目(中文名 / 面包屑 / 关键词),写题目时对照用
// 题库:scripts/fixtures/ai-questions.json 的 nav 期望(与 kb-retrieval-test.py 共用);任一失败退出码为 1
// 视角:全部权限 + 全部行业模块(管理员);标了 known 的题只提示不算失败(写明原因,别用它掩盖新问题)
import './front-packs';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import zhCN from '../src/i18n/zh-CN';
import enUS from '../src/i18n/en-US';
import { mergePacks } from '../src/i18n/merge';
import { NAV } from '../src/modules/nav';
import { buildNavIndex, navCandidatesFor, T } from '../src/layout/navMatch';

type Dict = Record<string, unknown>;
type Pack = { 'zh-CN': Dict; 'en-US': Dict };
// 语言包:公共词条 + packs/*.ts + 各行业包自带的 modules/<包>/i18n.ts(esbuild 按模板路径把目录打进来)
const packDir = join(process.cwd(), 'apps/web/src/i18n/packs');
const modDir = join(process.cwd(), 'apps/web/src/modules');
const packs: Pack[] = [
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ...readdirSync(packDir).filter((f) => f.endsWith('.ts')).map((f) => require(`../src/i18n/packs/${f}`).default),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ...readdirSync(modDir).filter((d) => existsSync(join(modDir, d, 'i18n.ts'))).map((d) => require(`../src/modules/${d}/i18n.ts`).default),
];
const dict = (base: Dict, lang: keyof Pack): Dict => mergePacks(base, packs, lang);
const tr = (d: Dict): T => (key) => {
  const v = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Dict)[k] : undefined), d);
  return typeof v === 'string' ? v : key;
};
const index = buildNavIndex(NAV, () => true, undefined, tr(dict(zhCN, 'zh-CN')), tr(dict(enUS, 'en-US')));

const argv = process.argv.slice(2);
if (argv.includes('--dump')) {
  for (const e of index) console.log(`${e.key}\t${e.labelZh}\t${e.crumbZh}\t${e.keywords.join(',')}`);
  process.exit(0);
}
const apiIdx = argv.indexOf('--api');
const API = apiIdx >= 0 ? argv[apiIdx + 1] : '';

async function post<R>(path: string, body: unknown, token?: string): Promise<R> {
  const res = await fetch(API + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Accept-Language': 'zh-CN', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}`);
  return ((await res.json()) as { data: R }).data;
}

interface Q { q: string; area: string; nav?: string[]; known?: string }

async function main() {
  const token = API ? (await post<{ token: string }>('/auth/login', { username: 'admin', password: 'Demo@123' })).token : '';
  const questions: Q[] = JSON.parse(readFileSync(join(process.cwd(), 'scripts/fixtures/ai-questions.json'), 'utf8'));
  console.log(API ? `① 字面 / 同义词 + ② 语义章节(${API})` : '只测 ① 字面 / 同义词(加 --api 再测语义章节)');
  let failed = 0;
  let total = 0;
  for (const item of questions) {
    if (!item.nav?.length) continue;
    total++;
    const related = API ? (await post<{ texts: string[] }>('/ai/related', { question: item.q }, token)).texts : [];
    const cands = navCandidatesFor(index, item.q, related);
    const got = cands.map((e) => e.labelZh);
    // 期望里任一功能出现在候选里即算过(同一件事可能有两个合理入口);按页面地址比:同一页面在多个板块有不同名字(入库单 = 材料入库单)
    const wantPaths = new Set(index.filter((e) => item.nav!.some((w) => e.labelZh === w || e.labelZh.startsWith(`${w} · `))).map((e) => e.path));
    const ok = cands.some((e) => wantPaths.has(e.path));
    if (!ok && !item.known) failed++;
    const mark = ok ? '✓' : item.known ? '⚠' : '✗';
    console.log(`  ${mark} [${item.area}] ${item.q}${ok ? '' : `\n      期望 ${item.nav.join(' / ')};实得 ${got.join('、') || '(无)'}${item.known ? `\n      已知:${item.known}` : ''}`}`);
  }
  console.log(`\n链接候选:${total - failed}/${total} 通过`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
