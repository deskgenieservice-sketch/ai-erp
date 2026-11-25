// ============================================================
// 汇率:全系统统一的取汇率入口
//   折算基准币(Currency.isBase)= 日期汇率表的默认报价币,恒为 1。
//   注意它不再等于「记账本位币」:每个帐套有自己的本位币(core/books.ts),
//   单据按所属公司本位币折算,凭证按帐套本位币记账。
//
//   rateOn(db, 币种, 日期)            → 1 单位币种 = ? 折算基准币(旧口径,兼容)
//   rateOn(db, 币种, 日期, 目标币种)   → 1 单位币种 = ? 目标币种
//   取数顺序:同币种 = 1 → 直接报价(币种→目标)→ 反向报价(目标→币种,取倒数)
//            → 经折算基准币交叉;每一步都取「生效日 ≤ 日期」最近一条启用汇率,
//            交叉时查不到日期汇率回退币种默认汇率(rateToBase)。
// 写成普通函数:单据引擎、报销、过账回调里只有事务客户端也能调用。
// 汇率列为 Decimal(18,10):弱势货币对强势货币(如 NGN→USD ≈ 0.000667)也有 7 位以上有效数字,交叉汇率误差可忽略。
// 默认汇率(rateToBase)为 0 表示「没有汇率」:查不到日期汇率时返回 null,不会按 0 折算。
// ============================================================
import { Prisma } from '@prisma/client';
import type { Db } from '../common/prisma';

export interface FxRate {
  rate: Prisma.Decimal;
  /** daily = 日期汇率表;default = 币种默认汇率;cross = 经折算基准币交叉 */
  source: 'daily' | 'default' | 'cross';
  effectiveDate: Date | null;
}

const ONE = new Prisma.Decimal(1);

/** 日期只取到天(按 UTC 日期比较,与 @db.Date 列一致) */
function dayOf(date: Date | string): Date {
  const s = typeof date === 'string' ? date.slice(0, 10) : date.toISOString().slice(0, 10);
  return new Date(`${s}T00:00:00.000Z`);
}

/** 折算基准币代码(未设置时按 CNY,与历史数据一致) */
export async function pivotCurrency(db: Db): Promise<string> {
  return (await db.currency.findFirst({ where: { isBase: true }, select: { code: true } }))?.code ?? 'CNY';
}

/** 对折算基准币的汇率(旧口径):日期汇率表报价币为空串或基准币本身的记录都算 */
async function rateToPivot(db: Db, currency: string, day: Date, pivot: string): Promise<FxRate | null> {
  const cur = await db.currency.findUnique({ where: { code: currency } });
  if (!cur || !cur.isActive) return null;
  if (cur.isBase || currency === pivot) return { rate: ONE, source: 'default', effectiveDate: null };
  const hit = await db.exchangeRate.findFirst({
    where: { currency, quoteCurrency: { in: ['', pivot] }, isActive: true, effectiveDate: { lte: day } },
    orderBy: { effectiveDate: 'desc' },
  });
  if (hit) return { rate: hit.rate, source: 'daily', effectiveDate: hit.effectiveDate };
  // 启用了但从没有过汇率(默认汇率 ≤ 0):视为没有汇率
  return cur.rateToBase.lte(0) ? null : { rate: cur.rateToBase, source: 'default', effectiveDate: null };
}

/** 两个币种之间的汇率:1 单位 from = rate 单位 to;任一币种不存在或已停用返回 null */
export async function rateBetween(db: Db, from: string, to: string, date: Date | string): Promise<FxRate | null> {
  const day = dayOf(date);
  const pivot = await pivotCurrency(db);
  if (to === pivot) return rateToPivot(db, from, day, pivot);
  const [f, t] = await Promise.all([
    db.currency.findUnique({ where: { code: from }, select: { isActive: true } }),
    db.currency.findUnique({ where: { code: to }, select: { isActive: true } }),
  ]);
  if (!f?.isActive || !t?.isActive) return null;
  if (from === to) return { rate: ONE, source: 'default', effectiveDate: null };
  // 直接报价与反向报价取生效日更近的一条
  const [direct, inverse] = await Promise.all([
    db.exchangeRate.findFirst({ where: { currency: from, quoteCurrency: to, isActive: true, effectiveDate: { lte: day } }, orderBy: { effectiveDate: 'desc' } }),
    db.exchangeRate.findFirst({ where: { currency: to, quoteCurrency: from, isActive: true, effectiveDate: { lte: day } }, orderBy: { effectiveDate: 'desc' } }),
  ]);
  if (direct && (!inverse || direct.effectiveDate >= inverse.effectiveDate)) return { rate: direct.rate, source: 'daily', effectiveDate: direct.effectiveDate };
  if (inverse && !inverse.rate.isZero()) return { rate: ONE.div(inverse.rate).toDecimalPlaces(10), source: 'daily', effectiveDate: inverse.effectiveDate };
  // 交叉:from→基准币 ÷ to→基准币
  const [a, b] = await Promise.all([rateToPivot(db, from, day, pivot), rateToPivot(db, to, day, pivot)]);
  if (!a || !b || b.rate.isZero()) return null;
  const dates = [a.effectiveDate, b.effectiveDate].filter((d): d is Date => !!d);
  return { rate: a.rate.div(b.rate).toDecimalPlaces(10), source: 'cross', effectiveDate: dates.length ? new Date(Math.min(...dates.map((d) => d.getTime()))) : null };
}

/** 取某币种在某日的汇率;target 不传 = 对折算基准币(旧口径)。币种不存在或已停用返回 null */
export async function rateOn(db: Db, currency: string, date: Date | string, target?: string | null): Promise<FxRate | null> {
  if (target) return rateBetween(db, currency, target, date);
  return rateToPivot(db, currency, dayOf(date), await pivotCurrency(db));
}

/** 一次取全部启用币种在某日对 target(默认折算基准币)的汇率(前端录入预览、报销多币种明细用) */
export async function ratesOn(db: Db, date: Date | string, target?: string | null): Promise<Map<string, FxRate>> {
  const currencies = await db.currency.findMany({ where: { isActive: true }, select: { code: true } });
  const out = new Map<string, FxRate>();
  for (const c of currencies) {
    const fx = await rateOn(db, c.code, date, target);
    if (fx) out.set(c.code, fx);
  }
  return out;
}
