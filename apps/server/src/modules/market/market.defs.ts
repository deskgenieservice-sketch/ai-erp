// ============================================================
// 市场运营(各行业共用,通用单据引擎配置)
//   商机:登记客户需求与预计金额,审批后跟进;可下推投标(工程)或报价(贸易);最后由承办人结单(赢单 / 输单 / 放弃)
//   市场活动:展会、推介会等活动的预算审批,活动结束后填写实际费用与获取线索数
//   客服工单:客户咨询、投诉、售后 / 质保维修,负责人确认后由承办人处理并填写处理结果
// 只走流程、不过账(活动的实际费用仍走报销 / 业务支付)。
// ============================================================
import { z } from 'zod';
import { BizException } from '../../common/http';
import { INDUSTRIES } from '../../core/biz-modules';
import { DocDef, SectionMeta, StageDef } from '../docengine/doc-def';

const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const reqStr = (max: number) => z.string().trim().min(1).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDate = isoDate.nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const optInt = (max: number) => z.coerce.number().int().min(0).max(max).nullish().transform((v) => (v === null || v === undefined ? null : v));
const opts = (pairs: [string, string, string][]) => pairs.map(([value, labelZh, labelEn]) => ({ value, labelZh, labelEn }));
const enumOf = (o: { value: string }[]) => z.enum(o.map((x) => x.value) as [string, ...string[]]);
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? ''));

const MARKET = { code: 'market', nameZh: '市场运营', nameEn: 'Marketing & Sales', color: '#eb2f96' };
const app = (icon: string, color: string, sort: number) => ({ category: 'market', icon, color, sort });
// 业务类型 = 推荐了「市场运营」模块的行业(按行业清单顺序:工程、贸易)+ 通用的「其他」;行业清单在加载行业包时已合成完毕
const INDUSTRY = [
  ...INDUSTRIES.filter((i) => i.modules.includes('market')).map((i) => ({ value: i.key, labelZh: i.nameZh, labelEn: i.nameEn })),
  ...opts([['other', '其他', 'Other']]),
];
const customer = { key: 'customerId', labelZh: '客户', labelEn: 'Customer', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', list: true } as const;

// ---------------- 商机 ----------------

const OPP_SOURCES = opts([
  ['referral', '客户 / 熟人介绍', 'Referral'], ['tender', '招标公告', 'Tender Notice'], ['exhibition', '展会 / 活动', 'Event'],
  ['visit', '主动拜访', 'Field Visit'], ['inbound', '客户来询', 'Inbound Inquiry'], ['online', '网络 / 社媒', 'Online'], ['other', '其他', 'Other'],
]);
const OPP_STAGES = opts([
  ['lead', '线索', 'Lead'], ['contact', '初步接洽', 'Qualified'], ['proposal', '方案 / 报价', 'Proposal'], ['negotiation', '商务谈判', 'Negotiation'],
]);
const OPP_RESULTS = opts([['won', '赢单', 'Won'], ['lost', '输单', 'Lost'], ['abandoned', '放弃', 'Abandoned']]);

const CLOSE_STAGE: StageDef = {
  key: 'close', nameZh: '商机结单', nameEn: 'Close Opportunity', kind: 'handle', event: 'closed',
  fields: [
    { key: 'result', labelZh: '结果', labelEn: 'Result', type: 'select', options: OPP_RESULTS, required: true },
    { key: 'closeDate', labelZh: '结单日期', labelEn: 'Closed On', type: 'date', required: true },
    { key: 'closeReason', labelZh: '赢单 / 输单原因', labelEn: 'Win / Loss Reason', type: 'textarea' },
  ],
  schema: z.object({ result: enumOf(OPP_RESULTS), closeDate: isoDate, closeReason: optStr(1000) }),
  // 输单 / 放弃要写原因,便于复盘
  onDone: async (_db, d) => {
    if (d.result !== 'won' && !d.closeReason) throw new BizException('market.closeReason');
  },
};

const OPP_SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '需求与跟进', titleEn: 'Requirement & Follow-up' },
  { key: 'close', titleZh: '结单', titleEn: 'Closing' },
];

