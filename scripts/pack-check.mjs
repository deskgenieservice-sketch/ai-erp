#!/usr/bin/env node
// 行业包边界自检(设计 docs/INDUSTRY-PACKS-DESIGN.md §4.5)。
// 用法(仓库根目录):
//   pnpm pack:check                 ① 核心不引用行业目录(前后端) ③ 前后端清单 key / sort 一致
//   pnpm pack:check --drill         再加 ② 删目录演练:逐个复制服务端源码、删掉该行业目录,核心仍须通过类型检查(每个包约 1 分钟)
//   pnpm pack:check --drill logistics   只演练指定的包
//   演练删包 p 时,同时删掉所有(传递地)import 了 p 目录的其他行业包(行业间依赖由 requires 声明,不算核心问题)
// 过渡期:尚未迁成包的行业目录(PENDING_INDUSTRIES)视同行业包参与依赖闭包,允许 import 行业包;全部迁完后删掉这份名单
// 行业目录 = 含 pack.ts(服务端)/ pack.tsx(前端)的 modules 子目录,自动识别,不用维护名单。任一项不过退出码 1。
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const SERVER = join(ROOT, 'apps/server');
const WEB = join(ROOT, 'apps/web');
const args = process.argv.slice(2);
// ponytail: 尚未迁成包的行业目录(没有 pack.ts / pack.tsx,仍由 app.module 直接引用)。它们建在行业包之上(行业 → 行业),
// 所以允许 import 行业包目录;删包演练时也要连带删掉。全部迁成包后清空这份名单
const PENDING_INDUSTRIES = ['retail', 'catering', 'hotel'];
const drillIdx = args.indexOf('--drill');
const drillOnly = drillIdx >= 0 ? args.slice(drillIdx + 1).filter((a) => !a.startsWith('--')) : null;
let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
};

const packDirs = (modulesDir, file) => readdirSync(modulesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(modulesDir, d.name, file))).map((d) => d.name);
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = join(dir, d.name);
  return d.isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(d.name) ? [p] : [];
});

const serverModules = join(SERVER, 'src/modules');
const webModules = join(WEB, 'src/modules');
const serverPacks = packDirs(serverModules, 'pack.ts');
const webPacks = packDirs(webModules, 'pack.tsx');
console.log(`行业包:服务端 ${serverPacks.join(', ') || '(无)'};前端 ${webPacks.join(', ') || '(无)'}`);

