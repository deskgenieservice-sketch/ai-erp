// 加载全部行业包:扫描 modules/*/pack.(js|ts) 逐个 require(各自调用 registerPack),再 finalizePacks 并入核心清单。
// 必须在应用其他代码之前执行——main.ts 与 prisma/seed.ts 都把 `import './core/load-packs'` 放在最前(CommonJS 按书写顺序执行)。
// 新增行业 = 在 modules/ 下新建目录并放 pack.ts,这里和核心其他文件都不用改。
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { finalizePacks } from './packs';

const MODULES_DIR = join(__dirname, '../modules');

for (const dir of readdirSync(MODULES_DIR, { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  // 编译后是 pack.js;tsx 直接跑源码(seed)时是 pack.ts
  const file = ['pack.js', 'pack.ts'].map((f) => join(MODULES_DIR, dir.name, f)).find((f) => existsSync(f));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  if (file) require(file);
}
finalizePacks();
