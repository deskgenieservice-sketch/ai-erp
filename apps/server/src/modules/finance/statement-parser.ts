// ============================================================
// 银行流水文件解析(网银导出的 Excel / CSV)
// 各家银行导出格式不同:按表头同义词自动识别列,不要求用户改模板。
//   - 收入 / 支出分两列(贷方发生额 / 借方发生额、Credit / Debit),或一列带正负的「金额」,
//     或「金额 + 借贷标志」(银行视角:借 = 支出,贷 = 收入)
//   - 表头不一定在第一行(很多网银前几行是账号、户名、查询区间),在前 20 行里找
//   - CSV 先按 UTF-8 解码,失败再按 GBK(国内网银常见)
// ============================================================
import ExcelJS from 'exceljs';

export interface ParsedStatementRow {
  row: number;
  txnDate: string; // YYYY-MM-DD
  amount: number; // 收入为正、支出为负
  summary: string | null;
  counterparty: string | null;
  refNo: string | null;
  balance: number | null;
}

export class StatementParseError extends Error {}

const MAX_ROWS = 5000;

type ColKey = 'date' | 'income' | 'expense' | 'amount' | 'dc' | 'balance' | 'summary' | 'counterparty' | 'refNo';

/** 表头同义词(归一化后比较:小写、去空白与标点、去括号里的单位) */
const SYNONYMS: Record<ColKey, string[]> = {
  date: ['交易日期', '日期', '记账日期', '交易时间', '入账日期', '入账时间', 'date', 'transactiondate', 'transdate', 'trandate', 'valuedate', 'postingdate', 'postdate', 'bookingdate'],
  income: ['收入', '收入金额', '贷方发生额', '贷方金额', '贷方', '存入', '存入金额', '收款金额', 'credit', 'creditamount', 'credits', 'deposit', 'deposits', 'moneyin', 'paidin', 'lodgement', 'lodgements'],
  expense: ['支出', '支出金额', '借方发生额', '借方金额', '借方', '支取', '支取金额', '付款金额', 'debit', 'debitamount', 'debits', 'withdrawal', 'withdrawals', 'moneyout', 'paidout'],
  amount: ['金额', '交易金额', '发生额', 'amount', 'transactionamount', 'tranamount'],
  dc: ['借贷标志', '借贷方向', '收支方向', '收支标志', '借贷', 'drcr', 'dc', 'type', 'debitcredit'],
  balance: ['余额', '账户余额', '交易后余额', '当前余额', '联机余额', 'balance', 'closingbalance', 'runningbalance', 'availablebalance', 'ledgerbalance'],
  summary: ['摘要', '交易摘要', '用途', '附言', '备注', '交易附言', '交易用途', 'description', 'narration', 'narrative', 'remarks', 'remark', 'details', 'particulars', 'memo'],
  counterparty: ['对方户名', '对方账户名称', '对方名称', '对方单位', '对方账户名', '收付方名称', '收款人名称', '付款人名称', 'counterparty', 'beneficiary', 'payee', 'payer', 'accountname', 'counterpartyname'],
  refNo: ['流水号', '交易流水号', '凭证号', '交易参考号', '参考号', '交易序号', '业务流水号', 'reference', 'ref', 'refno', 'referenceno', 'referencenumber', 'transactionid', 'tranid', 'transactionreference', 'chequeno', 'chequenumber'],
};

