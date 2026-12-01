// 前端行业包(设计见 docs/INDUSTRY-PACKS-DESIGN.md §4.2):自动收集 modules/*/pack.tsx,nav.tsx 拼入行业板块、index.tsx 拼入路由。
// 新增行业 = 在 modules/<行业>/ 放 pack.tsx,这里和 nav / index 都不用改。
// Vite 里用 import.meta.glob;前端自检脚本(esbuild 打包,不支持 glob)由脚本先把清单放进 globalThis.__FRONT_PACKS__(见 web/scripts/front-packs.ts)
import type { ComponentType, ReactNode } from 'react';
import type { FrontModule } from './index';
import type { MenuDef } from './nav';
import type { Masterdata } from '../utils/masterdata';

/** 单据详情页附加面板的入参:doc 是当前单据(接口返回的整条记录),editable = 当前用户能改且不在编辑态 */
export interface DocPanelProps { id: string; doc: any; editable: boolean; refreshKey?: number } // eslint-disable-line @typescript-eslint/no-explicit-any

/** 单据结构化字段(json 类型)专用编辑器的入参:value / onChange 由表单注入;total = 单据合计金额,md = 基础数据 */
export interface FieldRendererProps { value?: any; onChange?: (v: any) => void; editing: boolean; total: number; md: Masterdata | undefined } // eslint-disable-line @typescript-eslint/no-explicit-any

/** 明细单价预填:itemId = 刚选的物料,header(key) 取表头字段当前值(日期字段可能是 dayjs 对象) */
export type LinePriceSource = (ctx: { itemId: string; header: (key: string) => unknown }) => Promise<number | null | undefined>;

export interface FrontPack {
  /** 包名(= 目录名,与服务端 pack.ts 的 key 一致) */
  key: string;
  /** 行业板块在「业务 → 行业」里的顺序(与服务端同口径) */
  sort: number;
  frontModule?: FrontModule;
  /** 行业板块(含各板块 settings 声明,录入 / 设置空间随之生成) */
  boards?: MenuDef[];
  /** 单据详情页的附加面板(单据类型 → 面板组件列表),显示条件由面板自己判断;BizFormPage 在明细下方渲染 */
  docPanels?: Record<string, ComponentType<DocPanelProps>[]>;
  /** 单据结构化字段的专用编辑器(键 = `单据类型.字段键`,如 daily_settlement.payments);BizFormPage 渲染 json 字段时按键取 */
  fieldRenderers?: Record<string, ComponentType<FieldRendererProps>>;
  /** 明细选了物料后的单价预填(单据类型 → 取价函数);BizFormPage 只在该行单价还没填时采用,返回 null / undefined 表示不预填。
   *  取价函数里要用接口层请动态 import,清单本身要能被自检脚本在 node 里加载 */
  linePrices?: Record<string, LinePriceSource>;
  /** 不进主布局(无菜单 / 侧栏 / 页签)的页面,如打印页;App.tsx 统一包登录校验后渲染 */
  bareRoutes?: { path: string; element: ReactNode }[];
}

type Loaded = Record<string, { default: FrontPack }>;
const loaded: Loaded = import.meta.env
  ? import.meta.glob<{ default: FrontPack }>('./*/pack.tsx', { eager: true })
  : ((globalThis as { __FRONT_PACKS__?: Loaded }).__FRONT_PACKS__ ?? {});

export const FRONT_PACKS: FrontPack[] = Object.values(loaded).map((m) => m.default).sort((a, b) => a.sort - b.sort || a.key.localeCompare(b.key));

/** 行业板块(按 sort 排);extra = 留在核心、没有行业包的板块(目前无调用者,贸易已迁入 trade_intl 包),与各包一起按 sort 排 */
export const packBoards = (extra: { sort: number; boards: MenuDef[] }[] = []): MenuDef[] =>
  [...FRONT_PACKS, ...extra].sort((a, b) => a.sort - b.sort).flatMap((p) => p.boards ?? []);
/** 各行业包的路由模块 */
export const packFrontModules = (): FrontModule[] => FRONT_PACKS.flatMap((p) => (p.frontModule ? [p.frontModule] : []));
/** 某单据类型下各行业包挂的附加面板 */
export const packDocPanels = (docType: string): ComponentType<DocPanelProps>[] => FRONT_PACKS.flatMap((p) => p.docPanels?.[docType] ?? []);
/** 各行业包的无布局页面(打印页等) */
export const packBareRoutes = (): { path: string; element: ReactNode }[] => FRONT_PACKS.flatMap((p) => p.bareRoutes ?? []);
/** 某单据字段的专用编辑器(各行业包的 fieldRenderers);没有返回 undefined */
export const packFieldRenderer = (docType: string, fieldKey: string): ComponentType<FieldRendererProps> | undefined =>
  FRONT_PACKS.map((p) => p.fieldRenderers?.[`${docType}.${fieldKey}`]).find(Boolean);
/** 某单据类型的明细单价预填函数(各行业包的 linePrices,取第一个);没有返回 undefined */
export const packLinePrice = (docType: string): LinePriceSource | undefined =>
  FRONT_PACKS.map((p) => p.linePrices?.[docType]).find(Boolean);
