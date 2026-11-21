// 流程中心:我的待办 / 我的已办 / 我的申请(对应样例门户「我的工作台」事务列表)
import { ReloadOutlined } from '@ant-design/icons';
import { Badge, Button, Card, Table, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, Paged } from '../../api/client';
import { FlowStatusTag } from '../../components/StatusTag';
import { DOC_ROUTES } from '..';
import { dateTime, money, Named, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import DelegationPanel from './DelegationPanel';
import DraftsPanel, { DraftsData } from './DraftsPanel';

type Mode = 'todo' | 'done' | 'mine' | 'cc' | 'delegation' | 'drafts';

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

export default function FlowListPage({ mode }: { mode: Mode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const counts = useApi(() => api<{ todo: number; done: number; mine: number; toRead: number }>('/workflow/counts'), [mode]);
  // 未完成填报页签角标:暂存稿 + 已保存未提交
  const draftCount = useApi(() => api<{ drafts: number; unsubmitted: number; total: number }>('/drafts/count'), [mode]);
  // 审批代理 / 未完成填报页签有自己的数据,不走分页列表接口
  const list = useApi(
    () => (mode === 'delegation' || mode === 'drafts' ? Promise.resolve(undefined) : api<Paged<Row>>(`/workflow/${mode}`, { query: { page, pageSize } })),
    [mode, page, pageSize],
  );
  const drafts = useApi(() => (mode === 'drafts' ? api<DraftsData>('/drafts') : Promise.resolve(undefined)), [mode]);

  const openDoc = (r: Row) => {
    // 打开待阅即视为已读
    if (r.notificationId && !r.isRead) void api(`/notifications/${r.notificationId}/read`, { method: 'PUT' }).catch(() => {});
    const route = DOC_ROUTES[r.docType];
    if (route) navigate(route(r.docId));
  };

  const columns: ColumnsType<Row> = [
    { title: t('flow.urgency'), width: 90, render: () => <span className="text-gray-500">{t('flow.normal')}</span> },
    {
      title: t('flow.title'), dataIndex: 'title', ellipsis: true,
      render: (_, r) => <Typography.Link onClick={() => openDoc(r)}>{pickName({ nameZh: r.docTypeNameZh ?? '', nameEn: r.docTypeNameEn ?? '' })} - {r.title} - {pickName(r.initiator)}</Typography.Link>,
    },
    { title: t('flow.docNo'), dataIndex: 'docNo', width: 160 },
    { title: t('common.amount'), width: 140, align: 'right', render: (_, r) => `${money(r.amount)} ${r.currency ?? ''}` },
    ...(mode === 'todo' ? [
      {
        title: t('flow.currentStep'), width: 200,
        render: (_: unknown, r: Row) => (
          <span>
            <Tag color={r.stepKind === 'handle' ? 'orange' : r.stepKind === 'file' ? 'green' : 'blue'}>{t(`p2.kind.${r.stepKind ?? 'approve'}`)}</Tag>
            <Tag color="processing">{pickName({ nameZh: r.stepNameZh ?? '', nameEn: r.stepNameEn ?? '' })}</Tag>
          </span>
        ),
      },
      { title: t('flow.receivedAt'), width: 170, render: (_: unknown, r: Row) => dateTime(r.receivedAt) },
    ] : []),
    ...(mode === 'done' ? [
      { title: t('flow.action'), width: 110, render: (_: unknown, r: Row) => <Tag color={r.action === 'approved' ? 'success' : 'error'}>{t(`flow.${r.action}`)}</Tag> },
      { title: t('common.status'), width: 100, render: (_: unknown, r: Row) => <FlowStatusTag status={r.status} /> },
      { title: t('flow.actedAt'), width: 170, render: (_: unknown, r: Row) => dateTime(r.actedAt) },
    ] : []),
    ...(mode === 'cc' ? [
      { title: t('common.status'), width: 100, render: (_: unknown, r: Row) => (r.status ? <FlowStatusTag status={r.status} /> : '-') },
      { title: t('msg.read'), width: 80, render: (_: unknown, r: Row) => (r.isRead ? t('msg.read') : <Tag color="cyan">{t('msg.unread')}</Tag>) },
      { title: t('flow.receivedAt'), width: 170, render: (_: unknown, r: Row) => dateTime(r.receivedAt) },
    ] : []),
    ...(mode === 'mine' ? [
      { title: t('common.status'), width: 100, render: (_: unknown, r: Row) => <FlowStatusTag status={r.status} /> },
      {
        title: t('flow.currentStep'), width: 200, render: (_: unknown, r: Row) => r.currentAssignee
          ? `${pickName({ nameZh: r.currentStepZh ?? '', nameEn: r.currentStepEn ?? '' })}:${pickName(r.currentAssignee)}` : '-',
      },
      { title: t('flow.createdAt'), width: 170, render: (_: unknown, r: Row) => dateTime(r.createdAt) },
    ] : []),
  ];

  const tabLabel = (label: string, n?: number, red?: boolean) => (
    <span>
      {label}{' '}
      {n !== undefined && <Badge count={n} showZero overflowCount={999} color={red && n ? '#f5222d' : '#bfbfbf'} size="small" />}
    </span>
  );

  return (
    <Card size="small" styles={{ body: { paddingTop: 4 } }}>
      <Tabs
        activeKey={mode}
        onChange={(k) => { setPage(1); navigate(`/flow/${k}`); }}
        tabBarExtraContent={<Button icon={<ReloadOutlined />} size="small" onClick={() => { void list.reload(); void counts.reload(); void draftCount.reload(); void drafts.reload(); }}>{t('common.refresh')}</Button>}
        items={[
          { key: 'todo', label: tabLabel(t('flow.todo'), counts.data?.todo, true) },
          { key: 'done', label: tabLabel(t('flow.done'), counts.data?.done) },
          { key: 'mine', label: tabLabel(t('flow.mine'), counts.data?.mine) },
          { key: 'cc', label: tabLabel(t('menu.cc'), counts.data?.toRead, true) },
          { key: 'drafts', label: tabLabel(t('p2.tabDrafts'), draftCount.data?.total, true) },
          { key: 'delegation', label: t('org2.delTab') },
        ]}
      />
      {mode === 'delegation' ? <DelegationPanel /> : mode === 'drafts' ? (
        <DraftsPanel data={drafts.data} loading={drafts.loading} onChanged={() => { void drafts.reload(); void draftCount.reload(); }} />
      ) : <Table<Row>
        rowKey={(r) => r.taskId ?? r.notificationId ?? r.instanceId}
        size="middle"
        loading={list.loading}
        dataSource={list.data?.items}
        columns={columns}
        onRow={(r) => ({ onDoubleClick: () => openDoc(r) })}
        scroll={{ x: 900 }}
        pagination={{
          current: page, pageSize, total: list.data?.total, showSizeChanger: true,
          onChange: (p, s) => { setPage(p); setPageSize(s); },
          showTotal: (n) => `${t('common.total')} ${n}`,
        }}
      />}
    </Card>
  );
}
