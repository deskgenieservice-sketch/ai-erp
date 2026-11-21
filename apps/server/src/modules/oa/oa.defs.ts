// ============================================================
// 行政 / 人事 / 法务申请单(通用单据引擎配置)
//   综合办公室:用印申请、办公用品申领、固定资产申请
//   人力资源部:请假、因公出国(境)、用工审批
//   商法合规部:合同审批单(非业务主链合同)、授权委托
// 这些单据只走审批、不过账;审批条件字段(请假天数、印章类型等)可在流程配置里使用。
// ============================================================
import { z } from 'zod';
import { BizException } from '../../common/http';
import { DocDef, SectionMeta } from '../docengine/doc-def';

const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const reqStr = (max: number) => z.string().trim().min(1).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDate = isoDate.nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const optInt = (max: number) => z.coerce.number().int().min(0).max(max).nullish().transform((v) => (v === null || v === undefined ? null : v));
const opts = (pairs: [string, string, string][]) => pairs.map(([value, labelZh, labelEn]) => ({ value, labelZh, labelEn }));
const enumOf = (o: { value: string }[]) => z.enum(o.map((x) => x.value) as [string, ...string[]]);
const DAY = 864e5;
const daysBetween = (a: unknown, b: unknown) => Math.round((new Date(String(b)).getTime() - new Date(String(a)).getTime()) / DAY) + 1;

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
    { key: 'startDate', labelZh: '开始日期', labelEn: 'From', type: 'date', required: true, section: 'basic', list: true },
    { key: 'endDate', labelZh: '结束日期', labelEn: 'To', type: 'date', required: true, section: 'basic', list: true },
    { key: 'leaveDays', labelZh: '请假天数', labelEn: 'Days', type: 'number', precision: 1, required: true, section: 'basic', list: true },
    { key: 'handoverId', labelZh: '工作交接人', labelEn: 'Handover To', type: 'ref', ref: 'user', section: 'biz' },
    { key: 'reason', labelZh: '请假事由', labelEn: 'Reason', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    leaveType: enumOf(LEAVE_TYPES), startDate: isoDate, endDate: isoDate, handoverId: optId, reason: reqStr(1000),
    // 支持半天
    leaveDays: z.coerce.number().min(0.5).max(365).refine((v) => Number.isInteger(v * 2), 'step 0.5'),
  }),
  title: (d) => `请假 ${LEAVE_TYPES.find((t) => t.value === d.leaveType)?.labelZh ?? ''} ${Number(d.leaveDays)} 天`,
  // 审批通过且指定了交接人:请假期间申请人的新待办自动交给交接人(审批代理)
  onApproved: async (db, d) => {
    if (!d.handoverId || d.handoverId === d.ownerId) return;
    const start = new Date(String((d.startDate as Date).toISOString().slice(0, 10)) + 'T00:00:00.000Z');
    const end = new Date(String((d.endDate as Date).toISOString().slice(0, 10)) + 'T23:59:59.999Z');
    await db.delegation.create({
      data: {
        fromUserId: String(d.ownerId), toUserId: String(d.handoverId), startAt: start, endAt: end,
        reason: `请假 ${d.docNo}`, sourceType: 'leave_request', sourceId: d.id, createdById: String(d.createdById),
      },
    });
  },
  validate: async (_db, d) => {
    assertRange(d.startDate, d.endDate);
    if (Number(d.leaveDays) > daysBetween(d.startDate, d.endDate)) throw new BizException('oa.leaveDays');
    if (d.handoverId && d.handoverId === d.ownerId) throw new BizException('oa.handoverSelf');
  },
  conditionFields: [{ key: 'leaveDays', nameZh: '请假天数', nameEn: 'Leave days' }, { key: 'leaveType', nameZh: '假别', nameEn: 'Leave type' }],
  app: app('ScheduleOutlined', '#f5222d', 4),
  launchGroup: HR,
};

// ---------------- 因公出国(境)----------------