export const opportunity: DocDef = {
  code: 'opportunity', nameZh: '商机', nameEn: 'Opportunity', prefix: 'SJ', perm: 'market:opp',
  model: 'opportunity', sections: OPP_SECTIONS, amountFromHeader: true,
  fields: [
    { key: 'oppName', labelZh: '商机名称', labelEn: 'Opportunity', type: 'text', required: true, section: 'basic', span: 12, list: true },
    customer,
    { key: 'industry', labelZh: '业务类型', labelEn: 'Line of Business', type: 'select', options: INDUSTRY, required: true, section: 'basic', list: true },
    { key: 'source', labelZh: '来源', labelEn: 'Source', type: 'select', options: OPP_SOURCES, required: true, section: 'basic' },
    { key: 'oppStage', labelZh: '阶段', labelEn: 'Stage', type: 'select', options: OPP_STAGES, required: true, section: 'basic', list: true },
    { key: 'winRate', labelZh: '赢单概率(%)', labelEn: 'Win Probability (%)', type: 'number', precision: 0, section: 'biz' },
    { key: 'expectedClose', labelZh: '预计成交日期', labelEn: 'Expected Close', type: 'date', section: 'biz', list: true },
    { key: 'contact', labelZh: '客户联系人', labelEn: 'Contact', type: 'text', section: 'biz' },
    { key: 'competitors', labelZh: '竞争对手', labelEn: 'Competitors', type: 'text', section: 'biz', span: 12 },
    { key: 'requirement', labelZh: '客户需求', labelEn: 'Requirement', type: 'textarea', required: true, section: 'biz', span: 24 },
    { key: 'nextAction', labelZh: '下一步行动', labelEn: 'Next Action', type: 'textarea', section: 'biz', span: 24 },
    ...CLOSE_STAGE.fields!.map((f) => ({ ...f, required: false, readonly: true, section: 'close', list: f.key === 'result', span: f.type === 'textarea' ? 24 : 6 })),
  ],
  headerSchema: z.object({
    oppName: reqStr(200), customerId: z.string().min(1).max(40), industry: enumOf(INDUSTRY), source: enumOf(OPP_SOURCES), oppStage: enumOf(OPP_STAGES),
    winRate: optInt(100), expectedClose: optDate, contact: optStr(100), competitors: optStr(200), requirement: reqStr(2000), nextAction: optStr(1000),
  }),
  title: (d) => `商机 ${d.oppName}`,
  conditionFields: [{ key: 'industry', nameZh: '业务类型', nameEn: 'Line of business' }, { key: 'winRate', nameZh: '赢单概率', nameEn: 'Win probability' }],
  stages: [CLOSE_STAGE],
  attachmentTypes: [{ key: 'requirement_doc', labelZh: '需求资料', labelEn: 'Requirement Documents' }],
  // 下推:工程类转投标报价,贸易类转销售报价(明细在下游补充)
  pushTo: [
    {
      target: 'bid', labelZh: '转投标报价', labelEn: 'Create Bid',
      map: (d) => ({ header: { bidName: d.oppName, clientId: d.customerId, currency: d.currency }, lines: [] }),
    },
    {
      target: 'quotation', labelZh: '转销售报价', labelEn: 'Create Quotation',
      map: (d) => ({ header: { customerId: d.customerId, currency: d.currency, inquiryRef: d.docNo }, lines: [] }),
    },
  ],
  app: app('TrophyOutlined', '#eb2f96', 1),
  launchGroup: MARKET,
};

// ---------------- 市场活动 ----------------

const ACT_TYPES = opts([
  ['exhibition', '展会', 'Exhibition'], ['seminar', '推介会 / 研讨会', 'Seminar'], ['visit', '客户拜访 / 考察接待', 'Client Visit'],
  ['advertising', '广告投放', 'Advertising'], ['online', '线上推广', 'Online Campaign'], ['sponsorship', '赞助 / 公关', 'Sponsorship / PR'], ['other', '其他', 'Other'],
]);

const SUMMARY_STAGE: StageDef = {
  key: 'summary', nameZh: '活动总结', nameEn: 'Activity Review', kind: 'handle', event: 'summarized', amountField: 'actualCost',
  fields: [
    { key: 'actualCost', labelZh: '实际费用', labelEn: 'Actual Cost', type: 'money', required: true },
    { key: 'leadsCount', labelZh: '获取线索数', labelEn: 'Leads Captured', type: 'number', precision: 0, required: true },
    { key: 'summaryNote', labelZh: '活动总结', labelEn: 'Review', type: 'textarea', required: true },
  ],
  schema: z.object({ actualCost: z.coerce.number().min(0).max(1e13), leadsCount: z.coerce.number().int().min(0).max(1e6), summaryNote: reqStr(2000) }),
};

const ACT_SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '活动方案', titleEn: 'Plan' },
  { key: 'summary', titleZh: '活动总结', titleEn: 'Review' },
];

