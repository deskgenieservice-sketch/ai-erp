// 按日历天计算天数(与出差申请同一口径),以中午 12:00 分半天,最少 0.5 天(与服务端 core/half-days.ts 同一规则)
// 天数 = 结束日期 − 开始日期 + 1;开始在 12:00 及以后减 0.5;结束在 12:00 及以前减 0.5
import dayjs from 'dayjs';

const NOON = 12 * 60;

export function halfDays(startV: unknown, endV: unknown): number {
  const a = dayjs(startV as string);
  const b = dayjs(endV as string);
  if (!a.isValid() || !b.isValid() || !b.isAfter(a)) return 0;
  let n = b.startOf('day').diff(a.startOf('day'), 'day') + 1;
  if (a.hour() * 60 + a.minute() >= NOON) n -= 0.5;
  if (b.hour() * 60 + b.minute() <= NOON) n -= 0.5;
  return Math.max(n, 0.5);
}
