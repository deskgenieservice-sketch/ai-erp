// ============================================================
// 汇率:全系统统一的取汇率入口
//   本位币恒为 1;外币取日期汇率表中「生效日 ≤ 单据日期」最近的一条启用汇率,
//   查不到时回退到币种表的默认汇率(rateToBase)。
// 写成普通函数:单据引擎、报销、过账回调里只有事务客户端也能调用。
// ============================================================
import { Prisma } from '@prisma/client';
import type { Db } from '../common/prisma';

export interface FxRate {
  rate: Prisma.Decimal;
  /** daily = 日期汇率表;default = 币种默认汇率 */
  source: 'daily' | 'default';
  effectiveDate: Date | null;
}

/** 日期只取到天(按 UTC 日期比较,与 @db.Date 列一致) */
function dayOf(date: Date | string): Date {
  const s = typeof date === 'string' ? date.slice(0, 10) : date.toISOString().slice(0, 10);
  return new Date(`${s}T00:00:00.000Z`);
}

/** 取某币种在某日的汇率;币种不存在或已停用返回 null */
export async function rateOn(db: Db, currency: string, date: Date | string): Promise<FxRate | null> {
  const cur = await db.currency.findUnique({ where: { code: currency } });
  if (!cur || !cur.isActive) return null;
  if (cur.isBase) return { rate: new Prisma.Decimal(1), source: 'default', effectiveDate: null };
  const hit = await db.exchangeRate.findFirst({
    where: { currency, isActive: true, effectiveDate: { lte: dayOf(date) } },
    orderBy: { effectiveDate: 'desc' },
  });
  return hit
    ? { rate: hit.rate, source: 'daily', effectiveDate: hit.effectiveDate }
    : { rate: cur.rateToBase, source: 'default', effectiveDate: null };
}

/** 一次取全部启用币种在某日的汇率(前端录入预览、报销多币种明细用) */
export async function ratesOn(db: Db, date: Date | string): Promise<Map<string, FxRate>> {
  const day = dayOf(date);
  const [currencies, rows] = await Promise.all([
    db.currency.findMany({ where: { isActive: true } }),
    // 每个币种取 ≤ 该日最近的一条
    db.exchangeRate.findMany({
      where: { isActive: true, effectiveDate: { lte: day } },
      orderBy: [{ currency: 'asc' }, { effectiveDate: 'desc' }],
      distinct: ['currency'],
    }),
  ]);
  const daily = new Map(rows.map((r) => [r.currency, r]));
  const out = new Map<string, FxRate>();
  for (const c of currencies) {
    const hit = c.isBase ? undefined : daily.get(c.code);
    out.set(c.code, c.isBase
      ? { rate: new Prisma.Decimal(1), source: 'default', effectiveDate: null }
      : hit
        ? { rate: hit.rate, source: 'daily', effectiveDate: hit.effectiveDate }
        : { rate: c.rateToBase, source: 'default', effectiveDate: null });
  }
  return out;
}
