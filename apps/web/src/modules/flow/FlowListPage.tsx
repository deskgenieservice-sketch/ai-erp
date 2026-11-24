// 流程中心:左侧按状态(我的事务 / 待办 / 已办 / 申请 / 待阅 / 未完成填报 / 审批代理),
// 右侧按板块分类页签 + 筛选 + 列表。板块与左侧导航同一套分类,随公司开通的行业变化(见 nav.tsx groupByNav);
// 各状态的接口、筛选项、列见 flowModes.ts。只列与本人有关的流程,不需要查询权限
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Badge, Button, Card, DatePicker, Empty, Input, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMobile } from '../../utils/useMobile';
import { useNavigate } from 'react-router';
import { api, Paged } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { FlowStatusTag } from '../../components/StatusTag';
import { DOC_ROUTES } from '..';
import { groupByNav } from '../nav';
import { dateTime, money, Named, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import DelegationPanel from './DelegationPanel';
import DraftsPanel, { DraftsData } from './DraftsPanel';
import { isListMode, ListMode, Mode, ModeDef, MODES } from './flowModes';

interface Row {
  taskId?: string;
  instanceId: string;
  docType: string;
  docTypeNameZh?: string;
  docTypeNameEn?: string;
  docId: string;
  docNo: string;
  title: string;
  amount: string | null;
  currency: string | null;
  status: string;
  createdAt: string;
  initiator?: Named;
  stepNameZh?: string;
  stepNameEn?: string;
  stepKind?: 'approve' | 'handle' | 'file';
  receivedAt?: string;
  action?: string;
  actedAt?: string;
  currentStepZh?: string;
  currentStepEn?: string;
  currentAssignee?: Named | null;
  notificationId?: string;
  isRead?: boolean;
}

interface TypeCount extends Named { docType: string; count: number }
type Counts = { todo: number; done: number; mine: number; toRead: number; all: number };

/** 单据类型 → 导航路径(按导航归板块用);DOC_ROUTES 生成的是单据详情地址,去掉末段 id */
const docTypePath = (docType: string) => DOC_ROUTES[docType]?.('__id__').replace(/\/__id__$/, '');
const KIND_COLORS: Record<string, string> = { approve: 'blue', handle: 'orange', file: 'green' };

export default function FlowListPage({ mode }: { mode: Mode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const wide = !useMobile();
  const counts = useApi(() => api<Counts>('/workflow/counts'), [mode]);
  // 未完成填报角标:暂存稿 + 已保存未提交
  const draftCount = useApi(() => api<{ total: number }>('/drafts/count'), [mode]);
  const [tick, setTick] = useState(0);
  const refresh = () => { setTick((n) => n + 1); void counts.reload(); void draftCount.reload(); };

  const countOf = (m: ModeDef) => (m.countKey === 'drafts' ? draftCount.data?.total : m.countKey ? counts.data?.[m.countKey] : undefined);
  const label = (m: ModeDef) => {
    const n = countOf(m);
    return (
      <span>
        {t(m.labelKey)}
        {n !== undefined && (m.red ? n > 0 : true) && <span className={m.red ? 'erp-flow-nav-red' : 'erp-flow-nav-num'}> ({n})</span>}
      </span>
    );
  };

  const def = MODES.find((m) => m.key === mode) ?? MODES[1];
  const refreshBtn = <Button icon={<ReloadOutlined />} size="small" onClick={refresh}>{t('common.refresh')}</Button>;
  const body = isListMode(mode)
    ? <FlowList key={mode} mode={mode} def={def} tick={tick} onRead={() => void counts.reload()} extra={refreshBtn} />
    : (
      <>
        <div className="flex justify-end mb-2">{refreshBtn}</div>
        {mode === 'drafts' ? <Drafts tick={tick} onChanged={() => void draftCount.reload()} /> : <DelegationPanel />}
      </>
    );

  return (
    <Card size="small" styles={{ body: { padding: 0 } }}>
      <div className={wide ? 'flex' : undefined} style={{ minHeight: wide ? 520 : undefined }}>
        {wide ? (
          <nav className="erp-flow-nav" aria-label={t('menu.flow')}>
            {MODES.map((m) => (
              <button
                key={m.key} type="button" aria-current={m.key === mode ? 'page' : undefined}
                className={`erp-flow-nav-item${m.key === mode ? ' active' : ''}${m.tail && !MODES[MODES.indexOf(m) - 1]?.tail ? ' gap' : ''}`}
                onClick={() => navigate(`/flow/${m.key}`)}
              >
                {label(m)}
              </button>
            ))}
          </nav>
        ) : (
          <Tabs className="px-3" activeKey={mode} onChange={(k) => navigate(`/flow/${k}`)} items={MODES.map((m) => ({ key: m.key, label: label(m) }))} />
        )}
        <div className="flex-1 min-w-0 p-3">
          {body}
        </div>
      </div>
    </Card>
  );
}

function Drafts({ tick, onChanged }: { tick: number; onChanged: () => void }) {
  const drafts = useApi(() => api<DraftsData>('/drafts'), [tick]);
  return <DraftsPanel data={drafts.data} loading={drafts.loading} onChanged={() => { void drafts.reload(); onChanged(); }} />;
}

/** 列表类状态:板块页签 + 筛选 + 表格 */
function FlowList({ mode, def, tick, onRead, extra: tabExtra }: { mode: ListMode; def: ModeDef; tick: number; onRead: () => void; extra?: ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { me } = useAuth();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  // 筛选:关键词按回车 / 点搜索生效,其余选了即生效
  const [kwInput, setKwInput] = useState('');
  const [q, setQ] = useState('');
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [extra, setExtra] = useState<string | undefined>();
  const [docType, setDocType] = useState<string | undefined>();
  /** 当前板块(key + 该板块的单据类型);undefined = 全部 */
  const [cat, setCat] = useState<{ key: string; titleKeys: string[]; docTypes: string[] } | undefined>();

  const filters = useMemo(() => {
    const f: Record<string, string> = {};
    if (q) f.q = q;
    if (range?.[0]) f.from = range[0].format('YYYY-MM-DD');
    if (range?.[1]) f.to = range[1].format('YYYY-MM-DD');
    if (extra && def.filter) f[def.filter.param] = extra;
    return f;
  }, [q, range, extra, def.filter]);
  const docTypes = docType ? [docType] : cat?.docTypes;

  const typeCounts = useApi(() => api<TypeCount[]>('/workflow/type-counts', { query: { mode, ...filters } }), [mode, filters, tick]);
  const list = useApi(
    () => api<Paged<Row>>(`/workflow/${mode}`, { query: { page, pageSize, ...filters, ...(docTypes ? { docTypes: docTypes.join(',') } : {}) } }),
    [mode, page, pageSize, filters, docTypes?.join(','), tick],
  );

  // 板块:与左侧导航同一套分类;按行业显隐的板块在这里也保留(本人已有的流程不能藏)
  const groups = useMemo(() => {
    const gs = groupByNav(typeCounts.data ?? [], (x) => docTypePath(x.docType), me?.company?.industries, { keepOffIndustry: true })
      .map(({ section, items }) => ({ key: section.key, titleKeys: section.titleKeys, items, count: items.reduce((s, x) => s + x.count, 0) }));
    // 选中的板块在当前筛选下没有数据时仍保留页签(显示 0),避免筛选后页签消失、视图被切走
    if (cat && !gs.some((g) => g.key === cat.key)) gs.push({ key: cat.key, titleKeys: cat.titleKeys, items: [], count: 0 });
    return gs;
  }, [typeCounts.data, me?.company?.industries, cat]);
  const total = (typeCounts.data ?? []).reduce((s, x) => s + x.count, 0);
  const typeOptions = (cat ? groups.find((g) => g.key === cat.key)?.items ?? [] : typeCounts.data ?? [])
    .map((x) => ({ value: x.docType, label: `${pickName(x)}(${x.count})` }));

  const reset = () => { setKwInput(''); setQ(''); setRange(null); setExtra(undefined); setDocType(undefined); setPage(1); };
  const pickCat = (key: string) => {
    setPage(1); setDocType(undefined);
    const g = groups.find((x) => x.key === key);
    setCat(key === '_all' || !g ? undefined : { key: g.key, titleKeys: g.titleKeys, docTypes: g.items.map((x) => x.docType) });
  };

  const openDoc = (r: Row) => {
    // 打开待阅即视为已读
    if (r.notificationId && !r.isRead) void api(`/notifications/${r.notificationId}/read`, { method: 'PUT' }).then(onRead).catch(() => {});
    const route = DOC_ROUTES[r.docType];
    if (route) navigate(route(r.docId));
  };

  const stepText = (zh?: string, en?: string) => pickName({ nameZh: zh ?? '', nameEn: en ?? '' });
  const columns: ColumnsType<Row> = [
    {
      title: t('flow.title'), dataIndex: 'title', ellipsis: true,
      render: (_, r) => <Typography.Link onClick={() => openDoc(r)}>{stepText(r.docTypeNameZh, r.docTypeNameEn)} - {r.title}</Typography.Link>,
    },
    { title: t('flow.docNo'), dataIndex: 'docNo', width: 160 },
    { title: t('flow.initiator'), width: 100, render: (_, r) => pickName(r.initiator) },
    { title: t('common.amount'), width: 130, align: 'right', render: (_, r) => (r.amount === null || r.amount === undefined ? '' : `${money(r.amount)} ${r.currency ?? ''}`) },
    ...(mode === 'todo' ? [
      {
        title: t('flow.currentStep'), width: 190,
        render: (_: unknown, r: Row) => (
          <span>
            <Tag color={KIND_COLORS[r.stepKind ?? 'approve']}>{t(`p2.kind.${r.stepKind ?? 'approve'}`)}</Tag>
            {stepText(r.stepNameZh, r.stepNameEn)}
          </span>
        ),
      },
      { title: t('flow.receivedAt'), width: 160, render: (_: unknown, r: Row) => dateTime(r.receivedAt) },
    ] : []),
    ...(mode === 'done' ? [
      { title: t('flow.action'), width: 100, render: (_: unknown, r: Row) => <Tag color={r.action === 'rejected' ? 'error' : r.action === 'returned' || r.action === 'transferred' ? 'warning' : 'success'}>{t(`p2.act.${r.action}`)}</Tag> },
      { title: t('common.status'), width: 90, render: (_: unknown, r: Row) => <FlowStatusTag status={r.status} /> },
      { title: t('flow.actedAt'), width: 160, render: (_: unknown, r: Row) => dateTime(r.actedAt) },
    ] : []),
    ...(mode === 'cc' ? [
      { title: t('common.status'), width: 90, render: (_: unknown, r: Row) => (r.status ? <FlowStatusTag status={r.status} /> : '-') },
      { title: t('flowc.readState'), width: 80, render: (_: unknown, r: Row) => (r.isRead ? t('msg.read') : <Tag color="cyan">{t('msg.unread')}</Tag>) },
      { title: t('flow.receivedAt'), width: 160, render: (_: unknown, r: Row) => dateTime(r.receivedAt) },
    ] : []),
    ...(mode === 'mine' || mode === 'all' ? [
      { title: t('common.status'), width: 90, render: (_: unknown, r: Row) => <FlowStatusTag status={r.status} /> },
      {
        title: t('flow.currentStep'), width: 190, ellipsis: true,
        render: (_: unknown, r: Row) => (r.currentAssignee ? `${stepText(r.currentStepZh, r.currentStepEn)}:${pickName(r.currentAssignee)}` : '-'),
      },
      { title: t('flow.createdAt'), width: 160, render: (_: unknown, r: Row) => dateTime(r.createdAt) },
    ] : []),
  ];

  const catLabel = (title: string, n: number) => (
    <span>{title} <Badge count={n} showZero overflowCount={999} size="small" color={n ? (def.red ? '#f5222d' : '#8c8c8c') : '#d9d9d9'} /></span>
  );

  return (
    <div>
      <Tabs
        activeKey={cat?.key ?? '_all'} onChange={pickCat} size="small" tabBarExtraContent={tabExtra}
        items={[
          { key: '_all', label: catLabel(t('flowc.all'), total) },
          ...groups.map((g) => ({ key: g.key, label: catLabel(t(g.titleKeys[g.titleKeys.length - 1]), g.count) })),
        ]}
      />
      <Space wrap className="mb-3" size={[8, 8]}>
        <Input
          allowClear prefix={<SearchOutlined />} placeholder={t('flowc.keyword')} style={{ width: 200, maxWidth: '100%' }} aria-label={t('flowc.keyword')}
          value={kwInput} onChange={(e) => { setKwInput(e.target.value); if (!e.target.value) { setQ(''); setPage(1); } }}
          onPressEnter={() => { setQ(kwInput.trim()); setPage(1); }}
        />
        <Select
          allowClear showSearch optionFilterProp="label" placeholder={t('flowc.allTypes')} style={{ width: 180, maxWidth: '100%' }} aria-label={t('flow.docType')}
          value={docType} onChange={(v) => { setDocType(v); setPage(1); }} options={typeOptions}
        />
        {def.filter && (
          <Select
            allowClear placeholder={t(def.filter.labelKey)} style={{ width: 120, maxWidth: '100%' }} aria-label={t(def.filter.labelKey)}
            value={extra} onChange={(v) => { setExtra(v); setPage(1); }}
            options={def.filter.options.map((v) => ({ value: v, label: t(def.filter!.optionKey(v)) }))}
          />
        )}
        <DatePicker.RangePicker
          allowEmpty={[true, true]} value={range} placeholder={[t('flowc.dateFrom'), t('flowc.dateTo')]} style={{ width: 300, maxWidth: '100%' }}
          prefix={<span className="text-gray-500 mr-1">{t(def.dateKey ?? 'flow.createdAt')}</span>} aria-label={t(def.dateKey ?? 'flow.createdAt')}
          onChange={(v) => { setRange(v as [Dayjs | null, Dayjs | null] | null); setPage(1); }}
          presets={[
            { label: t('flowc.last7'), value: [dayjs().subtract(6, 'day'), dayjs()] },
            { label: t('flowc.last30'), value: [dayjs().subtract(29, 'day'), dayjs()] },
            { label: t('flowc.thisMonth'), value: [dayjs().startOf('month'), dayjs()] },
          ]}
        />
        <Button type="primary" icon={<SearchOutlined />} onClick={() => { setQ(kwInput.trim()); setPage(1); }}>{t('common.search')}</Button>
        <Button onClick={reset}>{t('common.reset')}</Button>
      </Space>
      <Table<Row>
        rowKey={(r) => r.taskId ?? r.notificationId ?? r.instanceId}
        size="middle"
        loading={list.loading}
        dataSource={list.data?.items}
        columns={columns}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={Object.keys(filters).length || docTypes ? t('flowc.noMatch') : t('common.empty')} /> }}
        onRow={(r) => ({ onDoubleClick: () => openDoc(r) })}
        scroll={{ x: 1000 }}
        pagination={{
          current: page, pageSize, total: list.data?.total, showSizeChanger: true,
          onChange: (p, s) => { setPage(p); setPageSize(s); },
          showTotal: (n) => `${t('common.total')} ${n}`,
        }}
      />
    </div>
  );
}
