// 消息中心:按类型筛选、未读筛选、标记已读、点击跳转单据
import { Badge, Button, Card, Segmented, Table, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, Paged } from '../api/client';
import { KIND_COLORS, Notice } from '../layout/NotificationBell';
import { dateTime } from '../utils/format';
import { useApi } from '../utils/useApi';

const KINDS = ['', 'todo', 'result', 'cc', 'mention', 'system'];

export default function MessagesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [kind, setKind] = useState('');
  const [unread, setUnread] = useState<'0' | '1'>('0');
  const [page, setPage] = useState(1);
  const counts = useApi(() => api<{ total: number; byKind: Record<string, number> }>('/notifications/unread-count'), [kind, unread, page]);
  const list = useApi(() => api<Paged<Notice>>('/notifications', { query: { kind, unread, page, pageSize: 20 } }), [kind, unread, page]);

  const refresh = () => { void list.reload(); void counts.reload(); };
  const markRead = async (n: Notice) => {
    if (!n.isRead) await api(`/notifications/${n.id}/read`, { method: 'PUT' });
    refresh();
  };
  const open = async (n: Notice) => {
    await markRead(n);
    if (n.link) navigate(n.link);
  };

  return (
    <Card size="small" styles={{ body: { paddingTop: 4 } }}>
      <Tabs
        activeKey={kind}
        onChange={(k) => { setKind(k); setPage(1); }}
        tabBarExtraContent={
          <div className="flex gap-2">
            <Segmented value={unread} onChange={(v) => { setUnread(v as '0' | '1'); setPage(1); }} options={[{ value: '0', label: t('msg.all') }, { value: '1', label: t('msg.unread') }]} />
            <Button onClick={async () => { await api('/notifications/read-all', { method: 'PUT', body: kind ? { kind } : {} }); refresh(); }}>{t('msg.readAll')}</Button>
          </div>
        }
        items={KINDS.map((k) => ({
          key: k,
          label: <span>{k ? t(`msg.kind.${k}`) : t('msg.all')} <Badge size="small" count={k ? counts.data?.byKind[k] : counts.data?.total} /></span>,
        }))}
      />
      <Table<Notice>
        rowKey="id"
        size="middle"
        loading={list.loading}
        dataSource={list.data?.items}
        pagination={{ current: page, pageSize: 20, total: list.data?.total, onChange: setPage, showTotal: (n) => `${t('common.total')} ${n}` }}
        columns={[
          { title: t('common.status'), width: 90, render: (_, n) => (n.isRead ? <Typography.Text type="secondary">{t('msg.read')}</Typography.Text> : <Badge status="processing" text={t('msg.unread')} />) },
          { title: t('flow.docType'), width: 110, render: (_, n) => <Tag color={KIND_COLORS[n.kind]}>{t(`msg.kind.${n.kind}`)}</Tag> },
          {
            title: t('flow.title'), render: (_, n) => (
              <div className="cursor-pointer" onClick={() => open(n)}>
                <Typography.Link strong={!n.isRead}>{n.title}</Typography.Link>
                {n.content && <div className="text-xs text-gray-500 truncate" style={{ maxWidth: 640 }}>{n.content}</div>}
              </div>
            ),
          },
          { title: t('common.time'), width: 170, render: (_, n) => dateTime(n.createdAt) },
          { title: t('common.actions'), width: 100, render: (_, n) => !n.isRead && <Button type="link" size="small" onClick={() => markRead(n)}>{t('msg.markRead')}</Button> },
        ]}
      />
    </Card>
  );
}
