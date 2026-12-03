// 考勤(核心通用)的基础资料:考勤组、节假日(ARCHITECTURE §25)
import { z } from 'zod';
import { BizException } from '../../common/http';
import { currentCompanyId } from '../../core/request-context';
import { codeField, dateField, opt, optId, registerEntity, str } from '../masterdata/entities';
import { hm } from './attendance.calc';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = z.string().trim().regex(HHMM, 'HH:mm');
const optCoord = (max: number) => z.coerce.number().min(-max).max(max).nullish().transform((v) => v ?? null);
const idList = z.array(z.string().trim().min(1).max(40)).max(500);

// 周几选项:值用数字(库里是 Int[]),通用页面按值原样比较,这里按数字声明
const WEEKDAYS = [
  [1, '周一', 'Mon'], [2, '周二', 'Tue'], [3, '周三', 'Wed'], [4, '周四', 'Thu'], [5, '周五', 'Fri'], [6, '周六', 'Sat'], [7, '周日', 'Sun'],
].map(([value, labelZh, labelEn]) => ({ value: value as unknown as string, labelZh: labelZh as string, labelEn: labelEn as string }));

const HOLIDAY_KINDS = [
  { value: 'holiday', labelZh: '放假', labelEn: 'Public holiday' },
  { value: 'workday', labelZh: '调休上班', labelEn: 'Working day' },
];

