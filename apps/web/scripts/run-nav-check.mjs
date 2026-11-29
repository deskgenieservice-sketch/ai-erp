// 跑前端自检:用 vite 自带的 esbuild 把 scripts/<名称>.tsx 打包到仓库 .tmp/ 后执行(不为此新增依赖)
// 用法:pnpm nav:check(导航结构自检)/ pnpm ai:check(AI 助手口语提问 → 链接候选自检);额外参数原样传给脚本
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve('vite'))('esbuild');
const name = process.argv[2] ?? 'nav-check';
const outfile = join(here, `../../../.tmp/${name}.cjs`);

await esbuild.build({
  entryPoints: [join(here, `${name}.tsx`)],
  bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile, logLevel: 'error',
  nodePaths: [join(here, '../node_modules')],
});
const r = spawnSync(process.execPath, [outfile, ...process.argv.slice(3)], { stdio: 'inherit', cwd: join(here, '../../..') });
process.exit(r.status ?? 1);
