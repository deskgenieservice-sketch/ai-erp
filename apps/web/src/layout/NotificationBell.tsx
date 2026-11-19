// 顶栏消息铃铛:未读角标(30 秒轮询)+ 最近消息下拉
// ponytail: 轮询简单可靠;用户量上来后改 SSE 推送
import { BellOutlined } from '@ant-design/icons';
import { Badge, Button, Dropdown, Empty, Tag } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { api, Paged } from '../api/client';
import { dateTime } from '../utils/format';

export interface Notice {
  id: string; kind: string; title: string; content: string | null; link: string | null; isRead: boolean; createdAt: string;
}

export const KIND_COLORS: Record<string, string> = { todo: 'red', result: 'green', cc: 'cyan', mention: 'purple', system: 'default' };

export function NotificationBell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);
  const [list, setList] = useState<Notice[]>([]);

  const refresh = useCallback(() => {
    api<{ total: number }>('/notifications/unread-count').then((r) => setUnread(r.total)).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => clearInterval(timer);
  }, [refresh, pathname]);

  const loadList = () => api<Paged<Notice>>('/notifications', { query: { pageSize: 8 } }).then((r) => setList(r.items)).catch(() => {});

  const open = async (n: Notice) => {
    if (!n.isRead) await api(`/notifications/${n.id}/read`, { method: 'PUT' }).catch(() => {});
    refresh();
    if (n.link) navigate(n.link);
  };

  return (
    <Dropdown
      trigger={['click']}
      onOpenChange={(o) => o && loadList()}
      popupRender={() => (
        <div style={{ width: 380, background: '#fff', borderRadius: 8, boxShadow: '0 6px 16px rgba(0,0,0,.12)' }}>
          <div className="flex items-center justify-between px-4 py-2 border-b border-gray-100">
            <b>{t('msg.title')}</b>
            <Button type="link" size="small" onClick={async () => { await api('/notifications/read-all', { method: 'PUT', body: {} }); refresh(); loadList(); }}>{t('msg.readAll')}</Button>
          </div>
          <div style={{ maxHeight: 400, overflow: 'auto' }}>
            {list.length ? list.map((n) => (
              <div key={n.id} className="px-4 py-2 cursor-pointer erp-app-tile border-b border-gray-50" onClick={() => open(n)}>
                <div className="flex items-start gap-2">
                  <Tag color={KIND_COLORS[n.kind]} style={{ marginTop: 1 }}>{t(`msg.kind.${n.kind}`)}</Tag>
                  <span className="flex-1" style={{ fontWeight: n.isRead ? 400 : 600, color: n.isRead ? '#888' : '#333' }}>{n.title}</span>
                </div>
                <div className="text-xs text-gray-400 mt-1">{dateTime(n.createdAt)}</div>
              </div>
            )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('msg.empty')} />}
          </div>
          <div className="text-center py-2 border-t border-gray-100">
            <Button type="link" size="small" onClick={() => navigate('/messages')}>{t('msg.viewAll')}</Button>
          </div>
        </div>
      )}
    >
      <Badge count={unread} size="small" offset={[2, 0]}>
        <BellOutlined style={{ fontSize: 18, color: 'var(--erp-header-fg)', cursor: 'pointer' }} aria-label={t('msg.title')} />
      </Badge>
    </Dropdown>
  );
}
