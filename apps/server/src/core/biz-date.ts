// ============================================================
// 业务日期:「今天」按公司业务时区算,而不是 UTC
// 否则在尼日利亚(UTC+1)每天 0–1 点、在中国(UTC+8)每天 0–8 点,默认单据日期、生效日、到期提醒都会差一天。
// 时区取环境变量 BIZ_TZ(如 Africa/Lagos、Asia/Shanghai),未设置时用服务器系统时区。
// 数据库里的业务日期(@db.Date)约定存为当天 UTC 零点,bizTodayDate() 与之对齐。
// ponytail: 全公司一个业务时区;中尼两地公司要各按各的时区时,改为按帐套 / 公司配置时区
// ============================================================
export const BIZ_TZ = process.env.BIZ_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: BIZ_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

/** 业务时区的今天,YYYY-MM-DD */
export function bizToday(now = new Date()): string {
  return fmt.format(now);
}

/** 业务时区的今天,按数据库日期约定(UTC 零点)的 Date */
export function bizTodayDate(now = new Date()): Date {
  return new Date(`${bizToday(now)}T00:00:00.000Z`);
}

/** 业务时区相对 UTC 的偏移(毫秒),按给定时刻计算(含夏令时) */
function offsetMs(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BIZ_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at);
  const v = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return Date.UTC(+v.year, +v.month - 1, +v.day, +v.hour, +v.minute, +v.second) - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * 业务日 YYYY-MM-DD 的起止时刻(UTC),用于按时间戳(里程碑、审批时间)筛选「某天 / 某段日期」
 * ponytail: 按日期列(@db.Date,存 UTC 零点)筛选时,东八区等正偏移时区也落在区间内;负偏移时区需改为分别处理
 */
export function bizDayStart(ymd: string): Date {
  const noon = new Date(`${ymd}T12:00:00.000Z`);
  return new Date(Date.parse(`${ymd}T00:00:00.000Z`) - offsetMs(noon));
}

export function bizDayEnd(ymd: string): Date {
  const next = new Date(Date.parse(`${ymd}T00:00:00.000Z`) + 864e5).toISOString().slice(0, 10);
  return new Date(bizDayStart(next).getTime() - 1);
}