export const marketingActivity: DocDef = {
  code: 'marketing_activity', nameZh: '市场活动', nameEn: 'Marketing Activity', prefix: 'HD', perm: 'market:act',
  model: 'marketingActivity', lineModel: 'marketingActivityLine', sections: ACT_SECTIONS,
  linesTitle: { titleZh: '费用预算', titleEn: 'Budget' },
  fields: [
    { key: 'activityName', labelZh: '活动名称', labelEn: 'Activity', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'activityType', labelZh: '活动类型', labelEn: 'Type', type: 'select', options: ACT_TYPES, required: true, section: 'basic', list: true },
    { key: 'industry', labelZh: '面向业务', labelEn: 'Line of Business', type: 'select', options: INDUSTRY, section: 'basic' },
    { key: 'startDate', labelZh: '开始日期', labelEn: 'Start', type: 'date', required: true, section: 'biz', list: true },
    { key: 'endDate', labelZh: '结束日期', labelEn: 'End', type: 'date', section: 'biz' },
    { key: 'location', labelZh: '地点', labelEn: 'Location', type: 'text', section: 'biz', span: 12 },
    { key: 'leadsTarget', labelZh: '目标线索数', labelEn: 'Target Leads', type: 'number', precision: 0, section: 'biz' },
    { key: 'goal', labelZh: '活动目的与方案', labelEn: 'Objective & Plan', type: 'textarea', required: true, section: 'biz', span: 24 },
    ...SUMMARY_STAGE.fields!.map((f) => ({ ...f, required: false, readonly: true, section: 'summary', list: f.key === 'leadsCount', span: f.type === 'textarea' ? 24 : 6 })),
  ],
  lineColumns: [
    { key: 'name', labelZh: '费用项目', labelEn: 'Item', type: 'text', required: true, width: 200 },
    { key: 'unit', labelZh: '单位', labelEn: 'Unit', type: 'text', width: 80 },
    { key: 'qty', labelZh: '数量', labelEn: 'Qty', type: 'number', required: true, width: 90, precision: 2 },
    { key: 'price', labelZh: '单价', labelEn: 'Unit Price', type: 'money', required: true, width: 120 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({
    activityName: reqStr(200), activityType: enumOf(ACT_TYPES), industry: enumOf(INDUSTRY).nullish().transform((v) => v || null),
    startDate: isoDate, endDate: optDate, location: optStr(200), leadsTarget: optInt(1e6), goal: reqStr(2000),
  }),
  lineSchema: z.object({
    name: reqStr(200), unit: optStr(20), qty: z.coerce.number().positive().max(1e9), price: z.coerce.number().min(0).max(1e12), remark: optStr(200),
  }),
  title: (d) => `市场活动 ${d.activityName}`,
  validate: async (_db, d) => {
    if (d.endDate && (d.endDate as Date) < (d.startDate as Date)) throw new BizException('oa.dateRange');
  },
  conditionFields: [{ key: 'activityType', nameZh: '活动类型', nameEn: 'Type' }],
  stages: [SUMMARY_STAGE],
  attachmentTypes: [
    { key: 'plan_doc', labelZh: '活动方案', labelEn: 'Plan Document' },
    { key: 'activity_photo', labelZh: '活动照片 / 总结材料', labelEn: 'Photos & Review Materials', stage: 'summary' },
  ],
  progress: (d) => (d.leadsTarget ? [{ labelZh: '线索达成', labelEn: 'Leads vs target', done: Number(d.leadsCount ?? 0), total: Number(d.leadsTarget) }] : []),
  app: app('NotificationOutlined', '#eb2f96', 2),
  launchGroup: MARKET,
};

// ---------------- 客服工单 ----------------

const TICKET_TYPES = opts([
  ['inquiry', '咨询', 'Inquiry'], ['complaint', '投诉', 'Complaint'], ['after_sales', '售后服务', 'After-sales'],
  ['warranty', '质保维修', 'Warranty Repair'], ['suggestion', '建议', 'Suggestion'], ['other', '其他', 'Other'],
]);
const PRIORITIES = opts([['low', '低', 'Low'], ['normal', '普通', 'Normal'], ['high', '高', 'High'], ['urgent', '紧急', 'Urgent']]);
const CHANNELS = opts([['phone', '电话', 'Phone'], ['email', '邮件', 'Email'], ['whatsapp', 'WhatsApp / 微信', 'WhatsApp / WeChat'], ['visit', '上门 / 现场', 'On-site'], ['other', '其他', 'Other']]);
const SATISFACTION = opts([['satisfied', '满意', 'Satisfied'], ['neutral', '一般', 'Neutral'], ['unsatisfied', '不满意', 'Unsatisfied']]);

const RESOLVE_STAGE: StageDef = {
  key: 'resolve', nameZh: '处理完成', nameEn: 'Resolve', kind: 'handle', event: 'resolved',
  fields: [
    { key: 'resolvedDate', labelZh: '处理完成日期', labelEn: 'Resolved On', type: 'date', required: true },
    { key: 'solution', labelZh: '处理结果', labelEn: 'Resolution', type: 'textarea', required: true },
    { key: 'satisfaction', labelZh: '客户满意度', labelEn: 'Satisfaction', type: 'select', options: SATISFACTION },
  ],
  schema: z.object({ resolvedDate: isoDate, solution: reqStr(2000), satisfaction: enumOf(SATISFACTION).nullish().transform((v) => v || null) }),
};

const TICKET_SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '客户信息', titleEn: 'Customer' },
  { key: 'biz', titleZh: '问题描述', titleEn: 'Issue' },
  { key: 'resolve', titleZh: '处理结果', titleEn: 'Resolution' },
];

