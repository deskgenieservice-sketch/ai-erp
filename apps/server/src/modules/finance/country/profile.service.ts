// ============================================================
// 公司税务档案:每项「自动判断 + 可手动覆盖」
//   自动判断依据:上一完整财年损益类(income)科目的净贷方合计 = 营业额;审批通过资产卡片在该财年末的净值 = 固定资产。
//   手填营业额 / 固定资产有值时直接用手填值。
//   判断规则(阈值取国家包参数,不论确认状态都用当前值,状态随结果带出供界面提示):
//     小公司 = 营业额 ≤ 上限 且 固定资产 ≤ 上限 且 非专业服务;增值税登记自动 = 非小公司;
//     电子发票按营业额两个门槛分档;最低有效税率自动 = 营业额 ≥ 门槛。
//   档案只影响税务口径与日历,不阻断任何业务流程(缺票照常提交 / 审批)。
// ponytail: 营业额取公司默认帐套(含下级项目帐套)的总账,按本位币直接与门槛比较;集团多帐套 / 多币种口径要换算时在 turnover() 里折算。
// ponytail: 固定资产取资产清单净值,按资产所属公司归集;资产卡片币种不同于本位币时按卡片本位币金额(baseAmount)口径,未单独换算。
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../../common/http';
import { PrismaService } from '../../../common/prisma';
import { companyOfOrg, fiscalYearStart } from '../../../core/books';
import { bizToday } from '../../../core/biz-date';
import { AuditService } from '../../../core/core.module';
import { companyBookWhere } from '../../../core/request-context';
import { AssetService } from '../asset.service';
import { GlService } from '../gl.service';
import { POSTED } from '../pl-closing';
import { CountryParamService } from './params.service';
import { countryPack, PACK_CODES } from './registry';
import type { ParamMap, ProfileCtx } from './types';

const tri = z.enum(['auto', 'yes', 'no']);
export const profileSchema = z.object({
  country: z.enum(PACK_CODES),
  vatRegistered: tri.default('auto'),
  smallCompany: tri.default('auto'),
  professionalServices: z.boolean().default(false),
  einvoiceTier: z.enum(['auto', 'large', 'medium', 'emerging', 'none']).default('auto'),
  minEtr: tri.default('auto'),
  turnoverOverride: z.number().min(0).max(1e15).nullable().default(null),
  fixedAssetsOverride: z.number().min(0).max(1e15).nullable().default(null),
  note: z.string().trim().max(500).nullish().transform((v) => v || null),
  // 电子发票供方信息:未传(undefined)保持原值,传空串 / null 清空
  tin: z.string().trim().max(40).nullish().transform((v) => (v === undefined ? undefined : v || null)),
  rcNumber: z.string().trim().max(40).nullish().transform((v) => (v === undefined ? undefined : v || null)),
  vatNo: z.string().trim().max(40).nullish().transform((v) => (v === undefined ? undefined : v || null)),
  registeredAddress: z.string().trim().max(300).nullish().transform((v) => (v === undefined ? undefined : v || null)),
});
export type ProfileInput = z.infer<typeof profileSchema>;

