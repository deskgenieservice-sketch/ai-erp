// 左侧导航:图标栏(空间)+ 二级菜单(板块 / 流程阶段 / 页面)
// - 结构来自 modules/nav.tsx;按权限过滤,空间里没有可见页面就不显示该图标
// - 点有二级菜单的图标只切换菜单、内容区留白(/space/<空间>,不生成页签),点菜单项才打开页面;消息直接打开会话页
// - 再点当前空间的图标不会收起二级菜单(已收起时会展开);收起只用菜单标题右侧的折叠按钮
// - 手机(< md)改为底部图标栏 + 半呼出菜单,见 MobileNav.tsx
import { MenuFoldOutlined } from '@ant-design/icons';
import { Badge, ConfigProvider, Menu, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import { CSSProperties, ReactNode, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { leafItems, locate, MenuDef, NAV, SpaceDef, visibleMenus } from '../modules/nav';
import { useTheme } from '../theme/ThemeProvider';
import { readableOn } from '../utils/format';
import { useMobile } from '../utils/useMobile';
import { MobileNav } from './MobileNav';
import { useUnread } from './unreadStore';
import { OPEN_KEY, resetSpaceOpen } from './navOpen';

const COLLAPSE_KEY = 'erp_sider_collapsed';
const LAST_KEY = 'erp_nav_last';
const RAIL_W = 64;
const MENU_W = 208;
const TOP = 52; // 顶栏高度

const readJson = <T,>(key: string, fallback: T): T => {
  try { return (JSON.parse(localStorage.getItem(key) ?? '') as T) ?? fallback; } catch { return fallback; }
};
const writeStr = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* 无痕模式等 */ } };

/** 按权限与公司开通行业过滤后的空间(没有可见页面的空间不显示);桌面图标栏、手机底部栏与头像菜单共用 */
export function useVisibleSpaces(): SpaceDef[] {
  const { me, can } = useAuth();
  return useMemo(
    () => NAV.map((s) => ({ ...s, menus: s.menus ? visibleMenus(s.menus, can, me?.modules) : undefined })).filter((s) => s.path || s.menus?.length),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me],
  );
}

