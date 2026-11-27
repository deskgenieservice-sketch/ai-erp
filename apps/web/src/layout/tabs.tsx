// 多页签 + 离开填写页拦截
// - 浏览类页面(列表、查询、报表、设置、已提交单据):离开即关闭页签,右侧只显示当前页
// - 填写类页面:有暂存稿(?draft=)或离开时选了「保存为未完成」的,页签保留(标「草稿」),点回去接着填;提交 / 不保存 / 点 × 后关闭
// - 填写页有未保存的改动时,任何跳转(左侧菜单、切换 / 关闭页签、消息链接等)先问「保存为未完成 / 不保存 / 取消」
//   页面通过 useLeaveGuard 登记「有没有改动」和「怎么暂存」
import { App, Button, Modal, Tabs, Tag } from 'antd';
import { ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { stableContext } from '../utils/stableContext';
import { useTranslation } from 'react-i18next';
import { useBlocker, useLocation, useNavigate } from 'react-router';
import { matchRoute } from '../modules';
import { HOME_PATH } from '../modules/nav';

interface Tab {
  key: string; // 页面路径(不含查询参数)
  to: string; // 点页签时跳转的完整地址(含 ?draft= 等查询参数)
  title?: string;
  titleKey?: string;
  keep?: boolean; // 填写类页签:离开后保留
}

/** 填写页登记的离开拦截 */
export interface FormGuard {
  /** 有没有未保存的改动 */
  isDirty: () => boolean;
  /** 保存为未完成;成功返回之后点页签要回到的地址,失败返回 undefined(留在本页) */
  saveDraft: () => Promise<string | undefined>;
}

interface Ctx {
  tabs: Tab[];
  setTitle: (key: string, title: string) => void;
  closeTab: (key: string, stay?: boolean) => void;
  setGuard: (path: string, guard: FormGuard | null) => void;
  /** 单据已提交:页签不再算「填写中」,去掉草稿标记,离开后照常关闭 */
  releaseTab: (key: string) => void;
}

// 热更新时保持同一个 Context(见 utils/stableContext)
const TabsCtx = stableContext<Ctx>('tabs');
const HOME = HOME_PATH;
// 不进页签的页面:工作台首页(流程中心各状态,发起申请除外)、消息(会话页)是左侧图标栏的独立入口,不再重复占页签
const noTab = (p: string) => (p.startsWith('/flow/') && p !== '/flow/launch') || p === '/im' || p.startsWith('/im/');

export function TabsProvider({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const navigate = useNavigate();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const current = loc.pathname;
  const full = loc.pathname + loc.search;
  const prevRef = useRef(current);
  const pendingClose = useRef<string | null>(null); // 点 × 关当前页签:跳走成功后再移除(被拦下取消时不移除)
  const guardRef = useRef<{ path: string; guard: FormGuard } | null>(null);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = current;
    const leaving = prev !== current ? prev : null;
    const closing = leaving !== null && pendingClose.current === leaving;
    if (closing) pendingClose.current = null;
    const isDraft = new URLSearchParams(loc.search).has('draft');
    setTabs((list) => {
      // 离开上一页:浏览类页签关闭,填写类(keep)保留;点 × 关的一律移除
      let next = leaving === null ? list : list.filter((x) => x.key !== leaving || (x.keep && !closing));
      const i = next.findIndex((x) => x.key === current);
      if (i >= 0) {
        const x = next[i];
        if (x.to === full && (x.keep || !isDraft)) return next;
        next = [...next];
        next[i] = { ...x, to: full, keep: x.keep || isDraft };
        return next;
      }
      if (noTab(current)) return next;
      const r = matchRoute(current);
      if (!r) return next;
      // ponytail: 页签上限 12 个,超出时淘汰最早的;同一种单据同时只能开一张新建页(页签按路径区分)
      const added = [...next, { key: current, to: full, titleKey: r.titleKey, keep: isDraft }];
      return added.length > 12 ? added.slice(1) : added;
    });
  }, [current, full, loc.search]);

  const setTitle = useCallback((key: string, title: string) => {
    setTabs((prev) => prev.map((x) => (x.key === key ? { ...x, title } : x)));
  }, []);

  /** 关闭页签;stay=true 时只移除页签不跳转(如新建单据保存后原地换成详情页) */
  const closeTab = useCallback((key: string, stay = false) => {
    if (key === HOME) return;
    if (stay || key !== current) {
      setTabs((prev) => prev.filter((x) => x.key !== key));
      return;
    }
    const idx = tabs.findIndex((x) => x.key === key);
    const rest = tabs.filter((x) => x.key !== key);
    pendingClose.current = key;
    navigate(rest[Math.max(0, idx - 1)]?.to ?? HOME);
  }, [tabs, current, navigate]);

  const setGuard = useCallback((path: string, guard: FormGuard | null) => {
    if (guard) guardRef.current = { path, guard };
    else if (guardRef.current?.path === path) guardRef.current = null;
  }, []);

  /** 离开时选了保存为未完成:页签保留并指向暂存后的地址(可能换了路径,如报销单新建 → 已保存的单据) */
  const keepTab = (path: string, to: string) => {
    if (pendingClose.current === path) return; // 点 × 触发的:保存后照样关闭,暂存稿在待办「未完成填报」里
    const key = to.split('?')[0];
    setTabs((prev) => prev.map((x) => (x.key === path ? { ...x, key, to, keep: true } : x)).filter((x, i, arr) => arr.findIndex((y) => y.key === x.key) === i));
  };
  /** 离开时选了不保存:放弃本次填写,页签随之关闭 */
  const dropTab = useCallback((path: string) => setTabs((prev) => prev.map((x) => (x.key === path ? { ...x, keep: false } : x))), []);

  return (
    <TabsCtx.Provider value={{ tabs, setTitle, closeTab, setGuard, releaseTab: dropTab }}>
      {children}
      <LeaveGuard guardRef={guardRef} onKeep={keepTab} onDrop={dropTab} onCancel={() => { pendingClose.current = null; }} />
    </TabsCtx.Provider>
  );
}

