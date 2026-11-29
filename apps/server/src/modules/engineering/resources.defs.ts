// ============================================================
// 工程资源:劳务用工结算单、设备使用记录(班组 / 设备档案是主数据,见 masterdata/entities.ts)
//   劳务用工结算单 LG:按班组按月登记每天的人数与工日,审批后借 人工费 贷 应付(劳务分包单位;没有则其他应付款)
//   设备使用记录 TB:按项目按月登记设备使用量,租赁设备审批后借 机械使用费 贷 应付(出租方,按出租方分行),自有设备只记使用量
// 引用字段用新的引用类型 laborTeam / equipment(前端取 /masterdata/labor-teams、/masterdata/equipments)
// ponytail: 自有设备内部台班费结转、工人花名册以后做;一张设备使用记录有多个出租方时,付款单只能整单关联(按出租方拆分付款待做)
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, FieldMeta, SectionMeta } from '../docengine/doc-def';
import { assertProjectActive } from '../docengine/contract-code';

type Db = Prisma.TransactionClient;
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM');
/** 明细日期:YYYY-MM-DD → Date(UTC 零点,与库里的 date 列一致) */
const lineDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).transform((v) => new Date(`${v}T00:00:00.000Z`));
const LIVE = ['approved', 'approving'];
const iso = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? '').slice(0, 10));

const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '结算与付款', titleEn: 'Settlement & Payment' },
];
const ENG_GROUP = { code: 'engineering', nameZh: '海外工程部', nameEn: 'Overseas Engineering', color: '#fa8c16' };
const app = (icon: string, color: string, sort: number) => ({ category: 'engineering', icon, color, sort });
const projectField: FieldMeta = { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true };
const periodField: FieldMeta = { key: 'period', labelZh: '期间(YYYY-MM)', labelEn: 'Period (YYYY-MM)', type: 'text', required: true, section: 'basic', list: true };

/** 日期必须落在所属期间(YYYY-MM)内 */
function assertInPeriod(lines: DocRecord['lines'], dateKey: string, per: unknown) {
  (lines ?? []).forEach((l, i) => {
    if (iso(l[dateKey]).slice(0, 7) !== String(per)) throw new BizException('eng.resPeriod', 400, { row: i + 1, date: iso(l[dateKey]), period: String(per) });
  });
}

// ---------------- 劳务用工结算单 ----------------

