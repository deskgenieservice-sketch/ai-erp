// 前端自检脚本(nav-check / ai-match-check)里装填前端行业包清单:esbuild 不支持 Vite 的 import.meta.glob,
// 这里按模板路径把 src/modules/*/pack.tsx 打进来,放到 globalThis.__FRONT_PACKS__,src/modules/packs.ts 在非 Vite 环境读它。
// 必须在 import nav / packs 之前 import(放在 import 列表最前)。
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.cwd(), 'apps/web/src/modules');
const loaded: Record<string, unknown> = {};
for (const d of readdirSync(dir)) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  if (existsSync(join(dir, d, 'pack.tsx'))) loaded[`./${d}/pack.tsx`] = require(`../src/modules/${d}/pack.tsx`);
}
(globalThis as { __FRONT_PACKS__?: unknown }).__FRONT_PACKS__ = loaded;