export function SideNav() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const mobile = useMobile();
  const unread = useUnread();
  const spaces = useVisibleSpaces();

  const hit = useMemo(() => locate(pathname, spaces), [pathname, spaces]);
  // 留白页 /space/<空间>:点图标后内容区留白,图标栏选中该空间
  const blankSpace = /^\/space\/([^/]+)/.exec(pathname)?.[1];
  const [spaceKey, setSpaceKey] = useState(() => hit?.space ?? blankSpace ?? 'work');
  // /search、/profile 等不在菜单里的页面:保持当前空间
  useEffect(() => { if (hit) setSpaceKey(hit.space); else if (blankSpace) setSpaceKey(blankSpace); }, [hit, blankSpace]);
  const space = spaces.find((s) => s.key === spaceKey) ?? spaces[0];

  // 记住每个空间上次打开的页面
  const [last, setLast] = useState<Record<string, string>>(() => readJson(LAST_KEY, {}));
  useEffect(() => {
    if (!hit) return;
    setLast((prev) => {
      const next = { ...prev, [hit.space]: pathname + search };
      writeStr(LAST_KEY, JSON.stringify(next));
      return next;
    });
  }, [hit, pathname, search]);

  const [collapsed, setCollapsed] = useState(() => readJson<number>(COLLAPSE_KEY, 0) === 1);
  const setCollapsedSaved = (v: boolean) => { setCollapsed(v); writeStr(COLLAPSE_KEY, v ? '1' : '0'); };

  // 工作台角标 = 待办数;收到推送(tick 变化)时刷新
  const [todo, setTodo] = useState(0);
  useEffect(() => {
    api<{ todo: number }>('/workflow/counts').then((d) => setTodo(d.todo)).catch(() => {});
  }, [unread.tick]);
  const badges: Record<string, number> = { im: unread.im, work: todo };

  const enterSpace = (s: SpaceDef) => {
    const hasMenu = !!s.menus?.length;
    if (s.key === space?.key && hasMenu) {
      // 再点当前空间:只保证二级菜单是展开的,不会把它收起(收起容易误以为菜单没了);
      // 收起只用菜单标题右侧的折叠按钮
      if (collapsed) setCollapsedSaved(false);
      return;
    }
    setSpaceKey(s.key);
    if (hasMenu) {
      // 切到另一个空间:二级菜单的板块默认全部收起(不沿用上次展开的状态)
      resetSpaceOpen(s.key);
      // 有二级菜单的空间:切换菜单,内容区留白(不能停在上一个空间的页面上,否则图标和内容对不上),
      // 等用户点具体菜单项再打开页面
      navigate(`/space/${s.key}`);
      if (collapsed) setCollapsedSaved(false);
      return;
    }
    // 单页空间(消息 / 工作台):打开本空间主页面;上次停在主页面(含查询参数,如某个会话)才沿用
    // 注意:消息空间还匹配 /messages(消息中心),不能因为上次去过那里就把图标带到消息中心
    if (!s.path) return;
    const target = last[s.key];
    const lastPath = target?.split('?')[0];
    const ok = lastPath && (lastPath === s.path || lastPath.startsWith(`${s.path}/`));
    navigate(ok ? target! : s.path);
  };

  // 图标栏:纯白底、黑色图标与文字;选中项主色底白字(主色随主题)
  const railVars = {
    background: '#fff', borderRight: '1px solid #e8eaee',
    '--rail-fg': '#1f2329', '--rail-fg-strong': '#000', '--rail-hover': '#f2f3f5',
    // 选中项与顶栏同色(换主题时联动);顶栏是浅色时用主色,保证看得出选中
    '--rail-active-bg': readableOn(theme.headerBg) === '#fff' ? theme.headerBg : theme.primaryColor, '--rail-active-fg': '#fff',
  } as unknown as CSSProperties;

  const railItem = (s: SpaceDef) => {
    const active = s.key === space?.key;
    return (
      <Tooltip key={s.key} title={active && collapsed && s.menus?.length ? `${t(s.titleKey)} · ${t('nav.expand')}` : t(s.titleKey)} placement="right" mouseEnterDelay={0.6}>
        <button
          type="button"
          onClick={() => enterSpace(s)}
          aria-label={t(s.titleKey)}
          aria-current={active ? 'page' : undefined}
          className="erp-rail-item"
          style={{
            width: 52, minHeight: 56, margin: '3px auto', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4,
            border: 'none', borderRadius: 10, cursor: 'pointer',
          }}
        >
          <Badge count={badges[s.key] ?? 0} size="small" overflowCount={99} offset={[4, -2]}>
            <span style={{ fontSize: 20, lineHeight: 1, color: 'inherit' }}>{s.icon}</span>
          </Badge>
          <span style={{ fontSize: 12, lineHeight: 1.2, fontWeight: active ? 600 : 500, letterSpacing: 0.5 }}>{t(s.labelKey)}</span>
        </button>
      </Tooltip>
    );
  };

  // 手机:底部图标栏 + 半呼出菜单(有二级菜单的空间只呼出菜单,不跳留白页;单页空间照常直接打开)
  if (mobile) {
    return (
      <MobileNav
        spaces={spaces} current={hit?.space ?? space?.key} badges={badges} onSingle={enterSpace}
        renderMenu={(s, onPick) => <SpaceMenu key={s.key} space={s} selected={hit?.space === s.key ? hit.item : undefined} onPick={onPick} />}
      />
    );
  }

  const hasMenu = !!space?.menus?.length;
  // key = 空间:切换空间时重新挂载,按本地记录(切换时已清空)重新取展开状态
  const menu = hasMenu && space ? <SpaceMenu key={space.key} space={space} selected={hit?.space === space.key ? hit.item : undefined} onPick={(p) => navigate(p)} /> : null;
  const showColumn = hasMenu && !collapsed;

  return (
    <>
      <nav
        className="erp-no-print"
        aria-label="main"
        style={{
          width: RAIL_W, flex: `0 0 ${RAIL_W}px`, position: 'sticky', top: TOP, height: `calc(100vh - ${TOP}px)`, overflowY: 'auto',
          display: 'flex', flexDirection: 'column', paddingBlock: 10, ...railVars,
        }}
      >
        {spaces.filter((s) => !s.bottom).map(railItem)}
        <div style={{ flex: 1 }} />
        {spaces.filter((s) => s.bottom).map(railItem)}
      </nav>

      {showColumn && (
        <aside
          className="erp-no-print"
          style={{
            width: MENU_W, flex: `0 0 ${MENU_W}px`, position: 'sticky', top: TOP, height: `calc(100vh - ${TOP}px)`,
            background: '#fff', borderRight: '1px solid #eceef2', display: 'flex', flexDirection: 'column',
          }}
        >
          <ColumnHeader title={t(space!.titleKey)} action={
            <Tooltip title={t('nav.collapse')}>
              <MenuFoldOutlined role="button" aria-label={t('nav.collapse')} style={{ cursor: 'pointer', color: '#8a8f99' }} onClick={() => setCollapsedSaved(true)} />
            </Tooltip>
          } />
          <div style={{ flex: 1, overflowY: 'auto' }}>{menu}</div>
        </aside>
      )}

    </>
  );
}

function ColumnHeader({ title, action }: { title: string; action: ReactNode }) {
  return (
    <div style={{ height: 48, flex: '0 0 48px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px', borderBottom: '1px solid #f0f1f4' }}>
      <span style={{ fontSize: 15, fontWeight: 600, color: '#1f2329' }}>{title}</span>
      {action}
    </div>
  );
}

/**
 * 二级菜单:板块与其中的子分类都可折叠,默认收起、点开才展开。展开状态按空间记在本地(窗口缩放 / 抽屉切换重新挂载后保持);
 * 从别的空间切进来时清空(见 navOpen.ts),板块回到全部收起
 */

