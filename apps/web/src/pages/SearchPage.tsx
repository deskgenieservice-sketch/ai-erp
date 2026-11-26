// 全局搜索结果页
import { SearchOutlined } from '@ant-design/icons';
import { Card, Empty, Input, Segmented, Spin, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../api/client';
import { AppIcon } from '../components/AppIcon';
import { NavEntryLabel, type SearchResult } from '../layout/GlobalSearch';
import { searchNav, useNavIndex } from '../layout/navIndex';
import { money, pickName } from '../utils/format';
import { useApi } from '../utils/useApi';

type Scope = 'all' | 'nav' | 'docs' | 'apps' | 'kb';

export default function SearchPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [input, setInput] = useState(q);
  const [scope, setScope] = useState<Scope>('all');
  const { data, loading } = useApi(
    () => (q && scope !== 'nav' ? api<SearchResult>('/search', { query: { q, scope, limit: 50 } }) : Promise.resolve(null)),
    [q, scope],
  );

  // 功能:本地匹配导航索引(只含菜单里看得到的入口),不限条数;只看单据 / 应用 / 知识库时隐藏
  const navIndex = useNavIndex();
  const navHits = useMemo(() => (q && (scope === 'all' || scope === 'nav') ? searchNav(navIndex, q) : []), [navIndex, q, scope]);
  const isEn = i18n.language === 'en-US';
  // 选「功能」时不请求服务端
  const remote = data;

  const total = navHits.length + (remote ? remote.docs.length + remote.apps.length + remote.kb.length : 0);

  return (
    <Card size="small">
      <div className="flex flex-wrap gap-3 items-center mb-4">
        <Input.Search
          size="large" allowClear enterButton={<SearchOutlined />} value={input} style={{ maxWidth: 560 }}
          onChange={(e) => setInput(e.target.value)} onSearch={(v) => setParams(v.trim() ? { q: v.trim() } : {})}
          placeholder={t('search.placeholder')}
        />
        <Segmented<Scope>
          value={scope} onChange={setScope}
          options={[{ value: 'all', label: t('common.all') }, { value: 'nav', label: t('search.nav') }, { value: 'docs', label: t('search.docs') }, { value: 'apps', label: t('search.apps') }, { value: 'kb', label: t('search.kb') }]}
        />
        <Typography.Text type="secondary">{t('search.scopeTip')}</Typography.Text>
      </div>
      {q && <Typography.Title level={5}>{t('search.resultTitle', { q })}</Typography.Title>}
      {loading ? <Spin /> : !total ? <Empty description={t('search.empty')} /> : (
        <>
          {!!navHits.length && (
            <section className="mb-5">
              <div className="erp-section-title" style={{ cursor: 'default' }}><span className="flex-1">{t('search.nav')}({navHits.length})</span></div>
              {navHits.map((e) => (
                <div key={e.key} className="erp-app-tile px-3 py-2 cursor-pointer" onClick={() => navigate(e.path)}>
                  <NavEntryLabel e={e} isEn={isEn} />
                </div>
              ))}
            </section>
          )}
          {!!remote?.docs.length && (
            <section className="mb-5">
              <div className="erp-section-title" style={{ cursor: 'default' }}><span className="flex-1">{t('search.docs')}({remote.docs.length})</span></div>
              {remote.docs.map((d) => (
                <div key={`${d.docType}:${d.docId}`} className="erp-app-tile px-3 py-2 cursor-pointer" onClick={() => d.route && navigate(d.route)}>
                  <div className="flex justify-between gap-3">
                    <Typography.Link>{pickName({ nameZh: d.typeNameZh ?? '', nameEn: d.typeNameEn ?? '' })} · {d.docNo} · {d.title}</Typography.Link>
                    <span className="whitespace-nowrap">{money(d.amount)} {d.currency} {d.status && <Tag>{t(`doc.status.${d.status}`)}</Tag>}</span>
                  </div>
                </div>
              ))}
            </section>
          )}
          {!!remote?.apps.length && (
            <section className="mb-5">
              <div className="erp-section-title" style={{ cursor: 'default' }}><span className="flex-1">{t('search.apps')}({remote.apps.length})</span></div>
              <div className="flex flex-wrap gap-2">
                {remote.apps.map((a) => (
                  <div key={a.code} className="erp-app-tile flex items-center gap-2 px-3 py-2 cursor-pointer" onClick={() => a.route && navigate(a.route)}>
                    <AppIcon name={a.icon} color={a.color} size={28} muted={a.status !== 'ready'} />{pickName(a)}
                  </div>
                ))}
              </div>
            </section>
          )}
          {!!remote?.kb.length && (
            <section>
              <div className="erp-section-title" style={{ cursor: 'default' }}><span className="flex-1">{t('search.kb')}({remote.kb.length})</span></div>
              {remote.kb.map((k) => (
                <div key={k.id} className="erp-app-tile px-3 py-2 cursor-pointer" onClick={() => navigate(`/kb?doc=${k.id}`)}>
                  <Typography.Link>{k.title}</Typography.Link> <Tag>{t(`kb.category.${k.category}`)}</Tag>
                  <div className="text-xs text-gray-500 mt-1">{k.snippet}…</div>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </Card>
  );
}
