// 左侧导航:图标栏(空间)+ 二级菜单(板块 / 流程阶段 / 页面)
// - 结构来自 modules/nav.tsx;按权限过滤,空间里没有可见页面就不显示该图标
// - 点图标回到该空间上次打开的页面;再点当前空间的图标收起 / 展开二级菜单
// - 窄屏(< md)二级菜单改为抽屉
import { MenuFoldOutlined, RobotOutlined } from '@ant-design/icons';
import { Badge, ConfigProvider, Drawer, Grid, Menu, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import { CSSProperties, KeyboardEvent, PointerEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { leafItems, locate, MenuDef, NAV, SpaceDef, visibleMenus } from '../modules/nav';
import { useTheme } from '../theme/ThemeProvider';
import { openAiAssistant } from './AiAssistant';
import { useUnread } from './unreadStore';

const COLLAPSE_KEY = 'erp_sider_collapsed';
const LAST_KEY = 'erp_nav_last';
const RAIL_W = 64;
const MENU_W = 208;
const TOP = 52; // 顶栏高度
const AI_KEY = 'erp_ai_btn_y';
const AI_H = 56; // 助手按钮高度
const AI_GAP = 8; // 上下留白
const AI_DEFAULT_BOTTOM = 140; // 默认在底部「设置」按钮上方约 70px
const AI_STEP = 16;

const readJson = <T,>(key: string, fallback: T): T => {
  try { return (JSON.parse(localStorage.getItem(key) ?? '') as T) ?? fallback; } catch { return fallback; }
};
const writeStr = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* 无痕模式等 */ } };

/** 图标栏里可上下拖动的「助手」按钮;位置以「距图标栏底部的像素」存本地,窗口变矮时自动夹回可视范围 */
function AiRailButton({ railH }: { railH: number }) {
  const { t } = useTranslation();
  const [bottom, setBottom] = useState(() => {
    const v = Number(readJson<number>(AI_KEY, AI_DEFAULT_BOTTOM));
    return Number.isFinite(v) ? v : AI_DEFAULT_BOTTOM;
  });
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ y: number; b: number; moved: boolean } | null>(null);
  const suppress = useRef(false);

  const clamp = (v: number) => Math.max(AI_GAP, Math.min(v, Math.max(AI_GAP, railH - AI_H - AI_GAP)));
  const shown = clamp(bottom);
  const save = (v: number) => writeStr(AI_KEY, String(Math.round(v)));

  const onDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    // 新的一次按下:清掉上次拖动遗留的「忽略点击」(拖动松开在按钮外时浏览器不会补发 click)
    suppress.current = false;
    drag.current = { y: e.clientY, b: shown, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) <= 4) return;
    if (!d.moved) { d.moved = true; setDragging(true); }
    setBottom(clamp(d.b - dy));
  };
  const onUp = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d?.moved) {
      // 拖动结束:松开时的 click 不当作打开
      suppress.current = true;
      setDragging(false);
      save(clamp(d.b - (e.clientY - d.y)));
    }
  };
  const onClick = () => {
    if (suppress.current) { suppress.current = false; return; }
    openAiAssistant();
  };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const next = clamp(shown + (e.key === 'ArrowUp' ? AI_STEP : -AI_STEP));
    setBottom(next);
    save(next);
  };

  return (
    <Tooltip title={t('nav.aiAssistantTip')} placement="right" mouseEnterDelay={0.6}>
      <button
        type="button"
        aria-label={t('nav.aiAssistantTip')}
        className="erp-rail-ai"
        data-dragging={dragging ? '1' : undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onClick={onClick}
        onKeyDown={onKey}
        style={{
          position: 'absolute', left: (RAIL_W - 52) / 2, bottom: shown, zIndex: 10, width: 52, height: AI_H,
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4,
          border: 'none', borderRadius: 10,
        }}
      >
        <span style={{ fontSize: 20, lineHeight: 1 }}><RobotOutlined /></span>
        <span style={{ fontSize: 12, lineHeight: 1.2, fontWeight: 500, letterSpacing: 0.5 }}>{t('nav.aiAssistant')}</span>
      </button>
    </Tooltip>
  );
}

