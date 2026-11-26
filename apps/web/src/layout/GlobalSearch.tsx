// 顶栏全局搜索:输入即联想(功能 / 单据 / 应用 / 知识库),回车进入搜索结果页
// 「功能」组是本地即时匹配导航索引(不等防抖、不发请求),只含当前用户菜单里看得到的入口
import { SearchOutlined } from '@ant-design/icons';
import { AutoComplete } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import { money, pickName } from '../utils/format';
import { NavEntry, searchNav, useNavIndex } from './navIndex';

export interface SearchResult {
  docs: { docType: string; docId: string; docNo: string | null; title: string; amount: string | null; currency: string | null; status: string | null; typeNameZh?: string; typeNameEn?: string; route?: string }[];
  apps: { code: string; nameZh: string; nameEn: string; route?: string; status: string; icon: string; color: string }[];
  kb: { id: string; title: string; category: string; snippet: string }[];
}

/** 「功能」组的一行:标签 + 面包屑(灰色小字)+ 页签子入口标记 */
export function NavEntryLabel({ e, isEn }: { e: NavEntry; isEn: boolean }) {
  const { t } = useTranslation();
  const crumb = isEn ? e.crumbEn : e.crumbZh;
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="truncate">{isEn ? e.labelEn : e.labelZh}{e.sub && <span className="ml-1 text-xs text-gray-400">[{t('search.navSub')}]</span>}</span>
      {crumb && <span className="text-gray-400 text-xs whitespace-nowrap truncate" style={{ maxWidth: '55%' }}>{crumb}</span>}
    </div>
  );
}

export function GlobalSearch() {
  const { t, i18n } = useTranslation();
  const isEn = i18n.language === 'en-US';
  const navIndex = useNavIndex();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [data, setData] = useState<SearchResult | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // 输入防抖 300ms
  useEffect(() => {
    clearTimeout(timer.current);
    const k = q.trim();
    if (!k) { setData(null); return; }
    timer.current = setTimeout(() => {
      api<SearchResult>('/search', { query: { q: k, limit: 6 } }).then(setData).catch(() => setData(null));
    }, 300);
    return () => clearTimeout(timer.current);
  }, [q]);

  const group = (label: string, items: { value: string; label: React.ReactNode }[]) =>
    items.length ? [{ label: <span className="text-xs text-gray-400">{label}</span>, options: items }] : [];

  // 功能:本地即时匹配,最多 6 条,排在最前
  const navHits = useMemo(() => searchNav(navIndex, q, 6), [navIndex, q]);
  const navOptions = group(t('search.nav'), navHits.map((e) => ({ value: `nav:${e.key}`, label: <NavEntryLabel e={e} isEn={isEn} /> })));

  const options = [
    ...navOptions,
    ...(data
    ? [
        ...group(t('search.docs'), data.docs.map((d) => ({
          value: `doc:${d.route}`,
          label: (
            <div className="flex justify-between gap-2">
              <span className="truncate">{pickName({ nameZh: d.typeNameZh ?? '', nameEn: d.typeNameEn ?? '' })} · {d.docNo} · {d.title}</span>
              <span className="text-gray-400 text-xs whitespace-nowrap">{money(d.amount)} {d.currency}</span>
            </div>
          ),
        }))),
        ...group(t('search.apps'), data.apps.filter((a) => a.route).map((a) => ({ value: `app:${a.route}`, label: pickName(a) }))),
        ...group(t('search.kb'), data.kb.map((k) => ({ value: `kb:${k.id}`, label: <span className="truncate">{k.title}</span> }))),
      ]
    : []),
  ];

  const onSelect = (v: string) => {
    const [kind, target] = [v.slice(0, v.indexOf(':')), v.slice(v.indexOf(':') + 1)];
    if (kind === 'kb') navigate(`/kb?doc=${target}`);
    // 功能:直接跳菜单路径,三栏(图标栏 / 左边栏高亮)由 locate() 按网址自动定位
    else if (kind === 'nav') { const hit = navHits.find((e) => e.key === target); if (hit) navigate(hit.path); }
    else navigate(target);
    setQ('');
  };

  return (
    <AutoComplete
      className="erp-header-search hidden lg:inline-flex"
      // 窄屏下随顶栏收缩,宽屏最宽 340
      style={{ width: '100%', maxWidth: 340, minWidth: 0 }}
      options={options}
      value={q}
      onChange={setQ}
      onSelect={onSelect}
      popupMatchSelectWidth={480}
      placeholder={t('search.placeholder')}
      prefix={<SearchOutlined />}
      allowClear
      variant="filled"
      onKeyDown={(e) => {
        // 没有选中联想项时回车进入搜索结果页
        if (e.key === 'Enter' && q.trim() && !document.querySelector('.ant-select-item-option-active')) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
      }}
    />
  );
}
