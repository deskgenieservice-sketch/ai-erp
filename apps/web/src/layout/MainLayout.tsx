// 主框架:顶栏(Logo/应用中心/搜索/语言/待办/用户)+ 左侧导航(图标栏 + 二级菜单)+ 多页签 + 内容区 + 水印 + AI 助手
// 样式全部来自主题变量,管理员改主题后整体联动
import {
  AppstoreOutlined, BankOutlined, DownOutlined, EditOutlined, GlobalOutlined, KeyOutlined, LogoutOutlined, QuestionCircleOutlined, UserOutlined,
} from '@ant-design/icons';
import { App, Dropdown, Layout, Spin, Tooltip, Watermark } from 'antd';
import type { MenuProps } from 'antd';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { api, companyStore } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { setLang } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { pickName } from '../utils/format';
import { useMobile } from '../utils/useMobile';
import { MobileHeader } from './MobileHeader';
import { markNavSheetOpened } from './MobileNav';
import { useSheetGestures } from './useSheetGestures';
import { AiAssistant } from './AiAssistant';
import { AiFloat } from './AiFloat';
import { GlobalSearch } from './GlobalSearch';
import { IncomingCall } from './IncomingCall';
import { NotificationBell } from './NotificationBell';
import { SideNav, useVisibleSpaces } from './SideNav';
import { STATUS_COLOR, StatusAvatar, WORK_STATUSES } from '../components/WorkStatus';
import { UserAvatar } from '../components/UserAvatar';
import { TabsBar, TabsProvider } from './tabs';
import { SetupBanner } from '../modules/setup/SetupBanner';
import { HOME_PATH } from '../modules/nav';

const { Header, Content } = Layout;

