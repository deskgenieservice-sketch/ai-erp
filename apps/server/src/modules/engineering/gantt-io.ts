// ============================================================
// 进度计划(甘特图)的导入导出
//   层级:按 WBS 编码(1 / 1.1 / 1.1.2)推出上下级;有下级的是汇总任务,权重为 0,日期 / 完成 % 由下级汇总
//   前置任务:文本「1.2FS+2」(类型 FS/SS/FF/SF,滞后天数可正可负),多个用逗号分隔
//   导出:Excel(任务表 + 按周的横道)、MS Project XML(MSPDI,MS Project「打开」即可);导入:MS Project 另存为的 XML
// ============================================================
import ExcelJS from 'exceljs';
import { BizException } from '../../common/http';

const DAY = 864e5;
export interface PlanTask {
  wbsCode: string | null; name: string; planStart: Date; planEnd: Date; weight: number;
  actualPct?: number; actualStart?: Date | null; actualEnd?: Date | null; predecessors?: string | null; milestone?: boolean;
}
export type LinkType = 'FS' | 'SS' | 'FF' | 'SF';
export interface Pred { wbs: string; type: LinkType; lag: number }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const days = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY) + 1;

/** WBS 编码集合中有下级的(汇总任务) */
export function summaryCodes(tasks: { wbsCode: string | null }[]) {
  const codes = tasks.map((t) => t.wbsCode).filter((c): c is string => !!c);
  return new Set(codes.filter((c) => codes.some((x) => x !== c && x.startsWith(`${c}.`))));
}

export function parsePreds(text: string | null | undefined): Pred[] {
  if (!text) return [];
  return text.split(/[,，;；\s]+/).filter(Boolean).map((tok) => {
    const m = tok.trim().match(/^([0-9A-Za-z.\-]+?)(FS|SS|FF|SF)?([+-]\d+(?:\.\d+)?)?d?$/i);
    if (!m) throw new BizException('eng.spPred', 400, { text: tok });
    return { wbs: m[1], type: (m[2]?.toUpperCase() ?? 'FS') as LinkType, lag: m[3] ? Number(m[3]) : 0 };
  });
}

export const formatPreds = (list: Pred[]) => list.map((p) => `${p.wbs}${p.type === 'FS' && !p.lag ? '' : p.type}${p.lag ? (p.lag > 0 ? `+${p.lag}` : `${p.lag}`) : ''}`).join(',');

/** 截至某日按计划应完成的 %(单任务) */
const plannedRatio = (t: PlanTask, asOf: Date) => {
  const end = t.planEnd.getTime() + DAY;
  return asOf.getTime() >= end ? 1 : asOf.getTime() < t.planStart.getTime() ? 0 : (asOf.getTime() - t.planStart.getTime()) / (end - t.planStart.getTime());
};

// ---------------- Excel ----------------

