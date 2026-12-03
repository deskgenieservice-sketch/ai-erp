// 考勤每日状态:颜色与显示(我的考勤、考勤报表共用)
export interface DayRow {
  date: string; kind: 'work' | 'rest' | 'holiday' | 'na'; status: string; firstIn: string | null; lastOut: string | null; punches: number;
  lateMinutes: number; earlyMinutes: number; missing: number; absentDays: number; paidLeaveDays: number; unpaidLeaveDays: number; tripDays: number;
}

/** 状态 → antd Tag 颜色 */
const COLORS: Record<string, string> = {
  normal: 'green', late: 'orange', early: 'orange', lateEarly: 'orange', missing: 'gold', absent: 'red', halfAbsent: 'red',
  leave: 'blue', half: 'blue', trip: 'cyan', rest: 'default', holiday: 'purple', na: 'default',
};
export const statusColor = (s: string) => COLORS[s] ?? 'default';

/** 状态文案键:不在职的日子(kind = na)单独显示;未到的工作日(kind = work 且 status = na)显示 — */
export const statusKey = (d: Pick<DayRow, 'kind' | 'status'>) => (d.kind === 'na' ? 'notEmployed' : d.status);

/** ISO 周几(周一 = 1 … 周日 = 7) */
export const isoWeekday = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};