const norm = (s: string) => s.toLowerCase().replace(/[（(][^)）]*[)）]/g, '').replace(/[\s*＊:：._/\\#-]/g, '');
const SYN_INDEX = new Map<string, ColKey>(Object.entries(SYNONYMS).flatMap(([k, list]) => list.map((w) => [norm(w), k as ColKey])));

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

function ymd(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

/** 日期顺序:auto 自动推断;DMY 日/月/年;MDY 月/日/年;YMD 年/月/日 */
export type DateOrder = 'auto' | 'DMY' | 'MDY' | 'YMD';

/** 「x/y/z」三段纯数字、且第一段不是四位年份的日期,返回前两段数字 */
function ambiguousParts(text: string): [number, number] | null {
  const m = text.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  return m ? [+m[1], +m[2]] : null;
}

/**
 * 按整列日期推断顺序:出现第一段 > 12 → 日/月/年;出现第二段 > 12 → 月/日/年;
 * 都没有(全部日月 ≤ 12,无法区分)按日/月/年(尼日利亚、英国习惯)。
 */
export function inferDateOrder(texts: string[]): 'DMY' | 'MDY' {
  let mdy = false;
  for (const t of texts) {
    const p = ambiguousParts(t);
    if (!p) continue;
    if (p[0] > 12) return 'DMY';
    if (p[1] > 12) mdy = true;
  }
  return mdy ? 'MDY' : 'DMY';
}

/**
 * 日期文本 → YYYY-MM-DD。
 * 「04/05/2026」这类三段纯数字的顺序由 order 决定:
 * auto 沿用逐条判断(日月都 ≤ 12 按日/月/年,第二段 > 12 时按月/日/年),整列推断见 inferDateOrder;
 * 显式指定 DMY / MDY / YMD 时严格按该顺序,不合法的日期返回 null(由导入报错提示)。
 */
export function parseDate(text: string, order: DateOrder = 'auto'): string | null {
  const s = text.trim();
  let m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{4})(\d{2})(\d{2})(?!\d)/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,4})[A-Za-z]*[-/. ,]+(\d{2,4})/);
  if (m && MONTHS[m[2].toLowerCase()]) return ymd(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  m = s.match(/^([A-Za-z]{3,4})[A-Za-z]*[ .-]+(\d{1,2}),?[ .-]+(\d{4})/);
  if (m && MONTHS[m[1].toLowerCase()]) return ymd(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    const c = +m[3];
    if (order === 'DMY') return ymd(c, b, a);
    if (order === 'MDY') return ymd(c, a, b);
    if (order === 'YMD') return ymd(a, b, c);
    return b > 12 ? ymd(c, a, b) : ymd(c, b, a);
  }
  return null;
}

/** 金额文本 → 数字;空、「-」返回 null;(1,234.00) 视为负数 */
export function parseAmount(text: string): number | null {
  let s = text.trim().replace(/[,\s¥￥$₦€£]|NGN|CNY|USD|RMB/gi, '');
  if (!s || s === '-' || s === '--') return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/cr$/i.test(s)) s = s.slice(0, -2);
  else if (/dr$/i.test(s)) { neg = !neg; s = s.slice(0, -2); }
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return NaN;
  const n = Number(s);
  return neg ? -n : n;
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('').trim();
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v) return String(v.text).trim();
    return '';
  }
  return String(v).trim();
}

/** 简单 CSV 解析(支持双引号转义、引号内换行) */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === '\t') { row.push(cell.trim()); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

function decodeText(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('gbk').decode(buf);
  }
}

async function readGrid(buf: Buffer, filename: string): Promise<string[][]> {
  if (/\.(csv|txt)$/i.test(filename)) return parseCsv(decodeText(buf));
  if (!/\.xlsx$/i.test(filename)) throw new StatementParseError('只支持 .xlsx / .csv(旧版 .xls 请另存为 .xlsx)');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new StatementParseError('Excel 文件损坏或格式不对');
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new StatementParseError('文件里没有工作表');
  const grid: string[][] = [];
  for (let r = 1; r <= Math.min(ws.rowCount, MAX_ROWS + 30); r++) {
    const row = ws.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= Math.max(row.cellCount, 1); c++) cells.push(cellText(row.getCell(c).value));
    grid.push(cells);
  }
  return grid;
}

