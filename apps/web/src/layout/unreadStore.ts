// 未读数共享状态:NotificationBell 持有唯一一条 SSE 连接(或轮询),收到数据后发布到这里;
// 顶栏聊天角标、消息页都从这里读,不再另开连接。tick 每次收到推送 / 轮询结果都 +1,消息页据此刷新
import { useSyncExternalStore } from 'react';
import { api } from '../api/client';

/** presence:服务端在线 / 工作状态版本号,变了就刷新通讯录里的状态 */
export interface UnreadState { total: number; im: number; tick: number; sseOk: boolean; presence: number }

let state: UnreadState = { total: 0, im: 0, tick: 0, sseOk: false, presence: 0 };
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

export function publishUnread(d: { total?: number; im?: number; presence?: number }) {
  state = { ...state, total: d.total ?? state.total, im: d.im ?? state.im, tick: state.tick + 1, presence: d.presence ?? state.presence };
  emit();
}

export function setSseOk(ok: boolean) {
  if (state.sseOk === ok) return;
  state = { ...state, sseOk: ok };
  emit();
}

/** 主动拉取一次未读数(如读完会话后) */
export function refreshUnread() {
  api<{ total: number; im?: number }>('/notifications/unread-count').then(publishUnread).catch(() => {});
}

export function useUnread(): UnreadState {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => state);
}
