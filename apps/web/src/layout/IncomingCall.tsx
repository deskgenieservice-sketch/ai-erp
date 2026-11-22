// 来电提醒:未读数推送 tick 变化时查询最近 90 秒内别人发起的通话,弹出带「加入 / 忽略」的通知
import { App, Button, Space } from 'antd';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { convName, IncomingCallItem } from '../modules/im/types';
import { pickName } from '../utils/format';
import { useUnread } from './unreadStore';

export function IncomingCall() {
  const { t } = useTranslation();
  const { notification, message } = App.useApp();
  const { tick } = useUnread();
  const seen = useRef(new Set<string>());
  const enabled = useRef<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // 能力只取一次;未配置通话服务就不再查询
        if (enabled.current === null) enabled.current = (await api<{ call: boolean }>('/im/capabilities')).call;
        if (!enabled.current || !alive) return;
        const rows = await api<IncomingCallItem[]>('/im/calls/incoming');
        if (!alive) return;
        for (const c of rows) {
          if (seen.current.has(c.messageId)) continue;
          seen.current.add(c.messageId);
          const media = t(c.media === 'video' ? 'imx.video' : 'imx.audio');
          const name = c.sender ? pickName(c.sender) : t('imx.callUnknown');
          const join = async () => {
            try {
              const r = await api<{ url: string }>(`/im/calls/${c.messageId}/join`);
              window.open(r.url, '_blank', 'noopener');
              notification.destroy(c.messageId);
            } catch (e) {
              message.error((e as Error).message);
            }
          };
          notification.info({
            key: c.messageId, duration: 30, placement: 'topRight',
            title: t('imx.callInvite', { name, media }),
            description: c.conversationKind === 'direct' ? undefined : convName({ name: c.conversationName, nameEn: c.conversationName }),
            actions: (
              <Space>
                <Button size="small" type="primary" onClick={join}>{t('imx.join')}</Button>
                <Button size="small" onClick={() => notification.destroy(c.messageId)}>{t('imx.ignore')}</Button>
              </Space>
            ),
          });
        }
      } catch { /* 查询失败静默,下次推送再试 */ }
    })();
    return () => { alive = false; };
  }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
