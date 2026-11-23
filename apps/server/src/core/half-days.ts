// 按日历天计算请假等天数(与出差申请同一口径),以中午 12:00 分半天,最少 0.5 天。
// 不用固定的上下班时间:各地区作息不同,起止时间由申请人自由选择。
//   天数 = 结束日期 − 开始日期 + 1;开始在 12:00 及以后减 0.5;结束在 12:00 及以前减 0.5;最少 0.5
//   例:当天 14:00–18:00 → 0.5;当天 10:00–11:00 → 0.5;当天 09:00–18:00 → 1;周一 14:00 到周三 12:00 → 2
// 时刻按业务时区(BIZ_TZ)取;前端 web/src/utils/halfDays.ts 用同一规则(按浏览器本地时间)。
// ponytail: 不排除周末和节假日(按日历天,与出差一致);要按工作日算时加节假日表
import { BIZ_TZ } from './biz-date';

const NOON = 12 * 60;

/** 某时刻在业务时区的「日期序号(天)」与「当天第几分钟」 */
function local(d: Date, tz: string): { day: number; min: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { day: Math.round(Date.UTC(+p.year, +p.month - 1, +p.day) / 864e5), min: +p.hour * 60 + +p.minute };
}

export function halfDays(start: Date, end: Date, tz = BIZ_TZ): number {
  if (!(start instanceof Date) || !(end instanceof Date) || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return 0;
  const a = local(start, tz);
  const b = local(end, tz);
  let n = b.day - a.day + 1;
  if (a.min >= NOON) n -= 0.5;
  if (b.min <= NOON) n -= 0.5;
  return Math.max(n, 0.5);
}
