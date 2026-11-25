// ============================================================
// 制造成本:报工单、成本分摊单(通用单据引擎配置)
//   报工单 BG:由生产工单下推,按工序 / 人员登记工时(只记工时,不出凭证)
//   成本分摊单 FT:按月、按车间,把费用按当月已审批报工工时分到未完工的自制工单(委外工单不参与):
//     制造费用 = 车间(部门)在「制造费用 5101」上的余额(可手改),全部工单按工时分;
//              凭证 借 生产成本-制造费用 5001.03(工单项目) 贷 制造费用 5101(车间)
//     直接人工 = 各项目当月记入「生产成本-直接人工 5001.02」的金额(工资表挂制造项目即记入),只在同一项目的工单之间按工时分;
//              人工已经在 5001.02 的项目上了,分摊只记到工单(在制品),不出凭证
//   分到工单的人工 / 制造费用随完工入库按剩余数量比例结转(mfg.defs.ts completionCost)
// ponytail: 只按工时一种动因分摊(以后可加按产量 / 机时 / 标准工时);人工跨项目分摊、多车间共用费用的二次分配暂不支持;
//           车间余额只扣「审批中」的分摊单(已审批的靠凭证冲减,凭证异步生成的空档内重复分摊由同期同车间唯一来挡)
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { bizToday } from '../../core/biz-date';
import { companyOfDept } from '../../core/org';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, ReviewFact } from '../docengine/doc-def';
import { DEFAULT_ACCOUNT_KEYS } from '../finance/posting';
import { lockOrder, MFG_GROUP, MFG_INDUSTRY, MFG_SECTIONS, mfgApp } from './mfg.defs';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM');

// ---------------- 报工单 ----------------

export const workReport: DocDef = {
  code: 'work_report', nameZh: '报工单', nameEn: 'Work Report', prefix: 'BG', perm: 'mfg:bg',
  model: 'workReport', lineModel: 'workReportLine', sections: MFG_SECTIONS, industry: MFG_INDUSTRY, plainLines: true,
  linesTitle: { titleZh: '工时明细', titleEn: 'Hours' },
  fields: [
    { key: 'orderId', labelZh: '生产工单', labelEn: 'Production Order', type: 'ref', ref: 'doc:production_order', required: true, readonly: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '所属项目(PJ)', labelEn: 'Project (PJ)', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic', list: true },
    { key: 'hours', labelZh: '合计工时', labelEn: 'Total Hours', type: 'number', readonly: true, section: 'biz', precision: 2, list: true },
  ],
  lineColumns: [
    { key: 'operation', labelZh: '工序', labelEn: 'Operation', type: 'text', required: true, width: 200, aliases: ['工序名称', 'Process'] },
    { key: 'workerId', labelZh: '作业人员', labelEn: 'Worker', type: 'ref', ref: 'user', width: 180 },
    { key: 'hours', labelZh: '工时(小时)', labelEn: 'Hours', type: 'number', required: true, width: 110, precision: 2, aliases: ['工时', 'Hours'] },
    { key: 'doneQty', labelZh: '完成数量', labelEn: 'Qty Done', type: 'number', width: 110, precision: 3 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 200 },
  ],
  headerSchema: z.object({ orderId: z.string().min(1).max(40), projectId: z.string().min(1).max(40) }),
  lineSchema: z.object({
    operation: z.string().trim().min(1).max(60), workerId: optId, hours: z.coerce.number().positive().max(1000),
    doneQty: z.coerce.number().min(0).max(1e9).nullish().transform((v) => v ?? null), remark: optStr(200),
  }),
  computeHeader: async (_db, _h, _t, lines) => ({ hours: lines.reduce((s, l) => s.add(D(l.hours)), ZERO).toDecimalPlaces(2) }),
  title: (d) => `报工 ${d.hours ?? ''}h`.trim(),
  /** 工单须已审批、未全部完工;委外工单不报工(加工费按加工单价结算) */
  validate: async (db, d) => {
    const mo = await lockOrder(db, d);
    if (mo.mode === 'subcontract') throw new BizException('mfg.reportSubcontract');
    if (mo.completedQty.gte(mo.qty)) throw new BizException('mfg.moDone', 400, { docNo: mo.docNo });
  },
  app: mfgApp('FieldTimeOutlined', 6),
  launchGroup: MFG_GROUP,
};

// ---------------- 成本分摊单 ----------------

/** 会计科目编码:取「科目设置」里改过的,否则默认 */
async function accountOf(db: Prisma.TransactionClient, key: string) {
  const row = await db.setting.findUnique({ where: { key: 'finance' } });
  const saved = (row?.value as { accounts?: Record<string, string> } | null)?.accounts?.[key];
  return saved ?? DEFAULT_ACCOUNT_KEYS[key].code;
}

function periodRange(p: string) {
  const [y, m] = p.split('-').map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 0)) };
}

