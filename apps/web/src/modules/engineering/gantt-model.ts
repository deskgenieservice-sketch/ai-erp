// 甘特图数据模型:进度计划明细(按 WBS 编码表示层级、前置任务文本)⇄ 甘特图任务树与依赖连线
// 约定:明细的计划完成日为「当天结束」(含),甘特图的 end 为次日 0 点(不含);汇总任务的日期 / 完成 % / 权重由下级推算
import dayjs from 'dayjs';

export interface PlanLine {
  id?: string; wbsCode?: string | null; name: string; planStart: string; planEnd: string; weight: number;
  predecessors?: string | null; milestone?: boolean; actualPct?: number; actualStart?: string | null; actualEnd?: string | null; remark?: string | null;
}
export interface GTask {
  id: string; text: string; start: Date; end: Date; progress: number; type: 'task' | 'summary' | 'milestone'; parent: string | 0; open: boolean;
  wbs: string; weight: number; preds: string; lineId?: string; actualStart?: string | null; actualEnd?: string | null; remark?: string | null;
}
export interface GLink { id: string; source: string; target: string; type: 'e2s' | 's2s' | 'e2e' | 's2e'; lag?: number }

const TYPE_TO_LINK = { FS: 'e2s', SS: 's2s', FF: 'e2e', SF: 's2e' } as const;
const LINK_TO_TYPE: Record<string, string> = { e2s: 'FS', s2s: 'SS', e2e: 'FF', s2e: 'SF' };

export const toDate = (iso: string) => dayjs(iso).startOf('day').toDate();
export const toIso = (d: Date) => dayjs(d).format('YYYY-MM-DD');
/** 甘特图 end(不含)→ 计划完成日(含) */
export const endToIso = (end: Date, start: Date) => toIso(dayjs(end).subtract(1, 'day').isBefore(dayjs(start)) ? start : dayjs(end).subtract(1, 'day').toDate());

let seq = 0;
export const newTaskId = () => `t${Date.now().toString(36)}${(seq++).toString(36)}`;

export function parsePreds(text?: string | null) {
  if (!text) return [];
  return text.split(/[,，;；\s]+/).filter(Boolean).flatMap((tok) => {
    const m = tok.trim().match(/^([0-9A-Za-z.\-]+?)(FS|SS|FF|SF)?([+-]\d+(?:\.\d+)?)?d?$/i);
    return m ? [{ wbs: m[1], type: (m[2]?.toUpperCase() ?? 'FS') as keyof typeof TYPE_TO_LINK, lag: m[3] ? Number(m[3]) : 0 }] : [];
  });
}

/** 明细 → 甘特图任务与连线(层级按 WBS 编码前缀) */
export function linesToGantt(lines: PlanLine[]): { tasks: GTask[]; links: GLink[] } {
  const codes = lines.map((l) => l.wbsCode ?? '');
  const idOf = new Map<string, string>();
  const tasks: GTask[] = lines.map((l, i) => {
    const id = l.id ?? newTaskId();
    if (l.wbsCode) idOf.set(l.wbsCode, id);
    const parentCode = codes.filter((c) => c && l.wbsCode && l.wbsCode.startsWith(`${c}.`)).sort((a, b) => b.length - a.length)[0];
    const hasKids = !!l.wbsCode && codes.some((c) => c.startsWith(`${l.wbsCode}.`));
    const start = toDate(l.planStart);
    return {
      id, text: l.name, start, end: l.milestone ? start : dayjs(l.planEnd).add(1, 'day').startOf('day').toDate(), progress: Number(l.actualPct ?? 0),
      type: hasKids ? 'summary' : l.milestone ? 'milestone' : 'task', parent: 0 as string | 0, open: true,
      wbs: l.wbsCode ?? String(i + 1), weight: Number(l.weight ?? 0), preds: l.predecessors ?? '', lineId: l.id,
      actualStart: l.actualStart, actualEnd: l.actualEnd, remark: l.remark, _parentCode: parentCode,
    } as GTask & { _parentCode?: string };
  });
  for (const t of tasks as (GTask & { _parentCode?: string })[]) {
    t.parent = t._parentCode ? idOf.get(t._parentCode) ?? 0 : 0;
    delete t._parentCode;
  }
  const links: GLink[] = [];
  for (const t of tasks) {
    for (const p of parsePreds(t.preds)) {
      const src = idOf.get(p.wbs);
      if (src && src !== t.id) links.push({ id: `${src}-${t.id}`, source: src, target: t.id, type: TYPE_TO_LINK[p.type], ...(p.lag ? { lag: p.lag } : {}) });
    }
  }
  return { tasks: recalc(tasks), links };
}

