// 手机顶栏:返回(首页类页面显示 Logo)+ 页面标题 + 搜索 + 消息 + 头像菜单
// 桌面顶栏上的公司切换、语言、帮助与「设置」空间都收进头像菜单(由 MainLayout 传入 userMenu)
import { LeftOutlined, SearchOutlined } from '@ant-design/icons';
import { Dropdown } from 'antd';
import type { MenuProps } from 'antd';
import { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { matchRoute } from '../modules';
import { HOME_PATH } from '../modules/nav';
import { NotificationBell } from './NotificationBell';
import { useTabs } from './tabs';

/** 不显示返回键的根页面 */
const isRoot = (path: string) => path === HOME_PATH || path === '/' || path === '/im' || path.startsWith('/im/') || path.startsWith('/space/');

export function MobileHeader({ logo, title, userMenu, avatar }: { logo: ReactNode; title: string; userMenu: MenuProps; avatar: ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const tabs = useTabs()?.tabs ?? [];
  const tab = tabs.find((x) => x.key === pathname);
  const route = matchRoute(pathname);
  const pageTitle = tab?.title ?? (tab?.titleKey ? t(tab.titleKey) : route?.titleKey ? t(route.titleKey) : title);
  // 有站内历史就后退,直接打开的链接没有历史时回工作台
  const goBack = () => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate(HOME_PATH));

  return (
    <>
      {isRoot(pathname)
        ? logo
        : <button type="button" className="erp-icon-btn erp-header-btn" aria-label={t('nav.back')} onClick={goBack}><LeftOutlined /></button>}
      <h1 className="erp-mobile-title">{pageTitle}</h1>
      <button type="button" className="erp-icon-btn erp-header-btn" aria-label={t('common.search')} onClick={() => navigate('/search')}><SearchOutlined /></button>
      <NotificationBell />
      <Dropdown menu={userMenu} trigger={['click']} placement="bottomRight">
        <button type="button" className="erp-icon-btn" aria-label={t('me.title')}>{avatar}</button>
      </Dropdown>
    </>
  );
}
