// 主框架:顶栏(Logo/应用中心/搜索/语言/待办/用户)+ 左侧菜单 + 多页签 + 内容区 + 水印 + AI 助手
// 样式全部来自主题变量,管理员改主题后整体联动
import {
  AppstoreOutlined, DownOutlined, EditOutlined, GlobalOutlined, KeyOutlined, LogoutOutlined, MenuFoldOutlined,
  MenuUnfoldOutlined, QuestionCircleOutlined,
} from '@ant-design/icons';
import { Avatar, Dropdown, Layout, Menu, Spin, Tooltip, Watermark } from 'antd';
import type { MenuProps } from 'antd';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { setLang } from '../i18n';
import { ALL_MENUS, MenuDef } from '../modules';
import { useTheme } from '../theme/ThemeProvider';
import { pickName } from '../utils/format';
import { AiAssistant } from './AiAssistant';
import { GlobalSearch } from './GlobalSearch';
import { NotificationBell } from './NotificationBell';
import { TabsBar, TabsProvider } from './tabs';

const { Header, Sider, Content } = Layout;

function SiderCollapsedKey() {
  try { return localStorage.getItem('erp_sider_collapsed') === '1'; } catch { return false; }
}

export default function MainLayout() {
  const { t, i18n } = useTranslation();
  const { me, logout, can } = useAuth();
  const { theme, systemName } = useTheme();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(SiderCollapsedKey);

  const toggle = () => {
    setCollapsed(!collapsed);
    try { localStorage.setItem('erp_sider_collapsed', collapsed ? '0' : '1'); } catch { /* ignore */ }
  };

  const menuItems = useMemo(() => {
    const build = (list: MenuDef[]): MenuProps['items'] =>
      list
        .filter((m) => !m.perm || can(m.perm))
        .map((m) => {
          const children = m.children ? build(m.children) : undefined;
          if (m.children && !children?.length) return null;
          return { key: m.path ?? m.key, icon: m.icon, label: t(m.labelKey), children };
        })
        .filter(Boolean);
    return build(ALL_MENUS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, me, i18n.language]);

  const selectedKey = useMemo(() => {
    // 详情页高亮其列表菜单:/expense/claims/xxx → /expense/claims
    const flat: string[] = [];
    const walk = (l: MenuDef[]) => l.forEach((m) => { if (m.path) flat.push(m.path); if (m.children) walk(m.children); });
    walk(ALL_MENUS);
    return flat.filter((p) => pathname === p || pathname.startsWith(p + '/')).sort((a, b) => b.length - a.length)[0] ?? pathname;
  }, [pathname]);

  const openKeys = useMemo(() => ALL_MENUS.filter((m) => m.children?.some((c) => c.path === selectedKey)).map((m) => m.key), [selectedKey]);
  const [opened, setOpened] = useState<string[]>(openKeys);
  useEffect(() => setOpened((o) => [...new Set([...o, ...openKeys])]), [openKeys]);

  const fg = 'var(--erp-header-fg)';
  const isEn = i18n.language === 'en-US';

  return (
    <TabsProvider>
      <Layout style={{ minHeight: '100vh' }}>
        <Header style={{ display: 'flex', alignItems: 'center', gap: 12, paddingInline: 'clamp(12px, 3vw, 50px)', color: fg, position: 'sticky', top: 0, zIndex: 20, boxShadow: '0 1px 4px rgba(0,0,0,.12)' }}>
          {/* Logo + 系统名 */}
          {/* 手机宽度下不占 200px 宽,避免顶栏把页面撑出横向滚动 */}
          <div className={`flex items-center gap-2 cursor-pointer shrink-0 ${collapsed ? '' : 'md:min-w-[200px]'}`} onClick={() => navigate('/workbench')}>
            <span style={{ width: 32, height: 32, borderRadius: 6, background: 'rgba(255,255,255,.18)', border: `1px solid ${fg}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 13 }}>
              {theme.logoText}
            </span>
            <span style={{ fontSize: 16, fontWeight: 600, whiteSpace: 'nowrap' }} className="hidden md:inline">{systemName}</span>
          </div>
          <Tooltip title={t('app.appCenter')}>
            <AppstoreOutlined className="hidden sm:inline-flex" style={{ fontSize: 20, cursor: 'pointer' }} onClick={() => navigate('/workbench')} />
          </Tooltip>
          <div className="flex-1 min-w-0">
            <GlobalSearch />
          </div>
          {/* 语言切换 */}
          <Dropdown
            menu={{
              selectedKeys: [i18n.language],
              items: [{ key: 'zh-CN', label: '简体中文' }, { key: 'en-US', label: 'English' }],
              onClick: ({ key }) => {
                setLang(key as 'zh-CN' | 'en-US');
                void api('/auth/locale', { method: 'PUT', body: { locale: key } }).catch(() => {});
              },
            }}
          >
            <span className="cursor-pointer flex items-center gap-1" aria-label={t('common.language')}>
              <GlobalOutlined /> {isEn ? 'EN' : '中文'}
            </span>
          </Dropdown>
          {/* 帮助中心 */}
          <Tooltip title={t('menu.help')}>
            <QuestionCircleOutlined className="hidden sm:inline-flex" style={{ fontSize: 18, cursor: 'pointer' }} onClick={() => navigate('/help')} aria-label={t('menu.help')} />
          </Tooltip>
          {/* 消息 */}
          <NotificationBell />
          {/* 用户 */}
          <Dropdown
            menu={{
              items: [
                { key: 'profile', icon: <EditOutlined />, label: t('p2.mySignature') },
                { key: 'password', icon: <KeyOutlined />, label: t('menu.changePassword') },
                { type: 'divider' },
                { key: 'logout', icon: <LogoutOutlined />, label: t('common.logout'), danger: true },
              ],
              onClick: ({ key }) => (key === 'logout' ? logout() : navigate(key === 'profile' ? '/profile' : '/account/password')),
            }}
          >
            <span className="flex items-center gap-2 cursor-pointer">
              <Avatar size={30} style={{ background: 'rgba(255,255,255,.25)', color: fg }}>{pickName(me).slice(0, 1)}</Avatar>
              <span className="hidden sm:inline">{pickName(me)}</span>
              <DownOutlined style={{ fontSize: 10 }} />
            </span>
          </Dropdown>
        </Header>

        <Layout>
          <Sider
            width={208}
            collapsed={collapsed}
            collapsedWidth={56}
            // 窄屏(< md)进入时自动收起,不写入用户偏好;用户仍可手动展开
            breakpoint="md"
            onBreakpoint={(broken) => { if (broken) setCollapsed(true); }}
            theme={theme.siderTheme}
            style={{ position: 'sticky', top: 52, height: 'calc(100vh - 52px)', overflow: 'auto', borderRight: theme.siderTheme === 'light' ? '1px solid #eee' : undefined }}
            className="erp-no-print"
          >
            <div
              onClick={toggle}
              role="button"
              aria-label="toggle menu"
              style={{ height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: theme.siderTheme === 'dark' ? 'rgba(255,255,255,.65)' : '#666', background: 'rgba(0,0,0,.08)' }}
            >
              {collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            </div>
            <Menu
              mode="inline"
              theme={theme.siderTheme}
              selectedKeys={[selectedKey]}
              openKeys={collapsed ? undefined : opened}
              onOpenChange={setOpened}
              items={menuItems}
              onClick={({ key }) => key.startsWith('/') && navigate(key)}
              style={{ borderInlineEnd: 'none' }}
            />
          </Sider>

          <Layout>
            <TabsBar />
            <Content style={{ padding: 12, minWidth: 0 }}>
              <Watermark content={theme.watermark && me ? [pickName(me), me.username] : undefined} font={{ color: 'rgba(0,0,0,.05)', fontSize: 14 }} gap={[120, 120]}>
                <Suspense fallback={<div className="p-10 text-center"><Spin /></div>}>
                  <Outlet />
                </Suspense>
              </Watermark>
            </Content>
          </Layout>
        </Layout>
        <AiAssistant />
      </Layout>
    </TabsProvider>
  );
}