/** 车间制造费用余额:截至期末,该部门在制造费用科目上的借方 − 贷方(未作废凭证),扣除审批中的分摊单 */
export async function overheadBalance(db: Prisma.TransactionClient, workshopId: string, p: string, excludeDocId?: string) {
  const code = await accountOf(db, 'mfgOverhead');
  const agg = await db.voucherLine.aggregate({
    where: { accountCode: code, deptId: workshopId, voucher: { status: { not: 'void' }, voucherDate: { lte: periodRange(p).end } } },
    _sum: { debit: true, credit: true },
  });
  const pending = await db.costAllocation.aggregate({ where: { workshopId, status: 'approving', ...(excludeDocId ? { id: { not: excludeDocId } } : {}) }, _sum: { overheadTotal: true } });
  return D(agg._sum.debit).sub(D(agg._sum.credit)).sub(D(pending._sum.overheadTotal));
}

/** 各项目当月直接人工:当月凭证记入「生产成本-直接人工」的借方 − 贷方(不含完工入库的结转),扣除本月其他分摊单已分的人工 */
async function labourPools(db: Prisma.TransactionClient, projectIds: string[], p: string, excludeDocId?: string) {
  const code = await accountOf(db, 'mfgLabour');
  const rows = await db.voucherLine.groupBy({
    by: ['projectId'],
    where: { accountCode: code, projectId: { in: projectIds }, voucher: { status: { not: 'void' }, period: p, sourceType: { not: 'production_receipt' } } },
    _sum: { debit: true, credit: true },
  });
  const used = await db.costAllocationLine.groupBy({
    by: ['projectId'],
    where: { projectId: { in: projectIds }, doc: { period: p, status: { in: ['approving', 'approved'] }, ...(excludeDocId ? { id: { not: excludeDocId } } : {}) } },
    _sum: { labourAmount: true },
  });
  const pools = new Map<string, Prisma.Decimal>();
  for (const r of rows) if (r.projectId) pools.set(r.projectId, D(r._sum.debit).sub(D(r._sum.credit)));
  for (const u of used) pools.set(u.projectId, (pools.get(u.projectId) ?? ZERO).sub(D(u._sum.labourAmount)));
  return pools;
}

async function activeProjectIds(db: Prisma.TransactionClient) {
  return (await db.project.findMany({ where: { status: 'active', kind: 'manufacturing' }, select: { id: true } })).map((p) => p.id);
}

/** 按权重分配金额,最后一行取余数(不留尾差) */
function split(total: Prisma.Decimal, weights: Prisma.Decimal[]) {
  const sum = weights.reduce((s, w) => s.add(w), ZERO);
  if (total.lte(0) || sum.lte(0)) return weights.map(() => ZERO);
  let left = total;
  return weights.map((w, i) => {
    if (i === weights.length - 1) return left;
    const x = total.mul(w).div(sum).toDecimalPlaces(2);
    left = left.sub(x);
    return x;
  });
}

/**
 * 分摊明细:本月已审批报工 → 按工单汇总工时(只取与车间同一公司、已审批、未完工、项目在用的自制工单);
 * 制造费用全部工单按工时分,人工按项目分池、项目内按工时分
 */