/** 在前 20 行里找表头:能认出日期列且认出金额类列 */
function findHeader(grid: string[][]) {
  for (let r = 0; r < Math.min(grid.length, 20); r++) {
    const cols: Partial<Record<ColKey, number>> = {};
    grid[r].forEach((h, i) => {
      const k = SYN_INDEX.get(norm(h));
      if (k && cols[k] === undefined) cols[k] = i;
    });
    const hasAmount = cols.income !== undefined || cols.expense !== undefined || cols.amount !== undefined;
    if (cols.date !== undefined && hasAmount) return { headerRow: r, cols };
  }
  throw new StatementParseError('没找到表头(需要有「交易日期」和「收入 / 支出」或「金额」列)');
}

const EXPENSE_FLAGS = /^(借|支|支出|付|d|dr|debit|出)$/i;
const INCOME_FLAGS = /^(贷|收|收入|存|c|cr|credit|入)$/i;

export async function parseStatementFile(buf: Buffer, filename: string, dateOrder: DateOrder = 'auto'): Promise<{ rows: ParsedStatementRow[]; errors: { row: number; message: string }[] }> {
  const grid = await readGrid(buf, filename);
  const { headerRow, cols } = findHeader(grid);
  const get = (cells: string[], k: ColKey) => (cols[k] === undefined ? '' : cells[cols[k]!] ?? '');
  // auto 时先看整列日期推断顺序,避免同一份文件里前几行按日/月、后几行按月/日
  const order: DateOrder = dateOrder === 'auto'
    ? inferDateOrder(grid.slice(headerRow + 1).map((cells) => get(cells, 'date')))
    : dateOrder;
  const rows: ParsedStatementRow[] = [];
  const errors: { row: number; message: string }[] = [];
  for (let r = headerRow + 1; r < grid.length; r++) {
    const cells = grid[r];
    const rowNo = r + 1;
    if (cells.every((c) => !c)) continue;
    // 合计 / 汇总行、期初期末行跳过
    if (cells.some((c) => /^(合计|总计|小计|本页合计|total|totals|sub ?total|opening balance|closing balance|期初余额|期末余额)$/i.test(c))) continue;
    const dateText = get(cells, 'date');
    const income = parseAmount(get(cells, 'income'));
    const expense = parseAmount(get(cells, 'expense'));
    let amount: number | null = null;
    if (cols.income !== undefined || cols.expense !== undefined) {
      if (Number.isNaN(income) || Number.isNaN(expense)) { errors.push({ row: rowNo, message: '收入 / 支出不是数字' }); continue; }
      amount = (income ?? 0) - Math.abs(expense ?? 0);
      if (!income && !expense && cols.amount !== undefined) amount = null; // 两列都空时退回用「金额」列
    }
    if (amount === null && cols.amount !== undefined) {
      const a = parseAmount(get(cells, 'amount'));
      if (Number.isNaN(a)) { errors.push({ row: rowNo, message: '金额不是数字' }); continue; }
      amount = a;
      const flag = get(cells, 'dc');
      if (amount !== null && flag) {
        if (EXPENSE_FLAGS.test(flag)) amount = -Math.abs(amount);
        else if (INCOME_FLAGS.test(flag)) amount = Math.abs(amount);
      }
    }
    if (!dateText && !amount) continue;
    const txnDate = parseDate(dateText, order);
    if (!txnDate) { errors.push({ row: rowNo, message: `日期无法识别:${dateText || '(空)'}` }); continue; }
    if (!amount) continue; // 金额为 0 的行(如利息试算、查询记录)不入库
    const balance = parseAmount(get(cells, 'balance'));
    rows.push({
      row: rowNo, txnDate, amount: Math.round(amount * 100) / 100,
      summary: get(cells, 'summary').slice(0, 200) || null,
      counterparty: get(cells, 'counterparty').slice(0, 200) || null,
      refNo: get(cells, 'refNo').slice(0, 80) || null,
      balance: balance === null || Number.isNaN(balance) ? null : balance,
    });
    if (rows.length > MAX_ROWS) throw new StatementParseError(`单次最多导入 ${MAX_ROWS} 行`);
  }
  return { rows, errors };
}