export function SpaceMenu({ space, selected, onPick }: { space: SpaceDef; selected?: string; onPick: (path: string) => void }) {
  const { t } = useTranslation();
  const menus = useMemo(() => space.menus ?? [], [space.menus]);
  const paths = useMemo(() => Object.fromEntries(leafItems(menus).map((m) => [m.key, m.path!])), [menus]);

  const [openMap, setOpenMap] = useState<Record<string, string[]>>(() => readJson(OPEN_KEY, {}));
  const boards = menus.filter((m) => m.children && !m.group);
  // 首次进入的空间:只有一个板块就展开它,否则全部收起
  const saved = openMap[space.key] ?? (boards.length === 1 ? [boards[0].key] : []);
  const open = saved;
  const setOpen = (keys: string[]) => {
    setOpenMap((prev) => {
      const next = { ...prev, [space.key]: keys };
      writeStr(OPEN_KEY, JSON.stringify(next));
      return next;
    });
  };
  // 打开某页时自动展开它所在的板块和子分类(之后用户仍可手动收起)
  const ancestors = useMemo(() => {
    const find = (list: MenuDef[], trail: string[]): string[] | null => {
      for (const m of list) {
        if (m.key === selected) return trail;
        if (m.children) { const r = find(m.children, [...trail, m.key]); if (r) return r; }
      }
      return null;
    };
    return selected ? find(menus, []) ?? [] : [];
  }, [menus, selected]);
  useEffect(() => {
    const missing = ancestors.filter((k) => !saved.includes(k));
    if (missing.length) setOpen([...saved, ...missing]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, space.key]);

  // 置顶醒目入口(业务发起):卡片单独渲染在菜单上方,不进 Menu
  const featured = menus.filter((m) => m.featured && m.path);
  const toItems = (list: MenuDef[]): MenuProps['items'] =>
    list.map((m) => {
      // 分区标题(业务里的 综合 / 财务 / 通用 / 行业):不可折叠、不可点
      if (m.heading) return {
        type: 'group' as const, key: m.key,
        label: (
          <span className="erp-nav-heading" style={{ ['--sec' as string]: m.color ?? '#8c8c8c' }}>
            <span className="erp-nav-heading-icon" aria-hidden>{m.icon}</span>{t(m.labelKey)}
          </span>
        ),
      };
      // 子分类:可折叠的下级菜单(默认收起),标题用小号灰字区别于板块
      if (m.group) return { key: m.key, label: <span style={{ fontSize: 13, color: '#5c6370' }}>{t(m.labelKey)}</span>, children: toItems(m.children ?? []) };
      // 大类别(板块)用粗体,与下面的子分类、页面区分
      if (m.children) return { key: m.key, icon: m.icon, label: <span style={{ fontWeight: 600 }}>{t(m.labelKey)}</span>, children: toItems(m.children) };
      return { key: m.key, icon: m.icon, label: t(m.labelKey) };
    });

  return (
    <ConfigProvider theme={{ components: { Menu: { itemBg: 'transparent', subMenuItemBg: 'transparent', itemHeight: 38, groupTitleFontSize: 12 } } }}>
      {featured.length > 0 && (
        <div style={{ position: 'sticky', top: 0, zIndex: 2, background: '#fff', padding: '10px 10px 6px' }}>
          {featured.map((m) => <FeaturedCard key={m.key} item={m} active={selected === m.key} onPick={() => onPick(m.path!)} />)}
        </div>
      )}
      <Menu
        mode="inline"
        theme="light"
        selectedKeys={selected ? [selected] : []}
        openKeys={open}
        onOpenChange={setOpen}
        items={toItems(menus.filter((m) => !m.featured))}
        onClick={({ key }) => paths[key] && onPick(paths[key])}
        style={{ borderInlineEnd: 'none', paddingBlock: 4 }}
      />
    </ConfigProvider>
  );
}

/** 置顶醒目入口卡片:浅主题色底 + 左侧主色竖条 + 图标、标题与小字说明;随主题主色联动,选中时底色加深 */
function FeaturedCard({ item, active, onPick }: { item: MenuDef; active: boolean; onPick: () => void }) {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const primary = theme.primaryColor;
  const [hover, setHover] = useState(false);
  const pct = active ? 22 : hover ? 17 : 12;
  return (
    <div
      role="button" tabIndex={0} aria-current={active ? 'page' : undefined}
      onClick={onPick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } }}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', cursor: 'pointer', outlineOffset: 2,
        borderRadius: theme.borderRadius + 4, borderLeft: `3px solid ${primary}`,
        background: `color-mix(in srgb, ${primary} ${pct}%, #fff)`, transition: 'background .15s',
      }}
    >
      <span aria-hidden style={{ fontSize: 20, color: primary, lineHeight: 1, display: 'flex' }}>{item.icon}</span>
      <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.3, minWidth: 0 }}>
        <span style={{ fontWeight: 600, fontSize: 14, color: '#1f2329' }}>{t(item.labelKey)}</span>
        {item.subKey && <span style={{ fontSize: 12, color: '#6b7280' }}>{t(item.subKey)}</span>}
      </span>
    </div>
  );
}
