// ============================================================
// 明细导入(工程量清单等):固定模板直接按列读;其他格式先按表头别名认列,认不出再请 AI 只看表头和前几行给出「列 → 字段」对应;
// 所有数字一律由程序按列读取,AI 不生成任何数值。结果只返回预览,不写库——前端核对后放进明细,随单据保存时再统一校验。
//   模板两种:国内清单(中文表头)/ 国外清单(英文 BOQ 表头);认不出的列可作为自定义列带入(单据开启 customColumns 时)
//   章节:清单编码分级(01 / 01.01)或只有名称没有量价的行视为章节标题;小计 / 合计 / Carried to Summary 等行跳过
//   多个工作表(国外 BOQ 常见每个 Bill 一张表)逐表读取,表名作为章节前缀
// ============================================================
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { setAiTag, type LlmService } from '../ai/llm.service';
import type { DocDef, FieldMeta } from './doc-def';

export type TemplateStyle = 'cn' | 'intl';
const MAX_ROWS = 5000;
const HEADER_SCAN_ROWS = 30;

interface Issue { sheet: string; row: number; kind: 'amountMismatch' | 'noUnit' | 'badNumber' | 'dupCode' | 'noName'; detail: string }
export interface ImportResult {
  mode: 'template' | 'auto' | 'ai';
  sheets: { name: string; headerRow: number; items: number }[];
  mapping: { sheet: string; column: string; header: string; key: string | null }[];
  lines: Record<string, unknown>[];
  extraColumns: { key: string; label: string }[];
  sections: { name: string; items: number; amount: number }[];
  total: number;
  skipped: number;
  issues: Issue[];
}

/** 可导入的明细列:非只读列 + 合价(用于核对) */
function importCols(def: DocDef): FieldMeta[] {
  return (def.lineColumns ?? []).filter((c) => !c.readonly || c.key === 'amount').filter((c) => !c.ref);
}

const norm = (s: string) => s.toLowerCase().replace(/[(（][^)）]*[)）]/g, '').replace(/[\s:：_\-./\\·*#]/g, '');

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if ('richText' in v) return v.richText.map((r) => r.text).join('').trim();
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v) return String(v.text).trim();
    return '';
  }
  return String(v).trim();
}

function cellNum(v: ExcelJS.CellValue): number | null {
  const t = cellText(v).replace(/[,\s₦$¥€£]/g, '').replace(/^\((.*)\)$/, '-$1');
  if (!t || t === '-') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

const colLetter = (i: number) => { let s = ''; let n = i; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

// ---------------- 模板 ----------------

export async function buildTemplate(def: DocDef, style: TemplateStyle): Promise<Buffer> {
  const cols = importCols(def);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(style === 'cn' ? '清单' : 'BOQ');
  ws.addRow(cols.map((c) => (style === 'cn' ? c.labelZh : c.labelEn)));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4FF' } };
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = Math.max(10, Math.round((c.width ?? 120) / 7)); });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const help = wb.addWorksheet(style === 'cn' ? '填写说明' : 'Notes');
  const notes = style === 'cn'
    ? [
      '1. 在「清单」表第 2 行起逐行填写,表头不要改动;可在最右侧增加列,导入时会作为自定义列带入。',
      '2. 章节:可在「章节」列填写(如 01 土建工程 / 01.01 土方工程),也可单独一行只填编码和名称、不填量价,作为章节标题。',
      '3. 工程量、综合单价填数字;合价可不填,系统按 工程量 × 单价 计算,填了会自动核对。',
      '4. 小计、合计行可以保留,导入时自动跳过。',
      '5. 明细只列大项时,详细清单请作为「明细附件」上传。',
    ]
    : [
      '1. Fill the BOQ sheet from row 2; keep the header row. Extra columns added on the right are imported as custom columns.',
      '2. Bills / sections: use the "Bill / Section" column, or put a row with only Item and Description (no Qty / Rate) as a heading.',
      '3. Qty and Rate must be numbers; Amount is optional and is checked against Qty × Rate.',
      '4. Sub-total / Total / Carried to Summary rows are skipped automatically.',
      '5. When the lines only show major items, upload the detailed BOQ as a line attachment.',
    ];
  notes.forEach((n) => help.addRow([n]));
  help.getColumn(1).width = 110;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------------- 解析 ----------------

type Grid = { name: string; rows: ExcelJS.CellValue[][] };

async function readGrids(buf: Buffer, fileName: string): Promise<Grid[]> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = buf.toString('utf8').replace(/^﻿/, '');
    const rows = text.split(/\r?\n/).map((line) => {
      const out: string[] = []; let cur = ''; let q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
        else if (ch === '"') q = true; else if (ch === ',' || ch === '\t') { out.push(cur); cur = ''; } else cur += ch;
      }
      out.push(cur);
      return out as ExcelJS.CellValue[];
    });
    return [{ name: 'CSV', rows }];
  }
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.xlsm')) throw new BizException('doc.importFormat');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new BizException('doc.importFormat');
  }
  return wb.worksheets.filter((ws) => ws.state === 'visible' || !ws.state).map((ws) => {
    const rows: ExcelJS.CellValue[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const vals = (row.values as ExcelJS.CellValue[]).slice(1);
      rows[n - 1] = vals;
    });
    for (let i = 0; i < rows.length; i++) rows[i] ??= [];
    return { name: ws.name, rows };
  }).filter((g) => g.rows.some((r) => r.some((v) => cellText(v))));
}

