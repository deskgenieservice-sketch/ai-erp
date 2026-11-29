// ============================================================
// 项目经营计划:按月填计划产值、计划营业额、计划收款、计划付款;审批通过后成为项目的当前经营计划(同项目其他版本失效)
// 「计划执行」页对比实际:产值 = 业主计量,营业额 = 销项开票,收款 = 收款单,付款 = 付款单(按来源合同 / 计量 / 结算 / 采购订单归属项目)
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { DocDef, SectionMeta } from '../docengine/doc-def';
import { assertProjectActive } from '../docengine/contract-code';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const money = z.coerce.number().min(0).max(1e13).default(0);
const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '计划合计', titleEn: 'Plan Totals' },
];
const ENG_GROUP = { code: 'engineering', nameZh: '海外工程部', nameEn: 'Overseas Engineering', color: '#fa8c16' };
const KEYS = [['output', 'planOutput'], ['revenue', 'planRevenue'], ['receipt', 'planReceipt'], ['payment', 'planPayment']] as const;

export const businessPlan: DocDef = {
  code: 'business_plan', nameZh: '项目经营计划', nameEn: 'Project Business Plan', prefix: 'BP', perm: 'eng:bp',
  model: 'businessPlan', lineModel: 'businessPlanLine', sections: SECTIONS, plainLines: true,
  linesTitle: { titleZh: '月度计划', titleEn: 'Monthly Plan' },
  fields: [
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'version', labelZh: '计划版本', labelEn: 'Version', type: 'text', section: 'basic', list: true },
    { key: 'isActive', labelZh: '当前经营计划', labelEn: 'Current Plan', type: 'boolean', readonly: true, section: 'basic', list: true },
    { key: 'planOutput', labelZh: '计划产值合计', labelEn: 'Planned Output', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'planRevenue', labelZh: '计划营业额合计', labelEn: 'Planned Revenue', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'planReceipt', labelZh: '计划收款合计', labelEn: 'Planned Receipts', type: 'money', readonly: true, section: 'biz' },
    { key: 'planPayment', labelZh: '计划付款合计', labelEn: 'Planned Payments', type: 'money', readonly: true, section: 'biz' },
  ],
  lineColumns: [
    { key: 'month', labelZh: '月份(YYYY-MM)', labelEn: 'Month (YYYY-MM)', type: 'text', required: true, width: 120, aliases: ['月份', 'Month'] },
    { key: 'output', labelZh: '计划产值', labelEn: 'Output', type: 'money', width: 140, aliases: ['产值'] },
    { key: 'revenue', labelZh: '计划营业额', labelEn: 'Revenue', type: 'money', width: 140, aliases: ['营业额', '收入'] },
    { key: 'receipt', labelZh: '计划收款', labelEn: 'Receipts', type: 'money', width: 140, aliases: ['收款'] },
    { key: 'payment', labelZh: '计划付款', labelEn: 'Payments', type: 'money', width: 140, aliases: ['付款'] },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 200 },
  ],
  headerSchema: z.object({ projectId: z.string().min(1).max(40), version: optStr(60) }),
  lineSchema: z.object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM'), output: money, revenue: money, receipt: money, payment: money, remark: optStr(200),
  }),
  // 表头合计 = 各月之和;单据金额取计划产值合计(审批流金额条件按产值)
  computeHeader: async (_db, _h, _t, lines) => {
    const sums = Object.fromEntries(KEYS.map(([k, h]) => [h, lines.reduce((s, l) => s.add(D(l[k])), D(0))]));
    return { ...sums, totalAmount: sums.planOutput }; // 单据金额 = 计划产值合计(提交时即按此走金额条件)
  },
  title: (d) => `经营计划 ${d.version ?? ''}`.trim(),
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    const months = (d.lines ?? []).map((l) => String(l.month));
    const dup = months.find((m, i) => months.indexOf(m) !== i);
    if (dup) throw new BizException('eng.bpDupMonth', 400, { month: dup });
  },
  onApproved: async (db, d) => {
    await db.businessPlan.updateMany({ where: { projectId: String(d.projectId), id: { not: d.id } }, data: { isActive: false } });
    await db.businessPlan.update({ where: { id: d.id }, data: { isActive: true, totalAmount: D(d.planOutput), baseAmount: D(d.planOutput).mul(D(d.rate)).toDecimalPlaces(2) } });
  },
  app: { category: 'engineering', icon: 'FundOutlined', color: '#13c2c2', sort: 6 },
  launchGroup: ENG_GROUP,
};
