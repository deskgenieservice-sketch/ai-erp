// AI 填表公共部分:接口类型、「待核对」标记的状态工具、核对小勾选
// 标记规则:AI 填过的字段记为「未核对」;用户逐个勾选或手动改了该字段即记为「已核对」;保存时带 _ai:{filled, confirmed}
// 明细行的键用行内部 key 记录,提交时再换成 lines.<行号>.<字段>(增删、移动行不会错位)
import { Checkbox } from 'antd';
import { useTranslation } from 'react-i18next';

export interface AiCandidate { value: unknown; label: string }
export interface AiField {
  key: string; label: string; value: unknown; display?: string | null;
  status: 'filled' | 'ambiguous' | 'unmatched' | 'invalid';
  evidence?: string | null; confidence?: number | null; candidates?: AiCandidate[];
}
export interface AiFillResult { docType: string; stage: string | null; header: AiField[]; lines: AiField[][]; warnings: string[]; ms?: number }

export interface AiMarks {
  /** 表头字段 key → 是否已核对 */
  header: Record<string, boolean>;
  /** 明细行内部 key → { 字段 key → 是否已核对 } */
  lines: Record<string, Record<string, boolean>>;
}
export interface AiPayload { filled: string[]; confirmed: string[] }

export const emptyMarks = (): AiMarks => ({ header: {}, lines: {} });
export const hasMarks = (m: AiMarks) => Object.keys(m.header).length > 0 || Object.keys(m.lines).length > 0;

/** 置信度统一成 0–100(接口可能给 0–1 或 0–100) */
export const confPercent = (c?: number | null) => (c === null || c === undefined ? null : Math.round(c <= 1 ? c * 100 : c));

/** 手动修改了字段:视为已核对 */
export function confirmHeaderKeys(m: AiMarks, keys: string[]): AiMarks {
  const hit = keys.filter((k) => m.header[k] === false);
  return hit.length ? { ...m, header: { ...m.header, ...Object.fromEntries(hit.map((k) => [k, true])) } } : m;
}
export function confirmLineFields(m: AiMarks, lineKey: string, fields: string[]): AiMarks {
  const cur = m.lines[lineKey];
  const hit = cur ? fields.filter((k) => cur[k] === false) : [];
  return hit.length ? { ...m, lines: { ...m.lines, [lineKey]: { ...cur, ...Object.fromEntries(hit.map((k) => [k, true])) } } } : m;
}
/** 整行一次勾选 / 取消 */
export function setLineConfirmed(m: AiMarks, lineKey: string, ok: boolean): AiMarks {
  const cur = m.lines[lineKey];
  if (!cur) return m;
  return { ...m, lines: { ...m.lines, [lineKey]: Object.fromEntries(Object.keys(cur).map((k) => [k, ok])) } };
}
export const lineAllConfirmed = (m: AiMarks, lineKey: string) => Object.values(m.lines[lineKey] ?? {}).every(Boolean);

/** 转成接口要的 _ai(只计仍存在的明细行) */
export function toAiPayload(m: AiMarks, lines: { key: string }[]): AiPayload {
  const filled: string[] = [];
  const confirmed: string[] = [];
  for (const [k, ok] of Object.entries(m.header)) { filled.push(k); if (ok) confirmed.push(k); }
  lines.forEach((l, i) => {
    for (const [f, ok] of Object.entries(m.lines[l.key] ?? {})) { filled.push(`lines.${i}.${f}`); if (ok) confirmed.push(`lines.${i}.${f}`); }
  });
  return { filled, confirmed };
}

/** 从暂存稿里的 _ai 还原标记;lineKeys 为按行号排列的明细行内部 key */
export function fromAiPayload(ai: Partial<AiPayload> | undefined, lineKeys: string[]): AiMarks {
  const m = emptyMarks();
  const done = new Set(ai?.confirmed ?? []);
  for (const k of ai?.filled ?? []) {
    const hit = /^lines\.(\d+)\.(.+)$/.exec(k);
    if (!hit) { m.header[k] = done.has(k); continue; }
    const lk = lineKeys[Number(hit[1])];
    if (lk) (m.lines[lk] ??= {})[hit[2]] = done.has(k);
  }
  return m;
}

/** 核对小勾选:未勾显示「待核对」,勾上显示「已核对」 */
export function AiCheck({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <Checkbox checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ fontSize: 12 }}>
      <span style={{ color: checked ? 'var(--ant-color-success, #52c41a)' : 'var(--ant-color-warning, #faad14)' }}>{checked ? t('p5.ai.checked') : t('p5.ai.toCheck')}</span>
    </Checkbox>
  );
}
