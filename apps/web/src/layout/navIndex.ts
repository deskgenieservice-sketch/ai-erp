// 导航索引的 React 钩子;纯函数(建索引 / 搜索 / 从一句话里找功能)在 navMatch.ts,这里原样转出,引用方不用改
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import i18n from '../i18n';
import { NAV } from '../modules/nav';
import { buildNavIndex, NavEntry, T } from './navMatch';

export { buildNavIndex, matchNavInText, searchNav } from './navMatch';
export type { NavEntry } from './navMatch';

/** 当前用户 / 公司 / 语言下的导航索引 */
export function useNavIndex(): NavEntry[] {
  const { me, can } = useAuth();
  const { i18n: inst } = useTranslation();
  return useMemo(
    () => buildNavIndex(NAV, can, me?.modules, i18n.getFixedT('zh-CN') as T, i18n.getFixedT('en-US') as T),
    // me 变化(切公司 / 改权限)或词条语言包切换时重算;can 随 me 变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me, inst.language],
  );
}
