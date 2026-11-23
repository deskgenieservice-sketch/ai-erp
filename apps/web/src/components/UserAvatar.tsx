// 用户头像:设了照片显示照片,没设显示姓名首字(原来的样式);顶栏、通讯录、会话、消息共用
// 头像地址表整站只取一份(/avatars),有人改头像时服务端推 presence,这里跟着刷新
import { Avatar } from 'antd';
import type { CSSProperties } from 'react';
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../api/client';
import { useUnread } from '../layout/unreadStore';

let map: Record<string, string> = {};
let loadedFor = -1;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** 重新拉取头像地址表(自己改了头像后调用) */
export function reloadAvatars() {
  inflight = api<Record<string, string>>('/avatars')
    .then((m) => { map = m; listeners.forEach((l) => l()); })
    .catch(() => {})
    .finally(() => { inflight = null; });
  return inflight;
}

function useAvatarMap() {
  const { presence } = useUnread();
  useEffect(() => {
    if (loadedFor === presence || inflight) return;
    loadedFor = presence;
    void reloadAvatars();
  }, [presence]);
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => map);
}

/** 取某人的头像地址(没有则 undefined) */
export function useAvatarUrl(userId?: string | null) {
  const m = useAvatarMap();
  return userId ? m[userId] : undefined;
}

const firstChar = (s?: string | null) => (s ?? '').trim().slice(0, 1) || '?';

export function UserAvatar({ userId, name, size, style }: { userId?: string | null; name?: string | null; size?: number | 'small' | 'default' | 'large'; style?: CSSProperties }) {
  const url = useAvatarUrl(userId);
  return url
    ? <Avatar size={size} src={url} alt={name ?? ''} style={{ ...style, flexShrink: 0 }} />
    : <Avatar size={size} style={{ ...style, flexShrink: 0 }}>{firstChar(name)}</Avatar>;
}
