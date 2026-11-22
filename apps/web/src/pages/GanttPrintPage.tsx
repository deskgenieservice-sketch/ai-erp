// 甘特图打印 / 另存为 PDF:横版 A3(默认)或 A4,任务表 + 横道图,依赖箭头、里程碑、今天线;行多时自动分页、每页重复表头
// 打开后自动调起浏览器打印,目标选「另存为 PDF」即得 PDF 文件。任何状态的计划版本都可打印。
import dayjs from 'dayjs';
import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router';
import { api } from '../api/client';
import { pickName } from '../utils/format';
import { useMasterdata } from '../utils/masterdata';
import { useApi } from '../utils/useApi';
import { GTask, linesToGantt, ordered, PlanLine, plannedPct, recalc } from '../modules/engineering/gantt-model';

const PAPER = { A3: { w: 1587, h: 1123 }, A4: { w: 1123, h: 794 } } as const;
const MARGIN = 28;
const ROW = 22;
const HEAD = 58; // 标题区
const SCALE = 36; // 时间刻度
const FOOT = 24;
const COLS = [
  { key: 'wbs', w: 46 }, { key: 'name', w: 0 }, { key: 'dur', w: 36 }, { key: 'start', w: 64 }, { key: 'end', w: 64 }, { key: 'pct', w: 42 },
] as const;

interface PlanDoc { docNo: string; version?: string | null; status: string; projectId: string; isActive?: boolean; actualPct?: number; lines: PlanLine[] }

