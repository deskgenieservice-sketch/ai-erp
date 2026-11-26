// 财年工具(国家包的年度计算共用):财年用「财年结束所在年份」表示(与税务日历的 FYyyyy 一致)
import { fiscalYearStart } from '../../../core/books';

const pad = (n: number) => String(n).padStart(2, '0');

export function addMonths(period: string, n: number) {
  const t = Number(period.slice(0, 4)) * 12 + Number(period.slice(5, 7)) - 1 + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}

export const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));

/** 财年 → 期间范围 [from, to];起始月 1 = 自然年,否则跨年(FY2026 + 起始月 4 = 2025-04 ~ 2026-03) */
export function fiscalRange(fiscalYear: number, startMonth: number) {
  const from = `${startMonth === 1 ? fiscalYear : fiscalYear - 1}-${pad(startMonth)}`;
  return { from, to: addMonths(from, 11) };
}

/** 期间所在财年(财年结束所在年份) */
export function fiscalYearOf(period: string, startMonth: number): number {
  const startYear = Number(fiscalYearStart(period, startMonth).slice(0, 4));
  return startMonth === 1 ? startYear : startYear + 1;
}
