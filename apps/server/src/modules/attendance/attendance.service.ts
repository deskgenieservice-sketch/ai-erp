// ============================================================
// 考勤服务(设计见 docs/ARCHITECTURE.md §25):按公司 + 期间算每人每天的判定、月汇总,网页打卡、考勤机打卡导入、结账 / 反结账
// 每日判定规则在纯函数 attendance.calc.ts;这里只负责取数(考勤组归属、节假日、打卡、请假出差、入离职、加班)和落库。
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AuthUser } from '../../common/auth';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { bizDayStart, bizToday } from '../../core/biz-date';
import { AuditService } from '../../core/core.module';
import { companyOfDept } from '../../core/org';
import {
  Cover, coverOf, dayKind, DayResult, daysOfPeriod, instantOf, judgeDay, leavePaid, localOf, MonthSummary, ShiftRule, summarize,
} from './attendance.calc';

type Db = Prisma.TransactionClient;
export type GroupRow = Prisma.AttendanceGroupGetPayload<object>;
export type OtType = 'weekday' | 'restday' | 'holiday';

const MAX_IMPORT_ROWS = 50000;
/** 默认班次(没有考勤组的人申请加班时,按周一至周五判定工作日) */
const DEFAULT_WORK_DAYS = [1, 2, 3, 4, 5];

const D = (v: number) => new Prisma.Decimal(v);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utcDate = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const nextDay = (ymd: string) => iso(new Date(utcDate(ymd).getTime() + 864e5));

// ---------------- 取数小工具(单据校验、加班判定也用) ----------------

/** 组织树:id → 上级 id */
export async function loadOrgParents(db: Db): Promise<Map<string, string | null>> {
  return new Map((await db.org.findMany({ select: { id: true, parentId: true } })).map((o) => [o.id, o.parentId]));
}

/** 部门及其各级上级(由近到远) */
function ancestry(parents: Map<string, string | null>, deptId: string | null): string[] {
  const out: string[] = [];
  let id = deptId;
  for (let i = 0; id && i < 30; i++) {
    out.push(id);
    id = parents.get(id) ?? null;
  }
  return out;
}

/**
 * 考勤组归属:点名人员优先;其次按部门(含下级部门:沿本人部门向上找,最近的、列了该部门的考勤组);没有组的人不计考勤
 */
export function assignGroups(groups: GroupRow[], users: { id: string; deptId: string | null }[], parents: Map<string, string | null>): Map<string, GroupRow> {
  const out = new Map<string, GroupRow>();
  const named = new Map<string, GroupRow>();
  for (const g of groups) for (const uid of g.userIds) if (!named.has(uid)) named.set(uid, g);
  for (const u of users) {
    const n = named.get(u.id);
    if (n) { out.set(u.id, n); continue; }
    for (const dept of ancestry(parents, u.deptId)) {
      const g = groups.find((x) => x.deptIds.includes(dept));
      if (g) { out.set(u.id, g); break; }
    }
  }
  return out;
}

/** 某人所在的考勤组(任一公司的启用考勤组);没有返回 null */
export async function groupOfUser(db: Db, userId: string): Promise<GroupRow | null> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { id: true, deptId: true } });
  if (!u) return null;
  const groups = await db.attendanceGroup.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } });
  return assignGroups(groups, [u], await loadOrgParents(db)).get(userId) ?? null;
}

/** 节假日表(本公司 + 全公司通用 orgId = '';同一天本公司的覆盖通用的) */
export async function holidayMap(db: Db, orgId: string | null, fromYmd: string, toYmd: string): Promise<Map<string, 'holiday' | 'workday'>> {
  const rows = await db.attendanceHoliday.findMany({
    where: { date: { gte: utcDate(fromYmd), lte: utcDate(toYmd) }, orgId: { in: orgId ? ['', orgId] : [''] } },
    orderBy: { orgId: 'asc' }, // 空串排在前,公司自己的后写覆盖
  });
  return new Map(rows.map((h) => [iso(h.date), h.kind as 'holiday' | 'workday']));
}

/** 公司的某个期间是否已结账 */
export async function periodClosedOf(db: Db, orgId: string | null, period: string): Promise<boolean> {
  if (!orgId) return false;
  return !!(await db.attendancePeriod.findUnique({ where: { orgId_period: { orgId, period } } }));
}

