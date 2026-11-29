// 导航自检:录入 / 设置空间与业务板块的行业 / 模块联动、页面权限、普通员工看不到录入 / 设置 / 数据空间。
// 用法:pnpm nav:check(仓库根目录)。改了 nav.tsx 的板块、模块标记或 settings 后跑一遍;任一项失败退出码为 1。
import './server-packs';
import './front-packs';
import { BIZ_MODULES } from '../../server/src/core/biz-modules';
import { MenuDef, NAV, SPACE_PREFIX, visibleMenus, leafItems } from '../src/modules/nav';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '  ' + JSON.stringify(detail).slice(0, 600)}`);
};

const biz = NAV.find((s) => s.key === 'biz')!.menus!;
const sys = NAV.find((s) => s.key === 'sys')!.menus!;
const entry = NAV.find((s) => s.key === 'entry')!.menus!;
/** 生成的两个空间:录入(原始数据)/ 设置(参数配置) */
const SPACES = { entry, settings: sys } as const;
const MODULE_KEYS = BIZ_MODULES.map((m) => m.key);

/** 业务菜单里每个设置页的声明位置:所在板块 + 沿途的模块标记 */
interface Decl { space: keyof typeof SPACES; board: string; path: string; modules: string[] }
const declared: Decl[] = [];
const walkDecl = (m: MenuDef, board: string, mods: string[]) => {
  const here = m.module ? [...mods, m.module] : mods;
  for (const s of m.settings ?? []) declared.push({ space: s.entry ? 'entry' : 'settings', board, path: s.path!, modules: [...new Set([...here, ...(s.module ? [s.module] : [])])].sort() });
  for (const c of m.children ?? []) if (c.group) walkDecl(c, board, here);
};
for (const m of biz) if (m.children && !m.group) walkDecl(m, m.key, []);

/** 设置空间里生成出来的设置页:所在板块 + 模块标记 */
const generated: Decl[] = [];
for (const [space, menus] of Object.entries(SPACES) as [keyof typeof SPACES, MenuDef[]][]) {
  const prefix = SPACE_PREFIX[space];
  for (const m of menus) {
    if (!m.key.startsWith(prefix) || !m.children) continue;
    for (const leaf of leafItems(m.children)) {
      generated.push({ space, board: m.key.slice(prefix.length), path: leaf.path!, modules: [...new Set([...(m.module ? [m.module] : []), ...(leaf.module ? [leaf.module] : [])])].sort() });
    }
  }
}
const key = (d: Decl) => `${d.space}|${d.board}|${d.path}|${d.modules.join(',')}`;

console.log('① 录入 / 设置板块与业务板块同结构、同模块');
check('每个声明的录入 / 设置页都生成到对应空间的同名板块', declared.length === generated.length && declared.every((d) => generated.some((g) => key(g) === key(d))),
  { declared: declared.map(key), generated: generated.map(key) });
const bizBoards = new Map(biz.filter((m) => m.children && !m.group).map((m) => [m.key, m]));
for (const [space, menus] of Object.entries(SPACES) as [keyof typeof SPACES, MenuDef[]][]) {
  const prefix = SPACE_PREFIX[space];
  check(`${space} 板块的模块 = 业务板块的模块`, menus.filter((m) => m.key.startsWith(prefix) && m.children).every((m) => bizBoards.get(m.key.slice(prefix.length))?.module === m.module));
}
check('原始数据页都在「录入」、参数页都在「设置」', declared.filter((d) => d.path.startsWith('/masterdata/')).every((d) => d.space === 'entry'), declared.filter((d) => d.path.startsWith('/masterdata/') && d.space !== 'entry').map((d) => d.path));

console.log('② 模块标记都是有效的业务模块');
const usedModules = new Set<string>();
const collect = (list: MenuDef[]) => list.forEach((m) => { if (m.module) usedModules.add(m.module); collect(m.children ?? []); collect(m.settings ?? []); });
collect(biz); collect(sys); collect(entry);
const unknown = [...usedModules].filter((m) => !MODULE_KEYS.includes(m));
check('没有拼错 / 不存在的模块 key', unknown.length === 0, unknown);

console.log('③ 任意模块组合下:设置页可见 ⇔ 它在业务里的所属板块 / 分组已开通');
const all = () => true;
let combos = 0;
const bad: string[] = [];
for (let mask = 0; mask < 1 << MODULE_KEYS.length; mask++) {
  const on = MODULE_KEYS.filter((_, i) => mask & (1 << i));
  combos++;
  const visible = { entry: new Set(leafItems(visibleMenus(entry, all, on)).map((m) => m.path)), settings: new Set(leafItems(visibleMenus(sys, all, on)).map((m) => m.path)) };
  for (const d of declared) {
    const expect = d.modules.every((m) => on.includes(m));
    if (visible[d.space].has(d.path) !== expect) bad.push(`${d.space}:${d.path} @ [${on.join(',')}]`);
  }
  if (bad.length > 5) break;
}
check(`遍历 ${combos} 种模块组合,设置页显示与业务开通一致`, bad.length === 0, bad.slice(0, 5));

console.log('④ 录入 / 设置页不在业务菜单重复出现,且都要求权限');
const bizPaths = new Set(leafItems(biz).map((m) => m.path));
const dup = declared.filter((d) => bizPaths.has(d.path)).map((d) => d.path);
check('设置页已从业务菜单移出', dup.length === 0, dup);
const noPerm = [...leafItems(sys), ...leafItems(entry)].filter((m) => !m.perm).map((m) => m.path);
check('录入 / 设置空间每一页都有权限要求', noPerm.length === 0, noPerm);

console.log('⑤ 普通员工(种子数据 EMP 权限)看不到设置空间');
// 运行目录 = 仓库根(run-nav-check.mjs 设定)
const seed = readFileSync(join(process.cwd(), 'apps/server/prisma/seed.ts'), 'utf8');
const empSrc = seed.match(/^const EMP = (\[.*\]);$/m)?.[1];
// 种子里的 EMP 是一行数组字面量(含 flatMap 展开),在这里直接求值
const EMP: string[] = empSrc ? new Function(`return ${empSrc}`)() : [];
check('读到普通员工权限', EMP.length > 10, EMP.length);
const empSys = visibleMenus(sys, (p) => EMP.includes(p), MODULE_KEYS);
check('普通员工的设置空间为空(图标不显示)', empSys.length === 0, leafItems(empSys).map((m) => m.path));
const empEntry = visibleMenus(entry, (p) => EMP.includes(p), MODULE_KEYS);
check('普通员工的录入空间为空(图标不显示)', empEntry.length === 0, leafItems(empEntry).map((m) => m.path));
for (const sp of NAV.filter((x) => !['im', 'work', 'biz', 'sys', 'entry'].includes(x.key) && x.menus)) {
  const v = visibleMenus(sp.menus!, (p) => EMP.includes(p), MODULE_KEYS);
  check(`普通员工看不到「${sp.key}」空间`, v.length === 0, leafItems(v).map((m) => m.path));
}

console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
process.exit(failed ? 1 : 0);