/** 树形顺序(先序)+ 重新编 WBS;返回按显示顺序的任务 */
export function ordered(tasks: GTask[]) {
  const kids = new Map<string | 0, GTask[]>();
  for (const t of tasks) kids.set(t.parent || 0, [...(kids.get(t.parent || 0) ?? []), t]);
  const out: GTask[] = [];
  const walk = (pid: string | 0, prefix: string) => {
    (kids.get(pid) ?? []).forEach((t, i) => {
      const wbs = prefix ? `${prefix}.${i + 1}` : String(i + 1);
      out.push({ ...t, wbs });
      walk(t.id, wbs);
    });
  };
  walk(0, '');
  return out;
}

/** 汇总任务:日期取下级最早开始 / 最晚完成,权重 = 下级合计,完成 % = 下级按权重加权 */
export function recalc(tasks: GTask[]): GTask[] {
  const byId = new Map(tasks.map((t) => [t.id, { ...t }]));
  const kids = new Map<string, GTask[]>();
  for (const t of byId.values()) if (t.parent) kids.set(String(t.parent), [...(kids.get(String(t.parent)) ?? []), t]);
  const visit = (t: GTask): GTask => {
    const ch = kids.get(t.id);
    if (!ch?.length) { if (t.type === 'summary') t.type = 'task'; return t; }
    const done = ch.map(visit);
    t.type = 'summary';
    t.start = new Date(Math.min(...done.map((c) => c.start.getTime())));
    t.end = new Date(Math.max(...done.map((c) => c.end.getTime())));
    t.weight = Math.round(done.reduce((s, c) => s + c.weight, 0) * 100) / 100;
    t.progress = t.weight ? Math.round((done.reduce((s, c) => s + c.weight * c.progress, 0) / t.weight) * 100) / 100 : 0;
    return t;
  };
  for (const t of byId.values()) if (!t.parent) visit(t);
  return tasks.map((t) => byId.get(t.id)!);
}

/** 甘特图 → 明细(重新编 WBS、按连线生成前置任务文本;汇总任务权重为 0) */
export function ganttToLines(tasks: GTask[], links: GLink[]): PlanLine[] {
  const list = ordered(recalc(tasks));
  const wbsOf = new Map(list.map((t) => [t.id, t.wbs]));
  return list.map((t) => {
    const preds = links.filter((l) => l.target === t.id && wbsOf.has(l.source)).map((l) => {
      const type = LINK_TO_TYPE[l.type] ?? 'FS';
      const lag = Number(l.lag ?? 0);
      return `${wbsOf.get(l.source)}${type === 'FS' && !lag ? '' : type}${lag ? (lag > 0 ? `+${lag}` : `${lag}`) : ''}`;
    }).join(',');
    return {
      ...(t.lineId ? { id: t.lineId } : {}),
      wbsCode: t.wbs, name: t.text, planStart: toIso(t.start), planEnd: t.type === 'milestone' ? toIso(t.start) : endToIso(t.end, t.start),
      weight: t.type === 'summary' ? 0 : t.weight, predecessors: preds || null, milestone: t.type === 'milestone', remark: t.remark ?? null,
    };
  });
}

/** 截至某日按计划应完成的 %(单任务) */
export function plannedPct(t: { start: Date; end: Date }, asOf = new Date()) {
  const a = asOf.getTime(); const s = t.start.getTime(); const e = Math.max(t.end.getTime(), s + 1);
  return a >= e ? 100 : a <= s ? 0 : Math.round(((a - s) / (e - s)) * 10000) / 100;
}
