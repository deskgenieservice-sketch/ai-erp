// 主框架:顶栏(Logo/应用中心/搜索/语言/待办/用户)+ 左侧导航(图标栏 + 二级菜单)+ 多页签 + 内容区 + 水印 + AI 助手
// 样式全部来自主题变量,管理员改主题后整体联动
import {
  AppstoreOutlined, BankOutlined, DownOutlined, EditOutlined, GlobalOutlined, KeyOutlined, LogoutOutlined, QuestionCircleOutlined,
} from '@ant-design/icons';
import { Avatar, Dropdown, Layout, Spin, Tooltip, Watermark } from 'antd';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useNavigate } from 'react-router';
import { api, companyStore } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { setLang } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { pickName } from '../utils/format';
import { AiAssistant } from './AiAssistant';
import { AiFloat } from './AiFloat';
import { GlobalSearch } from './GlobalSearch';
import { IncomingCall } from './IncomingCall';
import { NotificationBell } from './NotificationBell';
import { SideNav } from './SideNav';
import { TabsBar, TabsProvider } from './tabs';

const { Header, Content } = Layout;

export default function MainLayout() {
  const { t, i18n } = useTranslation();
  const { me, logout } = useAuth();
  const { theme, systemName } = useTheme();
  const navigate = useNavigate();
  const fg = 'var(--erp-header-fg)';
  const isEn = i18n.language === 'en-US';

  return (
    <TabsProvider>
      <Layout style={{ minHeight: '100vh' }}>
        <Header style={{ display: 'flex', alignItems: 'center', gap: 12, paddingInline: 'clamp(12px, 3vw, 50px)', color: fg, position: 'sticky', top: 0, zIndex: 20, boxShadow: '0 1px 4px rgba(0,0,0,.12)' }}>
          {/* Logo + 系统名 */}
          {/* 手机宽度下不占 200px 宽,避免顶栏把页面撑出横向滚动 */}
          <div className="flex items-center gap-2 cursor-pointer shrink-0 md:min-w-[200px]" onClick={() => navigate('/workbench')}>
            <span style={{ width: 32, height: 32, borderRadius: 6, background: 'rgba(255,255,255,.18)', border: `1px solid ${fg}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 13 }}>
              {theme.logoText}
            </span>
            <span style={{ fontSize: 16, fontWeight: 600, whiteSpace: 'nowrap' }} className="hidden md:inline">{systemName}</span>
          </div>
          {/* 多公司:管理员可切换「全部公司 / 某一家」(默认全部);个人只属于一家公司,不显示切换。切换后整页重载 */}
          {me?.canSwitchCompany && me.companies.length > 1 && (
            <Dropdown
              menu={{
                selectedKeys: [me.company?.id ?? 'all'],
                items: [{ key: 'all', label: t('nav.allCompanies') }, { type: 'divider' as const }, ...me.companies.map((c) => ({ key: c.id, label: pickName(c) }))],
                onClick: ({ key }) => {
                  if (key === (me.company?.id ?? 'all')) return;
                  companyStore.set(key);
                  window.location.assign('/workbench');
                },
              }}
            >
              <span className="flex items-center gap-1 cursor-pointer shrink-0" aria-label={t('nav.switchCompany')} style={{ maxWidth: 220 }}>
                <BankOutlined /> <span className="truncate hidden sm:inline">{me.company ? pickName(me.company) : t('nav.allCompanies')}</span> <DownOutlined style={{ fontSize: 10 }} />
              </span>
            </Dropdown>
          )}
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

        <Layout style={{ flexDirection: 'row' }}>
          <SideNav />

          <Layout style={{ minWidth: 0 }}>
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
        <AiFloat />
        <IncomingCall />
      </Layout>
    </TabsProvider>
  );
}
