// 审计日志:按操作人/动作前缀/对象/日期筛选
import { Button, Card, DatePicker, Input, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, Paged } from '../../api/client';
import { dateTime, pickName } from '../../utils/format';
import { userLabel } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface AuditRow {
  id: string; userId: string | null; action: string; target: string | null; detail: unknown; createdAt: string;
  user: { id: string; username: string; nameZh: string; nameEn: string } | null;
}
interface UserLite { id: string; username: string; nameZh: string; nameEn: string }

/** 动作前缀 → 标签颜色 */
const PREFIX_COLORS: Record<string, string> = { auth: 'blue', iam: 'purple', expense: 'orange', masterdata: 'cyan', maintenance: 'red' };
const actionColor = (action: string) => PREFIX_COLORS[action.split(/[._]/)[0]] ?? 'default';

interface Filters { userId?: string; action: string; target: string; range?: [Dayjs, Dayjs] }
const EMPTY: Filters = { action: '', target: '' };

export default function AuditPage() {
  const { t } = useTranslation();
  const { data: users = [] } = useApi(() => api<UserLite[]>('/masterdata/users'), []);
  // draft 为筛选栏当前输入,query 为已提交的查询条件
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [query, setQuery] = useState({ page: 1, pageSize: 20, ...EMPTY } as Filters & { page: number; pageSize: number });
  const [detail, setDetail] = useState<unknown>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const { data, loading } = useApi(
    () => api<Paged<AuditRow>>('/iam/audit', {
      query: {
        page: query.page, pageSize: query.pageSize, userId: query.userId, action: query.action, target: query.target,
        from: query.range?.[0].format('YYYY-MM-DD'), to: query.range?.[1].format('YYYY-MM-DD'),
      },
    }),
    [JSON.stringify(query)],
  );

  const search = () => setQuery({ ...query, ...draft, page: 1 });
  const reset = () => { setDraft(EMPTY); setQuery({ ...query, ...EMPTY, page: 1 }); };

  const columns: ColumnsType<AuditRow> = [
    { title: t('audit.time'), dataIndex: 'createdAt', width: 170, render: (v) => dateTime(v) },
    {
      title: t('audit.operator'), width: 180,
      render: (_, r) => (r.user ? `${pickName(r.user)} (${r.user.username})` : t('audit.system')),
    },
    { title: t('audit.action'), dataIndex: 'action', width: 220, render: (v: string) => <Tag color={actionColor(v)}>{v}</Tag> },
    { title: t('audit.target'), dataIndex: 'target', ellipsis: true, render: (v) => v ?? '-' },
    {
      title: t('audit.detail'), dataIndex: 'detail', width: 90,
      render: (v) => (v ? <Typography.Link onClick={() => { setDetail(v); setDetailOpen(true); }}>{t('audit.view')}</Typography.Link> : '-'),
    },
  ];

  return (
    <Card size="small" title={t('menu.audit')}>
      <Space wrap className="mb-3">
        <Select
          style={{ width: 200 }}
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder={t('audit.operator')}
          value={draft.userId}
          onChange={(v) => setDraft({ ...draft, userId: v })}
          options={users.map((u) => ({ value: u.id, label: userLabel(u) }))}
        />
        <Input
          allowClear
          style={{ width: 220 }}
          placeholder={t('audit.actionPrefix')}
          value={draft.action}
          onChange={(e) => setDraft({ ...draft, action: e.target.value })}
          onPressEnter={search}
        />
        <Input
          allowClear
          style={{ width: 180 }}
          placeholder={t('audit.targetPlaceholder')}
          value={draft.target}
          onChange={(e) => setDraft({ ...draft, target: e.target.value })}
          onPressEnter={search}
        />
        <DatePicker.RangePicker
          value={draft.range ?? null}
          onChange={(v) => setDraft({ ...draft, range: v?.[0] && v[1] ? [v[0], v[1]] : undefined })}
        />
        <Button type="primary" onClick={search}>{t('common.search')}</Button>
        <Button onClick={reset}>{t('common.reset')}</Button>
      </Space>
      <Table<AuditRow>
        rowKey="id"
        size="middle"
        loading={loading}
        dataSource={data?.items}
        columns={columns}
        scroll={{ x: 800 }}
        pagination={{
          current: query.page, pageSize: query.pageSize, total: data?.total, showSizeChanger: true,
          onChange: (page, pageSize) => setQuery({ ...query, page, pageSize }),
          showTotal: (n) => `${t('common.total')} ${n}`,
        }}
      />
      <Modal open={detailOpen} title={t('audit.detailTitle')} footer={null} width={640} destroyOnHidden onCancel={() => setDetailOpen(false)}>
        <pre className="m-0 max-h-96 overflow-auto rounded bg-gray-50 p-3 text-xs">{JSON.stringify(detail, null, 2)}</pre>
      </Modal>
    </Card>
  );
}
