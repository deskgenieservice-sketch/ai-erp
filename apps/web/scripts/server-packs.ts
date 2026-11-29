// 前端自检脚本(nav-check / ai-match-check)里加载服务端行业包清单,让模块目录、行业与服务端运行时一致。
// esbuild 按模板路径把 server/src/modules/*/pack.ts 全部打进来;运行时按目录逐个 require 后 finalizePacks。
// 必须在引用 biz-modules 的代码之前 import(本文件放在 import 列表第一行)。
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { finalizePacks } from '../../server/src/core/packs';

const dir = join(process.cwd(), 'apps/server/src/modules');
for (const d of readdirSync(dir)) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  if (existsSync(join(dir, d, 'pack.ts'))) require(`../../server/src/modules/${d}/pack.ts`);
}
finalizePacks();