// ① 核心不引用行业目录:行业目录外的文件里不能出现 import … from '<…>/<行业>/…'
console.log('① 核心不引用行业目录');
const importsOf = (file) => [...readFileSync(file, 'utf8').matchAll(/(?:from|import|require)\s*\(?\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
const scan = (srcDir, modulesDir, packs) => {
  const bad = [];
  for (const file of walk(srcDir)) {
    const rel = relative(modulesDir, file);
    const own = [...packs, ...PENDING_INDUSTRIES].find((p) => rel === p || rel.startsWith(`${p}/`));
    if (own) continue; // 行业目录自己的文件不查(行业间依赖由 requires 声明;未迁成包的行业目录同样放行)
    for (const spec of importsOf(file)) {
      if (!spec.startsWith('.')) continue;
      const target = relative(modulesDir, join(file, '..', spec));
      const hit = packs.find((p) => target === p || target.startsWith(`${p}/`));
      if (hit) bad.push(`${relative(ROOT, file)} → ${spec}`);
    }
  }
  return bad;
};
const serverBad = scan(join(SERVER, 'src'), serverModules, serverPacks);
check('服务端核心不引用行业目录', !serverBad.length, serverBad.join('\n      '));
const webBad = scan(join(WEB, 'src'), webModules, webPacks);
check('前端核心不引用行业目录', !webBad.length, webBad.join('\n      '));

// ③ 前后端清单一致:同名包都在,key / sort 相同
console.log('③ 前后端清单一致');
const field = (file, name) => readFileSync(file, 'utf8').match(new RegExp(`^\\s*${name}:\\s*['"]?([\\w-]+)`, 'm'))?.[1];
for (const p of new Set([...serverPacks, ...webPacks])) {
  const s = join(serverModules, p, 'pack.ts');
  const w = join(webModules, p, 'pack.tsx');
  if (!existsSync(s) || !existsSync(w)) { check(`${p}:前后端都有清单`, false, `服务端 ${existsSync(s) ? '有' : '缺'} pack.ts,前端 ${existsSync(w) ? '有' : '缺'} pack.tsx`); continue; }
  const sk = field(s, 'key'), wk = field(w, 'key'), ss = field(s, 'sort'), ws = field(w, 'sort');
  check(`${p}:key / sort 一致`, sk === p && wk === p && ss === ws, `服务端 key=${sk} sort=${ss};前端 key=${wk} sort=${ws}`);
}

// ② 删目录演练:复制服务端源码到 apps/server/.pack-drill/(node_modules 沿用上级),删掉行业目录后 tsc --noEmit
if (drillOnly) {
  console.log('② 删目录演练');
  const targets = drillOnly.length ? drillOnly : serverPacks;
  const drill = join(SERVER, '.pack-drill');
  // 行业目录 = 行业包 + 尚未迁成包的行业目录(过渡期)
  const industries = [...serverPacks, ...PENDING_INDUSTRIES.filter((d) => existsSync(join(serverModules, d)) && !serverPacks.includes(d))];
  // 依赖图:行业目录 a 的文件 import 了行业目录 b → deps[a] 含 b
  const deps = Object.fromEntries(industries.map((a) => [a, new Set()]));
  for (const file of walk(serverModules)) {
    const rel = relative(serverModules, file);
    const a = industries.find((p) => rel.startsWith(`${p}/`));
    if (!a) continue;
    for (const spec of importsOf(file)) {
      if (!spec.startsWith('.')) continue;
      const target = relative(serverModules, join(file, '..', spec));
      const b = industries.find((p) => p !== a && (target === p || target.startsWith(`${p}/`)));
      if (b) deps[a].add(b);
    }
  }
  // 依赖闭包:删 p 时连带删除所有传递依赖 p 的行业目录
  const closure = (p) => {
    const gone = new Set([p]);
    for (let grew = true; grew;) {
      grew = false;
      for (const a of industries) if (!gone.has(a) && [...deps[a]].some((b) => gone.has(b))) { gone.add(a); grew = true; }
    }
    return [...gone];
  };
  // 过渡期:未迁成包的行业目录被删时,app.module.ts 里对它们的静态 import 与 imports 数组项一并去掉(迁成包后不再需要)
  const stripPendingImports = (gone) => {
    const file = join(drill, 'src/app.module.ts');
    let text = readFileSync(file, 'utf8');
    for (const g of gone.filter((d) => PENDING_INDUSTRIES.includes(d) && !serverPacks.includes(d))) {
      for (const m of [...text.matchAll(new RegExp(`^import \\{([^}]+)\\} from '\\./modules/${g}/[^']+';\\n`, 'gm'))]) {
        text = text.replace(m[0], '');
        for (const name of m[1].split(',').map((x) => x.trim()).filter(Boolean)) text = text.replace(new RegExp(`^\\s*${name},\\n`, 'm'), '');
      }
    }
    writeFileSync(file, text);
  };
  for (const p of targets) {
    const gone = closure(p);
    const extra = gone.filter((g) => g !== p);
    if (extra.length) console.log(`  连带删除:${extra.join(', ')}`);
    rmSync(drill, { recursive: true, force: true });
    cpSync(join(SERVER, 'src'), join(drill, 'src'), { recursive: true });
    for (const g of gone) rmSync(join(drill, 'src/modules', g), { recursive: true, force: true });
    stripPendingImports(gone);
    const ts = JSON.parse(readFileSync(join(SERVER, 'tsconfig.json'), 'utf8'));
    writeFileSync(join(drill, 'tsconfig.json'), JSON.stringify({ ...ts, include: ['src/**/*'] }));
    const r = spawnSync('npx', ['tsc', '--noEmit', '-p', join(drill, 'tsconfig.json')], { cwd: SERVER, encoding: 'utf8' });
    const errs = `${r.stdout}${r.stderr}`.split('\n').filter((l) => l.includes('error TS')).slice(0, 5);
    check(`删掉 ${p}${extra.length ? `(及依赖它的 ${extra.join(', ')})` : ''}后核心仍能编译`, r.status === 0, errs.join('\n      '));
  }
  rmSync(drill, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} 项不通过` : '\n全部通过');
process.exit(failed ? 1 : 0);