export const laborTimesheet: DocDef = {
  code: 'labor_timesheet', nameZh: '劳务用工结算单', nameEn: 'Labour Timesheet', prefix: 'LG', perm: 'eng:lg',
  model: 'laborTimesheet', lineModel: 'laborTimesheetLine', sections: SECTIONS,
  linesTitle: { titleZh: '每日用工', titleEn: 'Daily Labour' },
  fields: [
    projectField,
    { key: 'teamId', labelZh: '劳务班组', labelEn: 'Labour Team', type: 'ref', ref: 'laborTeam', required: true, section: 'basic', list: true },
    periodField,
    { key: 'partnerId', labelZh: '劳务分包单位', labelEn: 'Labour Subcontractor', type: 'ref', ref: 'partner', readonly: true, section: 'basic', list: true },
    { key: 'settledAmount', labelZh: '已付款', labelEn: 'Paid', type: 'money', readonly: true, section: 'biz' },
  ],
  lineColumns: [
    { key: 'workDate', labelZh: '日期', labelEn: 'Date', type: 'date', required: true, width: 130 },
    { key: 'headcount', labelZh: '出勤人数', labelEn: 'Headcount', type: 'number', required: true, width: 100, precision: 0 },
    { key: 'qty', labelZh: '工日(默认 = 人数)', labelEn: 'Man-days (default = headcount)', type: 'number', width: 130, precision: 3 },
    { key: 'price', labelZh: '日单价(默认班组单价)', labelEn: 'Day rate (default = team rate)', type: 'number', width: 150, precision: 4 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 130 },
    { key: 'workContent', labelZh: '工作内容', labelEn: 'Work Done', type: 'text', width: 280 },
  ],
  headerSchema: z.object({ projectId: z.string().min(1).max(40), teamId: z.string().min(1).max(40), period }),
  // 工日、日单价留空时按人数和班组默认单价补齐(班组单价币种须与单据一致)
  lineSchema: z.object({
    workDate: lineDate, headcount: z.coerce.number().int().min(0).max(10000),
    qty: z.coerce.number().min(0).max(1e6).nullish(), price: z.coerce.number().min(0).max(1e9).nullish(), workContent: optStr(500),
  }),
  computeLines: async (db, h, lines) => {
    const team = h.teamId ? await db.laborTeam.findUnique({ where: { id: String(h.teamId) } }) : null;
    if (!team || !team.isActive) throw new BizException('eng.lgTeam');
    return lines.map((l, i) => {
      const qty = D(l.qty).gt(0) ? D(l.qty) : D(l.headcount);
      let price = D(l.price);
      if (!price.gt(0)) {
        if (!team.dailyRate.gt(0) || team.currency !== h.currency) throw new BizException('eng.resNoPrice', 400, { row: i + 1 });
        price = team.dailyRate;
      }
      return { ...l, qty, price };
    });
  },
  // 劳务分包单位取班组档案
  computeHeader: async (db, h) => {
    const team = h.teamId ? await db.laborTeam.findUnique({ where: { id: String(h.teamId) }, select: { partnerId: true } }) : null;
    return { partnerId: team?.partnerId ?? null };
  },
  title: (d) => `劳务用工 ${d.period ?? ''}`.trim(),
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    const team = await db.laborTeam.findUnique({ where: { id: String(d.teamId) } });
    if (!team) throw new BizException('eng.lgTeam');
    assertInPeriod(d.lines, 'workDate', d.period);
    if (D(d.totalAmount).lte(0)) throw new BizException('eng.resNoAmount');
    // 锁班组行:同一班组同期两张单据同时提交时串行校验
    await lockRow(db, 'laborTeam', team.id);
    const dup = await db.laborTimesheet.findFirst({
      where: { projectId: String(d.projectId), teamId: team.id, period: String(d.period), status: { in: LIVE }, id: { not: d.id } }, select: { docNo: true },
    });
    if (dup) throw new BizException('eng.lgDuplicate', 400, { period: String(d.period), docNo: dup.docNo });
  },
  progress: (d) => [{ labelZh: '付款进度', labelEn: 'Paid', done: Number(d.settledAmount ?? 0), total: Number(d.totalAmount ?? 0) }],
  pushTo: [{
    target: 'payment', labelZh: '生成付款单', labelEn: 'Create Payment',
    map: (d) => ({
      header: { partnerId: d.partnerId, sourceType: 'labor_timesheet', sourceId: d.id, totalAmount: Number(d.totalAmount) - Number(d.settledAmount ?? 0) },
      lines: [],
    }),
  }],
  attachmentTypes: [{ key: 'timesheet_sheet', labelZh: '考勤 / 工日确认表', labelEn: 'Attendance Sheet' }],
  app: app('TeamOutlined', '#d46b08', 15),
  launchGroup: ENG_GROUP,
};

// ---------------- 设备使用记录 ----------------

export interface UsageClash { equipmentId: string; name: string; date: string; kind: 'dup' | 'taken' | 'hours'; docNo?: string; hours?: string }

/**
 * 设备同日占用冲突(跨项目):同一设备同一天只能出现在一张有效(审批中 / 已审批)的使用记录里;
 * 按台时计价的设备例外:允许同日多行,但当日合计(含其他有效记录)不超过 24 小时
 */
