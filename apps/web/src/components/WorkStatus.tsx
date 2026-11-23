// 工作状态:圆点(头像右下角,一眼看到)+ 文字(颜色看不清也能读);通讯录、聊天标题、顶栏头像共用
// 状态值与服务端 modules/account/personal.ts 的 WORK_STATUSES 一致
import { Badge, Tooltip } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export const WORK_STATUSES = ['online', 'busy', 'meeting', 'trip', 'break', 'off', 'leave'] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

/** 颜色:绿 = 可以找;红 = 别打扰;橙 = 暂时不在;紫 = 出差;灰 = 不在岗 */
export const STATUS_COLOR: Record<WorkStatus, string> = {
  online: '#52c41a', busy: '#f5222d', meeting: '#fa541c', trip: '#722ed1', break: '#faad14', off: '#bfbfbf', leave: '#8c8c8c',
};

const norm = (s?: string | null): WorkStatus => (WORK_STATUSES as readonly string[]).includes(s ?? '') ? (s as WorkStatus) : 'online';

export function useStatusLabel() {
  const { t } = useTranslation();
  return (s?: string | null) => t(`wstatus.${norm(s)}`);
}

/** 小圆点 + 文字(通讯录名字下方、聊天标题旁);status 为空 = 此人不在线,什么都不显示 */
export function StatusText({ status, note, size = 12 }: { status?: string | null; note?: string | null; size?: number }) {
  const label = useStatusLabel();
  if (!status) return null;
  const s = norm(status);
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: size, color: 'rgba(0,0,0,.55)', whiteSpace: 'nowrap', minWidth: 0 }} title={note ?? undefined}>
      <span aria-hidden style={{ width: 7, height: 7, borderRadius: '50%', background: STATUS_COLOR[s], flexShrink: 0 }} />
      <span>{label(s)}</span>
      {note ? <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 140 }}>· {note}</span> : null}
    </span>
  );
}

/** size = 头像直径(px),圆点放在右下角 */
export function StatusAvatar({ status, note, size = 32, children }: { status?: string | null; note?: string | null; size?: number; children: ReactNode }) {
  const label = useStatusLabel();
  // 不在线:不加圆点
  if (!status) return <>{children}</>;
  const s = norm(status);
  return (
    <Tooltip title={note ? `${label(s)} · ${note}` : label(s)} mouseEnterDelay={0.4}>
      <Badge dot color={STATUS_COLOR[s]} offset={[-3, size - 5]} style={{ width: 9, height: 9, boxShadow: '0 0 0 2px #fff' }}>
        {children}
      </Badge>
    </Tooltip>
  );
}
