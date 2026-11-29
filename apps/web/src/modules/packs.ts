// 前端行业包(设计见 docs/INDUSTRY-PACKS-DESIGN.md §4.2):自动收集 modules/*/pack.tsx,nav.tsx 拼入行业板块、index.tsx 拼入路由。
// 新增行业 = 在 modules/<行业>/ 放 pack.tsx,这里和 nav / index 都不用改。
// Vite 里用 import.meta.glob;前端自检脚本(esbuild 打包,不支持 glob)由脚本先把清单放进 globalThis.__FRONT_PACKS__(见 web/scripts/front-packs.ts)
import type { FrontModule } from './index';
import type { MenuDef } from './nav';

export interface FrontPack {
  /** 包名(= 目录名,与服务端 pack.ts 的 key 一致) */
  key: string;
  /** 行业板块在「业务 → 行业」里的顺序(与服务端同口径) */
  sort: number;
  frontModule?: FrontModule;
  /** 行业板块(含各板块 settings 声明,录入 / 设置空间随之生成) */
  boards?: MenuDef[];
}

type Loaded = Record<string, { default: FrontPack }>;
const loaded: Loaded = import.meta.env
  ? import.meta.glob<{ default: FrontPack }>('./*/pack.tsx', { eager: true })
  : ((globalThis as { __FRONT_PACKS__?: Loaded }).__FRONT_PACKS__ ?? {});

export const FRONT_PACKS: FrontPack[] = Object.values(loaded).map((m) => m.default).sort((a, b) => a.sort - b.sort || a.key.localeCompare(b.key));

/** 各行业包的板块(按 sort) */
export const packBoards = (): MenuDef[] => FRONT_PACKS.flatMap((p) => p.boards ?? []);
/** 各行业包的路由模块 */
export const packFrontModules = (): FrontModule[] => FRONT_PACKS.flatMap((p) => (p.frontModule ? [p.frontModule] : []));