export const overseasTrip: DocDef = {
  code: 'overseas_trip', nameZh: '因公出国(境)审批', nameEn: 'Overseas Business Trip', prefix: 'CG', perm: 'hr:trip',
  model: 'overseasTrip', sections: SECTIONS, amountFromHeader: true,
  fields: [
    { key: 'countries', labelZh: '出访国家 / 地区', labelEn: 'Countries', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'startDate', labelZh: '出发日期', labelEn: 'Departure', type: 'date', required: true, section: 'basic', list: true },
    { key: 'endDate', labelZh: '返回日期', labelEn: 'Return', type: 'date', required: true, section: 'basic' },
    { key: 'tripDays', labelZh: '在外天数', labelEn: 'Days', type: 'number', precision: 0, readonly: true, section: 'basic', list: true },
    { key: 'inviter', labelZh: '邀请单位', labelEn: 'Inviting Party', type: 'text', section: 'biz', span: 12 },
    { key: 'companions', labelZh: '随行人员', labelEn: 'Companions', type: 'text', section: 'biz', span: 12 },
    { key: 'purpose', labelZh: '出访任务', labelEn: 'Purpose', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    countries: reqStr(200), startDate: isoDate, endDate: isoDate, inviter: optStr(200), companions: optStr(300), purpose: reqStr(1000),
  }),
  computeHeader: async (_db, h) => ({ tripDays: Math.max(0, daysBetween(h.startDate, h.endDate)) }),
  title: (d) => `出访 ${d.countries}`,
  validate: async (_db, d) => assertRange(d.startDate, d.endDate),
  conditionFields: [{ key: 'tripDays', nameZh: '在外天数', nameEn: 'Days abroad' }],
  app: app('GlobalOutlined', '#eb2f96', 5),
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
  app: app('TeamOutlined', '#fa541c', 6),
  launchGroup: HR,
};

// ---------------- 合同审批单 ----------------

const CONTRACT_TYPES = opts([['lease', '租赁', 'Lease'], ['service', '服务', 'Service'], ['consulting', '咨询', 'Consulting'], ['framework', '框架协议', 'Framework'], ['other', '其他', 'Other']]);

export const contractApproval: DocDef = {
  code: 'contract_approval', nameZh: '合同审批单', nameEn: 'Contract Approval', prefix: 'HT', perm: 'legal:contract',
  model: 'contractApproval', sections: SECTIONS, amountFromHeader: true,
  fields: [
    { key: 'contractName', labelZh: '合同名称', labelEn: 'Contract', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'contractType', labelZh: '合同类型', labelEn: 'Type', type: 'select', options: CONTRACT_TYPES, required: true, section: 'basic', list: true },
    { key: 'counterpartyId', labelZh: '合同相对方', labelEn: 'Counterparty', type: 'ref', ref: 'partner', required: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', section: 'biz' },
    { key: 'signDate', labelZh: '拟签订日期', labelEn: 'Signing Date', type: 'date', section: 'biz' },
    { key: 'termMonths', labelZh: '合同期限(月)', labelEn: 'Term (months)', type: 'number', precision: 0, section: 'biz' },
    { key: 'keyTerms', labelZh: '主要条款与风险点', labelEn: 'Key Terms & Risks', type: 'textarea', required: true, section: 'biz', span: 24 },
  ],
  headerSchema: z.object({
    contractName: reqStr(200), contractType: enumOf(CONTRACT_TYPES), counterpartyId: z.string().min(1).max(40), projectId: optId,
    signDate: optDate, termMonths: optInt(1200), keyTerms: reqStr(2000),
  }),
  title: (d) => `合同审批 ${d.contractName}`,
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
  app: app('SolutionOutlined', '#2f54eb', 8),
  launchGroup: LEGAL,
};

export const OA_DEFS = [sealRequest, suppliesRequest, assetRequest, leaveRequest, overseasTrip, hiringRequest, contractApproval, poaRequest];
