// 工作台:常用应用 + 分类应用(对应样例「工作台 / 我的应用」)+ 右侧个人信息与我的单据
import { LockOutlined, SearchOutlined, StarFilled, StarOutlined } from '@ant-design/icons';
import { App, Avatar, Button, Card, Col, Empty, Input, Row, Skeleton, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { AppIcon } from '../../components/AppIcon';
import { FlowStatusTag } from '../../components/StatusTag';
import { DOC_ROUTES } from '..';
import { groupByNav } from '../nav';
import { AccessRequestModal } from './AccessRequestModal';
import { dateTime, money, Named, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

export interface AppEntry extends Named {
  code: string;
  category: string;
  icon: string;
  color: string;
  route?: string;
  status: 'ready' | 'planned';
  phase?: string;
  perm?: string;
  /** 未开通:灰显上锁,点击申请 */
  locked?: boolean;
}
export interface Catalog {
  favorites: string[];
  categories: ({ code: string; apps: AppEntry[] } & Named)[];
}
interface Summary {
  counts: { todo: number; done: number; mine: number; running: number };
  recent: { instanceId: string; docType: string; docId: string; docNo: string; title: string; amount: string | null; currency: string | null; status: string; createdAt: string; docTypeNameZh: string; docTypeNameEn: string; currentStepZh?: string; currentStepEn?: string; currentAssignee?: Named | null }[];
}

export default function WorkbenchPage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const catalog = useApi(() => api<Catalog>('/workbench/catalog'), []);
  const summary = useApi(() => api<Summary>('/workbench/summary'), []);
  const draftCount = useApi(() => api<{ total: number }>('/drafts/count').catch(() => undefined), []);
  const [q, setQ] = useState('');
  const [managing, setManaging] = useState(false);
  // 首页只放常用应用;各业务入口在左侧导航。搜索、管理常用或点「全部应用」时才列出全部
  const [showAll, setShowAll] = useState(false);
  const [requesting, setRequesting] = useState<AppEntry | null>(null);
  const expanded = showAll || managing || !!q.trim();

  const allApps = useMemo(() => catalog.data?.categories.flatMap((c) => c.apps) ?? [], [catalog.data]);
  const favs = catalog.data?.favorites ?? [];
  const favApps = favs.map((c) => allApps.find((a) => a.code === c)).filter(Boolean) as AppEntry[];
  const match = (a: AppEntry) => !q || a.nameZh.includes(q) || a.nameEn.toLowerCase().includes(q.toLowerCase());

  const open = (a: AppEntry) => {
    if (a.locked) return setRequesting(a);
    if (managing) return toggleFav(a);
    if (a.status === 'ready' && a.route) navigate(a.route);
    else message.info(t('common.plannedTip', { phase: a.phase }));
  };

  const toggleFav = async (a: AppEntry) => {
    const next = favs.includes(a.code) ? favs.filter((c) => c !== a.code) : [...favs, a.code];
    catalog.setData(catalog.data && { ...catalog.data, favorites: next });
    try { await api('/workbench/favorites', { method: 'PUT', body: { codes: next } }); } catch (e) { message.error((e as Error).message); }
  };

  const Tile = ({ a }: { a: AppEntry }) => {
    const planned = a.status === 'planned' || !!a.locked;
    const isFav = favs.includes(a.code);
    return (
      <div
        className="erp-app-tile flex items-center gap-3 px-3 py-3 cursor-pointer relative"
        onClick={() => open(a)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && open(a)}
      >
        <AppIcon name={a.icon} color={a.color} muted={planned} />
        <div className="min-w-0">
          <div className="truncate" style={{ fontSize: 14, color: planned ? '#999' : '#333' }}>{pickName(a)}</div>
          {a.locked ? (
            <Tooltip title={t('nav.locked')}>
              <Tag icon={<LockOutlined />} style={{ marginTop: 2, fontSize: 11, lineHeight: '16px' }}>{t('access.lockedTag')}</Tag>
            </Tooltip>
          ) : planned && <Tag style={{ marginTop: 2, fontSize: 11, lineHeight: '16px' }}>{t('common.planned')} {a.phase}</Tag>}
        </div>
        {managing && !a.locked && (
          <span className="absolute right-2 top-2" style={{ color: isFav ? '#faad14' : '#ccc' }}>
            {isFav ? <StarFilled /> : <StarOutlined />}
          </span>
        )}
      </div>
    );
  };

  const grid = (apps: AppEntry[]) => (
    <div className="grid gap-1" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
      {apps.map((a) => <Tile key={a.code} a={a} />)}
    </div>
  );

  const c = summary.data?.counts;
  const stat = (label: string, n: number | undefined, path: string, red?: boolean) => (
    <div className="flex-1 text-center cursor-pointer py-2 erp-app-tile" onClick={() => navigate(path)}>
      <div style={{ fontSize: 22, fontWeight: 600, color: red && n ? '#f5222d' : 'var(--erp-primary)' }}>{n ?? '-'}</div>
      <div className="text-gray-500 text-xs">{label}</div>
    </div>
  );

  return (
    <>
    <AccessRequestModal app={requesting} onClose={() => setRequesting(null)} />
    <Row gutter={12}>
      <Col xs={24} xl={17}>
        <Card size="small" className="mb-3" styles={{ body: { padding: 12 } }}>
          <Input
            size="large"
            allowClear
            prefix={<SearchOutlined />}
            placeholder={t('common.searchApps')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            variant="filled"
          />
        </Card>
        {catalog.loading ? <Card><Skeleton active /></Card> : (
          <>
            <Card
              size="small"
              className="mb-3"
              title={t('workbench.favorites')}
              extra={
                <>
                  <Button type="link" size="small" onClick={() => setShowAll(!showAll)}>
                    {showAll ? t('nav.hideApps') : t('nav.allApps')}
                  </Button>
                  <Button type="link" size="small" onClick={() => setManaging(!managing)}>
                    {managing ? t('workbench.doneFav') : t('workbench.manageFav')}
                  </Button>
                </>
              }
            >
              {favApps.filter(match).length ? grid(favApps.filter(match)) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />}
            </Card>
            {/* 全部应用按左侧导航的 空间 / 板块 分组,与菜单同一套分类 */}
            {expanded && groupByNav(allApps.filter(match), (a) => a.route, me?.company?.industries).map(({ section, items }) => (
              <Card key={section.key} size="small" className="mb-3" title={section.titleKeys.map((k) => t(k)).join(' · ')}>
                {grid(items)}
              </Card>
            ))}
          </>
        )}
      </Col>

      <Col xs={24} xl={7}>
        {/* 个人信息卡 */}
        <Card size="small" className="mb-3">
          <div className="flex items-center gap-3">
            <Avatar size={56} style={{ background: 'var(--erp-primary)', fontSize: 22 }}>{pickName(me).slice(0, 1)}</Avatar>
            <div className="min-w-0">
              <div style={{ fontSize: 18, fontWeight: 600 }}>{pickName(me)}</div>
              <div className="text-gray-500 text-xs truncate">{pickName(me?.company)}</div>
              <div className="text-gray-500 text-xs">{pickName(me?.dept)} · {me?.position}</div>
            </div>
          </div>
          <div className="flex mt-3 border-t border-gray-100 pt-2">
            {stat(t('workbench.todo'), c?.todo, '/flow/todo', true)}
            {stat(t('workbench.running'), c?.running, '/flow/mine')}
            {stat(t('workbench.done'), c?.done, '/flow/done')}
            {stat(t('workbench.mine'), c?.mine, '/flow/mine')}
            {stat(t('p2.tabDrafts'), draftCount.data?.total, '/flow/drafts', true)}
          </div>
        </Card>

        {/* 我的单据(对应样例右侧时间线)*/}
        <Card size="small" title={t('workbench.myDocs')} extra={<Button type="link" size="small" onClick={() => navigate('/flow/mine')}>{t('common.viewAll')}</Button>}>
          {summary.loading ? <Skeleton active /> : !summary.data?.recent.length ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('workbench.noDocs')} />
          ) : summary.data.recent.map((r) => (
            <div
              key={r.instanceId}
              className="py-2 border-b border-gray-100 last:border-0 cursor-pointer"
              onClick={() => DOC_ROUTES[r.docType] && navigate(DOC_ROUTES[r.docType](r.docId))}
            >
              <div className="flex items-center justify-between gap-2">
                <Typography.Link ellipsis className="flex-1">{pickName({ nameZh: r.docTypeNameZh, nameEn: r.docTypeNameEn })} · {r.title}</Typography.Link>
                <FlowStatusTag status={r.status} />
              </div>
              <div className="text-xs text-gray-500 mt-1">
                {r.docNo} · {money(r.amount)} {r.currency}
              </div>
              {r.status === 'running' && r.currentAssignee && (
                <Tooltip title={dateTime(r.createdAt)}>
                  <div className="text-xs mt-1 px-2 py-1" style={{ background: 'var(--erp-section-bg)', borderRadius: 4 }}>
                    {pickName({ nameZh: r.currentStepZh ?? '', nameEn: r.currentStepEn ?? '' })}:{pickName(r.currentAssignee)}
                  </div>
                </Tooltip>
              )}
            </div>
          ))}
        </Card>
      </Col>
    </Row>
    </>
  );
}
