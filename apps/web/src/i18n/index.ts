// 界面多语言:i18next。业务数据的双语用 pickName()(nameZh/nameEn)
// 文案组织:
//   zh-CN.ts / en-US.ts      公共词条(英文包结构由 TS 强制与中文包一致)
//   packs/*.ts               各模块自己的词条包,自动合并;导出 { 'zh-CN': {...}, 'en-US': {...} }
//   ../modules/<行业包>/i18n.ts  行业包自带的词条包(同格式),与 packs/*.ts 一起合并;同名命名空间(nav / doctype / bizmod 等)逐键深度合并
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import enUS from './en-US';
import { mergePacks, type Pack } from './merge';
import zhCN from './zh-CN';

// 通用词条包 + 各行业包自带的词条包(modules/<包>/i18n.ts)
const packs = [
  ...Object.values(import.meta.glob<{ default: Pack }>('./packs/*.ts', { eager: true })),
  ...Object.values(import.meta.glob<{ default: Pack }>('../modules/*/i18n.ts', { eager: true })),
].map((m) => m.default);
const merge = (base: object, lang: keyof Pack) => mergePacks(base, packs, lang);

export type Lang = 'zh-CN' | 'en-US';
const KEY = 'erp_lang';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'zh-CN' || saved === 'en-US') return saved;
  } catch { /* ignore */ }
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
}

void i18n.use(initReactI18next).init({
  resources: { 'zh-CN': { translation: merge(zhCN, 'zh-CN') }, 'en-US': { translation: merge(enUS, 'en-US') } },
  lng: initialLang(),
  fallbackLng: 'zh-CN',
  interpolation: { escapeValue: false },
  returnObjects: true,
});

export function setLang(lang: Lang) {
  try { localStorage.setItem(KEY, lang); } catch { /* ignore */ }
  void i18n.changeLanguage(lang);
  document.documentElement.lang = lang;
}

export default i18n;
