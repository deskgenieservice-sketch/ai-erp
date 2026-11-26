// ============================================================
// 税码可用性校验(共享):税码 启用 + 方向 / 种类匹配 + 单据日期落在 [effectiveFrom, effectiveTo](为空 = 不限)
//   所有「保存 / 提交时选用税码」的校验点都调用这里(销售 / 采购行、发票、收付款预提税、财务设置默认税码),别各自写。
//   只在保存 / 提交时校验:历史单据查看、已过账凭证不受影响。
//   日期缺省(day 为空)= 只校验启用与种类,不校验生效期。
// ============================================================
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';

type Db = Prisma.TransactionClient;
type TaxCodeRow = Prisma.TaxCodeGetPayload<Record<string, never>>;

/** 单据日期字段(Date / ISO 字符串)→ YYYY-MM-DD,取不到返回 null */
export function dayOf(v: unknown): string | null {
  if (!v) return null;
  const s = v instanceof Date ? v.toISOString() : String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

/** 税码在日期 day(YYYY-MM-DD)当天是否在有效期内 */
export function taxCodeEffective(tc: Pick<TaxCodeRow, 'effectiveFrom' | 'effectiveTo'>, day: string | null): boolean {
  if (!day) return true;
  if (tc.effectiveFrom && day < tc.effectiveFrom.toISOString().slice(0, 10)) return false;
  if (tc.effectiveTo && day > tc.effectiveTo.toISOString().slice(0, 10)) return false;
  return true;
}

/** 列表接口的 ?date= 过滤条件(只留当天有效的税码);date 为空返回空条件 */
export function taxCodeDateWhere(day: string | null | undefined): Prisma.TaxCodeWhereInput {
  if (!day) return {};
  const d = new Date(`${day}T00:00:00.000Z`);
  return { AND: [{ OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: d } }] }, { OR: [{ effectiveTo: null }, { effectiveTo: { gte: d } }] }] };
}

/** 已取出税码行时的校验(不存在 / 停用 / 种类不符 → taxCodeInvalid;不在生效期 → taxCodeNotEffective) */
export function checkTaxCode(tc: TaxCodeRow | null | undefined, code: string, kinds: string | string[] | null, day: string | null): TaxCodeRow {
  const list = kinds === null ? null : Array.isArray(kinds) ? kinds : [kinds];
  if (!tc || !tc.isActive || (list && !list.includes(tc.kind))) throw new BizException('finance.taxCodeInvalid', 400, { code });
  if (!taxCodeEffective(tc, day)) throw new BizException('finance.taxCodeNotEffective', 400, { code, date: day });
  return tc;
}

/** 按编码查并校验 */
export async function assertTaxCodeUsable(db: Db | { taxCode: Db['taxCode'] }, code: string, kinds: string | string[] | null, day: string | null): Promise<TaxCodeRow> {
  return checkTaxCode(await db.taxCode.findUnique({ where: { code } }), code, kinds, day);
}
