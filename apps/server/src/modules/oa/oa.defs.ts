// ============================================================
// 行政 / 人事 / 法务申请单(通用单据引擎配置)
//   综合办公室:用印申请、办公用品申领、固定资产申请
//   人力资源部:请假、出差申请、因公出国(境)、用工审批
//   出差申请 / 因公出国(境)审批通过后可下推差旅费报销(报销单必须关联其中之一,见 finance.defs travel_claim)
//   商法合规部:合同审批单(非业务主链合同)、授权委托
// 这些单据只走审批、不过账;审批条件字段(请假天数、印章类型等)可在流程配置里使用。
// ============================================================
import { halfDays } from '../../core/half-days';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { att, ATT, BTRIP_BACK_STAGE, contractAttachments, ISSUE_STAGE, LEAVE_BACK_STAGE, POA_ISSUE_STAGE, SIGN_STAGE, TRIP_BACK_STAGE, TRIP_READY_STAGE } from '../docengine/stage-kits';
import { DocDef, SectionMeta } from '../docengine/doc-def';
import { D } from '../docengine/review-kit';
import { lockRow } from '../../core/row-lock';
import { Prisma } from '@prisma/client';
import { bizDayEnd, bizDayStart, bizToday } from '../../core/biz-date';
import { travelAccountOf, VEHICLES } from '../finance/finance.defs';
import { checkSupplement, normalizeSupplement, rootTripId, TripKind } from '../finance/trip-matter';



/** 出差 / 出国审批通过后下推差旅费报销:带出事由、项目和一行行程(日期按业务时区) */
const toTravelClaim = (kind: TripKind) => ({
  target: 'travel_claim', labelZh: '报销差旅费', labelEn: 'Claim Travel Expenses',
  // 补充申请下推时也关联到原申请(一件事一张报销);费用摊销先带一行(项目取出差申请上的,科目用默认差旅费,金额随报销合计)
  map: async (src: Record<string, unknown>, db: Parameters<NonNullable<DocDef['validate']>>[0]) => ({
    header: {
      tripType: kind,
      ...(kind === 'domestic' ? { businessTripId: await rootTripId(db, kind, String(src.id)) } : { overseasTripId: await rootTripId(db, kind, String(src.id)) }),
      tripReason: String(src.purpose ?? '').slice(0, 200),
      projectId: src.projectId ?? null,
      allocations: [{ projectId: src.projectId ?? null, accountCode: await travelAccountOf(db), amount: 0, remark: null }],
    },
    lines: [{
      travelerId: src.ownerId,
      departDate: bizToday(src.startDate as Date), arriveDate: bizToday(src.endDate as Date),
      fromPlace: kind === 'domestic' ? src.fromPlace : '',
      toPlace: kind === 'domestic' ? src.toPlace : String(src.countries ?? '').slice(0, 60),
      vehicle: kind === 'domestic' ? (src.vehicle ?? null) : 'plane',
      allowanceDays: Number(src.tripDays ?? 0),
    }],
  }),
});

const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const reqStr = (max: number) => z.string().trim().min(1).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/**
 * 日期或日期时间(带时区的 ISO 时间,或 YYYY-MM-DD[ HH:mm])。只给日期时补上默认时刻(开始 09:00、结束 18:00),
 * 不带时区的按服务器时区(= 业务时区 BIZ_TZ 的默认值)解释
 */
