// ============================================================
// 核算主体口径:帐套的本位币 / 税务辖区 / 财年,以及单据所属公司的本位币
//   帐套字段为空时的继承顺序:项目帐套 → 上级公司帐套 → 系统默认
//   - 本位币:帐套.baseCurrency → 上级.baseCurrency → 折算基准币
//   - 辖区:  帐套.jurisdiction → 上级.jurisdiction → 所属公司注册国家
//   - 财年:  项目帐套跟随上级公司帐套的 fiscalStartMonth
// 公司本位币 = 该公司默认帐套的本位币;单据按所属公司本位币折算(doc.rate / baseAmount)。
// ============================================================
import type { Db } from '../common/prisma';
import { pivotCurrency } from './fx';
import { currencyOfCountry } from './country';

type BookRow = { id: string; parentId: string | null; companyId: string | null; baseCurrency: string | null; jurisdiction: string | null; fiscalStartMonth: number };
const BOOK_SELECT = { id: true, parentId: true, companyId: true, baseCurrency: true, jurisdiction: true, fiscalStartMonth: true } as const;

async function bookWithParent(db: Db, bookId: string): Promise<{ book: BookRow; parent: BookRow | null } | null> {
  const book = await db.accountBook.findUnique({ where: { id: bookId }, select: BOOK_SELECT });
  if (!book) return null;
  const parent = book.parentId ? await db.accountBook.findUnique({ where: { id: book.parentId }, select: BOOK_SELECT }) : null;
  return { book, parent };
}

/** 帐套记账本位币 */
export async function bookCurrency(db: Db, bookId: string): Promise<string> {
  const x = await bookWithParent(db, bookId);
  return x?.book.baseCurrency ?? x?.parent?.baseCurrency ?? (await pivotCurrency(db));
}

/** 帐套税务辖区(ISO 两位国家码);都没设返回 null */
export async function bookJurisdiction(db: Db, bookId: string): Promise<string | null> {
  const x = await bookWithParent(db, bookId);
  if (!x) return null;
  const own = x.book.jurisdiction ?? x.parent?.jurisdiction;
  if (own) return own;
  const companyId = x.book.companyId ?? x.parent?.companyId;
  if (!companyId) return null;
  return (await db.org.findUnique({ where: { id: companyId }, select: { country: true } }))?.country ?? null;
}

/** 帐套财年起始月(项目帐套跟随上级) */
export async function bookFiscalStart(db: Db, bookId: string): Promise<number> {
  const x = await bookWithParent(db, bookId);
  if (!x) return 1;
  return x.book.parentId && x.parent ? x.parent.fiscalStartMonth : x.book.fiscalStartMonth;
}

/** 部门(或公司节点本身)向上找所属公司 id */
export async function companyOfOrg(db: Db, orgId: string | null | undefined): Promise<string | null> {
  let id = orgId ?? null;
  for (let i = 0; id && i < 20; i++) {
    const o = await db.org.findUnique({ where: { id }, select: { id: true, type: true, parentId: true } });
    if (!o) return null;
    if (o.type === 'company') return o.id;
    id = o.parentId;
  }
  return null;
}

/**
 * 仓库所属公司:仓库上指定的公司(选到部门时向上找公司);未指定时取使用该仓库的门店所属公司;都没有返回 null(老数据,不拦截)
 * ponytail: 未指定公司的仓库只能靠门店推断,上线前应在仓库主数据里补齐所属公司
 */
export async function warehouseCompany(db: Db, warehouseId: string | null | undefined): Promise<string | null> {
  if (!warehouseId) return null;
  const wh = await db.warehouse.findUnique({ where: { id: warehouseId }, select: { companyId: true } });
  if (wh?.companyId) return companyOfOrg(db, wh.companyId);
  const store = await db.store.findFirst({ where: { warehouseId }, select: { deptId: true }, orderBy: { code: 'asc' } });
  return store ? companyOfOrg(db, store.deptId) : null;
}

/** 两个组织节点 / 仓库是否分属不同公司(任一方判断不出公司时视为同一公司,不拦截) */
export function differentCompanies(a: string | null, b: string | null) {
  return !!a && !!b && a !== b;
}

/** 公司本位币:公司默认帐套的本位币;没有公司或没有帐套时取注册国家货币,再退回折算基准币 */
export async function companyCurrency(db: Db, companyId: string | null | undefined): Promise<string> {
  if (companyId) {
    const book = await db.accountBook.findFirst({ where: { companyId, isDefault: true, type: 'company' }, select: { id: true } });
    if (book) return bookCurrency(db, book.id);
    const org = await db.org.findUnique({ where: { id: companyId }, select: { country: true } });
    const byCountry = currencyOfCountry(org?.country);
    if (byCountry) return byCountry;
  }
  return pivotCurrency(db);
}

/** 部门所属公司的本位币(单据按表头部门定公司) */
export async function deptCurrency(db: Db, deptId: string | null | undefined): Promise<string> {
  return companyCurrency(db, await companyOfOrg(db, deptId));
}

// ---------------- 财年 ----------------

/** 期间 YYYY-MM 所在财年的起始期间 */
export function fiscalYearStart(period: string, startMonth: number): string {
  const [y, m] = period.split('-').map(Number);
  const year = m >= startMonth ? y : y - 1;
  return `${year}-${String(startMonth).padStart(2, '0')}`;
}

/** 期间 YYYY-MM 是否为财年最后一个月 */
export function isFiscalYearEnd(period: string, startMonth: number): boolean {
  const m = Number(period.slice(5, 7));
  return m === (startMonth === 1 ? 12 : startMonth - 1);
}
