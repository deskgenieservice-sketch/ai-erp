// 集成与 Webhook:订阅配置 + 投递记录(发件箱:失败自动退避重试,dead 可手动重试)
import { DeleteOutlined, PlusOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Input, Popconfirm, Select, Space, Switch, Table, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, Paged } from '../../api/client';
import { dateTime } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { useTabParam } from '../../utils/useTabParam';

interface Hook { url: string; events: string[]; enabled: boolean }
interface Delivery {
  id: string; event: string; url: string; body: string; status: 'pending' | 'sent' | 'dead'; attempts: number;
  nextAttemptAt: string; lastStatus: number | null; lastError: string | null; createdAt: string; sentAt: string | null;
}
const STATUS_COLORS: Record<string, string> = { pending: 'processing', sent: 'success', dead: 'error' };

function ConfigTab() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { data, reload } = useApi(() => api<Hook[]>('/system/webhooks'), []);
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (data) setHooks(structuredClone(data)); }, [data]);

  const setHook = (i: number, patch: Partial<Hook>) => setHooks((hs) => hs.map((h, idx) => (idx === i ? { ...h, ...patch } : h)));

  const save = async () => {
    if (hooks.some((h) => !/^https?:\/\/\S+$/.test(h.url.trim()) || !h.events.length)) { message.warning(t('common.required')); return; }
    setBusy(true);
    try {
      await api('/system/webhooks', { method: 'PUT', body: hooks.map((h) => ({ ...h, url: h.url.trim() })) });
      message.success(t('common.saved'));
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      size="small"
      extra={(
        <Space>
          <Button size="small" icon={<PlusOutlined />} onClick={() => setHooks([...hooks, { url: '', events: ['*'], enabled: true }])}>{t('wfx.hook.add')}</Button>
          <Button size="small" type="primary" icon={<SaveOutlined />} loading={busy} onClick={save}>{t('common.save')}</Button>
        </Space>
      )}
    >
      <Alert type="info" showIcon className="mb-3" title={t('wfx.hook.configTip')} />
      {hooks.map((h, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2 mb-2">
          <Input style={{ width: 360 }} placeholder={t('wfx.hook.url')} maxLength={500} value={h.url} onChange={(e) => setHook(i, { url: e.target.value })} />
          <Select
            mode="tags" style={{ minWidth: 280 }} placeholder={t('wfx.hook.eventsPh')} value={h.events} tokenSeparators={[',', ' ']}
            onChange={(v) => setHook(i, { events: v.map((x) => x.slice(0, 64)) })}
          />
          <Switch checked={h.enabled} checkedChildren={t('wfx.hook.enabled')} onChange={(v) => setHook(i, { enabled: v })} />
          <Button type="text" danger aria-label={t('common.delete')} icon={<DeleteOutlined />} onClick={() => setHooks(hooks.filter((_, idx) => idx !== i))} />
        </div>
      ))}
    </Card>
  );
}

function DeliveriesTab() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [status, setStatus] = useState<string>();
  const [page, setPage] = useState(1);
  const { data, loading, reload } = useApi(
    () => api<Paged<Delivery>>('/system/webhook-deliveries', { query: { status, page, pageSize: 20 } }),
    [status, page],
  );

  const retry = async (id: string) => {
    try {
      await api(`/system/webhook-deliveries/${id}/retry`, { body: {} });
      await api('/system/webhook-deliveries/deliver-now', { body: {} });
      message.success(t('wfx.hook.retryOk'));
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    }
  };

  const purge = async () => {
    try {
      const r = await api<{ count: number }>('/system/webhook-deliveries/purge', { body: {} });
      message.success(t('wfx.hook.purged', { n: r.count }));
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    }
  };

  const columns: ColumnsType<Delivery> = [
    { title: t('wfx.hook.time'), dataIndex: 'createdAt', width: 170, render: (v) => dateTime(v) },
    { title: t('wfx.hook.event'), dataIndex: 'event', width: 200 },
    { title: t('wfx.hook.url'), dataIndex: 'url', ellipsis: true },
    { title: t('wfx.hook.status'), dataIndex: 'status', width: 100, render: (v: string) => <Tag color={STATUS_COLORS[v]}>{t(`wfx.hook.st.${v}`)}</Tag> },
    { title: t('wfx.hook.attempts'), dataIndex: 'attempts', width: 70, align: 'right' },
    {
      title: t('wfx.hook.last'), width: 220, ellipsis: true,
      render: (_, r) => (r.lastError ? <Typography.Text type="danger" ellipsis={{ tooltip: r.lastError }}>{r.lastStatus ?? ''} {r.lastError}</Typography.Text> : r.lastStatus ?? '-'),
    },
    { title: t('wfx.hook.next'), dataIndex: 'nextAttemptAt', width: 170, render: (v, r) => (r.status === 'pending' ? dateTime(v) : '-') },
    {
      title: t('common.actions'), width: 80,
      render: (_, r) => (r.status === 'sent' ? null : <Button type="link" size="small" onClick={() => retry(r.id)}>{t('wfx.hook.retry')}</Button>),
    },
  ];

  return (
    <Card size="small">
      <Space wrap className="mb-3">
        <Select
          allowClear style={{ width: 160 }} placeholder={t('wfx.hook.allStatus')} value={status}
          onChange={(v) => { setStatus(v); setPage(1); }}
          options={['pending', 'sent', 'dead'].map((s) => ({ value: s, label: t(`wfx.hook.st.${s}`) }))}
        />
        <Button icon={<ReloadOutlined />} onClick={() => void reload()}>{t('common.refresh')}</Button>
        <Popconfirm title={t('wfx.hook.purgeConfirm')} onConfirm={purge}><Button>{t('wfx.hook.purge')}</Button></Popconfirm>
      </Space>
      <Table
        rowKey="id" size="small" loading={loading} columns={columns} dataSource={data?.items ?? []}
        pagination={{ current: page, pageSize: 20, total: data?.total ?? 0, showSizeChanger: false, onChange: setPage }}
        expandable={{ expandedRowRender: (r) => <pre className="m-0 text-xs whitespace-pre-wrap break-all">{r.body}</pre> }}
      />
    </Card>
  );
}

export default function IntegrationPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useTabParam(['config', 'deliveries']);
  return (
    <Tabs
      activeKey={tab} onChange={setTab}
      items={[
        { key: 'config', label: t('wfx.hook.tabConfig'), children: <ConfigTab /> },
        { key: 'deliveries', label: t('wfx.hook.tabDeliveries'), children: <DeliveriesTab /> },
      ]}
    />
  );
}
