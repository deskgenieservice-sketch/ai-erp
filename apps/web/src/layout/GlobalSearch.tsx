// 顶栏全局搜索:输入即联想(单据 / 应用 / 知识库),回车进入搜索结果页
import { SearchOutlined } from '@ant-design/icons';
import { AutoComplete } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import { money, pickName } from '../utils/format';

export interface SearchResult {
  docs: { docType: string; docId: string; docNo: string | null; title: string; amount: string | null; currency: string | null; status: string | null; typeNameZh?: string; typeNameEn?: string; route?: string }[];
  apps: { code: string; nameZh: string; nameEn: string; route?: string; status: string; icon: string; color: string }[];
  kb: { id: string; title: string; category: string; snippet: string }[];
}

export function GlobalSearch() {
  const { t } = useTranslation();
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

  const options = data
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
    : [];

  const onSelect = (v: string) => {
    const [kind, target] = [v.slice(0, v.indexOf(':')), v.slice(v.indexOf(':') + 1)];
    if (kind === 'kb') navigate(`/kb?doc=${target}`);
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
