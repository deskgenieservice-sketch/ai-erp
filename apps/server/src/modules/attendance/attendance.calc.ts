// ============================================================
// 考勤每日判定(纯函数,不碰数据库;规则见 docs/ARCHITECTURE.md §25)
//   时刻一律按业务时区(BIZ_TZ)换成「当天第几分钟」再比较;上下半天以 12:00 分界(与 core/half-days.ts 同口径)。
//   工作日:考勤组工作日,节假日表覆盖(holiday 放假 → 休息;workday 调休上班 → 工作日);入职前 / 离职后不计。
//   请假 / 出差按上下半天覆盖;没覆盖的部分:无打卡 = 旷工,一次打卡 = 缺卡(只计次数),
//   首次打卡晚于上班 + 宽限 = 迟到,末次早于下班 − 宽限 = 早退,超过「旷工阈值」改算旷工半天;半天假那天不判迟到早退。
// ponytail: 一个班次、不跨零点;缺卡不扣钱;多段请假在同一半天重叠时按先到的那条算
// ============================================================
import { BIZ_TZ, bizDayStart } from '../../core/biz-date';

const NOON = 12 * 60;

/** 假别是否带薪:事假不带薪,其余带薪(ponytail: 常量表;要按公司配置时挪到考勤参数) */
export const LEAVE_PAID: Record<string, boolean> = {
  annual: true, personal: false, sick: true, marriage: true, maternity: true, bereavement: true, compensatory: true, home: true,
};
export const leavePaid = (leaveType: string) => LEAVE_PAID[leaveType] ?? true;

/** 半天被什么覆盖:带薪假 / 不带薪假 / 出差 */
export type Cover = 'paid' | 'unpaid' | 'trip';

export interface ShiftRule {
  workStart: string; // HH:mm
  workEnd: string; // HH:mm
  lateGrace: number; // 迟到宽限(分钟)
  earlyGrace: number; // 早退宽限(分钟)
  absentAfter: number; // 迟到 / 早退超过多少分钟算旷工半天;0 = 不折算
  workDays: number[]; // ISO 周几:周一 = 1 … 周日 = 7
}

export type DayKind = 'work' | 'rest' | 'holiday' | 'na';
export type DayStatus = 'normal' | 'late' | 'early' | 'lateEarly' | 'missing' | 'absent' | 'halfAbsent' | 'leave' | 'trip' | 'half' | 'rest' | 'holiday' | 'na';

export interface DayResult {
  date: string;
  kind: DayKind;
  status: DayStatus;
  firstIn: string | null;
  lastOut: string | null;
  punches: number;
  lateMinutes: number;
  earlyMinutes: number;
  missing: number;
  absentDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  tripDays: number;
}

export interface MonthSummary {
  shouldDays: number;
  actualDays: number;
  lateCount: number;
  lateMinutes: number;
  earlyCount: number;
  earlyMinutes: number;
  missingCount: number;
  absentDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  tripDays: number;
}

export const hm = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) throw new Error(`bad time ${s}`);
  return Number(m[1]) * 60 + Number(m[2]);
};
const fmtMin = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

/** ISO 周几(周一 = 1 … 周日 = 7) */
export function isoWeekday(ymd: string): number {
  const d = new Date(`${ymd}T00:00:00.000Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** 某月的全部日期 YYYY-MM-DD */
export function daysOfPeriod(period: string): string[] {
  const [y, m] = period.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${period}-${String(i + 1).padStart(2, '0')}`);
}

/** 当天类型:节假日表优先,其次考勤组工作日 */
export function dayKind(ymd: string, workDays: number[], holidays: Map<string, 'holiday' | 'workday'>): Exclude<DayKind, 'na'> {
  const h = holidays.get(ymd);
  if (h === 'holiday') return 'holiday';
  if (h === 'workday') return 'work';
  return workDays.includes(isoWeekday(ymd)) ? 'work' : 'rest';
}