async function allocationLines(db: Prisma.TransactionClient, h: Record<string, unknown>, excludeDocId?: string) {
  const p = String(h.period ?? '');
  const workshopId = String(h.workshopId ?? '');
  if (!period.safeParse(p).success || !workshopId) return { lines: [], overhead: ZERO };
  const { start, end } = periodRange(p);
  const reports = await db.workReport.groupBy({ by: ['orderId'], where: { status: 'approved', docDate: { gte: start, lte: end } }, _sum: { hours: true } });
  const orders = await db.productionOrder.findMany({
    // 已关闭项目的工单不再归集成本(与缺料分析一致)
    where: { id: { in: reports.map((r) => r.orderId) }, status: 'approved', mode: 'make', projectId: { in: await activeProjectIds(db) } },
    select: { id: true, docNo: true, projectId: true, deptId: true, qty: true, completedQty: true },
    orderBy: { docNo: 'asc' },
  });
  const company = await companyOfDept(db, workshopId);
  const rows: { orderId: string; orderNo: string; projectId: string; hours: Prisma.Decimal }[] = [];
  for (const o of orders) {
    if (o.completedQty.gte(o.qty) || (await companyOfDept(db, o.deptId)) !== company) continue;
    const hours = D(reports.find((r) => r.orderId === o.id)?._sum.hours);
    if (hours.gt(0)) rows.push({ orderId: o.id, orderNo: o.docNo, projectId: o.projectId, hours });
  }
  if (!rows.length) return { lines: [], overhead: ZERO };
  const overhead = h.overheadAmount === null || h.overheadAmount === undefined
    ? Prisma.Decimal.max(ZERO, await overheadBalance(db, workshopId, p, excludeDocId))
    : D(h.overheadAmount).toDecimalPlaces(2);
  const oh = split(overhead, rows.map((r) => r.hours));
  const labour = new Map<string, Prisma.Decimal>();
  const pools = await labourPools(db, [...new Set(rows.map((r) => r.projectId))], p, excludeDocId);
  for (const pid of new Set(rows.map((r) => r.projectId))) {
    const idx = rows.map((r, i) => (r.projectId === pid ? i : -1)).filter((i) => i >= 0);
    const parts = split(Prisma.Decimal.max(ZERO, pools.get(pid) ?? ZERO), idx.map((i) => rows[i].hours));
    idx.forEach((i, k) => labour.set(rows[i].orderId, parts[k]));
  }
  return {
    overhead,
    lines: rows.map((r, i) => ({ seq: i + 1, ...r, labourAmount: labour.get(r.orderId) ?? ZERO, overheadAmount: oh[i], remark: null })),
  };
}