export function SideNav() {
  const { t } = useTranslation();
  const { me, can } = useAuth();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const screens = Grid.useBreakpoint();
  const narrow = screens.md === false;
  const unread = useUnread();
  const railRef = useRef<HTMLElement>(null);
  const [railH, setRailH] = useState(() => window.innerHeight - TOP);
  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRailH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 按权限过滤后的空间
  const spaces = useMemo(
    () => NAV.map((s) => ({ ...s, menus: s.menus ? visibleMenus(s.menus, can, me?.company?.industries) : undefined })).filter((s) => s.path || s.menus?.length),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [me],
  );

  const hit = useMemo(() => locate(pathname, spaces), [pathname, spaces]);
  const [spaceKey, setSpaceKey] = useState(() => hit?.space ?? 'work');
  // /search、/profile 等不在菜单里的页面:保持当前空间
  useEffect(() => { if (hit) setSpaceKey(hit.space); }, [hit]);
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
  const [drawerOpen, setDrawerOpen] = useState(false);

  // 工作台角标 = 待办数;收到推送(tick 变化)时刷新
  const [todo, setTodo] = useState(0);
  useEffect(() => {
    api<{ todo: number }>('/workflow/counts').then((d) => setTodo(d.todo)).catch(() => {});
  }, [unread.tick]);
  const badges: Record<string, number> = { im: unread.im, work: todo };

  const enterSpace = (s: SpaceDef) => {
    const hasMenu = !!s.menus?.length;
    if (s.key === space?.key && hasMenu) {
      // 再点当前空间:收起 / 展开二级菜单
      if (narrow) setDrawerOpen(!drawerOpen);
      else setCollapsedSaved(!collapsed);
      return;
    }
    setSpaceKey(s.key);
    const first = s.path ?? leafItems(s.menus ?? [])[0]?.path;
    const target = last[s.key] ?? first;
    // 上次的页面可能已无权限:只认仍在本空间内的路径
    const ok = target && locate(target.split('?')[0], spaces)?.space === s.key;
    if (ok || first) navigate(ok ? target : first!);
    if (narrow && hasMenu) setDrawerOpen(true);
  };

  // 图标栏:纯白底、黑色图标与文字;选中项主色底白字(主色随主题)
  const railVars = {
    background: '#fff', borderRight: '1px solid #e8eaee',
    '--rail-fg': '#1f2329', '--rail-fg-strong': '#000', '--rail-hover': '#f2f3f5',
    '--rail-active-bg': theme.primaryColor, '--rail-active-fg': '#fff',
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

  const hasMenu = !!space?.menus?.length;
  const menu = hasMenu && space ? <SpaceMenu space={space} selected={hit?.space === space.key ? hit.item : undefined} onPick={(p) => { navigate(p); setDrawerOpen(false); }} /> : null;
  const showColumn = hasMenu && !narrow && !collapsed;

  return (
    <>
      <nav
        className="erp-no-print"
        aria-label="main"
        ref={railRef}
        style={{
          width: RAIL_W, flex: `0 0 ${RAIL_W}px`, position: 'sticky', top: TOP, height: `calc(100vh - ${TOP}px)`, overflowY: 'auto',
          display: 'flex', flexDirection: 'column', paddingBlock: 10, ...railVars,
        }}
      >
        {spaces.filter((s) => !s.bottom).map(railItem)}
        <div style={{ flex: 1 }} />
        {spaces.filter((s) => s.bottom).map(railItem)}
        <AiRailButton railH={railH} />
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

      <Drawer
        open={narrow && drawerOpen && hasMenu}
        onClose={() => setDrawerOpen(false)}
        placement="left"
        size={MENU_W + 32}
        title={space ? t(space.titleKey) : undefined}
        styles={{ body: { padding: 0 } }}
      >
        {menu}
      </Drawer>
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

/** 二级菜单:板块可折叠,阶段为小标题。展开状态按空间记在本地,窗口缩放 / 抽屉切换重新挂载后保持 */
const OPEN_KEY = 'erp_nav_open';

function SpaceMenu({ space, selected, onPick }: { space: SpaceDef; selected?: string; onPick: (path: string) => void }) {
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
  // 打开某页时自动展开它所在的板块(之后用户仍可手动收起)
  const activeBoard = boards.find((m) => leafItems(m.children ?? []).some((c) => c.key === selected))?.key;
  useEffect(() => {
    if (activeBoard && !saved.includes(activeBoard)) setOpen([...saved, activeBoard]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, space.key]);

  const toItems = (list: MenuDef[]): MenuProps['items'] =>
    list.map((m) => {
      if (m.group) return { type: 'group' as const, key: m.key, label: t(m.labelKey), children: toItems(m.children ?? []) };
      if (m.children) return { key: m.key, icon: m.icon, label: t(m.labelKey), children: toItems(m.children) };
      return { key: m.key, icon: m.icon, label: t(m.labelKey) };
    });

  return (
    <ConfigProvider theme={{ components: { Menu: { itemBg: 'transparent', subMenuItemBg: 'transparent', itemHeight: 38, groupTitleFontSize: 12 } } }}>
      <Menu
        mode="inline"
        theme="light"
        selectedKeys={selected ? [selected] : []}
        openKeys={open}
        onOpenChange={setOpen}
        items={toItems(menus)}
        onClick={({ key }) => paths[key] && onPick(paths[key])}
        style={{ borderInlineEnd: 'none', paddingBlock: 4 }}
      />
    </ConfigProvider>
  );
}
