// 多页签(对应样例单据页顶部的页签栏):打开过的页面保留为页签,可关闭
import { HomeOutlined } from '@ant-design/icons';
import { Tabs } from 'antd';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { matchRoute } from '../modules';

interface Tab { key: string; title?: string; titleKey?: string }

interface Ctx {
  tabs: Tab[];
  setTitle: (key: string, title: string) => void;
  closeTab: (key: string, stay?: boolean) => void;
}

const TabsCtx = createContext<Ctx>(null as never);
const HOME = '/workbench';

export function TabsProvider({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const navigate = useNavigate();
  const [tabs, setTabs] = useState<Tab[]>([{ key: HOME, titleKey: 'menu.workbench' }]);
  const current = loc.pathname;

  useEffect(() => {
    setTabs((prev) => {
      if (prev.some((x) => x.key === current)) return prev;
      const r = matchRoute(current);
      if (!r) return prev;
      // ponytail: 页签上限 12 个,超出时淘汰最早的(工作台固定)
      const next = [...prev, { key: current, titleKey: r.titleKey }];
      return next.length > 12 ? [next[0], ...next.slice(2)] : next;
    });
  }, [current]);

  const setTitle = useCallback((key: string, title: string) => {
    setTabs((prev) => prev.map((x) => (x.key === key ? { ...x, title } : x)));
  }, []);

  /** 关闭页签;stay=true 时只移除页签不跳转(如新建单据保存后原地换成详情页) */
  const closeTab = useCallback((key: string, stay = false) => {
    if (key === HOME) return;
    const idx = tabs.findIndex((x) => x.key === key);
    const next = tabs.filter((x) => x.key !== key);
    setTabs(next);
    if (!stay && key === current) navigate(next[Math.max(0, idx - 1)]?.key ?? HOME);
  }, [tabs, current, navigate]);

  return <TabsCtx.Provider value={{ tabs, setTitle, closeTab }}>{children}</TabsCtx.Provider>;
}

export const useTabs = () => useContext(TabsCtx);

/** 页面内设置当前页签标题,如单据号 */
export function useTabTitle(title?: string) {
  const { setTitle } = useTabs();
  const { pathname } = useLocation();
  useEffect(() => { if (title) setTitle(pathname, title); }, [title, pathname, setTitle]);
}

export function TabsBar() {
  const { t } = useTranslation();
  const { tabs, closeTab } = useTabs();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <div className="erp-tabs" style={{ background: '#fff', padding: '4px 12px 0', borderBottom: '1px solid #e8e8e8' }}>
      <Tabs
        type="editable-card"
        hideAdd
        size="small"
        activeKey={pathname}
        onChange={(k) => navigate(k)}
        onEdit={(k, action) => action === 'remove' && closeTab(String(k))}
        tabBarStyle={{ margin: 0 }}
        items={tabs.map((x) => ({
          key: x.key,
          closable: x.key !== HOME,
          label: x.key === HOME ? <span><HomeOutlined /> {t('menu.workbench')}</span> : (x.title ?? t(x.titleKey ?? '')),
        }))}
      />
    </div>
  );
}