export default function MainLayout() {
  const { t, i18n } = useTranslation();
  const { me, logout, reloadMe } = useAuth();
  const { message } = App.useApp();
  const { theme, systemName } = useTheme();
  const navigate = useNavigate();
  const fg = 'var(--erp-header-fg)';
  const isEn = i18n.language === 'en-US';
  const mobile = useMobile();
  const { pathname, search } = useLocation();
  const spaces = useVisibleSpaces();
  useSheetGestures(mobile);

  const switchCompany = (key: string) => {
    if (key === (me?.company?.id ?? 'all')) return;
    companyStore.set(key);
    window.location.assign(HOME_PATH);
  };
  const changeLang = (key: string) => {
    setLang(key as 'zh-CN' | 'en-US');
    void api('/auth/locale', { method: 'PUT', body: { locale: key } }).catch(() => {});
  };
  const canSwitch = !!me?.canSwitchCompany && (me?.companies.length ?? 0) > 1;
  const companyItems = [{ key: 'all', label: t('nav.allCompanies') }, { type: 'divider' as const }, ...(me?.companies ?? []).map((c) => ({ key: c.id, label: pickName(c) }))];

  // 头像菜单:桌面与手机共用;手机上把顶栏放不下的公司切换、语言、帮助、设置类空间也收进来
  const userMenu: MenuProps = {
    items: [
      ...(mobile ? [
        ...(canSwitch ? [{ key: 'company', icon: <BankOutlined />, label: me?.company ? pickName(me.company) : t('nav.allCompanies'), children: companyItems.map((x) => ('key' in x ? { ...x, key: `company:${x.key}` } : x)) }] : []),
        ...spaces.filter((s) => s.bottom).map((s) => ({ key: `space:${s.key}`, icon: s.icon, label: t(s.titleKey) })),
        { key: 'lang', icon: <GlobalOutlined />, label: t('nav.language'), children: [{ key: 'lang:zh-CN', label: `简体中文${isEn ? '' : ' ✓'}` }, { key: 'lang:en-US', label: `English${isEn ? ' ✓' : ''}` }] },
        { key: 'help', icon: <QuestionCircleOutlined />, label: t('nav.help') },
        { type: 'divider' as const },
      ] : []),
      { key: 'settings', icon: <UserOutlined />, label: t('me.title') },
      // 工作状态快捷切换(通讯录里别人看到的就是这个)
      {
        key: 'status', label: t('me.workStatus'),
        // 固定宽高 + 不参与伸缩,否则菜单图标位会把圆点拉成椭圆
        icon: <span style={{ display: 'inline-flex', width: 14, justifyContent: 'center', flex: 'none' }}><span style={{ width: 8, height: 8, minWidth: 8, borderRadius: '50%', background: STATUS_COLOR[(me?.workStatus ?? 'online') as keyof typeof STATUS_COLOR] ?? STATUS_COLOR.online }} /></span>,
        children: WORK_STATUSES.map((s) => ({
          key: `status:${s}`,
          label: <span className="flex items-center gap-2"><span style={{ width: 8, height: 8, borderRadius: '50%', background: STATUS_COLOR[s] }} />{t(`wstatus.${s}`)}{me?.workStatus === s ? ' ✓' : ''}</span>,
        })),
      },
      { key: 'profile', icon: <EditOutlined />, label: t('p2.mySignature') },
      { key: 'password', icon: <KeyOutlined />, label: t('menu.changePassword') },
      { type: 'divider' },
      { key: 'logout', icon: <LogoutOutlined />, label: t('common.logout'), danger: true },
    ],
    onClick: ({ key }) => {
      if (key === 'logout') return logout();
      if (key.startsWith('company:')) return switchCompany(key.slice(8));
      if (key.startsWith('lang:')) return changeLang(key.slice(5));
      if (key === 'help') return navigate('/help');
      if (key.startsWith('space:')) {
        markNavSheetOpened();
        return navigate(pathname + search, { state: { navSheet: key.slice(6) } });
      }
      if (key.startsWith('status:')) {
        // 换状态时清掉旧备注(备注通常只对某个状态有意义,如「下午 3 点回来」)
        void api('/me/status', { method: 'PUT', body: { workStatus: key.slice(7), workStatusNote: null } })
          .then(reloadMe)
          .then(() => message.success(t('me.statusChanged', { s: t(`wstatus.${key.slice(7)}`) })))
          .catch((e: Error) => message.error(e.message));
        return;
      }
      navigate(key === 'settings' ? '/me/settings' : key === 'profile' ? '/me/settings?tab=signature' : '/me/settings?tab=security');
    },
  };
  const avatar = (
    <StatusAvatar status={me?.workStatus} note={me?.workStatusNote} size={30}>
      <UserAvatar userId={me?.id} name={pickName(me)} size={30} style={{ background: 'rgba(255,255,255,.25)', color: fg }} />
    </StatusAvatar>
  );
  const logo = (
    <div className="flex items-center gap-2 cursor-pointer shrink-0 md:min-w-[200px]" onClick={() => navigate(HOME_PATH)}>
      <span style={{ width: 32, height: 32, borderRadius: 6, background: 'rgba(255,255,255,.18)', border: `1px solid ${fg}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 13 }}>
        {theme.logoText}
      </span>
      <span style={{ fontSize: 16, fontWeight: 600, whiteSpace: 'nowrap' }} className="hidden md:inline">{systemName}</span>
    </div>
  );

  return (
    <TabsProvider>
      <Layout style={{ minHeight: '100vh' }}>
        <Header style={{ display: 'flex', alignItems: 'center', gap: mobile ? 2 : 12, paddingInline: mobile ? 8 : 'clamp(12px, 3vw, 50px)', color: fg, position: 'sticky', top: 0, zIndex: 20, boxShadow: '0 1px 4px rgba(0,0,0,.12)' }}>
          {mobile ? <MobileHeader logo={logo} title={systemName} userMenu={userMenu} avatar={avatar} /> : (
            <>
              {logo}
              {/* 多公司:管理员可切换「全部公司 / 某一家」(默认全部);个人只属于一家公司,不显示切换。切换后整页重载 */}
              {canSwitch && me && (
                <Dropdown
                  menu={{
                    selectedKeys: [me.company?.id ?? 'all'],
                    items: companyItems,
                    onClick: ({ key }) => switchCompany(key),
                  }}
                >
                  <span className="flex items-center gap-1 cursor-pointer shrink-0" aria-label={t('nav.switchCompany')} style={{ maxWidth: 220 }}>
                    <BankOutlined /> <span className="truncate hidden sm:inline">{me.company ? pickName(me.company) : t('nav.allCompanies')}</span> <DownOutlined style={{ fontSize: 10 }} />
                  </span>
                </Dropdown>
              )}
              <Tooltip title={t('app.appCenter')}>
                <AppstoreOutlined className="hidden sm:inline-flex" style={{ fontSize: 20, cursor: 'pointer' }} onClick={() => navigate('/apps')} />
              </Tooltip>
              <div className="flex-1 min-w-0">
                <GlobalSearch />
              </div>
              {/* 语言切换 */}
              <Dropdown
                menu={{
                  selectedKeys: [i18n.language],
                  items: [{ key: 'zh-CN', label: '简体中文' }, { key: 'en-US', label: 'English' }],
                  onClick: ({ key }) => changeLang(key),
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
              <Dropdown menu={userMenu}>
                <span className="flex items-center gap-2 cursor-pointer">
                  {avatar}
                  <span className="hidden sm:inline">{pickName(me)}</span>
                  <DownOutlined style={{ fontSize: 10 }} />
                </span>
              </Dropdown>
            </>
          )}
        </Header>

        <Layout style={{ flexDirection: 'row' }}>
          <SideNav />

          <Layout className="erp-main" style={{ minWidth: 0 }}>
            {/* 手机上不显示多页签栏(用顶栏返回键代替) */}
            {!mobile && <TabsBar />}
            <Content className="erp-content" style={{ padding: mobile ? 8 : 12, minWidth: 0 }}>
              {/* 水印容器默认 overflow:hidden 会让页面里所有 position:sticky 失效;clip 同样裁掉水印但不形成滚动容器 */}
              <Watermark style={{ overflow: 'clip' }} content={theme.watermark && me ? [pickName(me), me.username] : undefined} font={{ color: 'rgba(0,0,0,.05)', fontSize: 14 }} gap={[120, 120]}>
                <SetupBanner />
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
