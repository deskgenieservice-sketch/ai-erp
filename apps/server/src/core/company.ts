// ============================================================
// 建公司:公司组织节点 + 默认帐套(每家公司独立记账)
//   组织架构「新增公司」(iam/orgs)与开通引导「一次建好集团」(setup/quick)共用。
//   帐套编码与公司相同,重名时加后缀;本位币按国家(core/country.ts),启用期间 = 本月;本位币处于停用时自动启用。
// ============================================================
import type { Prisma } from '@prisma/client';
import { activateCurrency } from '../modules/finance/fx-fetch';
import { bizToday } from './biz-date';
import { currencyOfCountry } from './country';
import type { Db } from '../common/prisma';

export interface NewCompany {
  code: string; nameZh: string; nameEn: string; country: string | null;
  industries: string[]; modules: string[]; parentId: string | null; leaderId?: string | null; sort?: number;
}

/** 在事务里建公司与默认帐套;activated = 本位币刚被启用(调用方在事务提交后触发一次汇率抓取) */
export async function createCompanyWithBook(tx: Prisma.TransactionClient, d: NewCompany) {
  const org = await tx.org.create({
    data: {
      code: d.code, nameZh: d.nameZh, nameEn: d.nameEn, type: 'company', country: d.country,
      industries: d.industries, modules: d.modules, parentId: d.parentId, leaderId: d.leaderId ?? null, sort: d.sort ?? 0,
    },
  });
  const taken = await tx.accountBook.findUnique({ where: { code: d.code } });
  const baseCurrency = currencyOfCountry(org.country) ?? null;
  const activated = await activateCurrency(tx, baseCurrency);
  await tx.accountBook.create({
    data: {
      code: taken ? `${d.code}-${org.id.slice(-4)}` : d.code, nameZh: d.nameZh, nameEn: d.nameEn,
      type: 'company', isDefault: true, companyId: org.id, startPeriod: bizToday().slice(0, 7),
      baseCurrency, jurisdiction: org.country ?? null,
    },
  });
  return { org, activated };
}

/** 下属公司编码没填时自动取:国家代码 + 两位序号(NG01、NG02…),跳过组织与帐套里已占用的;taken 是本批已分配的 */
export async function newCompanyCode(db: Db, country: string, taken: Set<string> = new Set()): Promise<string> {
  const prefix = country.toUpperCase();
  const [orgs, books] = await Promise.all([
    db.org.findMany({ where: { code: { startsWith: prefix } }, select: { code: true } }),
    db.accountBook.findMany({ where: { code: { startsWith: prefix } }, select: { code: true } }),
  ]);
  const used = new Set([...orgs, ...books].map((x) => x.code));
  for (let k = 1; k < 1000; k++) {
    const c = `${prefix}${String(k).padStart(2, '0')}`;
    if (!used.has(c) && !taken.has(c)) { taken.add(c); return c; }
  }
  throw new Error(`company code exhausted for ${prefix}`);
}