registerEntity({
  // 考勤组:一个班次 + 适用部门(含下级)/ 人员(点名优先)+ 打卡方式;一人只能在一个启用的组里被点名
  key: 'attendance-group', model: 'attendanceGroup', idField: 'id', nameZh: '考勤组', nameEn: 'Attendance Groups', managePerm: 'attendance:master:manage', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  searchFields: ['code', 'nameZh', 'nameEn'], orderBy: { code: 'asc' },
  validate: async (data, ctx) => {
    // 局部修改时合并库里原值,再做跨字段校验
    const cur = ctx?.id && ctx.db ? await ctx.db.attendanceGroup.findUnique({ where: { id: ctx.id } }) : null;
    const m = { ...(cur ?? {}), ...data } as Record<string, unknown>;
    if (!data.orgId && (!cur || 'orgId' in data)) {
      const company = cur?.orgId ?? currentCompanyId();
      if (!company) throw new BizException('attendance.companyRequired');
      data.orgId = company;
    }
    if (data.nameZh && !data.nameEn && (!cur || 'nameEn' in data)) data.nameEn = data.nameZh;
    if ('workStart' in data || 'workEnd' in data) {
      if (hm(String(m.workStart ?? '09:00')) >= hm(String(m.workEnd ?? '18:00'))) throw new BizException('attendance.timeOrder');
    }
    if (Array.isArray(data.workDays)) data.workDays = [...new Set(data.workDays as number[])].sort((a, b) => a - b);
    if (m.requireLocation && (m.lat === null || m.lat === undefined || m.lng === null || m.lng === undefined)) throw new BizException('attendance.locationRequired');
    // 点名人员不能同时在两个启用的考勤组里
    const named = (m.userIds as string[] | undefined) ?? [];
    if (ctx?.db && named.length && (cur?.isActive ?? true)) {
      const clash = await ctx.db.attendanceGroup.findFirst({ where: { isActive: true, ...(ctx.id ? { id: { not: ctx.id } } : {}), userIds: { hasSome: named } } });
      if (clash) {
        const uid = named.find((x) => clash.userIds.includes(x))!;
        const u = await ctx.db.user.findUnique({ where: { id: uid }, select: { nameZh: true } });
        throw new BizException('attendance.userConflict', 400, { user: u?.nameZh ?? uid, group: clash.nameZh });
      }
    }
  },
  fields: [
    { key: 'code', type: 'text', labelZh: '考勤组编码', labelEn: 'Code', required: true, list: true, width: 110, immutable: true },
    { key: 'nameZh', type: 'text', labelZh: '名称', labelEn: 'Name', required: true, list: true, translateTo: 'nameEn' },
    { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)' },
    { key: 'orgId', type: 'ref', ref: 'company', labelZh: '所属公司(空 = 当前公司)', labelEn: 'Company (blank = current)', list: true, width: 160 },
    { key: 'workStart', type: 'text', labelZh: '上班时间(HH:mm)', labelEn: 'Start (HH:mm)', list: true, width: 110 },
    { key: 'workEnd', type: 'text', labelZh: '下班时间(HH:mm)', labelEn: 'End (HH:mm)', list: true, width: 110 },
    { key: 'breakMinutes', type: 'number', labelZh: '午休(分钟)', labelEn: 'Break (min)', width: 100 },
    { key: 'lateGrace', type: 'number', labelZh: '迟到宽限(分钟)', labelEn: 'Late grace (min)', width: 110 },
    { key: 'earlyGrace', type: 'number', labelZh: '早退宽限(分钟)', labelEn: 'Early-leave grace (min)', width: 110 },
    { key: 'absentAfter', type: 'number', labelZh: '迟到 / 早退超过多少分钟算旷工半天(0 = 不折算)', labelEn: 'Late / early beyond (min) counts as half-day absence (0 = off)', width: 140 },
    { key: 'workDays', type: 'multiselect', labelZh: '工作日', labelEn: 'Work days', list: true, width: 180, options: WEEKDAYS },
    { key: 'deptIds', type: 'multiselect', ref: 'dept', labelZh: '适用部门(含下级部门)', labelEn: 'Departments (incl. sub-departments)', width: 200 },
    { key: 'userIds', type: 'multiselect', ref: 'user', labelZh: '适用人员(点名,优先于部门)', labelEn: 'Named staff (override departments)', width: 200 },
    { key: 'allowWeb', type: 'boolean', labelZh: '允许网页 / 手机打卡', labelEn: 'Allow web / mobile punch', width: 120 },
    { key: 'requireLocation', type: 'boolean', labelZh: '要求定位打卡', labelEn: 'Require location', width: 110 },
    { key: 'lat', type: 'number', labelZh: '打卡点纬度', labelEn: 'Latitude', width: 110 },
    { key: 'lng', type: 'number', labelZh: '打卡点经度', labelEn: 'Longitude', width: 110 },
    { key: 'radiusM', type: 'number', labelZh: '打卡半径(米)', labelEn: 'Radius (m)', width: 110 },
    { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
  ],
  schema: z.object({
    code: codeField, nameZh: str(40).min(1), nameEn: opt(80), orgId: optId,
    workStart: hhmm.optional(), workEnd: hhmm.optional(),
    breakMinutes: z.coerce.number().int().min(0).max(480).optional(), lateGrace: z.coerce.number().int().min(0).max(240).optional(),
    earlyGrace: z.coerce.number().int().min(0).max(240).optional(), absentAfter: z.coerce.number().int().min(0).max(720).optional(),
    workDays: z.array(z.coerce.number().int().min(1).max(7)).min(1).max(7).optional(),
    deptIds: idList.optional(), userIds: idList.optional(),
    allowWeb: z.boolean().optional(), requireLocation: z.boolean().optional(),
    lat: optCoord(90), lng: optCoord(180), radiusM: z.coerce.number().int().min(10).max(100000).optional(), remark: opt(500),
  }),
});

registerEntity({
  // 节假日 / 调休上班日:尼日利亚的伊斯兰节日每年临时公布,手工维护;所属公司空 = 所有公司;没有启停,不要了直接删除
  key: 'attendance-holiday', model: 'attendanceHoliday', idField: 'id', nameZh: '节假日与调休', nameEn: 'Holidays & Working Days', managePerm: 'attendance:master:manage', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false }, alwaysActive: true,
  searchFields: ['nameZh', 'nameEn'], orderBy: { date: 'desc' }, matchKey: ['orgId', 'date'],
  validate: (data, ctx) => {
    if (data.nameZh && !data.nameEn && (!ctx?.id || 'nameEn' in data)) data.nameEn = data.nameZh;
  },
  fields: [
    { key: 'date', type: 'date', labelZh: '日期', labelEn: 'Date', required: true, list: true, width: 120 },
    { key: 'kind', type: 'select', labelZh: '类型', labelEn: 'Type', required: true, list: true, width: 110, options: HOLIDAY_KINDS },
    { key: 'nameZh', type: 'text', labelZh: '名称', labelEn: 'Name', required: true, list: true, translateTo: 'nameEn' },
    { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)' },
    { key: 'orgId', type: 'ref', ref: 'company', labelZh: '所属公司(空 = 所有公司)', labelEn: 'Company (blank = all)', list: true, width: 160 },
  ],
  schema: z.object({
    date: dateField, kind: z.enum(['holiday', 'workday']), nameZh: str(60).min(1), nameEn: opt(120),
    // 空串 = 所有公司;表单清空(null)也归一为空串
    orgId: z.string().trim().max(40).nullish().transform((v) => v ?? ''),
  }),
});