/** 某时刻在业务时区的日期与当天第几分钟 */
export function localOf(at: Date, tz = BIZ_TZ): { date: string; min: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

/** 业务日 + HH:mm → UTC 时刻(补卡写打卡记录用) */
export function instantOf(ymd: string, time: string): Date {
  return new Date(bizDayStart(ymd).getTime() + hm(time) * 60_000);
}

/**
 * 某天上下半天被哪段请假 / 出差覆盖。区间按时刻比较:
 *   上午 = [当天 0 点, 12:00),下午 = [12:00, 次日 0 点);区间与半天有交集即覆盖(与 halfDays 计天数同口径)
 */
export function coverOf(ymd: string, ranges: { start: Date; end: Date; cover: Cover }[]): { am: Cover | null; pm: Cover | null } {
  const day0 = bizDayStart(ymd).getTime();
  const noon = day0 + NOON * 60_000;
  const day1 = day0 + 24 * 3600_000;
  let am: Cover | null = null;
  let pm: Cover | null = null;
  for (const r of ranges) {
    const s = r.start.getTime();
    const e = r.end.getTime();
    if (!am && s < noon && e > day0) am = r.cover;
    if (!pm && s < day1 && e > noon) pm = r.cover;
  }
  return { am, pm };
}

const blank = (date: string, kind: DayKind, status: DayStatus): DayResult => ({
  date, kind, status, firstIn: null, lastOut: null, punches: 0, lateMinutes: 0, earlyMinutes: 0, missing: 0, absentDays: 0, paidLeaveDays: 0, unpaidLeaveDays: 0, tripDays: 0,
});

/**
 * 判定一天
 * @param punches 当天打卡(分钟数,任意顺序)
 */
export function judgeDay(input: {
  date: string; kind: Exclude<DayKind, 'na'>; employed: boolean; rule: ShiftRule; punches: number[]; cover: { am: Cover | null; pm: Cover | null };
}): DayResult {
  const { date, kind, rule, cover } = input;
  if (!input.employed) return blank(date, 'na', 'na');
  const ps = [...input.punches].sort((a, b) => a - b);
  const r = blank(date, kind, kind === 'work' ? 'normal' : kind);
  r.punches = ps.length;
  r.firstIn = ps.length ? fmtMin(ps[0]) : null;
  r.lastOut = ps.length > 1 ? fmtMin(ps[ps.length - 1]) : null;
  if (kind !== 'work') return r;

  // 请假 / 出差覆盖的半天
  for (const c of [cover.am, cover.pm]) {
    if (c === 'paid') r.paidLeaveDays += 0.5;
    else if (c === 'unpaid') r.unpaidLeaveDays += 0.5;
    else if (c === 'trip') r.tripDays += 0.5;
  }
  const covered = (cover.am ? 1 : 0) + (cover.pm ? 1 : 0);
  if (covered === 2) {
    r.status = cover.am === 'trip' && cover.pm === 'trip' ? 'trip' : 'leave';
    return r;
  }
  if (covered === 1) {
    // 半天假:另外半天有打卡就算出勤,不判迟到早退
    if (!ps.length) { r.absentDays = 0.5; r.status = 'halfAbsent'; } else r.status = 'half';
    return r;
  }

  if (!ps.length) { r.absentDays = 1; r.status = 'absent'; return r; }
  if (ps.length === 1) { r.missing = 1; r.status = 'missing'; return r; }

  const start = hm(rule.workStart);
  const end = hm(rule.workEnd);
  const first = ps[0];
  const last = ps[ps.length - 1];
  let late = first > start + rule.lateGrace ? first - start : 0;
  let early = last < end - rule.earlyGrace ? end - last : 0;
  if (rule.absentAfter > 0 && late > rule.absentAfter) { r.absentDays += 0.5; late = 0; }
  if (rule.absentAfter > 0 && early > rule.absentAfter) { r.absentDays += 0.5; early = 0; }
  r.lateMinutes = late;
  r.earlyMinutes = early;
  r.status = r.absentDays >= 1 ? 'absent' : r.absentDays > 0 ? 'halfAbsent' : late && early ? 'lateEarly' : late ? 'late' : early ? 'early' : 'normal';
  return r;
}

/** 月度汇总:实出勤 = 应出勤 − 旷工 − 请假(出差算出勤) */
export function summarize(days: DayResult[]): MonthSummary {
  const s: MonthSummary = {
    shouldDays: 0, actualDays: 0, lateCount: 0, lateMinutes: 0, earlyCount: 0, earlyMinutes: 0, missingCount: 0, absentDays: 0, paidLeaveDays: 0, unpaidLeaveDays: 0, tripDays: 0,
  };
  for (const d of days) {
    if (d.kind !== 'work') continue;
    s.shouldDays += 1;
    if (d.lateMinutes) { s.lateCount += 1; s.lateMinutes += d.lateMinutes; }
    if (d.earlyMinutes) { s.earlyCount += 1; s.earlyMinutes += d.earlyMinutes; }
    s.missingCount += d.missing;
    s.absentDays += d.absentDays;
    s.paidLeaveDays += d.paidLeaveDays;
    s.unpaidLeaveDays += d.unpaidLeaveDays;
    s.tripDays += d.tripDays;
  }
  s.actualDays = s.shouldDays - s.absentDays - s.paidLeaveDays - s.unpaidLeaveDays;
  return s;
}