export const costAllocation: DocDef = {
  code: 'cost_allocation', nameZh: '成本分摊单', nameEn: 'Cost Allocation', prefix: 'FT', perm: 'mfg:ft',
  model: 'costAllocation', lineModel: 'costAllocationLine', sections: MFG_SECTIONS, industry: MFG_INDUSTRY,
  plainLines: true, linesOptional: true, lineEdit: 'none',
  amountLabel: { zh: '分摊合计', en: 'Total Allocated' },
  linesTitle: { titleZh: '分摊明细(保存时按本月已审批报工工时自动计算)', titleEn: 'Allocation (calculated from approved hours of the month on save)' },
  fields: [
    { key: 'period', labelZh: '期间(YYYY-MM)', labelEn: 'Period (YYYY-MM)', type: 'text', required: true, section: 'basic', list: true },
    { key: 'workshopId', labelZh: '车间', labelEn: 'Workshop', type: 'ref', ref: 'dept', required: true, section: 'basic', list: true },
    { key: 'overheadAmount', labelZh: '本次分摊制造费用(留空 = 车间制造费用余额)', labelEn: 'Overhead to Allocate (blank = workshop balance)', type: 'money', section: 'biz', span: 12 },
    { key: 'hours', labelZh: '合计工时', labelEn: 'Total Hours', type: 'number', readonly: true, section: 'biz', precision: 2 },
    { key: 'labourTotal', labelZh: '分摊人工', labelEn: 'Labour Allocated', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'overheadTotal', labelZh: '分摊制造费用', labelEn: 'Overhead Allocated', type: 'money', readonly: true, section: 'biz', list: true },
  ],
  lineColumns: [
    { key: 'orderNo', labelZh: '生产工单', labelEn: 'Production Order', type: 'text', readonly: true, width: 170 },
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', readonly: true, width: 220 },
    { key: 'hours', labelZh: '工时', labelEn: 'Hours', type: 'number', readonly: true, width: 100, precision: 2 },
    { key: 'labourAmount', labelZh: '分摊人工', labelEn: 'Labour', type: 'money', readonly: true, width: 130 },
    { key: 'overheadAmount', labelZh: '分摊制造费用', labelEn: 'Overhead', type: 'money', readonly: true, width: 130 },
  ],
  headerSchema: z.object({
    period, workshopId: z.string().min(1).max(40),
    overheadAmount: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(1e12).nullable()),
  }),
  // 明细全部由系统按报工计算,不接受前端传入
  lineSchema: z.object({}).passthrough(),
  defaults: (u) => ({ period: bizToday().slice(0, 7), workshopId: u.deptId, overheadAmount: null }),
  computeLines: async (db, h) => (await allocationLines(db, h, h.id ? String(h.id) : undefined)).lines,
  computeHeader: async (_db, h, _t, lines) => {
    const sum = (k: string) => lines.reduce((s, l) => s.add(D(l[k])), ZERO).toDecimalPlaces(2);
    const labourTotal = sum('labourAmount');
    const overheadTotal = sum('overheadAmount');
    return {
      hours: sum('hours'), labourTotal, overheadTotal, totalAmount: labourTotal.add(overheadTotal),
      // 留空时记下实际取到的车间余额,便于核对
      overheadAmount: h.overheadAmount === null || h.overheadAmount === undefined ? overheadTotal : h.overheadAmount,
    };
  },
  title: (d) => `成本分摊 ${d.period ?? ''}`.trim(),
  /** 同期同车间只能有一张(审批中 / 已审批);要有分摊明细且金额不为 0;各工单仍未完工 */
  validate: async (db, d) => {
    const ws = await db.org.findUnique({ where: { id: String(d.workshopId) }, select: { type: true } });
    if (ws?.type !== 'dept') throw new BizException('mfg.allocWorkshop');
    const dup = await db.costAllocation.findFirst({
      where: { period: String(d.period), workshopId: String(d.workshopId), id: { not: d.id }, status: { in: ['approving', 'approved'] } }, select: { docNo: true },
    });
    if (dup) throw new BizException('mfg.allocDup', 400, { period: String(d.period), docNo: dup.docNo });
    const lines = d.lines ?? [];
    if (!lines.length) throw new BizException('mfg.noHours', 400, { period: String(d.period) });
    if (!D(d.totalAmount).gt(0)) throw new BizException('mfg.allocZero');
    for (const l of lines) {
      const mo = await db.productionOrder.findUnique({ where: { id: String(l.orderId) }, select: { status: true, qty: true, completedQty: true, docNo: true } });
      if (!mo || mo.status !== 'approved' || mo.completedQty.gte(mo.qty)) throw new BizException('mfg.allocClosed', 400, { docNo: String(l.orderNo) });
    }
  },
  /** 审批通过:分到的人工 / 制造费用累加到各工单(在制品) */
  onApproved: async (db, d) => {
    for (const l of d.lines ?? []) {
      await lockRow(db, 'productionOrder', String(l.orderId));
      await db.productionOrder.update({
        where: { id: String(l.orderId) },
        data: { labourCost: { increment: D(l.labourAmount) }, overheadCost: { increment: D(l.overheadAmount) } },
      });
    }
  },
  app: mfgApp('PieChartOutlined', 7),
  launchGroup: MFG_GROUP,
};

export const MFG_COST_DEFS: DocDef[] = [workReport, costAllocation];

/** 审核核对:成本分摊 —— 各项目有人工但没有报工的(人工留在项目上没分出去)黄 */
export async function allocationFacts(db: Prisma.TransactionClient, d: DocRecord): Promise<ReviewFact[]> {
  const lines = d.lines ?? [];
  const p = String(d.period ?? '');
  if (!period.safeParse(p).success) return [];
  const code = await accountOf(db, 'mfgLabour');
  const rows = await db.voucherLine.groupBy({
    by: ['projectId'],
    where: { accountCode: code, voucher: { status: { not: 'void' }, period: p, sourceType: { not: 'production_receipt' } } },
    _sum: { debit: true, credit: true },
  });
  const covered = new Set(lines.map((l) => String(l.projectId)));
  const missed = rows.filter((r) => r.projectId && !covered.has(r.projectId) && D(r._sum.debit).sub(D(r._sum.credit)).gt(0));
  const out: ReviewFact[] = [{ level: 'ok', zh: `共 ${lines.length} 张工单、${D(d.hours).toString()} 工时参与分摊`, en: `${lines.length} orders, ${D(d.hours).toString()} hours allocated` }];
  if (missed.length) {
    const names = (await db.project.findMany({ where: { id: { in: missed.map((m) => m.projectId!) } }, select: { code: true } })).map((x) => x.code);
    out.push({ level: 'warn', zh: `项目 ${names.join('、')} 本月有直接人工但没有报工,人工未分到工单`, en: `Projects ${names.join(', ')} have labour this month but no hours reported` });
  }
  return out;
}