export const serviceTicket: DocDef = {
  code: 'service_ticket', nameZh: '客服工单', nameEn: 'Service Ticket', prefix: 'KF', perm: 'market:svc',
  model: 'serviceTicket', sections: TICKET_SECTIONS,
  fields: [
    customer,
    { key: 'contact', labelZh: '联系人', labelEn: 'Contact', type: 'text', section: 'basic' },
    { key: 'phone', labelZh: '联系电话', labelEn: 'Phone', type: 'text', section: 'basic' },
    { key: 'channel', labelZh: '来源渠道', labelEn: 'Channel', type: 'select', options: CHANNELS, required: true, section: 'basic' },
    { key: 'ticketType', labelZh: '工单类型', labelEn: 'Type', type: 'select', options: TICKET_TYPES, required: true, section: 'biz', list: true },
    { key: 'priority', labelZh: '优先级', labelEn: 'Priority', type: 'select', options: PRIORITIES, required: true, section: 'biz', list: true },
    { key: 'projectId', labelZh: '关联项目', labelEn: 'Project', type: 'ref', ref: 'project', section: 'biz' },
    { key: 'relatedDocNo', labelZh: '关联单号(合同 / 发货)', labelEn: 'Related Doc No.', type: 'text', section: 'biz' },
    { key: 'dueDate', labelZh: '要求完成日期', labelEn: 'Due Date', type: 'date', section: 'biz', list: true },
    { key: 'subject', labelZh: '主题', labelEn: 'Subject', type: 'text', required: true, section: 'biz', span: 12, list: true },
    { key: 'description', labelZh: '问题描述', labelEn: 'Description', type: 'textarea', required: true, section: 'biz', span: 24 },
    ...RESOLVE_STAGE.fields!.map((f) => ({ ...f, required: false, readonly: true, section: 'resolve', list: f.key === 'resolvedDate', span: f.type === 'textarea' ? 24 : 6 })),
  ],
  headerSchema: z.object({
    customerId: z.string().min(1).max(40), contact: optStr(100), phone: optStr(40), channel: enumOf(CHANNELS),
    ticketType: enumOf(TICKET_TYPES), priority: enumOf(PRIORITIES), projectId: optId, relatedDocNo: optStr(60),
    dueDate: optDate, subject: reqStr(200), description: reqStr(4000),
  }),
  defaults: () => ({ priority: 'normal', channel: 'phone' }),
  title: (d) => `客服工单 ${d.subject}`,
  validate: async (_db, d) => {
    if (d.dueDate && (d.dueDate as Date) < (d.docDate as Date)) throw new BizException('market.dueDate', 400, { date: day(d.docDate) });
  },
  conditionFields: [{ key: 'ticketType', nameZh: '工单类型', nameEn: 'Type' }, { key: 'priority', nameZh: '优先级', nameEn: 'Priority' }],
  stages: [RESOLVE_STAGE],
  attachmentTypes: [
    { key: 'issue_photo', labelZh: '问题照片 / 资料', labelEn: 'Issue Photos' },
    { key: 'service_report', labelZh: '服务报告', labelEn: 'Service Report', stage: 'resolve' },
  ],
  app: app('SolutionOutlined', '#eb2f96', 3),
  launchGroup: MARKET,
};

export const MARKET_DEFS = [opportunity, marketingActivity, serviceTicket];
