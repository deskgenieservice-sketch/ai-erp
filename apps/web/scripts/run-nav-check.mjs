// 跑导航自检:用 vite 自带的 esbuild 把 nav-check.tsx 打包到仓库 .tmp/ 后执行(不为此新增依赖)
// 用法:pnpm nav:check
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve('vite'))('esbuild');
const outfile = join(here, '../../../.tmp/nav-check.cjs');

await esbuild.build({
  entryPoints: [join(here, 'nav-check.tsx')],
  bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile, logLevel: 'error',
  nodePaths: [join(here, '../node_modules')],
});
const r = spawnSync(process.execPath, [outfile], { stdio: 'inherit', cwd: join(here, '../../..') });
process.exit(r.status ?? 1);