const isoDateTime = (defaultTime: string) => z.string().max(40)
  .transform((v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T${defaultTime}:00` : v.replace(' ', 'T')))
  .refine((v) => /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v)), 'invalid datetime');
const optDate = isoDate.nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const optInt = (max: number) => z.coerce.number().int().min(0).max(max).nullish().transform((v) => (v === null || v === undefined ? null : v));
const opts = (pairs: [string, string, string][]) => pairs.map(([value, labelZh, labelEn]) => ({ value, labelZh, labelEn }));
const enumOf = (o: { value: string }[]) => z.enum(o.map((x) => x.value) as [string, ...string[]]);
/** 可空的选项值 / 百分比(合同要素等随条件显示的字段,隐藏时前端提交 null) */
const optEnum = (o: { value: string }[]) => enumOf(o).nullish().transform((v) => v ?? null);
const optPct = z.coerce.number().min(0).max(100).nullish().transform((v) => (v === null || v === undefined ? null : v));
const DAY = 864e5;
const daysBetween = (a: unknown, b: unknown) => Math.round((new Date(String(b)).getTime() - new Date(String(a)).getTime()) / DAY) + 1;

/**
 * 补充申请字段(出差申请、因公出国(境)审批共用):勾选「补充申请」后必须选原申请(本人已批复的原申请)。
 * 原申请 + 已批补充申请 = 同一件事,预算合计、一事一报(见 finance/trip-matter.ts)
 */
const supplementFields = (docType: string): DocDef['fields'] => [
  { key: 'isSupplement', labelZh: '补充申请', labelEn: 'Supplementary', type: 'boolean', section: 'basic' },
  {
    key: 'parentTripId', labelZh: '原申请', labelEn: 'Original Request', type: 'ref', ref: `doc:${docType}`, section: 'basic',
    refFilter: { ownerId: '@ownerId', isSupplement: 'false' }, showWhen: { field: 'isSupplement', equals: true }, requiredWhenShown: true,
  },
];
const supplementSchema = { isSupplement: z.boolean().nullish().transform((v) => !!v), parentTripId: optId };

const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '申请内容', titleEn: 'Request Details' },
];
const OFFICE = { code: 'office', nameZh: '综合办公室', nameEn: 'General Office', color: '#722ed1' };
const HR = { code: 'hr', nameZh: '人力资源部', nameEn: 'Human Resources', color: '#f5222d' };
const LEGAL = { code: 'legal', nameZh: '商法合规部', nameEn: 'Legal & Compliance', color: '#52c41a' };
const app = (icon: string, color: string, sort: number) => ({ category: 'office', icon, color, sort });

/** 结束日期不能早于开始日期 */
function assertRange(start: unknown, end: unknown) {
  if (start && end && new Date(String(end)) < new Date(String(start))) throw new BizException('oa.dateRange');
}

// ---------------- 用印申请 ----------------

const SEAL_TYPES = opts([
  ['company', '公章', 'Company Seal'], ['contract', '合同专用章', 'Contract Seal'], ['finance', '财务专用章', 'Finance Seal'],
  ['legal', '法人章', 'Legal Representative Seal'], ['project', '项目章', 'Project Seal'],
]);

export const sealRequest: DocDef = {
  code: 'seal_request', nameZh: '用印申请', nameEn: 'Seal Usage Request', prefix: 'YY', perm: 'oa:seal',
  model: 'sealRequest', sections: SECTIONS,
  fields: [
    { key: 'sealType', labelZh: '印章类型', labelEn: 'Seal Type', type: 'select', options: SEAL_TYPES, required: true, section: 'basic', list: true },
    { key: 'docName', labelZh: '用印文件', labelEn: 'Document', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'copies', labelZh: '份数', labelEn: 'Copies', type: 'number', precision: 0, required: true, section: 'biz' },
    { key: 'useDate', labelZh: '用印日期', labelEn: 'Use Date', type: 'date', section: 'biz', list: true },
    { key: 'takeOut', labelZh: '印章外带', labelEn: 'Take Seal Out', type: 'boolean', section: 'biz' },
    { key: 'returnDate', labelZh: '预计归还', labelEn: 'Return Date', type: 'date', section: 'biz' },
    { key: 'purpose', labelZh: '用印事由', labelEn: 'Purpose', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    sealType: enumOf(SEAL_TYPES), docName: reqStr(200), copies: z.coerce.number().int().min(1).max(1000),
    useDate: optDate, takeOut: z.coerce.boolean().default(false), returnDate: optDate, purpose: reqStr(1000),
  }),
  title: (d) => `用印 ${SEAL_TYPES.find((t) => t.value === d.sealType)?.labelZh ?? ''} ${d.docName}`,
  validate: async (_db, d) => {
    if (d.takeOut && !d.returnDate) throw new BizException('oa.sealReturn');
    assertRange(d.useDate, d.returnDate);
  },
  conditionFields: [{ key: 'sealType', nameZh: '印章类型', nameEn: 'Seal type' }, { key: 'takeOut', nameZh: '印章外带', nameEn: 'Take out' }],
  attachmentTypes: [{ key: 'seal_doc', labelZh: '用印文件', labelEn: 'Document to Seal' }],
  app: app('SafetyCertificateOutlined', '#722ed1', 1),
  launchGroup: OFFICE,
};

// ---------------- 办公用品申领 ----------------

export const suppliesRequest: DocDef = {
  code: 'supplies_request', nameZh: '办公用品申领', nameEn: 'Office Supplies Request', prefix: 'BG', perm: 'oa:supplies',
  model: 'suppliesRequest', lineModel: 'suppliesRequestLine', sections: SECTIONS,
  fields: [{ key: 'purpose', labelZh: '用途', labelEn: 'Purpose', type: 'text', required: true, section: 'basic', span: 12, list: true }],
  lineColumns: [
    { key: 'name', labelZh: '物品名称', labelEn: 'Item', type: 'text', required: true, width: 200 },
    { key: 'spec', labelZh: '规格型号', labelEn: 'Spec', type: 'text', width: 140 },
    { key: 'unit', labelZh: '单位', labelEn: 'Unit', type: 'text', required: true, width: 80 },
    { key: 'qty', labelZh: '数量', labelEn: 'Qty', type: 'number', required: true, width: 90, precision: 0 },
    { key: 'price', labelZh: '预估单价', labelEn: 'Est. Price', type: 'number', width: 110, precision: 2 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 120 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({ purpose: reqStr(200) }),
  lineSchema: z.object({
    name: reqStr(100), spec: optStr(100), unit: reqStr(20), qty: z.coerce.number().positive().max(1e6),
    price: z.coerce.number().min(0).max(1e8).default(0), remark: optStr(200),
  }),
  title: (d) => `办公用品 ${d.purpose}`,
  stages: [ISSUE_STAGE],
  app: app('ShopOutlined', '#13c2c2', 2),
  launchGroup: OFFICE,
};

// ---------------- 固定资产申请 ----------------

const ASSET_ACTIONS = opts([['purchase', '申购', 'Purchase'], ['transfer', '调拨', 'Transfer'], ['return', '归还', 'Return'], ['dispose', '报废', 'Disposal']]);

export const assetRequest: DocDef = {
  code: 'asset_request', nameZh: '固定资产管理', nameEn: 'Fixed Asset Request', prefix: 'ZC', perm: 'oa:asset',
  model: 'assetRequest', sections: SECTIONS,
  fields: [
    { key: 'actionType', labelZh: '申请类型', labelEn: 'Action', type: 'select', options: ASSET_ACTIONS, required: true, section: 'basic', list: true },
    { key: 'assetName', labelZh: '资产名称', labelEn: 'Asset', type: 'text', required: true, section: 'basic', list: true },
    { key: 'assetCode', labelZh: '资产编号', labelEn: 'Asset No.', type: 'text', section: 'basic', list: true },
    { key: 'spec', labelZh: '规格型号', labelEn: 'Spec', type: 'text', section: 'biz' },
    { key: 'qty', labelZh: '数量', labelEn: 'Qty', type: 'number', precision: 0, required: true, section: 'biz' },
    { key: 'estimate', labelZh: '预估金额 / 残值', labelEn: 'Estimate / Residual', type: 'money', section: 'biz' },
    { key: 'toDeptId', labelZh: '调入部门', labelEn: 'To Department', type: 'ref', ref: 'dept', section: 'biz' },
    { key: 'reason', labelZh: '申请理由', labelEn: 'Reason', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    actionType: enumOf(ASSET_ACTIONS), assetName: reqStr(100), assetCode: optStr(60), spec: optStr(100),
    qty: z.coerce.number().int().min(1).max(10000), toDeptId: optId, reason: reqStr(1000),
    estimate: z.coerce.number().min(0).max(1e10).nullish().transform((v) => (v === null || v === undefined ? null : v)),
  }),
  title: (d) => `${ASSET_ACTIONS.find((t) => t.value === d.actionType)?.labelZh ?? ''} ${d.assetName}`,
  validate: async (_db, d) => {
    if (d.actionType !== 'purchase' && !d.assetCode) throw new BizException('oa.assetCode');
    if (d.actionType === 'transfer' && !d.toDeptId) throw new BizException('oa.assetToDept');
  },
  conditionFields: [{ key: 'actionType', nameZh: '申请类型', nameEn: 'Action' }, { key: 'estimate', nameZh: '预估金额', nameEn: 'Estimate' }],
  stages: [ISSUE_STAGE], attachmentTypes: [ATT.quotation],
  app: app('DatabaseOutlined', '#fa8c16', 3),
  launchGroup: OFFICE,
};

// ---------------- 请假 ----------------

const LEAVE_TYPES = opts([
  ['annual', '年假', 'Annual'], ['personal', '事假', 'Personal'], ['sick', '病假', 'Sick'], ['marriage', '婚假', 'Marriage'],
  ['maternity', '产假 / 陪产假', 'Maternity / Paternity'], ['bereavement', '丧假', 'Bereavement'], ['compensatory', '调休', 'Time off in lieu'], ['home', '探亲假', 'Home Leave'],
]);

export const leaveRequest: DocDef = {
  code: 'leave_request', nameZh: '请假审批', nameEn: 'Leave Request', prefix: 'QJ', perm: 'hr:leave',
  model: 'leaveRequest', sections: SECTIONS,
  fields: [
    { key: 'leaveType', labelZh: '假别', labelEn: 'Leave Type', type: 'select', options: LEAVE_TYPES, required: true, section: 'basic', list: true },
    // 起止精确到时间(半天假);只选日期时开始默认 09:00、结束默认 18:00
    { key: 'startDate', labelZh: '开始时间', labelEn: 'From', type: 'datetime', defaultTime: '09:00', required: true, section: 'basic', list: true },
    { key: 'endDate', labelZh: '结束时间', labelEn: 'To', type: 'datetime', defaultTime: '18:00', required: true, section: 'basic', list: true },
    { key: 'leaveDays', labelZh: '请假天数', labelEn: 'Days', type: 'number', precision: 1, required: true, section: 'basic', list: true, daysFrom: ['startDate', 'endDate'] },
    { key: 'handoverId', labelZh: '工作交接人', labelEn: 'Handover To', type: 'ref', ref: 'user', section: 'biz' },
    { key: 'reason', labelZh: '请假事由', labelEn: 'Reason', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    leaveType: enumOf(LEAVE_TYPES), startDate: isoDateTime('09:00'), endDate: isoDateTime('18:00'), handoverId: optId, reason: reqStr(1000),
    // 支持半天
    leaveDays: z.coerce.number().min(0.5).max(365).refine((v) => Number.isInteger(v * 2), 'step 0.5'),
  }),
  title: (d) => `请假 ${LEAVE_TYPES.find((t) => t.value === d.leaveType)?.labelZh ?? ''} ${Number(d.leaveDays)} 天`,
  // 审批通过且指定了交接人:请假期间申请人的新待办自动交给交接人(审批代理)
  onApproved: async (db, d) => {
    if (!d.handoverId || d.handoverId === d.ownerId) return;
    // 请假起止精确到时间:代理就从离开那一刻到回来那一刻
    const start = d.startDate as Date;
    const end = d.endDate as Date;
    await db.delegation.create({
      data: {
        fromUserId: String(d.ownerId), toUserId: String(d.handoverId), startAt: start, endAt: end,
        reason: `请假 ${d.docNo}`, sourceType: 'leave_request', sourceId: d.id, createdById: String(d.createdById),
      },
    });
  },
  validate: async (_db, d) => {
    if ((d.endDate as Date) <= (d.startDate as Date)) throw new BizException('oa.dateRange');
    // 按半天计:天数不能超过起止时间覆盖的半天数(碰到上午 / 下午各算 0.5)
    if (Number(d.leaveDays) > halfDays(d.startDate as Date, d.endDate as Date)) throw new BizException('oa.leaveDays');
    if (d.handoverId && d.handoverId === d.ownerId) throw new BizException('oa.handoverSelf');
  },
  conditionFields: [{ key: 'leaveDays', nameZh: '请假天数', nameEn: 'Leave days' }, { key: 'leaveType', nameZh: '假别', nameEn: 'Leave type' }],
  stages: [LEAVE_BACK_STAGE],
  app: app('ScheduleOutlined', '#f5222d', 4),
  launchGroup: HR,
};

// ---------------- 出差申请(境内 / 当地出差)----------------

export const businessTrip: DocDef = {
  code: 'business_trip', nameZh: '出差申请', nameEn: 'Business Trip Request', prefix: 'CC', perm: 'hr:btrip',
  model: 'businessTrip', sections: SECTIONS, amountFromHeader: true,
  fields: [
    ...supplementFields('business_trip'),
    { key: 'fromPlace', labelZh: '出发地', labelEn: 'From', type: 'text', required: true, section: 'basic', list: true },
    { key: 'toPlace', labelZh: '目的地', labelEn: 'Destination', type: 'text', required: true, section: 'basic', list: true },
    // 与请假、出国同一套时间逻辑:起止精确到时间,天数按半天计(core/half-days.ts)
    { key: 'startDate', labelZh: '出发时间', labelEn: 'Departure', type: 'datetime', defaultTime: '09:00', required: true, section: 'basic', list: true },
    { key: 'endDate', labelZh: '返回时间', labelEn: 'Return', type: 'datetime', defaultTime: '18:00', required: true, section: 'basic' },
    { key: 'tripDays', labelZh: '出差天数', labelEn: 'Days', type: 'number', precision: 1, readonly: true, section: 'basic', list: true },
    { key: 'vehicle', labelZh: '交通工具', labelEn: 'Transport', type: 'select', options: VEHICLES, section: 'basic' },
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'biz' },
    { key: 'companions', labelZh: '同行人员', labelEn: 'Companions', type: 'text', section: 'biz' },
    { key: 'handoverId', labelZh: '工作交接人', labelEn: 'Handover To', type: 'ref', ref: 'user', section: 'biz' },
    { key: 'purpose', labelZh: '出差事由', labelEn: 'Purpose', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    fromPlace: reqStr(60), toPlace: reqStr(60), startDate: isoDateTime('09:00'), endDate: isoDateTime('18:00'),
    vehicle: optStr(20), projectId: optId, companions: optStr(300), handoverId: optId, purpose: reqStr(1000), ...supplementSchema,
  }),
  computeHeader: async (db, h) => ({
    tripDays: h.startDate instanceof Date && h.endDate instanceof Date ? halfDays(h.startDate, h.endDate) : 0,
    ...(await normalizeSupplement(db, 'domestic', h)),
  }),
  title: (d) => `${d.isSupplement ? '补充 ' : ''}出差 ${d.fromPlace} → ${d.toPlace}`,
  validate: async (db, d) => {
    if ((d.endDate as Date) <= (d.startDate as Date)) throw new BizException('oa.dateRange');
    await checkSupplement(db, 'domestic', d);
    if (d.handoverId && d.handoverId === d.ownerId) throw new BizException('oa.handoverSelf');
  },
  // 审批通过且指定了交接人:出差期间申请人的新待办自动交给交接人(与请假相同)
  onApproved: async (db, d) => {
    if (!d.handoverId || d.handoverId === d.ownerId) return;
    await db.delegation.create({
      data: {
        fromUserId: String(d.ownerId), toUserId: String(d.handoverId), startAt: d.startDate as Date, endAt: d.endDate as Date,
        reason: `出差 ${d.docNo}`, sourceType: 'business_trip', sourceId: d.id, createdById: String(d.createdById),
      },
    });
  },
  conditionFields: [{ key: 'tripDays', nameZh: '出差天数', nameEn: 'Trip days' }, { key: 'baseAmount', nameZh: '预算(本位币)', nameEn: 'Budget (base)' }],
  stages: [BTRIP_BACK_STAGE],
  pushTo: [toTravelClaim('domestic')],
  app: app('CarOutlined', '#13c2c2', 5),
  launchGroup: HR,
};

// ---------------- 因公出国(境)----------------

export const overseasTrip: DocDef = {
  code: 'overseas_trip', nameZh: '因公出国(境)审批', nameEn: 'Overseas Business Trip', prefix: 'CG', perm: 'hr:trip',
  model: 'overseasTrip', sections: SECTIONS, amountFromHeader: true,
  fields: [
    ...supplementFields('overseas_trip'),
    { key: 'countries', labelZh: '出访国家 / 地区', labelEn: 'Countries', type: 'text', required: true, section: 'basic', span: 12, list: true },
    // 与请假同一套时间逻辑:起止精确到时间,天数按日历天、以中午 12:00 分半天(core/half-days.ts)
    { key: 'startDate', labelZh: '出发时间', labelEn: 'Departure', type: 'datetime', defaultTime: '09:00', required: true, section: 'basic', list: true },
    { key: 'endDate', labelZh: '返回时间', labelEn: 'Return', type: 'datetime', defaultTime: '18:00', required: true, section: 'basic' },
    { key: 'tripDays', labelZh: '在外天数', labelEn: 'Days', type: 'number', precision: 1, readonly: true, section: 'basic', list: true },
    { key: 'inviter', labelZh: '邀请单位', labelEn: 'Inviting Party', type: 'text', section: 'biz', span: 12 },
    { key: 'companions', labelZh: '随行人员', labelEn: 'Companions', type: 'text', section: 'biz', span: 12 },
    { key: 'purpose', labelZh: '出访任务', labelEn: 'Purpose', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    countries: reqStr(200), startDate: isoDateTime('09:00'), endDate: isoDateTime('18:00'), inviter: optStr(200), companions: optStr(300), purpose: reqStr(1000),
    ...supplementSchema,
  }),
  computeHeader: async (db, h) => ({
    tripDays: h.startDate instanceof Date && h.endDate instanceof Date ? halfDays(h.startDate, h.endDate) : 0,
    ...(await normalizeSupplement(db, 'overseas', h)),
  }),
  title: (d) => `${d.isSupplement ? '补充 ' : ''}出访 ${d.countries}`,
  validate: async (db, d) => {
    if ((d.endDate as Date) <= (d.startDate as Date)) throw new BizException('oa.dateRange');
    await checkSupplement(db, 'overseas', d);
  },
  conditionFields: [{ key: 'tripDays', nameZh: '在外天数', nameEn: 'Days abroad' }],
  stages: [TRIP_READY_STAGE, TRIP_BACK_STAGE], attachmentTypes: [ATT.invitation, ATT.travelDocs],
  pushTo: [toTravelClaim('overseas')],
  app: app('GlobalOutlined', '#eb2f96', 6),
  launchGroup: HR,
};

// ---------------- 用工审批 ----------------

const EMPLOYMENT = opts([['regular', '正式员工', 'Regular'], ['dispatch', '劳务派遣', 'Agency'], ['local', '当地雇员', 'Local Hire'], ['intern', '实习', 'Intern']]);
const NATIONALITY = opts([['cn', '中方', 'Chinese'], ['expat', '外籍(第三国)', 'Expatriate'], ['local', '当地', 'Local']]);

export const hiringRequest: DocDef = {
  code: 'hiring_request', nameZh: '用工审批', nameEn: 'Hiring Request', prefix: 'YG', perm: 'hr:hiring',
  model: 'hiringRequest', sections: SECTIONS,
  fields: [
    { key: 'position', labelZh: '岗位', labelEn: 'Position', type: 'text', required: true, section: 'basic', list: true },
    { key: 'headcount', labelZh: '人数', labelEn: 'Headcount', type: 'number', precision: 0, required: true, section: 'basic', list: true },
    { key: 'employmentType', labelZh: '用工形式', labelEn: 'Employment Type', type: 'select', options: EMPLOYMENT, required: true, section: 'basic', list: true },
    { key: 'nationality', labelZh: '人员属地', labelEn: 'Nationality', type: 'select', options: NATIONALITY, required: true, section: 'basic' },
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'biz' },
    { key: 'salaryRange', labelZh: '薪酬范围', labelEn: 'Salary Range', type: 'text', section: 'biz' },
    { key: 'startDate', labelZh: '期望到岗', labelEn: 'Start Date', type: 'date', section: 'biz' },
    { key: 'reason', labelZh: '用工理由 / 岗位职责', labelEn: 'Reason / Duties', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    position: reqStr(100), headcount: z.coerce.number().int().min(1).max(10000), employmentType: enumOf(EMPLOYMENT), nationality: enumOf(NATIONALITY),
    projectId: optId, salaryRange: optStr(100), startDate: optDate, reason: reqStr(1000),
  }),
  title: (d) => `用工 ${d.position} × ${d.headcount}`,
  conditionFields: [{ key: 'headcount', nameZh: '人数', nameEn: 'Headcount' }, { key: 'nationality', nameZh: '人员属地', nameEn: 'Nationality' }],
  // 用工审批通过后,人事按批准的岗位逐个办理入职
  pushTo: [{
    target: 'hr_onboard', labelZh: '办理入职', labelEn: 'Onboard',
    map: (src) => ({
      header: {
        nationality: src.nationality, employmentType: src.employmentType, targetDeptId: src.deptId, hiringRequestId: src.id,
        hireDate: src.startDate ? new Date(String(src.startDate)).toISOString().slice(0, 10) : undefined,
      },
      lines: [],
    }),
  }],
  app: app('TeamOutlined', '#fa541c', 7),
  launchGroup: HR,
};

// ---------------- 合同审批单(非业务主链合同:租赁、服务、咨询、框架协议等)----------------
// 版式参照常见 OA 合同审批单:合同基本信息 / 当事方 / 担保 / 文件 / 合规;审批后可配置 用印 → 签订 → 备案

// 合同要素(随合同类型的栏目组显示,见 ARCHITECTURE §20)
const CONTRACT_MODES = opts([['lump_sum', '总价合同', 'Lump sum'], ['unit_price', '单价合同', 'Unit price'], ['cost_plus', '成本加酬金', 'Cost plus']]);
const INCOTERMS = opts(['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'].map((x) => [x, x, x] as [string, string, string]));
const PAY_METHODS = opts([['tt', '电汇(T/T)', 'Telegraphic transfer'], ['lc', '信用证(L/C)', 'Letter of credit'], ['dp', '付款交单(D/P)', 'D/P'], ['da', '承兑交单(D/A)', 'D/A'], ['cheque', '支票', 'Cheque'], ['cash', '现金', 'Cash'], ['other', '其他', 'Other']]);
const RENT_CYCLES = opts([['monthly', '按月', 'Monthly'], ['quarterly', '按季', 'Quarterly'], ['semiannual', '按半年', 'Semi-annual'], ['annual', '按年', 'Annual'], ['one_off', '一次付清', 'One-off']]);
const MAINT_BY = opts([['lessor', '出租方', 'Lessor'], ['lessee', '承租方', 'Lessee'], ['shared', '双方分担', 'Shared']]);
const FEE_BASIS = opts([['fixed', '固定总价', 'Fixed fee'], ['time', '按工时 / 人天', 'Time-based'], ['milestone', '按里程碑', 'Milestones'], ['rate', '按费率 / 比例', 'Rate-based']]);
const WAGE_BASIS = opts([['monthly', '月薪', 'Monthly'], ['daily', '日薪', 'Daily'], ['hourly', '时薪', 'Hourly'], ['piece', '计件', 'Piece rate'], ['lump', '包干', 'Lump sum']]);
/** 日期 → YYYY-MM-DD;数值(Decimal / 字符串)→ number,空 → null(下推映射用) */
const ymd = (v: unknown) => (v ? new Date(String(v instanceof Date ? v.toISOString() : v)).toISOString().slice(0, 10) : null);
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** 收付款单表头:未收付余额;已停止且多收付时为应退回金额 */
const fundHeader = (d: Record<string, unknown> & { id: string }) => {
  const diff = D(d.currentAmount).sub(D(d.settledAmount));
  return { partnerId: d.counterpartyId, sourceType: 'contract_approval', sourceId: d.id, totalAmount: num((d.status === 'terminated' ? diff.abs() : Prisma.Decimal.max(diff, 0)).toFixed(2)) };
};

/** 补充 / 停止单上的原合同快照(只读展示) */
const origSnap = (d: Record<string, unknown>) => ({ origName: d.contractName, origHasAmount: !!d.hasAmount, origAmount: num(d.currentAmount), origSettled: num(d.settledAmount) });

/** 各栏目组提交时必填的合同要素(与字段 requiredWhenShown 对应) */
const TERMS_REQUIRED: Record<string, string[]> = {
  construction: ['contractMode', 'startDate', 'finishDate'],
  sales: ['paymentMethod', 'paymentTerms'],
  purchase: ['paymentMethod', 'paymentTerms'],
  lease: ['leaseObject', 'leaseStart', 'leaseEnd', 'rentCycle'],
  service: ['workScope', 'paymentTerms'],
  labor: ['workScope', 'headcount', 'wageBasis', 'paymentTerms'],
};
/** 栏目组 → 合同要素字段的显示条件 */
const ON = (...profiles: string[]) => ({ field: 'contractProfile', in: profiles });
const PROFILES_WITH_TERMS = ['construction', 'sales', 'purchase', 'lease', 'service', 'labor'];

const LANGS = opts([['zh', '中文', 'Chinese'], ['en', '英文', 'English'], ['bilingual', '中英双语', 'Bilingual'], ['other', '其他', 'Other']]);
const INCOME_EXPENSE = opts([['income', '收入', 'Income'], ['expense', '支出', 'Expense'], ['none', '无金额', 'No Amount']]);
const DISPUTE = opts([['litigation', '诉讼', 'Litigation'], ['arbitration', '仲裁', 'Arbitration']]);
const TEMPLATE_USAGE = opts([['standard', '标准范本', 'Standard Template'], ['modified', '修改范本', 'Modified Template'], ['non_standard', '非范本', 'Non-standard']]);
const GUARANTEE = opts([['deposit', '保证金', 'Cash Deposit'], ['bank_guarantee', '银行保函', 'Bank Guarantee'], ['parent_guarantee', '母公司担保', 'Parent Guarantee'], ['other', '其他', 'Other']]);
const PARTY_TYPES = opts([['our', '我方', 'Our Side'], ['counterparty', '相对方', 'Counterparty'], ['third', '第三方', 'Third Party']]);
const optMoney = z.coerce.number().min(0).max(1e13).nullish().transform((v) => (v === null || v === undefined ? null : v));

export const contractApproval: DocDef = {
  code: 'contract_approval', nameZh: '合同审批单', nameEn: 'Contract Approval', prefix: 'HT', perm: 'legal:contract',
  model: 'contractApproval', lineModel: 'contractApprovalLine', plainLines: true, linesOptional: true, amountFromHeader: true,
  amountOptionalWhen: { field: 'hasAmount', equals: false },
  // 合同台账保持干净:撤回 / 被驳回后发起人可直接删除(审批通过过的永不删除,只能停止合同)
  deletableStatuses: ['draft', 'withdrawn', 'rejected'],
  linesTitle: { titleZh: '当事方信息', titleEn: 'Parties' },
  sections: [
    // 第一栏先定性:合同类型(决定后面弹出哪些专属栏目)、是否涉及金额(决定审批后推不推财务)、是否套用范本
    { key: 'type', titleZh: '合同类型与范本', titleEn: 'Contract Type & Template' },
    // 币种 / 金额是引擎内置字段(区块 biz);不涉及金额时整块隐藏,保存时金额记 0
    { key: 'biz', titleZh: '合同金额', titleEn: 'Contract Amount', showWhen: { field: 'hasAmount', equals: true } },
    { key: 'basic', titleZh: '合同基本信息', titleEn: 'Contract Information' },
    // 合同要素:随合同类型的栏目组显示(施工 / 交货与付款 / 租赁 / 服务与用工);「仅通用栏目」的类型不显示本块
    { key: 'terms', titleZh: '合同要素', titleEn: 'Contract Terms', showWhen: { field: 'contractProfile', in: PROFILES_WITH_TERMS } },
    { key: 'guarantee', titleZh: '担保信息', titleEn: 'Guarantees' },
    { key: 'compliance', titleZh: '合规文件', titleEn: 'Compliance' },
    { key: 'sign', titleZh: '签订与备案', titleEn: 'Signing & Filing' },
  ],
  fields: [
    { key: 'contractTypeCode', labelZh: '合同类型', labelEn: 'Contract Type', type: 'ref', ref: 'contractType', required: true, section: 'type', span: 8, list: true },
    { key: 'hasAmount', labelZh: '是否涉及金额(支付义务)', labelEn: 'Involves payment', type: 'boolean', section: 'type', span: 5 },
    { key: 'incomeExpense', labelZh: '收支方向', labelEn: 'Income / Expense', type: 'select', options: INCOME_EXPENSE.filter((o) => o.value !== 'none'), section: 'type', span: 5, showWhen: { field: 'hasAmount', equals: true }, requiredWhenShown: true },
    { key: 'templateUsage', labelZh: '是否套用范本', labelEn: 'Template Usage', type: 'select', options: TEMPLATE_USAGE, required: true, section: 'type', span: 6 },
    { key: 'templateId', labelZh: '选用范本', labelEn: 'Template', type: 'ref', ref: 'contractTemplate', refFilter: { typeField: 'contractTypeCode' }, section: 'type', span: 12, showWhen: { field: 'templateUsage', notEquals: 'non_standard' } },
    { key: 'isSupplement', labelZh: '是否补充合同', labelEn: 'Supplementary', type: 'boolean', section: 'basic' },
    { key: 'originalId', labelZh: '原合同', labelEn: 'Original Contract', type: 'ref', ref: 'doc:contract_approval', section: 'basic', showWhen: { field: 'isSupplement', equals: true }, requiredWhenShown: true },
    { key: 'contractName', labelZh: '合同名称', labelEn: 'Contract Name', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'language', labelZh: '合同语言', labelEn: 'Language', type: 'select', options: LANGS, required: true, section: 'basic' },
    { key: 'ourCompanyId', labelZh: '我方签约主体', labelEn: 'Our Contracting Entity', type: 'ref', ref: 'company', required: true, section: 'basic' },
    { key: 'counterpartyId', labelZh: '合同相对方', labelEn: 'Counterparty', type: 'ref', ref: 'partner', required: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'basic' },
    { key: 'performancePlace', labelZh: '合同履行地', labelEn: 'Place of Performance', type: 'text', required: true, section: 'basic' },
    { key: 'signDate', labelZh: '拟签订日期', labelEn: 'Planned Signing Date', type: 'date', section: 'basic' },
    { key: 'termMonths', labelZh: '合同期限(月)', labelEn: 'Term (months)', type: 'number', precision: 0, section: 'basic' },
    { key: 'endDate', labelZh: '合同到期日', labelEn: 'Expiry Date', type: 'date', section: 'basic' },
    { key: 'disputeMethod', labelZh: '争议解决方式', labelEn: 'Dispute Resolution', type: 'select', options: DISPUTE, required: true, section: 'basic' },
    { key: 'disputePlace', labelZh: '争议解决地', labelEn: 'Venue / Seat', type: 'text', section: 'basic' },
    { key: 'manageDeptId', labelZh: '管理部门', labelEn: 'Managing Dept', type: 'ref', ref: 'dept', section: 'basic' },
    { key: 'summary', labelZh: '合同概述', labelEn: 'Summary', type: 'textarea', required: true, section: 'basic', span: 24 },
    { key: 'keyTerms', labelZh: '主要条款与风险点', labelEn: 'Key Terms & Risks', type: 'textarea', required: true, section: 'basic', span: 24 },
    { key: 'contractProfile', labelZh: '栏目组', labelEn: 'Field profile', type: 'text', hidden: true, section: 'type' },
    // 推送财务后由系统维护:现行合同额(原合同额 + 生效补充合同)、已收付(收付款单审批时回写)
    { key: 'currentAmount', labelZh: '现行合同额', labelEn: 'Current Contract Amount', type: 'money', readonly: true, section: 'biz' },
    { key: 'settledAmount', labelZh: '已收付', labelEn: 'Settled', type: 'money', readonly: true, section: 'biz' },
    // —— 施工 / 分包 ——
    { key: 'contractMode', labelZh: '承包方式', labelEn: 'Contract Mode', type: 'select', options: CONTRACT_MODES, section: 'terms', showWhen: ON('construction'), requiredWhenShown: true },
    { key: 'startDate', labelZh: '计划开工日期', labelEn: 'Planned Start', type: 'date', section: 'terms', showWhen: ON('construction'), requiredWhenShown: true },
    { key: 'finishDate', labelZh: '计划竣工日期', labelEn: 'Planned Completion', type: 'date', section: 'terms', showWhen: ON('construction'), requiredWhenShown: true },
    { key: 'durationDays', labelZh: '工期(日历天)', labelEn: 'Duration (days)', type: 'number', precision: 0, daysFrom: ['startDate', 'finishDate'], section: 'terms', showWhen: ON('construction') },
    { key: 'advancePct', labelZh: '预付款比例(%)', labelEn: 'Advance (%)', type: 'number', precision: 2, section: 'terms', showWhen: ON('construction') },
    { key: 'progressPayPct', labelZh: '进度款支付比例(%)', labelEn: 'Progress Payment (%)', type: 'number', precision: 2, section: 'terms', showWhen: ON('construction') },
    { key: 'retentionPct', labelZh: '质保金比例(%)', labelEn: 'Retention (%)', type: 'number', precision: 2, section: 'terms', showWhen: ON('construction') },
    { key: 'defectsMonths', labelZh: '缺陷责任期(月)', labelEn: 'Defects Period (months)', type: 'number', precision: 0, section: 'terms', showWhen: ON('construction') },
    { key: 'scopeOfWork', labelZh: '承包范围', labelEn: 'Scope of Work', type: 'textarea', section: 'terms', span: 24, showWhen: ON('construction') },
    { key: 'delayPenalty', labelZh: '误期违约金', labelEn: 'Delay Damages', type: 'text', section: 'terms', span: 12, showWhen: ON('construction') },
    // —— 交货与付款(销售 / 出口 / 采购)——
    { key: 'incoterm', labelZh: '交货条款', labelEn: 'Incoterm', type: 'select', options: INCOTERMS, section: 'terms', showWhen: ON('sales', 'purchase') },
    { key: 'deliveryPlace', labelZh: '交货地点', labelEn: 'Delivery Place', type: 'text', section: 'terms', showWhen: ON('sales', 'purchase') },
    { key: 'deliveryDate', labelZh: '交货期', labelEn: 'Delivery Date', type: 'date', section: 'terms', showWhen: ON('sales', 'purchase') },
    { key: 'paymentMethod', labelZh: '付款方式', labelEn: 'Payment Method', type: 'select', options: PAY_METHODS, section: 'terms', showWhen: ON('sales', 'purchase'), requiredWhenShown: true },
    { key: 'warrantyMonths', labelZh: '质保期(月)', labelEn: 'Warranty (months)', type: 'number', precision: 0, section: 'terms', showWhen: ON('sales', 'purchase') },
    { key: 'inspection', labelZh: '检验标准', labelEn: 'Inspection Standard', type: 'text', section: 'terms', span: 12, showWhen: ON('sales', 'purchase') },
    // —— 租赁 ——
    { key: 'leaseObject', labelZh: '租赁物(地址 / 设备)', labelEn: 'Leased Property / Equipment', type: 'text', section: 'terms', span: 12, showWhen: ON('lease'), requiredWhenShown: true },
    { key: 'leaseStart', labelZh: '租期起', labelEn: 'Lease Start', type: 'date', section: 'terms', showWhen: ON('lease'), requiredWhenShown: true },
    { key: 'leaseEnd', labelZh: '租期止', labelEn: 'Lease End', type: 'date', section: 'terms', showWhen: ON('lease'), requiredWhenShown: true },
    { key: 'rentCycle', labelZh: '租金支付周期', labelEn: 'Rent Cycle', type: 'select', options: RENT_CYCLES, section: 'terms', showWhen: ON('lease'), requiredWhenShown: true },
    { key: 'depositAmount', labelZh: '押金', labelEn: 'Deposit', type: 'money', section: 'terms', showWhen: ON('lease') },
    { key: 'maintenanceBy', labelZh: '维修责任', labelEn: 'Maintenance', type: 'select', options: MAINT_BY, section: 'terms', showWhen: ON('lease') },
    { key: 'rentEscalation', labelZh: '租金递增约定', labelEn: 'Rent Escalation', type: 'text', section: 'terms', span: 12, showWhen: ON('lease') },
    // —— 服务 / 劳务用工 ——
    { key: 'workScope', labelZh: '服务 / 工作内容', labelEn: 'Scope of Services / Work', type: 'textarea', section: 'terms', span: 24, showWhen: ON('service', 'labor'), requiredWhenShown: true },
    { key: 'periodStart', labelZh: '履行期起', labelEn: 'Period Start', type: 'date', section: 'terms', showWhen: ON('service', 'labor') },
    { key: 'periodEnd', labelZh: '履行期止', labelEn: 'Period End', type: 'date', section: 'terms', showWhen: ON('service', 'labor') },
    { key: 'feeBasis', labelZh: '计费方式', labelEn: 'Fee Basis', type: 'select', options: FEE_BASIS, section: 'terms', showWhen: ON('service') },
    { key: 'acceptance', labelZh: '验收标准', labelEn: 'Acceptance Criteria', type: 'text', section: 'terms', span: 12, showWhen: ON('service') },
    { key: 'positionName', labelZh: '岗位 / 工种', labelEn: 'Position / Trade', type: 'text', section: 'terms', showWhen: ON('labor') },
    { key: 'headcount', labelZh: '人数', labelEn: 'Headcount', type: 'number', precision: 0, section: 'terms', showWhen: ON('labor'), requiredWhenShown: true },
    { key: 'wageBasis', labelZh: '计酬方式', labelEn: 'Pay Basis', type: 'select', options: WAGE_BASIS, section: 'terms', showWhen: ON('labor'), requiredWhenShown: true },
    { key: 'probationMonths', labelZh: '试用期(月)', labelEn: 'Probation (months)', type: 'number', precision: 0, section: 'terms', showWhen: ON('labor') },
    // 付款条件:销售 / 采购 / 服务 / 用工都要写清
    { key: 'paymentTerms', labelZh: '付款条件', labelEn: 'Payment Terms', type: 'text', section: 'terms', span: 12, showWhen: ON('sales', 'purchase', 'service', 'labor'), requiredWhenShown: true },
    { key: 'hasDeposit', labelZh: '是否约定保证金 / 担保', labelEn: 'Deposit / Guarantee', type: 'boolean', section: 'guarantee' },
    { key: 'guaranteeType', labelZh: '担保形式', labelEn: 'Guarantee Form', type: 'select', options: GUARANTEE, section: 'guarantee', showWhen: { field: 'hasDeposit', equals: true }, requiredWhenShown: true },
    { key: 'guaranteeRatio', labelZh: '担保比例(%)', labelEn: 'Ratio (%)', type: 'number', precision: 2, section: 'guarantee', showWhen: { field: 'hasDeposit', equals: true } },
    { key: 'guaranteeAmount', labelZh: '担保金额', labelEn: 'Guarantee Amount', type: 'money', section: 'guarantee', showWhen: { field: 'hasDeposit', equals: true } },
    { key: 'guaranteeReturn', labelZh: '担保退还条件', labelEn: 'Return Conditions', type: 'text', section: 'guarantee', span: 12, showWhen: { field: 'hasDeposit', equals: true } },
    { key: 'dueDiligenceNA', labelZh: '合规尽调不适用', labelEn: 'Due Diligence N/A', type: 'boolean', section: 'compliance' },
    { key: 'dueDiligenceReason', labelZh: '不适用原因', labelEn: 'Reason', type: 'text', section: 'compliance', span: 12, showWhen: { field: 'dueDiligenceNA', equals: true }, requiredWhenShown: true },
    { key: 'signedDate', labelZh: '签订日期', labelEn: 'Signed Date', type: 'date', readonly: true, section: 'sign', list: true },
  ],
  lineColumns: [
    { key: 'partyType', labelZh: '单位类型', labelEn: 'Party Type', type: 'select', options: PARTY_TYPES, required: true, width: 110 },
    { key: 'partnerId', labelZh: '签约方(往来单位)', labelEn: 'Party (partner)', type: 'ref', ref: 'partner', width: 220 },
    { key: 'partyName', labelZh: '签约方名称(非往来单位)', labelEn: 'Party Name', type: 'text', width: 180 },
    { key: 'legalStatus', labelZh: '法律地位', labelEn: 'Legal Status', type: 'text', width: 140 },
    { key: 'creditNote', labelZh: '资信情况及履约能力', labelEn: 'Credit & Capability', type: 'text', width: 260 },
  ],
  headerSchema: z.object({
    isSupplement: z.coerce.boolean().default(false), originalId: optId,
    contractTypeCode: reqStr(40), hasAmount: z.coerce.boolean().default(true), templateId: optId,
    contractName: reqStr(200), language: enumOf(LANGS), incomeExpense: enumOf(INCOME_EXPENSE).nullish().transform((v) => v ?? 'none'),
    ourCompanyId: z.string().min(1).max(40), counterpartyId: z.string().min(1).max(40), projectId: optId,
    performancePlace: reqStr(200), signDate: optDate, termMonths: optInt(1200), endDate: optDate,
    disputeMethod: enumOf(DISPUTE), disputePlace: optStr(100), manageDeptId: optId, summary: reqStr(2000), keyTerms: reqStr(2000),
    hasDeposit: z.coerce.boolean().default(false), guaranteeType: optStr(30), guaranteeRatio: z.coerce.number().min(0).max(100).nullish().transform((v) => (v === null || v === undefined ? null : v)),
    guaranteeAmount: optMoney, guaranteeReturn: optStr(500),
    templateUsage: enumOf(TEMPLATE_USAGE),
    // 合同要素(随类型显示;隐藏的字段前端提交 null)
    contractMode: optEnum(CONTRACT_MODES), scopeOfWork: optStr(2000), startDate: optDate, finishDate: optDate, durationDays: optInt(100000),
    advancePct: optPct, progressPayPct: optPct, retentionPct: optPct, defectsMonths: optInt(600), delayPenalty: optStr(300),
    incoterm: optEnum(INCOTERMS), deliveryPlace: optStr(200), deliveryDate: optDate, paymentMethod: optEnum(PAY_METHODS), paymentTerms: optStr(500),
    inspection: optStr(300), warrantyMonths: optInt(600),
    leaseObject: optStr(300), leaseStart: optDate, leaseEnd: optDate, rentCycle: optEnum(RENT_CYCLES), rentEscalation: optStr(300), depositAmount: optMoney, maintenanceBy: optEnum(MAINT_BY),
    workScope: optStr(2000), periodStart: optDate, periodEnd: optDate, acceptance: optStr(300), feeBasis: optEnum(FEE_BASIS),
    headcount: optInt(100000), positionName: optStr(100), wageBasis: optEnum(WAGE_BASIS), probationMonths: optInt(24),
    dueDiligenceNA: z.coerce.boolean().default(false), dueDiligenceReason: optStr(500),
  }),
  lineSchema: z.object({
    partyType: enumOf(PARTY_TYPES), partnerId: optId, partyName: optStr(200), legalStatus: optStr(100), creditNote: optStr(1000),
  }),
  stages: [SIGN_STAGE],
  attachmentTypes: [
    ...contractAttachments(true),
    { key: 'due_diligence', labelZh: '合规尽调资料', labelEn: 'Due Diligence' },
    { key: 'compliance', labelZh: '合规条款 / 审查表', labelEn: 'Compliance Clauses / Checklist' },
  ],
  title: (d) => `合同审批 ${d.contractName ?? ''}`,
  defaults: () => ({ hasAmount: true, incomeExpense: 'expense', templateUsage: 'standard' }),
  // 审批通过:涉及金额的合同推送财务。无业务执行单的类型(租赁 / 服务 / 用工……)合同本身进财务(direct:收付款单直接关联本合同、
  // 进资金计划);施工 / 分包 / 销售 / 采购类经业务执行单进财务(business:由本合同生成主合同等,收付走原有计量 / 结算链)
  onApproved: async (db, d) => {
    if (!d.hasAmount) return;
    const type = await db.contractType.findUnique({ where: { code: String(d.contractTypeCode ?? '') }, select: { businessDocType: true } });
    await db.contractApproval.update({
      where: { id: d.id },
      data: {
        financeMode: type?.businessDocType ? 'business' : 'direct', businessDocType: type?.businessDocType ?? null,
        financePushedAt: new Date(), currentAmount: D(d.totalAmount),
      },
    });
  },
  // 已停止的合同仍可下推:只用于办理终止结算差额(补付 / 退回)
  pushStatuses: ['approved', 'terminated'],
  // 可生成的后续单据:
  //   生效中:补充合同、停止合同(已有审批中的补充 / 停止单时不给);业务类只能生成对应业务执行单(只一次);直进财务的按方向收款或付款
  //   已停止:直进财务的按终止结算差额 —— 还欠的按原方向收付,多收付的反方向退回
  pushTargets: async (d, db) => {
    const normal = d.incomeExpense === 'income' ? 'receipt' : 'payment';
    if (d.status === 'terminated') {
      if (!d.hasAmount || d.financeMode !== 'direct') return [];
      const diff = D(d.currentAmount).sub(D(d.settledAmount));
      return diff.gt(0.005) ? [normal] : diff.lt(-0.005) ? [normal === 'receipt' ? 'payment' : 'receipt'] : [];
    }
    if (d.status !== 'approved') return [];
    const where = { originalId: d.id, status: 'approving' };
    const busy = (await db.contractSupplement.count({ where })) + (await db.contractTermination.count({ where }));
    const out = busy ? [] : ['contract_supplement', 'contract_termination'];
    if (!d.hasAmount || !d.financeMode) return out;
    if (d.financeMode === 'business') {
      const target = String(d.businessDocType ?? '');
      const made = target ? await db.docLink.count({ where: { fromType: 'contract_approval', fromId: d.id, toType: target } }) : 1;
      return made ? out : [target, ...out];
    }
    return [normal, ...out];
  },
  pushTo: [
    {
      target: 'main_contract', labelZh: '生成主合同', labelEn: 'Create main contract',
      map: (d) => ({ header: { clientId: d.counterpartyId, projectId: d.projectId, startDate: ymd(d.startDate), endDate: ymd(d.finishDate ?? d.endDate), retentionRate: num(d.retentionPct), advanceRate: num(d.advancePct) }, lines: [] }),
    },
    {
      target: 'sub_contract', labelZh: '生成分包合同', labelEn: 'Create subcontract',
      map: (d) => ({ header: { subcontractorId: d.counterpartyId, projectId: d.projectId, endDate: ymd(d.finishDate ?? d.endDate), scope: d.scopeOfWork ? String(d.scopeOfWork).slice(0, 200) : null, retentionRate: num(d.retentionPct) }, lines: [] }),
    },
    {
      target: 'sales_contract', labelZh: '生成销售合同', labelEn: 'Create sales contract',
      map: (d) => ({ header: { customerId: d.counterpartyId, projectId: d.projectId, endDate: ymd(d.endDate), incoterm: d.incoterm ?? null, paymentTerm: d.paymentTerms ?? null, deliveryDate: ymd(d.deliveryDate) }, lines: [] }),
    },
    {
      target: 'purchase_order', labelZh: '生成采购订单', labelEn: 'Create purchase order',
      map: (d) => ({ header: { supplierId: d.counterpartyId, projectId: d.projectId, paymentTerm: d.paymentTerms ?? null, deliveryDate: ymd(d.deliveryDate) }, lines: [] }),
    },
    // 直进财务的合同:登记收款 / 付款,金额带出未收付余额(超额规则见付款单校验);已停止的带出终止结算差额
    { target: 'receipt', labelZh: '登记收款', labelEn: 'Record receipt', map: (d) => ({ header: fundHeader(d), lines: [] }) },
    { target: 'payment', labelZh: '登记付款', labelEn: 'Record payment', map: (d) => ({ header: fundHeader(d), lines: [] }) },
    // 补充合同 / 停止合同:带上原合同与币种,其余在单据上填
    // 原合同快照一并带上,新建页即按是否涉及金额显示对应栏目(保存时服务端重算)
    { target: 'contract_supplement', labelZh: '补充合同', labelEn: 'Supplementary contract', map: (d) => ({ header: { originalId: d.id, currency: d.currency, changeType: 'none', ...origSnap(d), origEndDate: ymd(d.endDate) }, lines: [] }) },
    { target: 'contract_termination', labelZh: '停止合同', labelEn: 'Stop contract', map: (d) => ({ header: { originalId: d.id, currency: d.currency, totalAmount: d.hasAmount ? num(d.settledAmount) : null, ...origSnap(d) }, lines: [] }) },
  ],
  // 旧列 contractType 同步写类型编码(历史报表 / 台账兼容);不涉及金额时收支方向记为 none
  // 栏目组按合同类型写入(前端选类型时也会带上,以服务端为准);不涉及金额时合同金额记 0
  computeHeader: async (db, h) => {
    const type = h.contractTypeCode ? await db.contractType.findUnique({ where: { code: String(h.contractTypeCode) }, select: { profile: true } }) : null;
    return {
      contractType: h.contractTypeCode,
      contractProfile: type?.profile ?? null,
      incomeExpense: h.hasAmount ? h.incomeExpense : 'none',
      ...(h.hasAmount ? {} : { totalAmount: 0 }),
    };
  },
  validate: async (db, d) => {
    const type = await db.contractType.findUnique({ where: { code: String(d.contractTypeCode ?? '') }, select: { isActive: true } });
    if (!type?.isActive) throw new BizException('validation.failed', 400, undefined, [{ path: 'contractTypeCode', message: '合同类型不存在或已停用' }]);
    if (d.hasAmount && !['income', 'expense'].includes(String(d.incomeExpense))) throw new BizException('validation.failed', 400, undefined, [{ path: 'incomeExpense', message: '涉及金额的合同须选择收支方向' }]);
    if (d.hasAmount && !(Number(d.totalAmount) > 0)) throw new BizException('validation.failed', 400, undefined, [{ path: 'totalAmount', message: '涉及金额的合同须填写合同金额' }]);
    // 合同要素:按栏目组检查必填(与表单 requiredWhenShown 一致)
    const need = TERMS_REQUIRED[String(d.contractProfile ?? '')] ?? [];
    const missing = contractApproval.fields.filter((f) => need.includes(f.key) && (d[f.key] === null || d[f.key] === undefined || d[f.key] === ''));
    if (missing.length) throw new BizException('validation.failed', 400, undefined, missing.map((f) => ({ path: f.key, message: `请填写合同要素:${f.labelZh}` })));
    for (const [a, b, label] of [['startDate', 'finishDate', '竣工日期不能早于开工日期'], ['leaseStart', 'leaseEnd', '租期止不能早于租期起'], ['periodStart', 'periodEnd', '履行期止不能早于履行期起']] as const) {
      if (d[a] && d[b] && new Date(String(d[b])) < new Date(String(d[a]))) throw new BizException('validation.failed', 400, undefined, [{ path: b, message: label }]);
    }
    if (d.templateId) {
      const tpl = await db.contractTemplate.findUnique({ where: { id: String(d.templateId) }, select: { contractTypeCode: true, status: true } });
      if (!tpl || tpl.contractTypeCode !== d.contractTypeCode) throw new BizException('validation.failed', 400, undefined, [{ path: 'templateId', message: '所选范本不属于该合同类型' }]);
    }
    if (d.isSupplement && !d.originalId) throw new BizException('validation.failed', 400, undefined, [{ path: 'originalId', message: '补充合同须选择原合同' }]);
    if (d.hasDeposit && !d.guaranteeType) throw new BizException('validation.failed', 400, undefined, [{ path: 'guaranteeType', message: '约定了担保须填写担保形式' }]);
    if (d.dueDiligenceNA && !d.dueDiligenceReason) throw new BizException('validation.failed', 400, undefined, [{ path: 'dueDiligenceReason', message: '尽调不适用须说明原因' }]);
    for (const l of (d.lines ?? []) as Record<string, unknown>[]) {
      if (!l.partnerId && !l.partyName) throw new BizException('validation.failed', 400, undefined, [{ path: 'lines', message: '当事方须选择往来单位或填写名称' }]);
    }
  },
  conditionFields: [
    { key: 'baseAmount', nameZh: '本位币金额', nameEn: 'Base amount' }, { key: 'contractTypeCode', nameZh: '合同类型', nameEn: 'Type' },
    { key: 'hasAmount', nameZh: '是否涉及金额', nameEn: 'Involves payment' },
    { key: 'templateUsage', nameZh: '范本使用情况', nameEn: 'Template usage' }, { key: 'incomeExpense', nameZh: '收支类型', nameEn: 'Income / expense' },
  ],
  aiReview: 'trade_purchase',
  app: app('AuditOutlined', '#52c41a', 7),
  launchGroup: LEGAL,
};

// ---------------- 授权委托 ----------------

export const poaRequest: DocDef = {
  code: 'poa_request', nameZh: '授权委托审批', nameEn: 'Power of Attorney', prefix: 'SQ', perm: 'legal:poa',
  model: 'poaRequest', sections: SECTIONS,
  fields: [
    { key: 'agentId', labelZh: '被授权人', labelEn: 'Agent', type: 'ref', ref: 'user', required: true, section: 'basic', list: true },
    { key: 'matter', labelZh: '授权事项', labelEn: 'Matter', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'startDate', labelZh: '授权起', labelEn: 'From', type: 'date', required: true, section: 'basic', list: true },
    { key: 'endDate', labelZh: '授权止', labelEn: 'To', type: 'date', required: true, section: 'basic', list: true },
    { key: 'scope', labelZh: '授权范围与权限', labelEn: 'Scope & Authority', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({ agentId: z.string().min(1).max(40), matter: reqStr(200), startDate: isoDate, endDate: isoDate, scope: reqStr(2000) }),
  title: (d) => `授权 ${d.matter}`,
  validate: async (_db, d) => {
    assertRange(d.startDate, d.endDate);
    // 授权期限一般不超过一年,超过须重新授权
    if (daysBetween(d.startDate, d.endDate) > 366) throw new BizException('oa.poaTerm');
  },
  stages: [POA_ISSUE_STAGE],
  app: app('SolutionOutlined', '#2f54eb', 8),
  launchGroup: LEGAL,
};

// ---------------- 补充合同 / 停止合同(合同商法 §20)----------------

/** 原合同(合同审批单)快照:补充 / 停止单保存时写入,只读展示 */
async function originalOf(db: Prisma.TransactionClient, id: unknown) {
  const o = id ? await db.contractApproval.findUnique({ where: { id: String(id) } }) : null;
  if (!o) throw new BizException('validation.failed', 400, undefined, [{ path: 'originalId', message: '原合同不存在' }]);
  return o;
}
const fail = (path: string, message: string) => new BizException('validation.failed', 400, undefined, [{ path, message }]);
/** 同一份原合同不能同时有两张审批中的补充 / 停止单(先后生效,避免金额互相覆盖) */
async function assertNoInflight(db: Prisma.TransactionClient, originalId: string, selfId?: string) {
  const where = { originalId, status: 'approving', ...(selfId ? { id: { not: selfId } } : {}) };
  const [a, b] = await Promise.all([db.contractSupplement.count({ where }), db.contractTermination.count({ where })]);
  if (a || b) throw fail('originalId', '这份合同已有审批中的补充合同或停止申请,请等其办结后再发起');
}
const ORIG_FIELDS = [
  { key: 'originalId', labelZh: '原合同', labelEn: 'Original Contract', type: 'ref' as const, ref: 'doc:contract_approval' as const, readonly: true, section: 'orig', list: true },
  { key: 'origName', labelZh: '合同名称', labelEn: 'Contract Name', type: 'text' as const, readonly: true, section: 'orig', span: 12, list: true },
  { key: 'origAmount', labelZh: '现行合同额', labelEn: 'Current Amount', type: 'money' as const, readonly: true, section: 'orig' },
  { key: 'origSettled', labelZh: '已收付', labelEn: 'Settled', type: 'money' as const, readonly: true, section: 'orig' },
  { key: 'origHasAmount', labelZh: '涉及金额', labelEn: 'Involves payment', type: 'boolean' as const, hidden: true, section: 'orig' },
];
const CHANGE_TYPES = opts([['increase', '调增合同额', 'Increase'], ['decrease', '调减合同额', 'Decrease'], ['none', '金额不变(只改期限 / 条款)', 'No amount change']]);

export const contractSupplement: DocDef = {
  code: 'contract_supplement', nameZh: '补充合同', nameEn: 'Supplementary Contract', prefix: 'BC', perm: 'legal:supp',
  model: 'contractSupplement', amountFromHeader: true, amountLabel: { zh: '变更金额', en: 'Change Amount' },
  amountOptionalWhen: { field: 'changeType', equals: 'none' },
  sections: [
    { key: 'orig', titleZh: '原合同', titleEn: 'Original Contract' },
    { key: 'basic', titleZh: '补充内容', titleEn: 'Supplement' },
    // 金额变更:调增 / 调减时显示(变更金额 = 内置金额栏,币种同原合同)
    { key: 'biz', titleZh: '金额变更', titleEn: 'Amount Change', showWhen: { field: 'changeType', in: ['increase', 'decrease'] } },
  ],
  fields: [
    ...ORIG_FIELDS,
    { key: 'origEndDate', labelZh: '原到期日', labelEn: 'Original Expiry', type: 'date', readonly: true, section: 'orig' },
    { key: 'changeType', labelZh: '合同额变更', labelEn: 'Amount Change', type: 'select', options: CHANGE_TYPES, required: true, section: 'basic', span: 8, list: true },
    { key: 'newEndDate', labelZh: '变更后到期日(不变留空)', labelEn: 'New Expiry (blank = unchanged)', type: 'date', section: 'basic' },
    { key: 'reason', labelZh: '补充原因', labelEn: 'Reason', type: 'textarea', required: true, section: 'basic', span: 24 },
    { key: 'termChanges', labelZh: '条款变更说明', labelEn: 'Changes to Terms', type: 'textarea', section: 'basic', span: 24 },
    { key: 'signedDate', labelZh: '签订日期', labelEn: 'Signed Date', type: 'date', readonly: true, section: 'basic' },
    { key: 'newAmount', labelZh: '变更后合同额', labelEn: 'New Contract Amount', type: 'money', readonly: true, section: 'biz', list: true },
  ],
  headerSchema: z.object({
    originalId: z.string().min(1).max(40), changeType: enumOf(CHANGE_TYPES), newEndDate: optDate,
    reason: reqStr(2000), termChanges: optStr(2000),
  }),
  defaults: () => ({ changeType: 'none' }),
  // 快照原合同;变更后合同额 = 现行合同额 ± 变更金额(审批通过时按当时的现行合同额重算)
  computeHeader: async (db, h, total) => {
    const o = await originalOf(db, h.originalId);
    const sign = h.changeType === 'increase' ? 1 : h.changeType === 'decrease' ? -1 : 0;
    return {
      origName: o.contractName, origHasAmount: o.hasAmount, origAmount: o.currentAmount, origSettled: o.settledAmount, origEndDate: o.endDate,
      newAmount: o.hasAmount ? D(o.currentAmount).add(D(total).mul(sign)) : null,
    };
  },
  validate: async (db, d) => {
    const o = await originalOf(db, d.originalId);
    if (o.status !== 'approved') throw fail('originalId', '只能对已生效(审批通过、未停止)的合同发起补充合同');
    await assertNoInflight(db, o.id, d.id);
    if (d.changeType !== 'none') {
      if (!o.hasAmount) throw fail('changeType', '原合同不涉及金额,不能调整合同额');
      if (d.currency !== o.currency) throw new BizException('trade.currencyMismatch', 400, { currency: o.currency });
      const next = D(o.currentAmount).add(D(d.totalAmount).mul(d.changeType === 'increase' ? 1 : -1));
      if (next.lt(D(o.settledAmount))) throw fail('totalAmount', `调减后合同额 ${next.toFixed(2)} 不能低于已收付 ${D(o.settledAmount).toFixed(2)}`);
    }
    if (d.changeType === 'none' && !d.newEndDate && !String(d.termChanges ?? '').trim()) throw fail('termChanges', '金额不变时须写明期限或条款的变更');
  },
  // 生效:更新原合同的现行合同额(按此刻的现行合同额计算,避免与其他变更互相覆盖)与到期日
  onApproved: async (db, d) => {
    await lockRow(db, 'contractApproval', String(d.originalId));
    const o = await originalOf(db, d.originalId);
    const next = d.changeType === 'none' || !o.hasAmount ? D(o.currentAmount) : D(o.currentAmount).add(D(d.totalAmount).mul(d.changeType === 'increase' ? 1 : -1));
    if (next.lt(D(o.settledAmount))) throw fail('totalAmount', `调减后合同额不能低于已收付 ${D(o.settledAmount).toFixed(2)}`);
    await db.contractApproval.update({ where: { id: o.id }, data: { currentAmount: next, ...(d.newEndDate ? { endDate: new Date(String(d.newEndDate instanceof Date ? d.newEndDate.toISOString() : d.newEndDate)) } : {}) } });
    await db.contractSupplement.update({ where: { id: d.id }, data: { newAmount: o.hasAmount ? next : null } });
  },
  conditionFields: [{ key: 'baseAmount', nameZh: '本位币变更金额', nameEn: 'Base change amount' }, { key: 'changeType', nameZh: '合同额变更', nameEn: 'Amount change' }],
  stages: [SIGN_STAGE],
  attachmentTypes: [
    att('body', '补充协议正文', 'Supplementary Agreement', { requiredOnSubmit: true }),
    att('signed', '签署版', 'Signed Copy', { stage: 'sign' }),
    att('related', '相关资料', 'Supporting Documents'),
  ],
  title: (d) => `补充合同 ${d.origName ?? ''}`,
  app: app('FileAddOutlined', '#52c41a', 8),
  launchGroup: LEGAL,
};

export const contractTermination: DocDef = {
  code: 'contract_termination', nameZh: '停止合同', nameEn: 'Contract Termination', prefix: 'TZ', perm: 'legal:stop',
  model: 'contractTermination', amountFromHeader: true, amountLabel: { zh: '终止结算金额', en: 'Termination Settlement' },
  // 终止结算金额可以为 0(没收付也不欠款);不涉及金额的合同不填(校验见 validate)
  amountOptionalWhen: true,
  sections: [
    { key: 'orig', titleZh: '原合同', titleEn: 'Original Contract' },
    { key: 'basic', titleZh: '停止信息', titleEn: 'Termination' },
    // 终止结算:双方确认的最终应收付总额;差额 = 结算金额 − 已收付
    { key: 'biz', titleZh: '终止结算', titleEn: 'Settlement', showWhen: { field: 'origHasAmount', equals: true } },
  ],
  fields: [
    ...ORIG_FIELDS,
    { key: 'stopDate', labelZh: '停止日期', labelEn: 'Stop Date', type: 'date', required: true, section: 'basic', list: true },
    { key: 'reason', labelZh: '停止原因', labelEn: 'Reason', type: 'textarea', required: true, section: 'basic', span: 24 },
    { key: 'diffAmount', labelZh: '差额', labelEn: 'Difference', type: 'money', readonly: true, section: 'biz' },
    { key: 'diffNote', labelZh: '差额处理', labelEn: 'Difference Handling', type: 'text', readonly: true, section: 'biz', span: 12 },
  ],
  headerSchema: z.object({ originalId: z.string().min(1).max(40), stopDate: isoDate, reason: reqStr(2000) }),
  computeHeader: async (db, h, total) => {
    const o = await originalOf(db, h.originalId);
    const diff = D(total).sub(D(o.settledAmount));
    const income = o.incomeExpense === 'income';
    const abs = diff.abs().toFixed(2);
    const note = !o.hasAmount || diff.abs().lt(0.005) ? '无差额' : diff.gt(0)
      ? (income ? `对方还需支付 ${abs}` : `我方还需补付 ${abs}`)
      : (income ? `我方需退还 ${abs}` : `对方应退还 ${abs}`);
    return { origName: o.contractName, origHasAmount: o.hasAmount, origAmount: o.currentAmount, origSettled: o.settledAmount, diffAmount: o.hasAmount ? diff.abs() : null, diffNote: note };
  },
  validate: async (db, d) => {
    const o = await originalOf(db, d.originalId);
    if (o.status !== 'approved') throw fail('originalId', '只能停止已生效(审批通过、未停止)的合同');
    await assertNoInflight(db, o.id, d.id);
    if (o.hasAmount && d.currency !== o.currency) throw new BizException('trade.currencyMismatch', 400, { currency: o.currency });
    if (!o.hasAmount && D(d.totalAmount).gt(0)) throw fail('totalAmount', '原合同不涉及金额,不填终止结算金额');
  },
  // 生效:原合同「已停止」(永久留存);终止结算金额成为新的收付上限(差额按补付 / 退回办理);未执行的收付款计划收回
  onApproved: async (db, d) => {
    await lockRow(db, 'contractApproval', String(d.originalId));
    const o = await originalOf(db, d.originalId);
    if (o.status !== 'approved') throw fail('originalId', '原合同已停止');
    await db.contractApproval.update({ where: { id: o.id }, data: { status: 'terminated', ...(o.hasAmount ? { currentAmount: D(d.totalAmount) } : {}) } });
    // 收付款计划:按到期先后用已收付冲抵,已结清的保留,部分结清的截到已结金额,其余删除
    const plans = await db.contractPaymentPlan.findMany({ where: { contractType: 'contract_approval', contractId: o.id }, orderBy: [{ dueDate: 'asc' }, { seq: 'asc' }] });
    let left = D(o.settledAmount);
    for (const p of plans) {
      const take = Prisma.Decimal.min(D(p.amount), Prisma.Decimal.max(left, 0));
      left = left.sub(take);
      if (take.lte(0)) await db.contractPaymentPlan.delete({ where: { id: p.id } });
      else if (take.lt(D(p.amount))) await db.contractPaymentPlan.update({ where: { id: p.id }, data: { amount: take, remark: `${p.remark ?? ''}(合同停止,截至已结金额)`.slice(0, 200) } });
    }
  },
  conditionFields: [{ key: 'baseAmount', nameZh: '本位币结算金额', nameEn: 'Base settlement' }],
  attachmentTypes: [
    att('agreement', '终止协议', 'Termination Agreement', { requiredOnSubmit: true }),
    att('related', '相关资料', 'Supporting Documents'),
  ],
  title: (d) => `停止合同 ${d.origName ?? ''}`,
  app: app('StopOutlined', '#f5222d', 9),
  launchGroup: LEGAL,
};

export const OA_DEFS = [sealRequest, suppliesRequest, assetRequest, leaveRequest, businessTrip, overseasTrip, hiringRequest, contractApproval, contractSupplement, contractTermination, poaRequest];