/** 申请人所属的考勤公司:有考勤组按考勤组所属公司(结账就是按它记的),否则按单据部门所属公司 */
async function attendanceOrgOf(db: Db, ownerId: string, deptId: string): Promise<string | null> {
  return (await groupOfUser(db, ownerId))?.orgId ?? (await companyOfDept(db, deptId));
}

/** 单据(补卡 / 加班)所在期间已结账则拒绝 */
export async function assertPeriodOpen(db: Db, ownerId: string, deptId: string, ymd: string) {
  const period = ymd.slice(0, 7);
  if (await periodClosedOf(db, await attendanceOrgOf(db, ownerId, deptId), period)) throw new BizException('attendance.periodClosed', 400, { period });
}

/** 加班日类型:休息日 / 节假日 / 工作日(按申请人的考勤组工作日与节假日表) */
export async function overtimeTypeOf(db: Db, ownerId: string, deptId: string, ymd: string): Promise<OtType> {
  const g = await groupOfUser(db, ownerId);
  const kind = dayKind(ymd, g?.workDays ?? DEFAULT_WORK_DAYS, await holidayMap(db, await attendanceOrgOf(db, ownerId, deptId), ymd, ymd));
  return kind === 'holiday' ? 'holiday' : kind === 'rest' ? 'restday' : 'weekday';
}

/** 两点间距离(米),Haversine */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ---------------- 月度结果 ----------------

export interface MonthRow extends MonthSummary {
  userId: string;
  groupId: string;
  otWeekday: number;
  otRestday: number;
  otHoliday: number;
  days: DayResult[];
}

/** 打卡分钟(同一分钟内、相邻 1 分钟内的重复刷卡只算一次) */
function dedupeMinutes(mins: number[]): number[] {
  const out: number[] = [];
  for (const m of [...mins].sort((a, b) => a - b)) if (!out.length || m - out[out.length - 1] > 1) out.push(m);
  return out;
}

// ---------------- 导入解析 ----------------

/** 极简 CSV 解析(引号、转义引号、BOM;分隔符取首行里最多的 , ; Tab) */
function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', '\t', ';'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

type Cell = string | number | Date | null;
const cellOf = (v: ExcelJS.CellValue): Cell => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && 'result' in v) return cellOf(v.result as ExcelJS.CellValue);
  if (typeof v === 'object' && 'richText' in v) return v.richText.map((r) => r.text).join('').trim();
  return String(v).trim();
};

const pad = (n: number) => String(n).padStart(2, '0');
/** 单元格拆成日期 / 时间两部分(都是「墙上时间」,不做时区换算);Excel 的日期单元格取 UTC 分量 */
function parts(v: Cell): { ymd?: string; hms?: string } {
  if (v === null || v === '') return {};
  if (v instanceof Date) {
    const hms = `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}`;
    return v.getUTCFullYear() < 1950 ? { hms } : { ymd: iso(v), hms };
  }
  if (typeof v === 'number') {
    // 纯小数 = Excel 时间(一天的几分之几)
    if (v >= 0 && v < 1) { const s = Math.round(v * 86400); return { hms: `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` }; }
    return {};
  }
  const s = v.trim();
  const out: { ymd?: string; hms?: string } = {};
  const t = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (t) out.hms = `${pad(Number(t[1]))}:${t[2]}:${t[3] ?? '00'}`;
  const ymd = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  const dmy = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (ymd) out.ymd = `${ymd[1]}-${pad(Number(ymd[2]))}-${pad(Number(ymd[3]))}`;
  else if (dmy) out.ymd = `${dmy[3]}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}`; // 日在前(尼日利亚 / 英式写法)
  return out;
}

/** 列名标准化:小写、去空格 / 点 / 下划线 / 斜杠 */
const norm = (s: Cell) => String(s ?? '').toLowerCase().replace(/[\s._/\\()-]+/g, '');

interface ImportColumns { id: number; dt: number | null; date: number | null; time: number | null }

