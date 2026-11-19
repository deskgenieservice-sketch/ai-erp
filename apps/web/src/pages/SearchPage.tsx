// 全局搜索结果页
import { SearchOutlined } from '@ant-design/icons';
import { Card, Empty, Input, Segmented, Spin, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../api/client';
import { AppIcon } from '../components/AppIcon';
import type { SearchResult } from '../layout/GlobalSearch';
import { money, pickName } from '../utils/format';
import { useApi } from '../utils/useApi';

type Scope = 'all' | 'docs' | 'apps' | 'kb';

export default function SearchPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [input, setInput] = useState(q);
  const [scope, setScope] = useState<Scope>('all');
  const { data, loading } = useApi(
    () => (q ? api<SearchResult>('/search', { query: { q, scope, limit: 50 } }) : Promise.resolve(null)),
    [q, scope],
  );

  const total = data ? data.docs.length + data.apps.length + data.kb.length : 0;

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
          options={[{ value: 'all', label: t('common.all') }, { value: 'docs', label: t('search.docs') }, { value: 'apps', label: t('search.apps') }, { value: 'kb', label: t('search.kb') }]}
        />
        <Typography.Text type="secondary">{t('search.scopeTip')}</Typography.Text>
      </div>
      {q && <Typography.Title level={5}>{t('search.resultTitle', { q })}</Typography.Title>}
      {loading ? <Spin /> : !total ? <Empty description={t('search.empty')} /> : (
        <>
          {!!data?.docs.length && (
            <section className="mb-5">
              <div className="erp-section-title" style={{ cursor: 'default' }}><span className="flex-1">{t('search.docs')}({data.docs.length})</span></div>
              {data.docs.map((d) => (
                <div key={`${d.docType}:${d.docId}`} className="erp-app-tile px-3 py-2 cursor-pointer" onClick={() => d.route && navigate(d.route)}>
                  <div className="flex justify-between gap-3">
                    <Typography.Link>{pickName({ nameZh: d.typeNameZh ?? '', nameEn: d.typeNameEn ?? '' })} · {d.docNo} · {d.title}</Typography.Link>
                    <span className="whitespace-nowrap">{money(d.amount)} {d.currency} {d.status && <Tag>{t(`doc.status.${d.status}`)}</Tag>}</span>
                  </div>
                </div>
              ))}
            </section>
          )}
          {!!data?.apps.length && (
            <section className="mb-5">
              <div className="erp-section-title" style={{ cursor: 'default' }}><span className="flex-1">{t('search.apps')}({data.apps.length})</span></div>
              <div className="flex flex-wrap gap-2">
                {data.apps.map((a) => (
                  <div key={a.code} className="erp-app-tile flex items-center gap-2 px-3 py-2 cursor-pointer" onClick={() => a.route && navigate(a.route)}>
                    <AppIcon name={a.icon} color={a.color} size={28} muted={a.status !== 'ready'} />{pickName(a)}
                  </div>
                ))}
              </div>
            </section>
          )}
          {!!data?.kb.length && (
            <section>
              <div className="erp-section-title" style={{ cursor: 'default' }}><span className="flex-1">{t('search.kb')}({data.kb.length})</span></div>
              {data.kb.map((k) => (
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