export async function usageClashes(db: Db, d: DocRecord): Promise<UsageClash[]> {
  const lines = d.lines ?? [];
  if (!lines.length) return [];
  const ids = [...new Set(lines.map((l) => String(l.equipmentId)))];
  const dates = [...new Map(lines.map((l) => [iso(l.useDate), l.useDate as Date])).values()];
  const [eqs, others] = await Promise.all([
    db.equipment.findMany({ where: { id: { in: ids } }, select: { id: true, nameZh: true, rateUnit: true } }),
    db.equipmentUsageLine.findMany({
      where: { equipmentId: { in: ids }, useDate: { in: dates }, doc: { status: { in: LIVE }, id: { not: d.id } } },
      select: { equipmentId: true, useDate: true, qty: true, doc: { select: { docNo: true } } },
    }),
  ]);
  const out: UsageClash[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    const eid = String(l.equipmentId);
    const date = iso(l.useDate);
    const key = `${eid}|${date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const eq = eqs.find((x) => x.id === eid);
    const name = eq?.nameZh ?? eid;
    const mine = lines.filter((x) => String(x.equipmentId) === eid && iso(x.useDate) === date);
    const oth = others.filter((x) => x.equipmentId === eid && iso(x.useDate) === date);
    if (eq?.rateUnit === 'hour') {
      const total = [...mine.map((x) => D(x.qty)), ...oth.map((x) => x.qty)].reduce((s, v) => s.add(v), D(0));
      if (total.gt(24)) out.push({ equipmentId: eid, name, date, kind: 'hours', docNo: oth[0]?.doc.docNo, hours: total.toString() });
    } else if (mine.length > 1) {
      out.push({ equipmentId: eid, name, date, kind: 'dup' });
    } else if (oth.length) {
      out.push({ equipmentId: eid, name, date, kind: 'taken', docNo: oth[0].doc.docNo });
    }
  }
  return out;
}

export const equipmentUsage: DocDef = {
  code: 'equipment_usage', nameZh: '设备使用记录', nameEn: 'Equipment Usage', prefix: 'TB', perm: 'eng:tb',
  model: 'equipmentUsage', lineModel: 'equipmentUsageLine', sections: SECTIONS,
  linesTitle: { titleZh: '设备使用明细', titleEn: 'Equipment Usage' },
  fields: [
    projectField,
    periodField,
    { key: 'partnerId', labelZh: '出租方', labelEn: 'Lessor', type: 'ref', ref: 'partner', readonly: true, section: 'basic', list: true },
    { key: 'rentAmount', labelZh: '租赁应付金额', labelEn: 'Rental Payable', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'settledAmount', labelZh: '已付款', labelEn: 'Paid', type: 'money', readonly: true, section: 'biz' },
  ],
  lineColumns: [
    { key: 'useDate', labelZh: '使用日期', labelEn: 'Date', type: 'date', required: true, width: 130 },
    { key: 'equipmentId', labelZh: '设备', labelEn: 'Equipment', type: 'ref', ref: 'equipment', required: true, width: 220 },
    { key: 'qty', labelZh: '使用量(台时 / 台班 / 天 / 月)', labelEn: 'Usage (hour / shift / day / month)', type: 'number', required: true, width: 150, precision: 3 },
    { key: 'price', labelZh: '单价(默认设备档案单价)', labelEn: 'Rate (default = equipment rate)', type: 'number', width: 160, precision: 4 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 130 },
    { key: 'ownership', labelZh: '自有 / 租赁', labelEn: 'Own / Rented', type: 'select', readonly: true, width: 110, options: [{ value: 'own', labelZh: '自有', labelEn: 'Own' }, { value: 'rented', labelZh: '租赁', labelEn: 'Rented' }] },
    { key: 'workContent', labelZh: '工作内容', labelEn: 'Work Done', type: 'text', width: 240 },
  ],
  headerSchema: z.object({ projectId: z.string().min(1).max(40), period }),
  lineSchema: z.object({
    useDate: lineDate, equipmentId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e6),
    price: z.coerce.number().min(0).max(1e9).nullish(), workContent: optStr(500),
  }),
  // 自有 / 租赁与出租方按设备档案带出;单价留空取设备档案单价(币种须与单据一致)
  computeLines: async (db, h, lines) => {
    const eqs = await db.equipment.findMany({ where: { id: { in: [...new Set(lines.map((l) => String(l.equipmentId)))] } } });
    return lines.map((l, i) => {
      const eq = eqs.find((x) => x.id === String(l.equipmentId));
      if (!eq || !eq.isActive) throw new BizException('eng.tbEquipment', 400, { row: i + 1 });
      if (eq.ownership === 'rented' && !eq.ownerPartnerId) throw new BizException('eng.tbNoLessor', 400, { name: eq.nameZh });
      let price = D(l.price);
      if (!price.gt(0)) {
        if (!eq.rate.gt(0) || eq.currency !== h.currency) throw new BizException('eng.resNoPrice', 400, { row: i + 1 });
        price = eq.rate;
      }
      return { ...l, price, ownership: eq.ownership, lessorId: eq.ownership === 'rented' ? eq.ownerPartnerId : null };
    });
  },
  // 租赁应付 = 租赁设备行金额合计;明细全是同一出租方的租赁设备时带出出租方
  computeHeader: async (_db, _h, _t, lines) => {
    const rented = lines.filter((l) => l.ownership === 'rented');
    const lessors = new Set(rented.map((l) => String(l.lessorId)));
    return { partnerId: lessors.size === 1 ? [...lessors][0] : null, rentAmount: rented.reduce((s, l) => s.add(D(l.amount)), D(0)) };
  },
  title: (d) => `设备使用 ${d.period ?? ''}`.trim(),
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    assertInPeriod(d.lines, 'useDate', d.period);
    if (D(d.totalAmount).lte(0)) throw new BizException('eng.resNoAmount');
    // 锁设备行(按 id 排序防死锁):两张记录同时提交时串行校验同日占用
    for (const id of [...new Set((d.lines ?? []).map((l) => String(l.equipmentId)))].sort()) await lockRow(db, 'equipment', id);
    const c = (await usageClashes(db, d))[0];
    if (!c) return;
    if (c.kind === 'dup') throw new BizException('eng.tbDupLine', 400, { name: c.name, date: c.date });
    if (c.kind === 'hours') throw new BizException('eng.tbHours', 400, { name: c.name, date: c.date, hours: c.hours ?? '', docNo: c.docNo ?? '-' });
    throw new BizException('eng.tbClash', 400, { name: c.name, date: c.date, docNo: c.docNo ?? '-' });
  },
  // 审批通过:设备当前项目改为本单项目,状态置为在用
  onApproved: async (db, d) => {
    const ids = [...new Set((d.lines ?? []).map((l) => String(l.equipmentId)))];
    if (ids.length) await db.equipment.updateMany({ where: { id: { in: ids } }, data: { projectId: String(d.projectId), status: 'working' } });
  },
  progress: (d) => [{ labelZh: '付款进度', labelEn: 'Paid', done: Number(d.settledAmount ?? 0), total: Number(d.rentAmount ?? 0) }],
  pushTo: [{
    target: 'payment', labelZh: '生成付款单', labelEn: 'Create Payment',
    map: (d) => ({
      header: { partnerId: d.partnerId, sourceType: 'equipment_usage', sourceId: d.id, totalAmount: Number(d.rentAmount ?? 0) - Number(d.settledAmount ?? 0) },
      lines: [],
    }),
  }],
  attachmentTypes: [{ key: 'usage_sheet', labelZh: '设备使用确认单', labelEn: 'Usage Confirmation' }],
  app: app('ToolOutlined', '#08979c', 16),
  launchGroup: ENG_GROUP,
};

export const RESOURCE_DEFS = [laborTimesheet, equipmentUsage];