/** 在前 5 行里找表头:工号列(AC-No / No. / 工号 / 员工编号 / EmpNo)和时间列(Time / 时间 / DateTime,或日期 + 时间两列) */
function detectColumns(rows: Cell[][]): { cols: ImportColumns; headerRow: number } | null {
  for (let r = 0; r < Math.min(rows.length, 5); r++) {
    const h = rows[r].map(norm);
    const find = (pred: (x: string) => boolean, skip: number[] = []) => h.findIndex((x, i) => !skip.includes(i) && x && pred(x));
    const id = [(x: string) => x.includes('acno'), (x: string) => x.includes('empno'), (x: string) => x.includes('employeeno'), (x: string) => x.includes('工号'), (x: string) => x.includes('员工编号'), (x: string) => x === 'no']
      .map((p) => find(p)).find((i) => i >= 0) ?? -1;
    if (id < 0) continue;
    const dt = find((x) => x.includes('datetime') || x.includes('日期时间') || x.includes('打卡时间'), [id]);
    if (dt >= 0) return { cols: { id, dt, date: null, time: null }, headerRow: r };
    const date = find((x) => x.includes('date') || x.includes('日期'), [id]);
    const time = find((x) => x.includes('time') || x.includes('时间'), [id, date]);
    if (date >= 0 && time >= 0) return { cols: { id, dt: null, date, time }, headerRow: r };
    if (time >= 0) return { cols: { id, dt: time, date: null, time: null }, headerRow: r };
  }
  return null;
}