export default function GanttPrintPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [params] = useSearchParams();
  const size = params.get('size') === 'A4' ? 'A4' : 'A3';
  const md = useMasterdata();
  const doc = useApi(() => api<PlanDoc>(`/biz/schedule_plan/${id}`), [id]);
  const printed = useRef(false);

  const tasks = useMemo(() => (doc.data ? ordered(recalc(linesToGantt(doc.data.lines).tasks)) : []), [doc.data]);
  const links = useMemo(() => (doc.data ? linesToGantt(doc.data.lines).links : []), [doc.data]);
  useEffect(() => {
    if (!doc.data || !md || printed.current) return;
    printed.current = true;
    const timer = setTimeout(() => window.print(), 600);
    return () => clearTimeout(timer);
  }, [doc.data, md]);
  if (!doc.data || !md) return <div style={{ padding: 24 }}>{t('common.loading')}</div>;

  const paper = PAPER[size];
  const W = paper.w - MARGIN * 2;
  const H = paper.h - MARGIN * 2;
  const nameW = size === 'A3' ? 260 : 190;
  const colW = COLS.map((c) => (c.key === 'name' ? nameW : c.w));
  const tableW = colW.reduce((a, b) => a + b, 0);
  const chartW = W - tableW;
  const perPage = Math.floor((H - HEAD - SCALE - FOOT) / ROW);
  const pages: GTask[][] = [];
  for (let i = 0; i < tasks.length; i += perPage) pages.push(tasks.slice(i, i + perPage));

  // 时间轴:计划起止所在月份的首尾
  const t0 = dayjs(Math.min(...tasks.map((x) => x.start.getTime()))).startOf('month');
  const t1 = dayjs(Math.max(...tasks.map((x) => x.end.getTime()))).endOf('month').add(1, 'day').startOf('day');
  const span = t1.diff(t0, 'day');
  const xOf = (d: Date | dayjs.Dayjs) => tableW + (dayjs(d).diff(t0, 'day', true) / span) * chartW;
  const months: dayjs.Dayjs[] = [];
  for (let m = t0; m.isBefore(t1); m = m.add(1, 'month')) months.push(m);
  const showWeeks = span <= 200;
  const weeks: dayjs.Dayjs[] = [];
  if (showWeeks) for (let w = t0.add((8 - t0.day()) % 7, 'day'); w.isBefore(t1); w = w.add(7, 'day')) weeks.push(w);
  const today = dayjs().startOf('day');
  const project = md.projects.find((p) => p.id === doc.data!.projectId);
  const title = `${project ? `${project.code} ${pickName(project)}` : ''}  ${t('gt.planTitle')} ${doc.data.version || doc.data.docNo}`;
  const leaves = tasks.filter((x) => x.type === 'task');
  const wsum = leaves.reduce((s, x) => s + x.weight, 0) || 1;
  const planned = Math.round(leaves.reduce((s, x) => s + x.weight * plannedPct(x), 0) / wsum * 100) / 100;
  const actual = Math.round(leaves.reduce((s, x) => s + x.weight * x.progress, 0) / wsum * 100) / 100;
  const headers = [t('gt.wbs'), t('gt.task'), t('gt.duration'), t('gt.start'), t('gt.finish'), t('gt.done')];
  const colX = colW.map((_, i) => colW.slice(0, i).reduce((a, b) => a + b, 0));
  const finish = (x: GTask) => (x.type === 'milestone' ? x.start : dayjs(x.end).subtract(1, 'day').toDate());
  const dur = (x: GTask) => (x.type === 'milestone' ? 0 : dayjs(x.end).diff(x.start, 'day'));

  return (
    <div className="gantt-print">
      <style>{`
        @page { size: ${size} landscape; margin: 0; }
        html, body { background: #fff !important; margin: 0; }
        .gantt-print .page { width: ${paper.w}px; height: ${paper.h}px; padding: ${MARGIN}px; box-sizing: border-box; page-break-after: always; break-after: page; }
        .gantt-print .page:last-child { page-break-after: auto; break-after: auto; }
        .gantt-print text { font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif; }
        @media screen { body { background: #e5e5e5 !important; } .gantt-print .page { margin: 12px auto; background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.2); } }
      `}</style>
      {pages.map((rows, pi) => {
        const top = HEAD + SCALE;
        const rowY = new Map(rows.map((x, i) => [x.id, top + i * ROW]));
        return (
          <div className="page" key={pi}>
            <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} fontSize={11}>
              {/* 标题 */}
              <text x={0} y={20} fontSize={18} fontWeight={600}>{title}</text>
              <text x={0} y={42} fill="#555">
                {`${t('gt.status')}:${t(`doc.status.${doc.data!.status}`, { defaultValue: doc.data!.status })}${doc.data!.isActive ? ` · ${t('gt.active')}` : ''}   ${t('gt.span')}:${dayjs(tasks[0]?.start).format('YYYY-MM-DD')} ~ ${dayjs(Math.max(...tasks.map((x) => finish(x).getTime()))).format('YYYY-MM-DD')}   ${t('gt.asOf', { date: today.format('YYYY-MM-DD') })}:${t('gt.plannedPct')} ${planned}% / ${t('gt.actualPct')} ${actual}%`}
              </text>
              {/* 表头与刻度 */}
              <rect x={0} y={HEAD} width={W} height={SCALE} fill="#f0f5ff" stroke="#bfbfbf" />
              {headers.map((h, i) => (
                <text key={h} x={colX[i] + 4} y={HEAD + SCALE / 2 + 4} fontWeight={600}>{h}</text>
              ))}
              {colX.slice(1).map((x) => <line key={x} x1={x} x2={x} y1={HEAD} y2={top + rows.length * ROW} stroke="#d9d9d9" />)}
              <line x1={tableW} x2={tableW} y1={HEAD} y2={top + rows.length * ROW} stroke="#8c8c8c" />
              {months.map((m) => (
                <g key={m.format('YYYY-MM')}>
                  <line x1={xOf(m)} x2={xOf(m)} y1={HEAD} y2={top + rows.length * ROW} stroke="#d9d9d9" />
                  <text x={xOf(m) + 3} y={HEAD + 14} fill="#333">{m.format(months.length > 18 ? 'YY-MM' : 'YYYY-MM')}</text>
                </g>
              ))}
              {weeks.map((w) => <text key={w.format('MMDD')} x={xOf(w) + 2} y={HEAD + 30} fill="#888" fontSize={9}>{w.format('D')}</text>)}
              {/* 任务行 */}
              {rows.map((x, i) => {
                const y = top + i * ROW;
                const level = x.wbs.split('.').length - 1;
                const sum = x.type === 'summary';
                const behind = x.type === 'task' && plannedPct(x) - x.progress > 10;
                const bx = xOf(x.start); const bw = Math.max(2, xOf(x.end) - bx);
                return (
                  <g key={x.id}>
                    {i % 2 === 1 && <rect x={0} y={y} width={W} height={ROW} fill="#fafafa" />}
                    <line x1={0} x2={W} y1={y + ROW} y2={y + ROW} stroke="#f0f0f0" />
                    <text x={colX[0] + 4} y={y + 15}>{x.wbs}</text>
                    <text x={colX[1] + 4 + level * 10} y={y + 15} fontWeight={sum ? 600 : 400} fill={behind ? '#cf1322' : '#000'}>
                      {(x.type === 'milestone' ? '◆ ' : '') + (x.text.length > (nameW - level * 10) / 11 ? `${x.text.slice(0, Math.floor((nameW - level * 10) / 11) - 1)}…` : x.text)}
                    </text>
                    <text x={colX[2] + colW[2] - 4} y={y + 15} textAnchor="end">{dur(x)}</text>
                    <text x={colX[3] + 4} y={y + 15}>{dayjs(x.start).format('YY-MM-DD')}</text>
                    <text x={colX[4] + 4} y={y + 15}>{dayjs(finish(x)).format('YY-MM-DD')}</text>
                    <text x={colX[5] + colW[5] - 4} y={y + 15} textAnchor="end">{Math.round(x.progress)}%</text>
                    {x.type === 'milestone' ? (
                      <path d={`M ${bx} ${y + 5} l 6 6 l -6 6 l -6 -6 z`} fill="#000" />
                    ) : sum ? (
                      <path d={`M ${bx} ${y + 7} h ${bw} v 8 l -4 -4 h ${-(bw - 8)} l -4 4 z`} fill="#262626" />
                    ) : (
                      <g>
                        <rect x={bx} y={y + 5} width={bw} height={12} rx={2} fill="#bfbfbf" />
                        <rect x={bx} y={y + 5} width={(bw * x.progress) / 100} height={12} rx={2} fill={behind ? '#fa8c16' : '#52c41a'} />
                      </g>
                    )}
                  </g>
                );
              })}
              {/* 依赖箭头(同一页内) */}
              {links.map((l) => {
                const s = rows.find((x) => x.id === l.source); const d = rows.find((x) => x.id === l.target);
                if (!s || !d) return null;
                const sx = l.type === 's2s' || l.type === 's2e' ? xOf(s.start) : xOf(s.end);
                const dx = l.type === 'e2e' || l.type === 's2e' ? xOf(d.end) : xOf(d.start);
                const sy = rowY.get(s.id)! + 11; const dy = rowY.get(d.id)! + 11;
                const mid = Math.max(sx, dx - 8);
                return (
                  <g key={l.id} stroke="#1677ff" fill="none" strokeWidth={1}>
                    <path d={`M ${sx} ${sy} H ${mid} V ${dy} H ${dx - 3}`} />
                    <path d={`M ${dx - 6} ${dy - 3} L ${dx} ${dy} L ${dx - 6} ${dy + 3} z`} fill="#1677ff" />
                  </g>
                );
              })}
              {/* 今天线 */}
              {!today.isBefore(t0) && today.isBefore(t1) && (
                <g>
                  <line x1={xOf(today)} x2={xOf(today)} y1={HEAD} y2={top + rows.length * ROW} stroke="#f5222d" strokeDasharray="4 3" />
                  <text x={xOf(today) + 3} y={top + rows.length * ROW + 12} fill="#f5222d" fontSize={10}>{t('gantt.today')}</text>
                </g>
              )}
              {/* 页脚:图例与页码 */}
              <g transform={`translate(0, ${H - 8})`} fill="#555">
                <rect x={0} y={-9} width={18} height={9} fill="#bfbfbf" /><text x={22} y={0}>{t('gt.lgPlan')}</text>
                <rect x={70} y={-9} width={18} height={9} fill="#52c41a" /><text x={92} y={0}>{t('gt.lgDone')}</text>
                <rect x={150} y={-9} width={18} height={9} fill="#fa8c16" /><text x={172} y={0}>{t('gt.lgBehind')}</text>
                <path d="M 250 -9 l 5 5 l -5 5 l -5 -5 z" fill="#000" /><text x={260} y={0}>{t('gt.milestone')}</text>
                <text x={W} y={0} textAnchor="end">{t('gt.page', { n: pi + 1, total: pages.length })}  ·  {t('gt.printedAt', { date: dayjs().format('YYYY-MM-DD HH:mm') })}</text>
              </g>
            </svg>
          </div>
        );
      })}
    </div>
  );
}