export const useTabs = () => useContext(TabsCtx);

/** 页面内设置当前页签标题,如单据号(不在主框架内渲染时,如打印页,什么也不做) */
export function useTabTitle(title?: string) {
  const setTitle = useTabs()?.setTitle;
  const { pathname } = useLocation();
  useEffect(() => { if (title && setTitle) setTitle(pathname, title); }, [title, pathname, setTitle]);
}

/** 填写页登记离开拦截;传 null 表示当前不在填写(只读查看),不拦截 */
export function useLeaveGuard(guard: FormGuard | null) {
  const setGuard = useTabs()?.setGuard;
  const { pathname } = useLocation();
  const ref = useRef(guard);
  ref.current = guard;
  useEffect(() => {
    if (!setGuard) return undefined;
    setGuard(pathname, {
      isDirty: () => !!ref.current?.isDirty(),
      saveDraft: () => (ref.current ? ref.current.saveDraft() : Promise.resolve(undefined)),
    });
    return () => setGuard(pathname, null);
  }, [pathname, setGuard]);
}

function LeaveGuard({ guardRef, onKeep, onDrop, onCancel }: {
  guardRef: { current: { path: string; guard: FormGuard } | null };
  onKeep: (path: string, to: string) => void;
  onDrop: (path: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [saving, setSaving] = useState(false);
  // 只拦换页面;同一页面改查询参数(如暂存后写回 ?draft=)不拦
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (currentLocation.pathname === nextLocation.pathname) return false;
    const g = guardRef.current;
    return !!g && g.path === currentLocation.pathname && g.guard.isDirty();
  });

  // 刷新 / 关闭浏览器:只能用浏览器自带的离开确认(文字不能自定义,也来不及暂存)
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      const g = guardRef.current;
      if (g && g.path === window.location.pathname && g.guard.isDirty()) e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [guardRef]);

  if (blocker.state !== 'blocked') return null;
  const g = guardRef.current;

  const cancel = () => { onCancel(); blocker.reset(); };
  const discard = () => { if (g) onDrop(g.path); blocker.proceed(); };
  const save = async () => {
    if (!g) { blocker.proceed(); return; }
    setSaving(true);
    let to: string | undefined;
    try { to = await g.guard.saveDraft(); } catch { to = undefined; }
    setSaving(false);
    if (!to) {
      message.warning(t('leaveguard.saveFailed'));
      cancel();
      return;
    }
    onKeep(g.path, to);
    blocker.proceed();
  };

  return (
    <Modal
      open
      title={t('leaveguard.title')}
      onCancel={cancel}
      maskClosable={false}
      footer={[
        <Button key="cancel" onClick={cancel} disabled={saving}>{t('common.cancel')}</Button>,
        <Button key="discard" danger onClick={discard} disabled={saving}>{t('leaveguard.discard')}</Button>,
        <Button key="save" type="primary" loading={saving} onClick={() => void save()}>{t('leaveguard.save')}</Button>,
      ]}
    >
      {t('leaveguard.content')}
    </Modal>
  );
}

export function TabsBar() {
  const { t } = useTranslation();
  const { tabs, closeTab } = useTabs();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // 不显示页签栏:没有页签时(浏览类页签离开即关,留白页上通常就没有页签了;有保留的草稿页签才显示);消息 / 通讯录(独立空间,全屏聊天)
  if (!tabs.length || pathname === '/im' || pathname.startsWith('/im/') || pathname === '/directory') return null;
  return (
    <div className="erp-tabs" style={{ background: '#fff', padding: '4px 12px 0', borderBottom: '1px solid #e8e8e8' }}>
      <Tabs
        type="editable-card"
        hideAdd
        size="small"
        activeKey={pathname}
        onChange={(k) => navigate(tabs.find((x) => x.key === k)?.to ?? k)}
        onEdit={(k, action) => action === 'remove' && closeTab(String(k))}
        tabBarStyle={{ margin: 0 }}
        items={tabs.map((x) => ({
          key: x.key,
          label: <span>{x.title ?? t(x.titleKey ?? '')}{x.keep && <Tag color="orange" style={{ marginInline: '6px 0', fontSize: 11, lineHeight: '16px', paddingInline: 4 }}>{t('leaveguard.draftTag')}</Tag>}</span>,
        }))}
      />
    </div>
  );
}