const r2 = (v: number) => Math.round(v * 100) / 100;
const addMonths = (period: string, n: number) => {
  const [y, m] = period.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
const USED_PARAMS = ['smallCoTurnover', 'smallCoFixedAssets', 'minEtrTurnover', 'einvLargeTurnover', 'einvMediumTurnover', 'einvLargeFrom', 'einvMediumFrom', 'einvEmergingFrom'];

@Injectable()
export class CompanyTaxProfileService {
  constructor(
    private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly gl: GlService,
    private readonly assets: AssetService, private readonly params: CountryParamService,
  ) {}

  /** 公司节点:必须存在、是公司,且在当前请求的公司范围内 */
  async company(companyId: string) {
    const scope = companyBookWhere().companyId?.in;
    const org = await this.prisma.org.findFirst({ where: { id: companyId, type: 'company', ...(scope ? { AND: [{ id: { in: scope } }] } : {}) } });
    if (!org) throw new BizException('common.notFound', 404);
    return org;
  }

  /** 公司当前生效的税务国家:档案里的国家优先,其次公司注册国家 */
  async countryOf(companyId: string, orgCountry: string | null | undefined) {
    const p = await this.prisma.companyTaxProfile.findUnique({ where: { companyId }, select: { country: true } });
    return p?.country ?? orgCountry ?? null;
  }

  /** 上一完整财年(按公司默认帐套的财年起始月):[from, to] 期间 */
  private lastFiscalYear(fiscalStart: number, today = bizToday()) {
    const cur = fiscalYearStart(today.slice(0, 7), fiscalStart);
    return { from: addMonths(cur, -12), to: addMonths(cur, -1) };
  }

  private async turnover(bookId: string | null, from: string, to: string) {
    if (!bookId) return 0;
    const ids = await this.gl.bookIds(bookId, true);
    const income = (await this.prisma.account.findMany({ where: { category: 'income' }, select: { code: true } })).map((a) => a.code);
    if (!income.length) return 0;
    const s = await this.prisma.voucherLine.aggregate({
      where: { accountCode: { in: income }, voucher: { bookId: { in: ids }, status: { in: POSTED }, period: { gte: from, lte: to }, sourceType: { not: 'pl_closing' } } },
      _sum: { debit: true, credit: true },
    });
    return r2(Number(s._sum.credit ?? 0) - Number(s._sum.debit ?? 0));
  }

  private async fixedAssets(companyId: string, period: string) {
    const reg = await this.assets.register(period);
    const cache = new Map<string, string | null>();
    let sum = 0;
    for (const r of reg.rows) {
      if (r.state === 'disposed' || !r.dept) continue;
      if (!cache.has(r.dept.id)) cache.set(r.dept.id, await companyOfOrg(this.prisma, r.dept.id));
      if (cache.get(r.dept.id) === companyId) sum += r.net;
    }
    return r2(sum);
  }

  private async hasPayeStaff(companyId: string) {
    const today = bizToday();
    const rows = await this.prisma.employeeProfile.findMany({
      where: { taxScheme: 'NG_PAYE', isActive: true, OR: [{ leaveDate: null }, { leaveDate: { gte: new Date(today) } }] },
      select: { user: { select: { deptId: true } } },
    });
    const depts = [...new Set(rows.map((r) => r.user.deptId).filter((x): x is string => !!x))];
    for (const d of depts) if ((await companyOfOrg(this.prisma, d)) === companyId) return true;
    return false;
  }

  /** 档案 + 自动判断 + 依据(接口 GET 的返回,日历也复用 effective 部分) */
  async get(companyId: string) {
    const org = await this.company(companyId);
    const row = await this.prisma.companyTaxProfile.findUnique({ where: { companyId } });
    const country = row?.country ?? org.country ?? null;
    const pack = countryPack(country);
    const profile = {
      exists: !!row, country, vatRegistered: row?.vatRegistered ?? 'auto', smallCompany: row?.smallCompany ?? 'auto',
      professionalServices: row?.professionalServices ?? false, einvoiceTier: row?.einvoiceTier ?? 'auto', minEtr: row?.minEtr ?? 'auto',
      turnoverOverride: row?.turnoverOverride == null ? null : Number(row.turnoverOverride),
      fixedAssetsOverride: row?.fixedAssetsOverride == null ? null : Number(row.fixedAssetsOverride),
      tin: row?.tin ?? null, rcNumber: row?.rcNumber ?? null, vatNo: row?.vatNo ?? null, registeredAddress: row?.registeredAddress ?? null,
      note: row?.note ?? null, updatedBy: row?.updatedBy ?? null, updatedAt: row?.updatedAt ?? null,
    };
    const base = { companyId, nameZh: org.nameZh, nameEn: org.nameEn, orgCountry: org.country, packAvailable: !!pack, profile };
    if (!pack) return { ...base, auto: null, effective: null, basis: null, params: [] };

    const book = await this.prisma.accountBook.findFirst({ where: { companyId, type: 'company', isDefault: true, isActive: true }, select: { id: true, code: true, fiscalStartMonth: true } });
    const fiscalStart = book?.fiscalStartMonth ?? 1;
    const fy = this.lastFiscalYear(fiscalStart);
    const { values: pv, status } = await this.params.values(pack.code);
    const turnoverAuto = await this.turnover(book?.id ?? null, fy.from, fy.to);
    const assetsAuto = await this.fixedAssets(companyId, fy.to);
    const turnover = profile.turnoverOverride ?? turnoverAuto;
    const fixedAssets = profile.fixedAssetsOverride ?? assetsAuto;
    const n = (k: string) => Number(pv[k]);

    const smallAuto = turnover <= n('smallCoTurnover') && fixedAssets <= n('smallCoFixedAssets') && !profile.professionalServices;
    const small = profile.smallCompany === 'auto' ? smallAuto : profile.smallCompany === 'yes';
    const vatAuto = !small;
    const tierAuto: ProfileCtx['einvoiceTier'] = turnover >= n('einvLargeTurnover') ? 'large' : turnover >= n('einvMediumTurnover') ? 'medium' : 'emerging';
    const minEtrAuto = turnover >= n('minEtrTurnover');
    const tier = profile.einvoiceTier === 'auto' ? tierAuto : (profile.einvoiceTier as ProfileCtx['einvoiceTier']);
    const tierFrom = tier === 'large' ? pv.einvLargeFrom : tier === 'medium' ? pv.einvMediumFrom : tier === 'emerging' ? pv.einvEmergingFrom : null;
    const effective = {
      smallCompany: small,
      vatRegistered: profile.vatRegistered === 'auto' ? vatAuto : profile.vatRegistered === 'yes',
      einvoiceTier: tier, einvoiceFrom: tierFrom ?? null,
      minEtr: profile.minEtr === 'auto' ? minEtrAuto : profile.minEtr === 'yes',
      hasPayeStaff: await this.hasPayeStaff(companyId), fiscalStartMonth: fiscalStart,
    };
    return {
      ...base,
      auto: { smallCompany: smallAuto, vatRegistered: vatAuto, einvoiceTier: tierAuto, minEtr: minEtrAuto },
      effective,
      basis: {
        bookId: book?.id ?? null, bookCode: book?.code ?? null, periodFrom: fy.from, periodTo: fy.to,
        turnover: { auto: turnoverAuto, override: profile.turnoverOverride, used: turnover },
        fixedAssets: { auto: assetsAuto, override: profile.fixedAssetsOverride, used: fixedAssets },
      },
      params: USED_PARAMS.map((k) => ({ key: k, value: pv[k], status: status[k] })),
    };
  }

  /** 日历 / 预警用:公司的税务国家 + 合并后的档案结论 + 参数表;没有国家包返回 null */
  async context(companyId: string): Promise<{ country: string; ctx: ProfileCtx; params: ParamMap } | null> {
    const g = await this.get(companyId);
    if (!g.packAvailable || !g.effective || !g.profile.country) return null;
    const { values } = await this.params.values(g.profile.country);
    const e = g.effective;
    return {
      country: g.profile.country, params: values,
      ctx: { vatRegistered: e.vatRegistered, smallCompany: e.smallCompany, minEtr: e.minEtr, einvoiceTier: e.einvoiceTier, hasPayeStaff: e.hasPayeStaff, fiscalStartMonth: e.fiscalStartMonth },
    };
  }

  async save(userId: string, companyId: string, dto: ProfileInput) {
    await this.company(companyId);
    const data = {
      country: dto.country, vatRegistered: dto.vatRegistered, smallCompany: dto.smallCompany, professionalServices: dto.professionalServices,
      einvoiceTier: dto.einvoiceTier, minEtr: dto.minEtr, note: dto.note, updatedBy: userId,
      tin: dto.tin, rcNumber: dto.rcNumber, vatNo: dto.vatNo, registeredAddress: dto.registeredAddress,
      turnoverOverride: dto.turnoverOverride === null ? null : new Prisma.Decimal(dto.turnoverOverride),
      fixedAssetsOverride: dto.fixedAssetsOverride === null ? null : new Prisma.Decimal(dto.fixedAssetsOverride),
    };
    await this.prisma.companyTaxProfile.upsert({ where: { companyId }, create: { companyId, ...data }, update: data });
    await this.audit.log(userId, 'finance.country.profile.save', `company:${companyId}`, { companyId, ...dto });
    return this.get(companyId);
  }
}
