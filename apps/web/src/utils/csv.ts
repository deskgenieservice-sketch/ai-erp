// CSV 导出:带 BOM(Excel 打开中文不乱码);项目内无 xlsx 库,统一用 CSV
// 文本以 = + - @ 开头时加前缀,避免被 Excel 当公式执行
const esc = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

export function exportCsv(fileName: string, head: string[], rows: unknown[][]) {
  const csv = [head, ...rows].map((row) => row.map(esc).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
