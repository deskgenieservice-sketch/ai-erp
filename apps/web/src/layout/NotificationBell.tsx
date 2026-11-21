// 顶栏消息铃铛:未读角标(SSE 实时推送,不可用时回落 30 秒轮询)+ 最近消息下拉
// ponytail: SSE 只在单实例后端有效(服务端事件总线在进程内),多实例需换 Redis pub/sub
import { BellOutlined, MessageOutlined } from '@ant-design/icons';
import { Badge, Button, Dropdown, Empty, Tag } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { api, Paged } from '../api/client';
import { dateTime } from '../utils/format';
import { publishUnread, setSseOk, useUnread } from './unreadStore';

export interface Notice {
  id: string; kind: string; title: string; content: string | null; link: string | null; isRead: boolean; createdAt: string;
}

export const KIND_COLORS: Record<string, string> = { todo: 'red', result: 'green', cc: 'cyan', mention: 'purple', system: 'default', remind: 'orange' };

export function NotificationBell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { total: unread, im: imUnread } = useUnread();
  const [list, setList] = useState<Notice[]>([]);

  const refresh = useCallback(() => {
    api<{ total: number; im?: number }>('/notifications/unread-count').then(publishUnread).catch(() => {});
  }, []);

  // 路由切换时主动刷新一次
  useEffect(() => { refresh(); }, [refresh, pathname]);

  // SSE 推送:先换一次性票据再连接;断线指数退避重连,连续失败 3 次回落到轮询
  useEffect(() => {
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    let failures = 0;

    const startPolling = () => {
      if (!pollTimer) pollTimer = setInterval(refresh, 30_000);
    };
    const fail = () => {
      failures += 1;
      if (failures >= 3) return startPolling();
      retryTimer = setTimeout(connect, Math.min(1000 * 2 ** (failures - 1), 30_000));
    };
    const connect = async () => {
      if (stopped) return;
      if (typeof EventSource === 'undefined') return startPolling();
      try {
        const { ticket } = await api<{ ticket: string }>('/notifications/stream-ticket', { method: 'POST', body: {} });
        if (stopped) return;
        es = new EventSource(`/api/notifications/stream?ticket=${encodeURIComponent(ticket)}`);
        es.onmessage = (e) => {
          failures = 0;
          setSseOk(true);
          try { publishUnread(JSON.parse(e.data) as { total: number; im?: number }); } catch { /* 忽略坏数据 */ }
        };
        es.onerror = () => {
          // 票据一次性,不能让浏览器自动重连,关闭后重新换票据
          es?.close();
          es = null;
          setSseOk(false);
          if (!stopped) fail();
        };
      } catch {
        fail();
      }
    };
    void connect();

    return () => {
      stopped = true;
      setSseOk(false);
      es?.close();
      clearTimeout(retryTimer);
      clearInterval(pollTimer);
    };
  }, [refresh]);

  const loadList = () => api<Paged<Notice>>('/notifications', { query: { pageSize: 8 } }).then((r) => setList(r.items)).catch(() => {});

  const open = async (n: Notice) => {
    if (!n.isRead) await api(`/notifications/${n.id}/read`, { method: 'PUT' }).catch(() => {});
    refresh();
    if (n.link) navigate(n.link);
  };

  return (
    <>
    {/* 通信未读:点击进消息页 */}
    <Badge count={imUnread} size="small" offset={[2, 0]}>
      <MessageOutlined style={{ fontSize: 18, color: 'var(--erp-header-fg)', cursor: 'pointer' }} aria-label={t('im.title')} onClick={() => navigate('/im')} />
    </Badge>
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
    </>
  );
}