@Injectable()
export class AttendanceService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private get db() {
    return this.prisma as unknown as Db;
  }

  // ---------------- 月度计算 ----------------

  /**
   * 按公司 + 期间算每人每天:onlyUserId 只算一个人。今天及以后的日子不判(状态 na,类型照日历),已审批的未来请假照常占位。
   */
  async compute(orgId: string, period: string, onlyUserId?: string): Promise<MonthRow[]> {
    const db = this.db;
    const groups = await db.attendanceGroup.findMany({ where: { orgId, isActive: true }, orderBy: { code: 'asc' } });
    if (!groups.length) return [];
    const users = await db.user.findMany({ where: { isActive: true, ...(onlyUserId ? { id: onlyUserId } : {}) }, select: { id: true, deptId: true } });
    // 点名人员即使不在 users 里(已停用)也不计
    const assigned = assignGroups(groups, users, await loadOrgParents(db));
    const ids = [...assigned.keys()];
    if (!ids.length) return [];

    const dates = daysOfPeriod(period);
    const start = bizDayStart(dates[0]);
    const end = bizDayStart(nextDay(dates[dates.length - 1]));
    const holidays = await holidayMap(db, orgId, dates[0], dates[dates.length - 1]);
    const today = bizToday();

    const punchRows = await db.attendancePunch.findMany({ where: { userId: { in: ids }, punchAt: { gte: start, lt: end } }, select: { userId: true, punchAt: true } });
    const punchBy = new Map<string, Map<string, number[]>>();
    for (const p of punchRows) {
      const l = localOf(p.punchAt);
      const byDate = punchBy.get(p.userId) ?? new Map<string, number[]>();
      byDate.set(l.date, [...(byDate.get(l.date) ?? []), l.min]);
      punchBy.set(p.userId, byDate);
    }

    const profiles = new Map((await db.employeeProfile.findMany({ where: { userId: { in: ids } }, select: { userId: true, joinDate: true, leaveDate: true } })).map((p) => [p.userId, p]));

    // 已审批的请假(带薪 / 不带薪)与出差(境内 + 因公出国)覆盖
    const ranges = new Map<string, { start: Date; end: Date; cover: Cover }[]>();
    const addRange = (uid: string, s: Date, e: Date, cover: Cover) => ranges.set(uid, [...(ranges.get(uid) ?? []), { start: s, end: e, cover }]);
    const overlap = { status: 'approved', startDate: { lt: end }, endDate: { gt: start } };
    for (const l of await db.leaveRequest.findMany({ where: { ownerId: { in: ids }, ...overlap }, orderBy: { createdAt: 'asc' }, select: { ownerId: true, leaveType: true, startDate: true, endDate: true } })) {
      addRange(l.ownerId, l.startDate, l.endDate, leavePaid(l.leaveType) ? 'paid' : 'unpaid');
    }
    for (const t of await db.businessTrip.findMany({ where: { ownerId: { in: ids }, ...overlap }, orderBy: { createdAt: 'asc' }, select: { ownerId: true, startDate: true, endDate: true } })) addRange(t.ownerId, t.startDate, t.endDate, 'trip');
    for (const t of await db.overseasTrip.findMany({ where: { ownerId: { in: ids }, ...overlap }, orderBy: { createdAt: 'asc' }, select: { ownerId: true, startDate: true, endDate: true } })) addRange(t.ownerId, t.startDate, t.endDate, 'trip');

    // 已审批且付加班费的加班,按日期类型汇总小时
    const ot = new Map<string, Record<OtType, number>>();
    for (const o of await db.overtimeRequest.findMany({
      where: { ownerId: { in: ids }, status: 'approved', compensation: 'pay', otDate: { gte: utcDate(dates[0]), lte: utcDate(dates[dates.length - 1]) } },
      select: { ownerId: true, otType: true, hours: true },
    })) {
      const cur = ot.get(o.ownerId) ?? { weekday: 0, restday: 0, holiday: 0 };
      if (o.otType in cur) cur[o.otType as OtType] += Number(o.hours);
      ot.set(o.ownerId, cur);
    }

    return ids.map((userId) => {
      const g = assigned.get(userId)!;
      const rule: ShiftRule = { workStart: g.workStart, workEnd: g.workEnd, lateGrace: g.lateGrace, earlyGrace: g.earlyGrace, absentAfter: g.absentAfter, workDays: g.workDays };
      const prof = profiles.get(userId);
      const join = prof?.joinDate ? iso(prof.joinDate) : null;
      const left = prof?.leaveDate ? iso(prof.leaveDate) : null;
      const days = dates.map((ymd): DayResult => {
        const kind = dayKind(ymd, g.workDays, holidays);
        const employed = (!join || ymd >= join) && (!left || ymd <= left);
        const future = ymd >= today;
        const r = judgeDay({
          date: ymd, kind, employed, rule, punches: future ? [] : dedupeMinutes(punchBy.get(userId)?.get(ymd) ?? []),
          cover: coverOf(ymd, ranges.get(userId) ?? []),
        });
        // 今天及以后:打卡还没发生,不判旷工 / 缺卡(请假出差照常占位)
        if (future && employed && kind === 'work' && (r.status === 'absent' || r.status === 'halfAbsent' || r.status === 'missing')) {
          return { ...r, absentDays: 0, missing: 0, status: 'na' };
        }
        return r;
      });
      const o = ot.get(userId) ?? { weekday: 0, restday: 0, holiday: 0 };
      return { userId, groupId: g.id, ...summarize(days), otWeekday: o.weekday, otRestday: o.restday, otHoliday: o.holiday, days };
    });
  }

  /** 报表行补上人员 / 部门 / 考勤组名称 */
  private async decorate<T extends { userId: string; groupId: string | null }>(rows: T[]) {
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, username: true, nameZh: true, nameEn: true, deptId: true } })).map((u) => [u.id, u]));
    const emp = new Map((await this.prisma.employeeProfile.findMany({ where: { userId: { in: rows.map((r) => r.userId) } }, select: { userId: true, empNo: true } })).map((p) => [p.userId, p.empNo]));
    const groups = new Map((await this.prisma.attendanceGroup.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.groupId).filter((x): x is string => !!x))] } }, select: { id: true, nameZh: true, nameEn: true } })).map((g) => [g.id, g]));
    return rows
      .map((r) => {
        const u = users.get(r.userId);
        const g = r.groupId ? groups.get(r.groupId) : undefined;
        return { ...r, username: u?.username ?? '', nameZh: u?.nameZh ?? '', nameEn: u?.nameEn ?? '', deptId: u?.deptId ?? null, empNo: emp.get(r.userId) ?? null, groupNameZh: g?.nameZh ?? '', groupNameEn: g?.nameEn ?? '' };
      })
      .sort((a, b) => (a.empNo ?? a.username).localeCompare(b.empNo ?? b.username));
  }

  private num(v: Prisma.Decimal | number) {
    return Number(v);
  }

  /** 月度汇总:已结账 → 快照,否则实时算 */
  async monthly(orgId: string, period: string) {
    const closed = await this.prisma.attendancePeriod.findUnique({ where: { orgId_period: { orgId, period } } });
    if (closed) {
      const snap = await this.prisma.attendanceMonth.findMany({ where: { orgId, period } });
      const rows = snap.map(({ detail: _d, createdAt: _c, id: _i, orgId: _o, period: _p, ...r }) => ({
        ...r, shouldDays: this.num(r.shouldDays), actualDays: this.num(r.actualDays), absentDays: this.num(r.absentDays), paidLeaveDays: this.num(r.paidLeaveDays),
        unpaidLeaveDays: this.num(r.unpaidLeaveDays), tripDays: this.num(r.tripDays), otWeekday: this.num(r.otWeekday), otRestday: this.num(r.otRestday), otHoliday: this.num(r.otHoliday),
      }));
      return { period, closed: true, closedAt: closed.closedAt.toISOString(), rows: await this.decorate(rows) };
    }
    const rows = (await this.compute(orgId, period)).map(({ days: _d, ...r }) => r);
    return { period, closed: false, closedAt: null, rows: await this.decorate(rows) };
  }

  /** 某人每日明细:已结账 → 快照,否则实时算 */
  async daily(orgId: string, period: string, userId: string) {
    const snap = await this.prisma.attendanceMonth.findUnique({ where: { period_userId: { period, userId } } });
    if (snap && snap.orgId === orgId) return { period, closed: true, userId, groupId: snap.groupId, days: snap.detail as unknown as DayResult[] };
    const row = (await this.compute(orgId, period, userId))[0];
    return { period, closed: false, userId, groupId: row?.groupId ?? null, days: row?.days ?? [] };
  }

  // ---------------- 结账 / 反结账 ----------------

  async close(operator: AuthUser, orgId: string, period: string) {
    // 期间最后一天已过才能结(今天及以后的日子没判定)
    const last = daysOfPeriod(period).slice(-1)[0];
    if (last >= bizToday()) throw new BizException('attendance.periodNotEnded', 400, { period });
    const rows = await this.compute(orgId, period);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.attendancePeriod.create({ data: { orgId, period, closedById: operator.id } });
        for (let i = 0; i < rows.length; i += 200) {
          await tx.attendanceMonth.createMany({
            data: rows.slice(i, i + 200).map((r) => ({
              orgId, period, userId: r.userId, groupId: r.groupId,
              shouldDays: D(r.shouldDays), actualDays: D(r.actualDays), absentDays: D(r.absentDays), paidLeaveDays: D(r.paidLeaveDays), unpaidLeaveDays: D(r.unpaidLeaveDays), tripDays: D(r.tripDays),
              lateCount: r.lateCount, lateMinutes: r.lateMinutes, earlyCount: r.earlyCount, earlyMinutes: r.earlyMinutes, missingCount: r.missingCount,
              otWeekday: D(r.otWeekday), otRestday: D(r.otRestday), otHoliday: D(r.otHoliday), detail: r.days as unknown as Prisma.InputJsonValue,
            })),
          });
        }
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BizException('attendance.alreadyClosed', 400, { period });
      throw e;
    }
    await this.audit.log(operator.id, 'attendance.close', `attendance:${orgId}:${period}`, { people: rows.length });
    return { period, people: rows.length };
  }

  async reopen(operator: AuthUser, orgId: string, period: string) {
    if (!(await this.prisma.attendancePeriod.findUnique({ where: { orgId_period: { orgId, period } } }))) throw new BizException('attendance.notClosed', 400, { period });
    // 该公司该期间已有审批通过的工资表:工资用了这份考勤,不能反结账
    // (工资表所属公司按制单部门;另外工资行里有本月考勤快照人员的,也算用了这份考勤)
    const staff = (await this.prisma.attendanceMonth.findMany({ where: { orgId, period }, select: { userId: true } })).map((m) => m.userId);
    for (const p of await this.prisma.payroll.findMany({ where: { period, status: 'approved' }, select: { docNo: true, deptId: true, lines: { where: { userId: { in: staff } }, select: { id: true }, take: 1 } } })) {
      if (p.lines.length || (await companyOfDept(this.db, p.deptId)) === orgId) throw new BizException('attendance.payrollApproved', 400, { period, docNo: p.docNo });
    }
    await this.prisma.$transaction([
      this.prisma.attendanceMonth.deleteMany({ where: { orgId, period } }),
      this.prisma.attendancePeriod.delete({ where: { orgId_period: { orgId, period } } }),
    ]);
    await this.audit.log(operator.id, 'attendance.reopen', `attendance:${orgId}:${period}`);
    return { period };
  }

  // ---------------- 打卡 ----------------

  /** 网页 / 手机打卡 */
  async punch(user: AuthUser, lat: number | null | undefined, lng: number | null | undefined) {
    const g = await groupOfUser(this.db, user.id);
    if (!g) throw new BizException('attendance.noGroup');
    if (!g.allowWeb) throw new BizException('attendance.webNotAllowed');
    const hasCoords = lat !== null && lat !== undefined && lng !== null && lng !== undefined;
    if (g.requireLocation) {
      if (!hasCoords) throw new BizException('attendance.needLocation');
      if (g.lat !== null && g.lng !== null) {
        const dist = distanceM(lat, lng, Number(g.lat), Number(g.lng));
        if (dist > g.radiusM) throw new BizException('attendance.outOfRange', 400, { distance: Math.round(dist), radius: g.radiusM });
      }
    }
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    // 1 分钟内重复打卡不另记
    const recent = await this.prisma.attendancePunch.findFirst({ where: { userId: user.id, punchAt: { gte: new Date(now.getTime() - 60_000) } }, orderBy: { punchAt: 'desc' } });
    if (recent) return { id: recent.id, punchAt: recent.punchAt.toISOString(), source: recent.source, duplicate: true };
    const row = await this.prisma.attendancePunch.create({
      data: { userId: user.id, punchAt: now, source: hasCoords ? 'mobile' : 'web', lat: hasCoords ? lat : null, lng: hasCoords ? lng : null, createdById: user.id },
    });
    return { id: row.id, punchAt: row.punchAt.toISOString(), source: row.source, duplicate: false };
  }

  /** 我的考勤:所属考勤组、今天的打卡、本月每日结果 */
  async my(user: AuthUser, period: string) {
    const g = await groupOfUser(this.db, user.id);
    const today = bizToday();
    const todayPunches = await this.prisma.attendancePunch.findMany({
      where: { userId: user.id, punchAt: { gte: bizDayStart(today), lt: bizDayStart(nextDay(today)) } }, orderBy: { punchAt: 'asc' }, select: { id: true, punchAt: true, source: true },
    });
    const punches = todayPunches.map((p) => ({ id: p.id, punchAt: p.punchAt.toISOString(), source: p.source }));
    if (!g) return { period, today, group: null, punches, summary: null, days: [] as DayResult[] };
    const row = (await this.compute(g.orgId, period, user.id))[0];
    const { days, userId: _u, groupId: _g, ...summary } = row ?? { days: [] as DayResult[], userId: '', groupId: '' };
    return {
      period, today, punches,
      group: {
        id: g.id, code: g.code, nameZh: g.nameZh, nameEn: g.nameEn, workStart: g.workStart, workEnd: g.workEnd, workDays: g.workDays, allowWeb: g.allowWeb,
        requireLocation: g.requireLocation, lat: g.lat === null ? null : Number(g.lat), lng: g.lng === null ? null : Number(g.lng), radiusM: g.radiusM,
      },
      summary: row ? summary : null, days,
    };
  }

  // ---------------- 考勤机导入 ----------------

  /**
   * 导入打卡(CSV / xlsx):自动识别工号列与时间列;工号先按员工档案 empNo,再按登录账号匹配;时间按业务时区解释。
   * 返回导入条数、重复条数(库里或文件里已有的同一时刻)、对不上的工号。
   */
  async importPunches(operator: AuthUser, file: { originalname: string; buffer: Buffer }) {
    const name = file.originalname.toLowerCase();
    let rows: Cell[][];
    if (name.endsWith('.xlsx')) {
      const wb = new ExcelJS.Workbook();
      try {
        await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
      } catch {
        throw new BizException('attendance.importFormat');
      }
      const ws = wb.worksheets[0];
      if (!ws) throw new BizException('attendance.importEmpty');
      rows = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const vals = row.values as ExcelJS.CellValue[];
        rows.push(Array.from({ length: Math.max(vals.length - 1, 0) }, (_, i) => cellOf(vals[i + 1])));
      });
    } else if (name.endsWith('.csv') || name.endsWith('.txt')) {
      rows = parseCsv(file.buffer.toString('utf8')).map((r) => r.map((c) => c.trim()));
    } else throw new BizException('attendance.importFormat');

    const found = detectColumns(rows);
    if (!found) throw new BizException('attendance.importColumns');
    const data = rows.slice(found.headerRow + 1).filter((r) => r.some((c) => c !== null && String(c).trim() !== ''));
    if (!data.length) throw new BizException('attendance.importEmpty');
    if (data.length > MAX_IMPORT_ROWS) throw new BizException('attendance.importTooMany', 400, { max: MAX_IMPORT_ROWS });

    // 工号 → 人员:员工档案 empNo 优先,其次登录账号(都不区分大小写)
    const byEmp = new Map((await this.prisma.employeeProfile.findMany({ select: { userId: true, empNo: true } })).map((p) => [p.empNo.toLowerCase(), p.userId]));
    const byUsername = new Map((await this.prisma.user.findMany({ select: { id: true, username: true } })).map((u) => [u.username.toLowerCase(), u.id]));

    const { cols } = found;
    const unknown = new Set<string>();
    let invalid = 0;
    const parsed: { userId: string; at: Date }[] = [];
    for (const r of data) {
      const rawId = r[cols.id];
      const key = (typeof rawId === 'number' ? String(rawId) : String(rawId ?? '')).trim();
      if (!key) { invalid++; continue; }
      const p = cols.dt !== null ? parts(r[cols.dt]) : { ymd: parts(r[cols.date!]).ymd, hms: parts(r[cols.time!]).hms ?? parts(r[cols.date!]).hms };
      // 「时间」列也可能带日期(日期 + 时间两列时,日期列缺了就用它)
      const ymd = p.ymd ?? (cols.time !== null ? parts(r[cols.time]).ymd : undefined);
      if (!ymd || !p.hms) { invalid++; continue; }
      const userId = byEmp.get(key.toLowerCase()) ?? byUsername.get(key.toLowerCase());
      if (!userId) { unknown.add(key); continue; }
      const [hh, mm, ss] = p.hms.split(':').map(Number);
      parsed.push({ userId, at: new Date(instantOf(ymd, `${pad(hh)}:${pad(mm)}`).getTime() + (ss || 0) * 1000) });
    }

    // 已有的同一时刻(库里 + 文件内重复)算重复
    const seen = new Set<string>();
    if (parsed.length) {
      const times = parsed.map((x) => x.at.getTime());
      const existing = await this.prisma.attendancePunch.findMany({
        where: { userId: { in: [...new Set(parsed.map((x) => x.userId))] }, punchAt: { gte: new Date(Math.min(...times)), lte: new Date(Math.max(...times)) } }, select: { userId: true, punchAt: true },
      });
      for (const e of existing) seen.add(`${e.userId}|${e.punchAt.getTime()}`);
    }
    const batch = `imp-${Date.now().toString(36)}`;
    const fresh: Prisma.AttendancePunchCreateManyInput[] = [];
    let duplicates = 0;
    for (const x of parsed) {
      const k = `${x.userId}|${x.at.getTime()}`;
      if (seen.has(k)) { duplicates++; continue; }
      seen.add(k);
      fresh.push({ userId: x.userId, punchAt: x.at, source: 'device', importBatch: batch, createdById: operator.id });
    }
    let imported = 0;
    for (let i = 0; i < fresh.length; i += 1000) imported += (await this.prisma.attendancePunch.createMany({ data: fresh.slice(i, i + 1000), skipDuplicates: true })).count;
    duplicates += fresh.length - imported;
    await this.audit.log(operator.id, 'attendance.punches.import', `attendance_import:${batch}`, { file: file.originalname, imported, duplicates, unknown: unknown.size, invalid });
    return { imported, duplicates, unknown: [...unknown], invalid, batch };
  }
}