/** 按表头别名认列:返回 列下标 → 字段;得分 = 认出的不同字段数 */
function matchHeader(row: ExcelJS.CellValue[], cols: FieldMeta[]) {
  const dict = new Map<string, string>();
  for (const c of cols) for (const a of [c.labelZh, c.labelEn, ...(c.aliases ?? [])]) if (a) dict.set(norm(a), c.key);
  const map = new Map<number, string>();
  const used = new Set<string>();
  row.forEach((v, i) => {
    const k = dict.get(norm(cellText(v)));
    if (k && !used.has(k)) { map.set(i, k); used.add(k); }
  });
  return { map, used };
}

function headerOk(used: Set<string>, cols: FieldMeta[]) {
  const keys = new Set(cols.map((c) => c.key));
  const need = ['name'].filter((k) => keys.has(k));
  const numeric = ['qty', 'price', 'amount'].filter((k) => keys.has(k));
  return need.every((k) => used.has(k)) && (!numeric.length || numeric.some((k) => used.has(k))) && used.size >= 2;
}

/** AI 认列:只给表头附近的前 20 行文字,返回 { headerRow, columns: { "A": "name", ... } } */
async function aiMapping(llm: LlmService, grid: Grid, cols: FieldMeta[]) {
  const sample = grid.rows.slice(0, 20).map((r, i) => `${i + 1}\t${r.slice(0, 20).map((v, j) => `${colLetter(j + 1)}=${cellText(v).slice(0, 40)}`).join(' | ')}`).join('\n');
  const fields = cols.map((c) => `${c.key}:${c.labelZh}/${c.labelEn}`).join(', ');
  setAiTag({ kind: 'import' });
  const raw = await llm.chat([
    { role: 'system', content: '你是工程量清单表格识别助手。只根据表头判断每一列对应哪个字段,不要计算、不要编造数字。只输出 JSON。' },
    { role: 'user', content: `可用字段:${fields}\n下面是表格前 20 行(行号\\t列字母=内容):\n${sample}\n\n请输出 JSON:{"headerRow": 表头所在行号, "columns": {"列字母": "字段key"}},认不出的列不要写。` },
  ], { json: true, temperature: 0 });
  const txt = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  const parsed = z.object({ headerRow: z.coerce.number().int().min(1).max(HEADER_SCAN_ROWS), columns: z.record(z.string(), z.string()) }).parse(JSON.parse(txt));
  const keys = new Set(cols.map((c) => c.key));
  const map = new Map<number, string>();
  for (const [letter, key] of Object.entries(parsed.columns)) {
    let n = 0;
    for (const ch of letter.toUpperCase().replace(/[^A-Z]/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
    if (n > 0 && keys.has(key) && ![...map.values()].includes(key)) map.set(n - 1, key);
  }
  return { headerRow: parsed.headerRow - 1, map };
}

const SKIP_ROW = /^(小计|合计|总计|本页小计|本章合计|sub-?total|total|grand total|carried|brought|collection|summary|page total)/i;

export async function parseLines(def: DocDef, buf: Buffer, fileName: string, llm: LlmService | null, style: TemplateStyle): Promise<ImportResult> {
  const cols = importCols(def);
  if (!cols.length) throw new BizException('common.notFound', 404);
  const grids = await readGrids(buf, fileName);
  if (!grids.length) throw new BizException('doc.importEmpty');

  // 每个工作表找表头
  const found: { grid: Grid; headerRow: number; map: Map<number, string> }[] = [];
  let mode: ImportResult['mode'] = 'auto';
  for (const g of grids) {
    let best: { row: number; map: Map<number, string>; score: number } | null = null;
    for (let i = 0; i < Math.min(HEADER_SCAN_ROWS, g.rows.length); i++) {
      const { map, used } = matchHeader(g.rows[i], cols);
      if (headerOk(used, cols) && (!best || used.size > best.score)) best = { row: i, map, score: used.size };
    }
    if (best) found.push({ grid: g, headerRow: best.row, map: best.map });
  }
  // 是否就是本系统模板:第一张表第 1 行的表头与模板列一一对应
  const tplHeader = cols.map((c) => norm(style === 'cn' ? c.labelZh : c.labelEn));
  if (found.length && found[0].headerRow === 0 && tplHeader.every((h, i) => norm(cellText(found[0].grid.rows[0][i])) === h)) mode = 'template';
  if (!found.length) {
    if (!llm) throw new BizException('doc.importNoHeader');
    try {
      const r = await aiMapping(llm, grids[0], cols);
      if (![...r.map.values()].includes('name')) throw new Error('no name');
      found.push({ grid: grids[0], headerRow: r.headerRow, map: r.map });
      mode = 'ai';
    } catch (e) {
      if (e instanceof BizException) throw e;
      throw new BizException('doc.importNoHeader');
    }
  }

  // 认不出的表头列 → 自定义列(单据开启时)
  const extraColumns: { key: string; label: string }[] = [];
  const extraAt = new Map<string, Map<number, string>>();
  if (def.customColumns) {
    for (const f of found) {
      const m = new Map<number, string>();
      f.grid.rows[f.headerRow].forEach((v, i) => {
        const label = cellText(v);
        if (!label || f.map.has(i) || /^(序号|no\.?|s\/?n)$/i.test(label)) return;
        let col = extraColumns.find((x) => norm(x.label) === norm(label));
        if (!col && extraColumns.length < 10) { col = { key: `x${extraColumns.length + 1}`, label: label.slice(0, 40) }; extraColumns.push(col); }
        if (col) m.set(i, col.key);
      });
      extraAt.set(f.grid.name, m);
    }
  }

  const lines: Record<string, unknown>[] = [];
  const issues: Issue[] = [];
  const sheets: ImportResult['sheets'] = [];
  const mapping: ImportResult['mapping'] = [];
  const codes = new Map<string, string>();
  let skipped = 0;
  const hasCol = (k: string) => cols.some((c) => c.key === k);
  const addIssue = (x: Issue) => { if (issues.length < 300) issues.push(x); };

  for (const f of found) {
    const { grid, headerRow, map } = f;
    const header = grid.rows[headerRow] ?? [];
    header.forEach((v, i) => { if (cellText(v)) mapping.push({ sheet: grid.name, column: colLetter(i + 1), header: cellText(v), key: map.get(i) ?? extraAt.get(grid.name)?.get(i) ?? null }); });
    const at = (key: string) => [...map.entries()].find(([, k]) => k === key)?.[0];
    const iCode = at('boqCode'); const iName = at('name'); const iUnit = at('unit'); const iQty = at('qty'); const iPrice = at('price');
    const iAmount = at('amount'); const iSection = at('section'); const iSpec = at('spec'); const iRemark = at('remark');
    const stack: string[] = [];
    const prefix = found.length > 1 ? grid.name : '';
    let items = 0;
    for (let r = headerRow + 1; r < grid.rows.length; r++) {
      const row = grid.rows[r] ?? [];
      const get = (i?: number) => (i === undefined ? '' : cellText(row[i]));
      const name = get(iName); const code = get(iCode);
      if (!row.some((v) => cellText(v))) continue;
      if (SKIP_ROW.test(name) || SKIP_ROW.test(code)) { skipped++; continue; }
      const qty = iQty === undefined ? null : cellNum(row[iQty]);
      const price = iPrice === undefined ? null : cellNum(row[iPrice]);
      const amount = iAmount === undefined ? null : cellNum(row[iAmount]);
      const unit = get(iUnit);
      // 章节标题:有名称、没有单位和量价
      // 章节标题:有名称、没有单位、量价和合价都为空(只有名称 + 合价的行是总价项 / 付款节点,不能当标题丢掉)
      if (name && !unit && (qty === null || qty === 0) && (price === null || price === 0) && (amount === null || amount === 0)) {
        const level = code ? Math.max(1, code.split(/[.\-]/).filter(Boolean).length) : 1;
        stack.length = Math.min(stack.length, level - 1);
        stack[level - 1] = [code, name].filter(Boolean).join(' ');
        continue;
      }
      if (!name) { addIssue({ sheet: grid.name, row: r + 1, kind: 'noName', detail: code }); skipped++; continue; }
      if ([qty, price, amount].some((n) => n !== null && Number.isNaN(n))) { addIssue({ sheet: grid.name, row: r + 1, kind: 'badNumber', detail: name }); skipped++; continue; }
      if (lines.length >= MAX_ROWS) throw new BizException('doc.importTooMany', 400, { max: MAX_ROWS });
      let q = qty ?? 0; let p = price ?? 0;
      // 只有合价没有单价(如总价项「1 项」):单价 = 合价 / 数量
      if ((price === null || price === 0) && amount && q) p = Math.round((amount / q) * 10000) / 10000;
      if (q === 0 && amount && hasCol('qty')) { q = 1; p = amount; }
      if (amount !== null && Math.abs(q * p - amount) > Math.max(0.5, Math.abs(amount) * 1e-6)) {
        addIssue({ sheet: grid.name, row: r + 1, kind: 'amountMismatch', detail: `${name}: ${q} × ${p} = ${Math.round(q * p * 100) / 100} ≠ ${amount}` });
      }
      const line: Record<string, unknown> = { name: name.slice(0, 200), qty: q, price: p };
      if (hasCol('unit')) {
        if (!unit) addIssue({ sheet: grid.name, row: r + 1, kind: 'noUnit', detail: name });
        line.unit = (unit || (hasCol('qty') ? '项' : '')).slice(0, 20);
      }
      if (hasCol('boqCode') && code) {
        line.boqCode = code.slice(0, 40);
        const k = `${grid.name}|${code}`;
        if (codes.has(k)) addIssue({ sheet: grid.name, row: r + 1, kind: 'dupCode', detail: code });
        codes.set(k, name);
      }
      if (hasCol('section')) {
        const sec = get(iSection) || [prefix, ...stack.filter(Boolean)].filter(Boolean).join(' / ');
        if (sec) line.section = sec.slice(0, 200);
      }
      if (hasCol('spec') && get(iSpec)) line.spec = get(iSpec).slice(0, 500);
      if (hasCol('remark') && get(iRemark)) line.remark = get(iRemark).slice(0, 200);
      const ex = extraAt.get(grid.name);
      if (ex?.size) {
        const extra: Record<string, string> = {};
        ex.forEach((key, i) => { const v = get(i); if (v) extra[key] = v.slice(0, 500); });
        if (Object.keys(extra).length) line.extra = extra;
      }
      lines.push(line);
      items++;
    }
    sheets.push({ name: grid.name, headerRow: headerRow + 1, items });
  }
  if (!lines.length) throw new BizException('doc.importEmpty');

  // 章节小计(按第一级章节)
  const secMap = new Map<string, { items: number; amount: number }>();
  let total = 0;
  for (const l of lines) {
    const amt = Math.round(Number(l.qty) * Number(l.price) * 100) / 100;
    total += amt;
    const top = String(l.section ?? '').split(' / ')[0] || '-';
    const s = secMap.get(top) ?? { items: 0, amount: 0 };
    s.items++; s.amount += amt;
    secMap.set(top, s);
  }
  return {
    mode, sheets, mapping, lines, extraColumns, skipped, issues,
    sections: [...secMap.entries()].map(([name, v]) => ({ name, items: v.items, amount: Math.round(v.amount * 100) / 100 })),
    total: Math.round(total * 100) / 100,
  };
}