export async function planToExcel(title: string, tasks: PlanTask[], asOf: Date): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('进度计划');
  const sums = summaryCodes(tasks);
  const head = ['WBS', '任务名称', '工期(天)', '计划开始', '计划完成', '前置任务', '权重(%)', '计划完成(%)', '实际完成(%)', '实际开始', '实际完成'];
  const minD = new Date(Math.min(...tasks.map((t) => t.planStart.getTime())));
  const maxD = new Date(Math.max(...tasks.map((t) => t.planEnd.getTime())));
  // 横道按周(超过两年按月)
  const byMonth = days(minD, maxD) > 730;
  const cols: Date[] = [];
  const cur = new Date(Date.UTC(minD.getUTCFullYear(), minD.getUTCMonth(), byMonth ? 1 : minD.getUTCDate() - ((minD.getUTCDay() + 6) % 7)));
  while (cur <= maxD && cols.length < 160) {
    cols.push(new Date(cur));
    if (byMonth) cur.setUTCMonth(cur.getUTCMonth() + 1); else cur.setUTCDate(cur.getUTCDate() + 7);
  }
  ws.addRow([title]).font = { bold: true, size: 14 };
  ws.addRow([`截至 ${iso(asOf)}`]);
  const hr = ws.addRow([...head, ...cols.map((d) => (byMonth ? d.toISOString().slice(0, 7) : d.toISOString().slice(5, 10)))]);
  hr.font = { bold: true };
  hr.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4FF' } }; c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }; });
  for (const t of tasks) {
    const isSum = !!t.wbsCode && sums.has(t.wbsCode);
    const level = t.wbsCode ? t.wbsCode.split('.').length - 1 : 0;
    const row = ws.addRow([
      t.wbsCode ?? '', `${'  '.repeat(level)}${t.milestone ? '◆ ' : ''}${t.name}`, t.milestone ? 0 : days(t.planStart, t.planEnd), iso(t.planStart), iso(t.planEnd),
      t.predecessors ?? '', isSum ? null : t.weight, Math.round(plannedRatio(t, asOf) * 10000) / 100, t.actualPct ?? 0,
      t.actualStart ? iso(t.actualStart) : '', t.actualEnd ? iso(t.actualEnd) : '',
    ]);
    if (isSum) row.font = { bold: true };
    cols.forEach((c, i) => {
      const next = new Date(c);
      if (byMonth) next.setUTCMonth(next.getUTCMonth() + 1); else next.setUTCDate(next.getUTCDate() + 7);
      if (t.planStart < next && t.planEnd >= c) {
        // 已完成部分(按完成 % 折算到计划工期)标绿,其余标灰;汇总任务深灰;落后标橙
        const doneEnd = new Date(t.planStart.getTime() + ((t.planEnd.getTime() - t.planStart.getTime() + DAY) * (t.actualPct ?? 0)) / 100);
        const behind = (t.actualPct ?? 0) / 100 + 0.1 < plannedRatio(t, asOf);
        const color = isSum ? 'FF8C8C8C' : c < doneEnd ? 'FF52C41A' : behind && c < asOf ? 'FFFA8C16' : 'FFBFBFBF';
        row.getCell(head.length + i + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      }
    });
  }
  [8, 36, 9, 11, 11, 12, 8, 10, 10, 11, 11].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  cols.forEach((_, i) => { ws.getColumn(head.length + i + 1).width = byMonth ? 8 : 6; });
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 3 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------------- MS Project XML(MSPDI)----------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TYPE_CODE: Record<LinkType, number> = { FF: 0, FS: 1, SF: 2, SS: 3 };
const CODE_TYPE: Record<string, LinkType> = { 0: 'FF', 1: 'FS', 2: 'SF', 3: 'SS' };

export function planToMspdi(title: string, tasks: PlanTask[]): string {
  const sums = summaryCodes(tasks);
  const uid = new Map<string, number>();
  tasks.forEach((t, i) => { if (t.wbsCode) uid.set(t.wbsCode, i + 1); });
  const minD = new Date(Math.min(...tasks.map((t) => t.planStart.getTime())));
  const xmlTasks = tasks.map((t, i) => {
    const level = t.wbsCode ? t.wbsCode.split('.').length : 1;
    const d = t.milestone ? 0 : days(t.planStart, t.planEnd);
    const preds = parsePreds(t.predecessors).filter((p) => uid.has(p.wbs)).map((p) =>
      `<PredecessorLink><PredecessorUID>${uid.get(p.wbs)}</PredecessorUID><Type>${TYPE_CODE[p.type]}</Type><LinkLag>${Math.round(p.lag * 4800)}</LinkLag><LagFormat>7</LagFormat></PredecessorLink>`).join('');
    return `<Task><UID>${i + 1}</UID><ID>${i + 1}</ID><Name>${esc(t.name)}</Name>${t.wbsCode ? `<WBS>${esc(t.wbsCode)}</WBS><OutlineNumber>${esc(t.wbsCode)}</OutlineNumber>` : ''}<OutlineLevel>${level}</OutlineLevel>`
      + `<Manual>1</Manual><Start>${iso(t.planStart)}T08:00:00</Start><Finish>${iso(t.milestone ? t.planStart : t.planEnd)}T${t.milestone ? '08' : '17'}:00:00</Finish>`
      + `<Duration>PT${d * 8}H0M0S</Duration><DurationFormat>7</DurationFormat><Milestone>${t.milestone ? 1 : 0}</Milestone><Summary>${t.wbsCode && sums.has(t.wbsCode) ? 1 : 0}</Summary>`
      + `<PercentComplete>${Math.round(t.actualPct ?? 0)}</PercentComplete>${t.actualStart ? `<ActualStart>${iso(t.actualStart)}T08:00:00</ActualStart>` : ''}${t.actualEnd ? `<ActualFinish>${iso(t.actualEnd)}T17:00:00</ActualFinish>` : ''}${preds}</Task>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
<Name>${esc(title)}</Name><Title>${esc(title)}</Title><ScheduleFromStart>1</ScheduleFromStart><StartDate>${iso(minD)}T08:00:00</StartDate>
<MinutesPerDay>480</MinutesPerDay><MinutesPerWeek>3360</MinutesPerWeek><DaysPerMonth>30</DaysPerMonth><DurationFormat>7</DurationFormat><NewTasksAreManual>1</NewTasksAreManual>
<Tasks>
${xmlTasks}
</Tasks>
</Project>
`;
}

const tag = (block: string, name: string) => block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? null;
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const dateOf = (s: string | null) => (s ? new Date(`${s.slice(0, 10)}T00:00:00.000Z`) : null);

/** 解析 MS Project 另存为的 XML:返回进度计划明细(叶子任务按工期分摊权重,合计 100) */
export function mspdiToPlan(xml: string) {
  if (!/<Project[\s>]/.test(xml) || !/<Tasks>/.test(xml)) throw new BizException('eng.mspdiFormat');
  const blocks = [...xml.matchAll(/<Task>([\s\S]*?)<\/Task>/g)].map((m) => m[1]);
  type Row = { uid: string; wbs: string; name: string; start: Date; end: Date; milestone: boolean; pct: number; preds: { uid: string; type: LinkType; lag: number }[] };
  const rows: Row[] = [];
  for (const b of blocks) {
    const level = Number(tag(b, 'OutlineLevel') ?? 1);
    const name = tag(b, 'Name');
    const start = dateOf(tag(b, 'Start')); const end = dateOf(tag(b, 'Finish'));
    if (level === 0 || !name || !start || !end || tag(b, 'IsNull') === '1') continue;
    const preds = [...b.matchAll(/<PredecessorLink>([\s\S]*?)<\/PredecessorLink>/g)].map((m) => ({
      uid: tag(m[1], 'PredecessorUID') ?? '', type: CODE_TYPE[tag(m[1], 'Type') ?? '1'] ?? 'FS', lag: Math.round(Number(tag(m[1], 'LinkLag') ?? 0) / 4800),
    }));
    rows.push({
      uid: tag(b, 'UID') ?? '', wbs: tag(b, 'OutlineNumber') ?? tag(b, 'WBS') ?? String(rows.length + 1), name: unesc(name).slice(0, 200),
      start, end: end < start ? start : end, milestone: tag(b, 'Milestone') === '1', pct: Number(tag(b, 'PercentComplete') ?? 0), preds,
    });
  }
  if (!rows.length) throw new BizException('eng.mspdiFormat');
  if (rows.length > 2000) throw new BizException('doc.importTooMany', 400, { max: 2000 });
  const byUid = new Map(rows.map((r) => [r.uid, r.wbs]));
  const sums = summaryCodes(rows.map((r) => ({ wbsCode: r.wbs })));
  const leaves = rows.filter((r) => !sums.has(r.wbs) && !r.milestone);
  const total = leaves.reduce((s, r) => s + days(r.start, r.end), 0) || 1;
  // 权重按工期分摊,保留两位小数,尾差补到最长的任务上
  const weights = new Map(leaves.map((r) => [r.wbs, Math.floor((days(r.start, r.end) / total) * 10000) / 100]));
  const diff = Math.round((100 - [...weights.values()].reduce((a, b) => a + b, 0)) * 100) / 100;
  if (leaves.length) {
    const longest = leaves.reduce((m, r) => (days(r.start, r.end) > days(m.start, m.end) ? r : m), leaves[0]);
    weights.set(longest.wbs, Math.round((weights.get(longest.wbs)! + diff) * 100) / 100);
  }
  return rows.map((r) => ({
    wbsCode: r.wbs, name: r.name, planStart: iso(r.start), planEnd: iso(r.milestone ? r.start : r.end), milestone: r.milestone,
    weight: weights.get(r.wbs) ?? 0,
    predecessors: formatPreds(r.preds.filter((p) => byUid.has(p.uid)).map((p) => ({ wbs: byUid.get(p.uid)!, type: p.type, lag: p.lag }))) || null,
    importedPct: r.pct,
  }));
}
