import i18n from '../i18n';

export interface Named { nameZh: string; nameEn: string }

/** 按当前语言取双语名称 */
export function pickName(o?: Partial<Named> | null): string {
  if (!o) return '';
  return (i18n.language === 'en-US' ? o.nameEn || o.nameZh : o.nameZh || o.nameEn) ?? '';
}

/** 金额千分位,两位小数 */
export function money(v: unknown, digits = 2): string {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return '-';
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function dateTime(v?: string | Date | null): string {
  if (!v) return '';
  const d = new Date(v);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 根据背景色亮度决定前景用黑还是白 */
export function readableOn(hex: string): string {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!m) return '#fff';
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? 'rgba(0,0,0,0.85)' : '#fff';
}

/** 颜色加深/变浅(amount 为 -1~1) */
export function shade(hex: string, amount: number): string {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!m) return hex;
  const c = [m[1], m[2], m[3]].map((x) => parseInt(x, 16)).map((v) =>
    Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}
