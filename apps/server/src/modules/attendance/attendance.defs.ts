// ============================================================
// 考勤单据(核心通用,设计见 docs/ARCHITECTURE.md §25)
//   补卡申请 BK:补卡日期(不晚于今天)+ 时间 + 上班 / 下班 + 事由;审批通过写一条 source = correction 的打卡(已有同一时刻就跳过)
//   加班申请 JB:加班日期 + 起止时间 + 小时数(0.5 的倍数、不超过实际时长)+ 付加班费 / 调休 + 事由;
//               日期类型(工作日 / 休息日 / 节假日)由服务端按申请人考勤组与节假日表判定,只读
//   两种单都只有部门负责人审批;所在期间已结账的不能提交 / 审批
// ponytail: 调休加班不记余额(只留单据);补卡不限次数
// ============================================================
import { z } from 'zod';
import { BizException } from '../../common/http';
import { bizToday } from '../../core/biz-date';
import { DocDef, SectionMeta } from '../docengine/doc-def';
import { instantOf, localOf } from './attendance.calc';
import { assertPeriodOpen, overtimeTypeOf } from './attendance.service';

const reqStr = (max: number) => z.string().trim().min(1).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** 日期时间(带时区的 ISO 时间,或 YYYY-MM-DD[ HH:mm]),只给日期时补默认时刻 */
const isoDateTime = (defaultTime: string) => z.string().max(40)
  .transform((v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T${defaultTime}:00` : v.replace(' ', 'T')))
  .refine((v) => /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v)), 'invalid datetime');
const iso = (d: Date) => d.toISOString().slice(0, 10);

const GROUP = { code: 'attendance', nameZh: '考勤', nameEn: 'Attendance', color: '#fa8c16' };
const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '事由', titleEn: 'Reason' },
];

const DIRECTIONS = [
  { value: 'in', labelZh: '上班', labelEn: 'Clock in' },
  { value: 'out', labelZh: '下班', labelEn: 'Clock out' },
];
const OT_TYPES = [
  { value: 'weekday', labelZh: '工作日加班', labelEn: 'Weekday' },
  { value: 'restday', labelZh: '休息日加班', labelEn: 'Rest day' },
  { value: 'holiday', labelZh: '节假日加班', labelEn: 'Public holiday' },
];
const COMPENSATIONS = [
  { value: 'pay', labelZh: '付加班费', labelEn: 'Overtime pay' },
  { value: 'timeoff', labelZh: '调休', labelEn: 'Time off in lieu' },
];

// ---------------- 补卡申请 ----------------

export const attendanceCorrection: DocDef = {
  code: 'attendance_correction', nameZh: '补卡申请', nameEn: 'Punch Correction', prefix: 'BK', perm: 'attendance:bk',
  model: 'attendanceCorrection', sections: SECTIONS,
  fields: [
    { key: 'punchDate', labelZh: '补卡日期', labelEn: 'Date', type: 'date', required: true, section: 'basic', list: true },
    { key: 'punchTime', labelZh: '补卡时间(HH:mm)', labelEn: 'Time (HH:mm)', type: 'text', required: true, section: 'basic', list: true },
    { key: 'direction', labelZh: '上班 / 下班', labelEn: 'Clock in / out', type: 'select', options: DIRECTIONS, required: true, section: 'basic', list: true },
    { key: 'reason', labelZh: '补卡事由', labelEn: 'Reason', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    punchDate: isoDate, punchTime: z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm'), direction: z.enum(['in', 'out']), reason: reqStr(500),
  }),
  title: (d) => `补卡 ${d.punchDate instanceof Date ? iso(d.punchDate) : String(d.punchDate ?? '').slice(0, 10)} ${d.punchTime ?? ''}`.trim(),
  // 提交与审批时都校验:日期不晚于今天、所在期间未结账
  validate: async (db, d) => {
    const ymd = iso(d.punchDate as Date);
    if (ymd > bizToday()) throw new BizException('attendance.futureDate');
    await assertPeriodOpen(db, String(d.ownerId), String(d.deptId), ymd);
  },
  // 审批通过:写一条补卡打卡;同一时刻已有打卡就跳过
  onApproved: async (db, d) => {
    const punchAt = instantOf(iso(d.punchDate as Date), String(d.punchTime));
    const userId = String(d.ownerId);
    if (await db.attendancePunch.findUnique({ where: { userId_punchAt: { userId, punchAt } } })) return;
    await db.attendancePunch.create({ data: { userId, punchAt, source: 'correction', correctionId: d.id, createdById: String(d.createdById) } });
  },
  app: { category: 'attendance', icon: 'FieldTimeOutlined', color: '#fa8c16', sort: 2 },
  launchGroup: GROUP,
};

// ---------------- 加班申请 ----------------

export const overtimeRequest: DocDef = {
  code: 'overtime_request', nameZh: '加班申请', nameEn: 'Overtime Request', prefix: 'JB', perm: 'attendance:jb',
  model: 'overtimeRequest', sections: SECTIONS,
  fields: [
    { key: 'otDate', labelZh: '加班日期', labelEn: 'Date', type: 'date', required: true, section: 'basic', list: true },
    { key: 'startAt', labelZh: '开始时间', labelEn: 'From', type: 'datetime', defaultTime: '18:00', required: true, section: 'basic', list: true },
    { key: 'endAt', labelZh: '结束时间', labelEn: 'To', type: 'datetime', defaultTime: '21:00', required: true, section: 'basic' },
    { key: 'hours', labelZh: '加班小时(0.5 的倍数)', labelEn: 'Hours (step 0.5)', type: 'number', precision: 1, required: true, section: 'basic', list: true },
    { key: 'otType', labelZh: '日期类型(系统判定)', labelEn: 'Day type (auto)', type: 'select', options: OT_TYPES, readonly: true, section: 'basic', list: true },
    { key: 'compensation', labelZh: '补偿方式', labelEn: 'Compensation', type: 'select', options: COMPENSATIONS, required: true, section: 'basic', list: true },
    { key: 'reason', labelZh: '加班事由', labelEn: 'Reason', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    otDate: isoDate, startAt: isoDateTime('18:00'), endAt: isoDateTime('21:00'),
    hours: z.coerce.number().min(0.5).max(24).refine((v) => Number.isInteger(v * 2), 'step 0.5'),
    compensation: z.enum(['pay', 'timeoff']), reason: reqStr(500),
  }),
  // 日期类型按申请人的考勤组工作日 + 节假日表判定(前端传来的忽略)
  computeHeader: async (db, h) => ({
    otType: h.otDate instanceof Date && h.ownerId && h.deptId ? await overtimeTypeOf(db, String(h.ownerId), String(h.deptId), iso(h.otDate)) : 'weekday',
  }),
  title: (d) => `加班 ${d.otDate instanceof Date ? iso(d.otDate) : String(d.otDate ?? '').slice(0, 10)} ${Number(d.hours ?? 0)} 小时`.trim(),
  validate: async (db, d) => {
    const start = d.startAt as Date;
    const end = d.endAt as Date;
    if (end <= start) throw new BizException('attendance.otTimeOrder');
    const ymd = iso(d.otDate as Date);
    if (localOf(start).date !== ymd) throw new BizException('attendance.otDate');
    const max = (end.getTime() - start.getTime()) / 3600_000;
    if (Number(d.hours) > max + 1e-9) throw new BizException('attendance.otHours', 400, { max: Math.floor(max * 10) / 10 });
    await assertPeriodOpen(db, String(d.ownerId), String(d.deptId), ymd);
  },
  conditionFields: [{ key: 'hours', nameZh: '加班小时', nameEn: 'Hours' }, { key: 'otType', nameZh: '日期类型', nameEn: 'Day type' }],
  app: { category: 'attendance', icon: 'ClockCircleOutlined', color: '#fa8c16', sort: 3 },
  launchGroup: GROUP,
};

export const ATTENDANCE_DEFS: DocDef[] = [attendanceCorrection, overtimeRequest];
