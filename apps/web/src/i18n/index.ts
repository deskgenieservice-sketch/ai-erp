// 界面多语言:i18next。业务数据的双语用 pickName()(nameZh/nameEn)
// 文案组织:
//   zh-CN.ts / en-US.ts      公共词条(英文包结构由 TS 强制与中文包一致)
//   packs/*.ts               各模块自己的词条包,自动合并;导出 { 'zh-CN': {...}, 'en-US': {...} }
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import enUS from './en-US';
import zhCN from './zh-CN';

type Pack = { 'zh-CN': Record<string, unknown>; 'en-US': Record<string, unknown> };
const packs = Object.values(import.meta.glob<{ default: Pack }>('./packs/*.ts', { eager: true })).map((m) => m.default);
const merge = (base: object, lang: keyof Pack) => Object.assign({}, base, ...packs.map((p) => p[lang]));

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
