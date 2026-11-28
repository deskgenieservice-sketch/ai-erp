// ============================================================
// 手机外壳导航:底部图标栏 + 左侧半呼出菜单
// - 底部栏 = 桌面左侧图标栏(不含 bottom 的空间,如设置;设置从头像菜单进)。超过 MAX_TABS 个时最后一格收成「更多」
// - 点有二级菜单的空间:左侧滑出菜单(约 3/4 屏宽),右侧内容缩小变暗但仍露出;点单页空间(消息 / 工作台)直接打开
// - 菜单开关记在浏览器历史(location.state.navSheet):手机返回键 / 返回手势收起菜单而不是离开当前页;
//   点菜单项用 replace 跳转,不会多出一条历史;点遮罩、左滑、Esc 都会收起
// - 动效:滑出与遮罩共用 --erp-ease / --erp-dur(index.css),系统开启「减少动态效果」时关闭
// ============================================================
import { AppstoreOutlined, CloseOutlined } from '@ant-design/icons';
import { Badge } from 'antd';
import { ReactNode, TouchEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import type { SpaceDef } from '../modules/nav';
import { resetSpaceOpen } from './navOpen';

const MAX_TABS = 5;
const MORE = '__more';
/** 本次会话里由我们打开的菜单;刷新页面后历史里残留的 navSheet 不再自动弹出 */
let openedThisSession = false;
/** 外部(如头像菜单里的「设置」)呼出某空间菜单前调用:navigate(当前地址, { state: { navSheet: key } }) */
export const markNavSheetOpened = () => { openedThisSession = true; };

interface Props {
  spaces: SpaceDef[];
  /** 当前页面所属空间 */
  current?: string;
  badges: Record<string, number>;
  /** 单页空间(无二级菜单)的进入方式,与桌面一致 */
  onSingle: (s: SpaceDef) => void;
  renderMenu: (s: SpaceDef, onPick: (path: string) => void) => ReactNode;
}

export function MobileNav({ spaces, current, badges, onSingle, renderMenu }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state ?? null) as { navSheet?: string } | null;
  const sheetKey = openedThisSession ? state?.navSheet : undefined;

  const primary = spaces.filter((s) => !s.bottom);
  const overflow = primary.length > MAX_TABS ? primary.slice(MAX_TABS - 1) : [];
  const tabs = overflow.length ? primary.slice(0, MAX_TABS - 1) : primary;

  // 刷新后历史里残留的菜单状态:清掉,不自动弹出
  useEffect(() => {
    if (!openedThisSession && state?.navSheet) navigate(location.pathname + location.search, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 从桌面链接进到留白页 /space/<空间>:手机上直接呼出该空间菜单
  const blank = /^\/space\/([^/]+)/.exec(location.pathname)?.[1];
  useEffect(() => {
    if (blank && !sheetKey && spaces.some((s) => s.key === blank)) openSheet(blank, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blank]);

  function openSheet(key: string, replace = false) {
    openedThisSession = true;
    // 呼出另一个空间的菜单:板块默认全部收起(当前所在页面的板块仍会自动展开)
    if (key !== sheetKey && key !== current) resetSpaceOpen(key);
    // 已开着菜单时切换空间:替换当前这条,返回键仍是一次收起
    navigate(location.pathname + location.search, { state: { ...(state ?? {}), navSheet: key }, replace: replace || !!sheetKey });
  }
  const closeSheet = () => { if (sheetKey) navigate(-1); };
  const pick = (path: string) => navigate(path, { replace: true });

  const tap = (s: SpaceDef) => {
    if (s.menus?.length) {
      if (sheetKey === s.key) closeSheet();
      else openSheet(s.key);
      return;
    }
    // 单页空间:菜单开着时先替换掉菜单那条历史,再打开
    if (sheetKey) navigate(location.pathname + location.search, { replace: true, state: null });
    onSingle(s);
  };

  const open = !!sheetKey;
  // 呼出菜单时让主内容缩小变暗(样式见 index.css .erp-main)
  useEffect(() => {
    document.documentElement.classList.toggle('erp-nav-open', open);
    return () => document.documentElement.classList.remove('erp-nav-open');
  }, [open]);
  // Esc 收起;打开时焦点移到菜单
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeSheet(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 左滑收起:跟手移动,松开时滑过 60px 或速度够快就收起,否则弹回
  const [dragX, setDragX] = useState(0);
  const touch = useRef<{ x: number; y: number; t: number; horiz?: boolean } | null>(null);
  const onTouchStart = (e: TouchEvent) => { const p = e.touches[0]; touch.current = { x: p.clientX, y: p.clientY, t: Date.now() }; };
  const onTouchMove = (e: TouchEvent) => {
    const s = touch.current;
    if (!s) return;
    const p = e.touches[0];
    const dx = p.clientX - s.x;
    const dy = p.clientY - s.y;
    if (s.horiz === undefined && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) s.horiz = Math.abs(dx) > Math.abs(dy);
    if (s.horiz) setDragX(Math.min(0, dx));
  };
  const onTouchEnd = () => {
    const s = touch.current;
    touch.current = null;
    if (s?.horiz && (dragX < -60 || (dragX < -20 && Date.now() - s.t < 200))) closeSheet();
    setDragX(0);
  };

  const sheetSpace = sheetKey && sheetKey !== MORE ? spaces.find((s) => s.key === sheetKey) : undefined;
  const items = overflow.length ? [...tabs, { key: MORE } as SpaceDef] : tabs;
  const activeKey = sheetKey ?? (overflow.some((s) => s.key === current) ? MORE : current);
  const activeIdx = Math.max(0, items.findIndex((s) => s.key === activeKey));

  return (
    <>
      {/* 遮罩 + 半呼出菜单(常驻 DOM,靠 class 切换做进出动画) */}
      <div className={`erp-sheet-mask${open ? ' open' : ''}`} onClick={closeSheet} aria-hidden />
      <div
        ref={panel}
        className={`erp-nav-sheet${open ? ' open' : ''}${dragX ? ' dragging' : ''}`}
        style={dragX ? { transform: `translateX(${dragX}px)` } : undefined}
        role="dialog" aria-modal={open} aria-hidden={!open} aria-label={sheetSpace ? t(sheetSpace.titleKey) : t('nav.more')} tabIndex={-1}
        onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}
      >
        <div className="erp-nav-sheet-head">
          <span>{sheetSpace ? t(sheetSpace.titleKey) : t('nav.more')}</span>
          <button type="button" className="erp-icon-btn" aria-label={t('common.close')} onClick={closeSheet}><CloseOutlined /></button>
        </div>
        <div className="erp-nav-sheet-body">
          {sheetSpace && renderMenu(sheetSpace, pick)}
          {sheetKey === MORE && (
            <div className="erp-more-grid">
              {overflow.map((s) => (
                <button key={s.key} type="button" className="erp-more-item" onClick={() => (s.menus?.length ? openSheet(s.key) : tap(s))}>
                  <Badge count={badges[s.key] ?? 0} size="small" overflowCount={99}><span className="erp-more-icon">{s.icon}</span></Badge>
                  <span>{t(s.labelKey)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 底部图标栏 */}
      <nav className="erp-bottom-bar erp-no-print" aria-label="main" style={{ ['--tabs' as string]: items.length, ['--active' as string]: activeIdx }}>
        <span className="erp-bottom-indicator" aria-hidden />
        {items.map((s) => {
          const isMore = s.key === MORE;
          const active = s.key === activeKey;
          return (
            <button
              key={s.key} type="button" className={`erp-bottom-item${active ? ' active' : ''}`}
              aria-current={active ? 'page' : undefined} aria-label={isMore ? t('nav.more') : t(s.titleKey)}
              onClick={() => (isMore ? (sheetKey === MORE ? closeSheet() : openSheet(MORE)) : tap(s))}
            >
              <Badge count={isMore ? overflow.reduce((n, x) => n + (badges[x.key] ?? 0), 0) : badges[s.key] ?? 0} size="small" overflowCount={99} offset={[4, -2]}>
                <span className="erp-bottom-icon">{isMore ? <AppstoreOutlined /> : s.icon}</span>
              </Badge>
              <span className="erp-bottom-label">{isMore ? t('nav.more') : t(s.labelKey)}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
