// ============================================================
// 资本免税额(尼日利亚 NTA 2025 第一附表):按公司 + 财年逐资产计算,草稿可存、定稿锁定
//   规则(参数全在国家包 capitalAllowance 分组,待会计师确认):
//     直线法单一年率,没有初始免税额;年内使用不足一年按月份比例(启用月 = 资产入账日期所在月,含当月);账面保留名义值(成本 × caNominalPct%)至处置。
//     资格:有税务类别,且 VAT 已缴(yes);VAT 缴纳情况「未知」在 caRequireVatProof=true 时按不可计提处理,列为「待核实」。
//     税务成本 = 卡片本位币原值(baseAmount);期初税务净值:有 taxOpeningWdv 用它(旧资产过渡),否则从入账财年起按新法年率逐年推算。
//     过渡(旧资产,填了 taxOpeningWdv):剩余年限 = 新法年数(100 / 年率)− 已用年数,期初净值扣名义值后在剩余年限内平均;已用年数 ≥ 新法年数 → 过渡首年一次给到名义值。
//     当年处置:本年不计,列出处置时税务净值;平衡调整(balancing charge / allowance)不计算,标「待会计师确认」。
//   缺票不阻断:资产税务字段缺失只让该资产「不可计提 / 待核实」,不拦任何业务流程。
// ponytail: 期初税务净值现算(从入账财年逐年推算),没有保存逐年结果;资产数很多或口径常调整时,改为定稿时落逐年结果并以上年定稿期末作期初。
// ponytail: 旧资产过渡年固定为「首个起始月不早于 2026-01 的财年」(NTA 生效日 2026-01-01),要改日期时调整 NTA_EFFECTIVE。
// ponytail: 资产归属公司取卡片当前部门(不还原变更单调拨前归属);资产币种不同于本位币时按卡片 baseAmount,未另行折算。
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../../common/http';
import { PrismaService } from '../../../common/prisma';
import { companyOfOrg } from '../../../core/books';
import { AuditService } from '../../../core/core.module';
import { CountryParamService } from './params.service';
import { CompanyTaxProfileService } from './profile.service';
import { countryPack, capitalClasses } from './registry';
import { addMonths, fiscalRange, fiscalYearOf, monthsBetween } from './fiscal';

const NTA_EFFECTIVE = '2026-01';
const r2 = (v: number) => Math.round(v * 100) / 100;
const ym = (d: Date) => d.toISOString().slice(0, 7);

export const caQuerySchema = z.object({ companyId: z.string().min(1).max(40), fiscalYear: z.coerce.number().int().min(2000).max(2100) });
export const caBodySchema = z.object({ companyId: z.string().min(1).max(40), fiscalYear: z.number().int().min(2000).max(2100) });

export type CaReason =
  | 'ok' | 'legacy' | 'legacy_one_off' | 'no_class' | 'vat_unverified' | 'vat_not_paid' | 'disposed_in_year' | 'pre_transition' | 'nominal_reached';

export interface CaLine {
  assetId: string; docNo: string; assetName: string; taxClass: string | null; taxVatPaid: string; acquiredOn: string; useStart: string;
  cost: number; ratePct: number; months: number; opening: number; allowance: number; closing: number;
  /** ok 已计算 / pending_verify 待核实(VAT 未知)/ ineligible 不可计提 / disposed 当年处置 */
  status: 'ok' | 'pending_verify' | 'ineligible' | 'disposed';
  reason: CaReason; /** 当年处置的平衡调整标记 */ balancing: boolean;
}
export interface CaClassTotal { taxClass: string; count: number; cost: number; opening: number; allowance: number; closing: number }
export interface CaResult {
  companyId: string; fiscalYear: number; periodFrom: string; periodTo: string;
  lines: CaLine[]; byClass: CaClassTotal[];
  total: { cost: number; opening: number; allowance: number; closing: number; pendingVerifyCount: number; pendingVerifyCost: number };
  params: { key: string; value: unknown; status: string }[];
}

@Injectable()
export class CapitalAllowanceService {
  constructor(
    private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly params: CountryParamService,
    private readonly profiles: CompanyTaxProfileService,
  ) {}

  /** 公司上下文:国家包参数(取值 + 状态)、默认帐套与财年起始月;没有国家包报错 */
  async context(companyId: string) {
    const org = await this.profiles.company(companyId);
    const country = await this.profiles.countryOf(companyId, org.country);
    const pack = countryPack(country);
    if (!pack) throw new BizException('finance.countryNoPack', 404, { country: country ?? '-' });
    const book = await this.prisma.accountBook.findFirst({ where: { companyId, type: 'company', isDefault: true, isActive: true }, select: { id: true, fiscalStartMonth: true } });
    const { values, status } = await this.params.values(pack.code);
    return { org, pack, values, status, bookId: book?.id ?? null, fiscalStartMonth: book?.fiscalStartMonth ?? 1 };
  }

  /** 逐资产计算(只算不存) */
  async compute(companyId: string, fiscalYear: number): Promise<CaResult> {
    const c = await this.context(companyId);
    const { from, to } = fiscalRange(fiscalYear, c.fiscalStartMonth);
    const num = (k: string) => Number(c.values[k]);
    const nominalPct = num('caNominalPct');
    const requireVat = c.values.caRequireVatProof !== false;
    const classRate = new Map(capitalClasses().map((x) => [x.key, num(x.rateParam)]));
    // 过渡财年:首个起始月不早于 NTA 生效月的财年
    const transFy = fiscalYearOf(`${NTA_EFFECTIVE.slice(0, 4)}-${String(c.fiscalStartMonth).padStart(2, '0')}`, c.fiscalStartMonth);
    const transStart = fiscalRange(transFy, c.fiscalStartMonth).from;

    const assets = await this.prisma.fixedAsset.findMany({ where: { status: 'approved' }, orderBy: { docNo: 'asc' } });
    const owned = new Map<string, string | null>();
    const lines: CaLine[] = [];
    for (const a of assets) {
      if (!owned.has(a.deptId)) owned.set(a.deptId, await companyOfOrg(this.prisma, a.deptId));
      if (owned.get(a.deptId) !== companyId) continue;
      const acquired = ym(a.docDate);
      if (acquired > to) continue;
      const disposed = a.disposalDate ? a.disposalDate.toISOString().slice(0, 10) : null;
      if (disposed && disposed.slice(0, 7) < from) continue;
      const cost = r2(Number(a.baseAmount));
      const ratePct = a.taxClass ? classRate.get(a.taxClass) ?? 0 : 0;
      const base = { assetId: a.id, docNo: a.docNo, assetName: a.assetName, taxClass: a.taxClass, taxVatPaid: a.taxVatPaid, acquiredOn: a.docDate.toISOString().slice(0, 10), useStart: acquired, cost, ratePct, months: 0, opening: 0, allowance: 0, closing: 0, balancing: false };
      if (!a.taxClass || !ratePct) { lines.push({ ...base, status: 'ineligible', reason: 'no_class' }); continue; }
      if (a.taxVatPaid === 'no') { lines.push({ ...base, status: 'ineligible', reason: 'vat_not_paid' }); continue; }
      if (a.taxVatPaid !== 'yes' && requireVat) { lines.push({ ...base, status: 'pending_verify', reason: 'vat_unverified' }); continue; }

      const nominal = r2((cost * nominalPct) / 100);
      const rate = ratePct / 100;
      let opening = 0, allowance = 0, months = 0;
      let reason: CaReason = 'ok';
      if (a.taxOpeningWdv !== null) {
        // 旧资产过渡:期初净值 = 过渡财年初的税务净值
        const wdv0 = Number(a.taxOpeningWdv);
        const k = fiscalYear - transFy;
        if (k < 0) { lines.push({ ...base, status: 'ineligible', reason: 'pre_transition' }); continue; }
        const years = 100 / ratePct;
        const used = a.taxOpeningYearsUsed ?? Math.max(0, Math.floor(monthsBetween(acquired, transStart) / 12));
        const remain = years - used;
        const total = Math.max(0, wdv0 - nominal);
        const annual = remain <= 0 ? total : total / remain;
        const before = remain <= 0 ? (k >= 1 ? total : 0) : Math.min(total, annual * k);
        opening = wdv0 - before;
        allowance = Math.min(annual, total - before);
        months = 12;
        reason = remain <= 0 ? 'legacy_one_off' : 'legacy';
      } else {
        const acqFy = fiscalYearOf(acquired, c.fiscalStartMonth);
        let wdv = cost;
        for (let y = acqFy; y <= fiscalYear && y < acqFy + 80; y++) {
          const r = fiscalRange(y, c.fiscalStartMonth);
          const m = y === acqFy ? monthsBetween(acquired > r.from ? acquired : r.from, r.to) + 1 : 12;
          const allow = Math.min((cost * rate * m) / 12, Math.max(0, wdv - nominal));
          if (y === fiscalYear) { opening = wdv; allowance = allow; months = m; }
          wdv -= allow;
        }
      }
      opening = r2(opening); allowance = r2(allowance);
      if (disposed) {
        // 当年处置:本年不计,列处置时税务净值;平衡调整待会计师确认
        lines.push({ ...base, months, opening, allowance: 0, closing: opening, status: 'disposed', reason: 'disposed_in_year', balancing: true });
        continue;
      }
      if (allowance <= 0 && opening > 0 && opening <= nominal + 0.005) reason = 'nominal_reached';
      lines.push({ ...base, months, opening, allowance, closing: r2(opening - allowance), status: 'ok', reason });
    }

    const byClass = new Map<string, CaClassTotal>();
    for (const l of lines) {
      if (l.status !== 'ok') continue;
      const x = byClass.get(l.taxClass!) ?? { taxClass: l.taxClass!, count: 0, cost: 0, opening: 0, allowance: 0, closing: 0 };
      x.count += 1; x.cost += l.cost; x.opening += l.opening; x.allowance += l.allowance; x.closing += l.closing;
      byClass.set(l.taxClass!, x);
    }
    const ok = lines.filter((l) => l.status === 'ok');
    const sum = (k: 'cost' | 'opening' | 'allowance' | 'closing') => r2(ok.reduce((s, l) => s + l[k], 0));
    const pending = lines.filter((l) => l.status === 'pending_verify');
    const used = ['caRequireVatProof', 'caNominalPct', ...capitalClasses().map((x) => x.rateParam)];
    return {
      companyId, fiscalYear, periodFrom: from, periodTo: to, lines,
      byClass: [...byClass.values()].map((x) => ({ ...x, cost: r2(x.cost), opening: r2(x.opening), allowance: r2(x.allowance), closing: r2(x.closing) })),
      total: { cost: sum('cost'), opening: sum('opening'), allowance: sum('allowance'), closing: sum('closing'), pendingVerifyCount: pending.length, pendingVerifyCost: r2(pending.reduce((s, l) => s + l.cost, 0)) },
      params: used.map((k) => ({ key: k, value: c.values[k], status: c.status[k] })),
    };
  }

  private async row(companyId: string, fiscalYear: number) {
    return this.prisma.capitalAllowanceRun.findUnique({ where: { companyId_fiscalYear: { companyId, fiscalYear } } });
  }

  private view(row: NonNullable<Awaited<ReturnType<CapitalAllowanceService['row']>>>): CaResult & { status: string; saved: true; finalizedAt: Date | null; updatedAt: Date } {
    const summary = row.summary as unknown as Pick<CaResult, 'byClass' | 'total'>;
    return {
      companyId: row.companyId, fiscalYear: row.fiscalYear, periodFrom: row.periodFrom, periodTo: row.periodTo, lines: row.lines as unknown as CaLine[],
      byClass: summary.byClass, total: summary.total, params: row.params as unknown as CaResult['params'], status: row.status, saved: true, finalizedAt: row.finalizedAt, updatedAt: row.updatedAt,
    };
  }

  /** 查看:定稿 = 保存的结果;草稿 / 未保存 = 实时计算(saved 标记是否存过草稿) */
  async get(companyId: string, fiscalYear: number) {
    await this.profiles.company(companyId);
    const row = await this.row(companyId, fiscalYear);
    if (row?.status === 'final') return this.view(row);
    return { ...(await this.compute(companyId, fiscalYear)), status: 'draft', saved: !!row, finalizedAt: null, updatedAt: row?.updatedAt ?? null };
  }

  /** 定稿结果(给税务计算表取数);没有定稿返回 null */
  async finalResult(companyId: string, fiscalYear: number) {
    const row = await this.row(companyId, fiscalYear);
    return row?.status === 'final' ? this.view(row) : null;
  }

  private async persist(userId: string, companyId: string, fiscalYear: number, status: 'draft' | 'final') {
    const r = await this.compute(companyId, fiscalYear);
    const data = {
      status, periodFrom: r.periodFrom, periodTo: r.periodTo, lines: r.lines as unknown as Prisma.InputJsonValue,
      summary: { byClass: r.byClass, total: r.total } as unknown as Prisma.InputJsonValue, params: r.params as unknown as Prisma.InputJsonValue,
      createdBy: userId, ...(status === 'final' ? { finalizedBy: userId, finalizedAt: new Date() } : { finalizedBy: null, finalizedAt: null }),
    };
    await this.prisma.capitalAllowanceRun.upsert({ where: { companyId_fiscalYear: { companyId, fiscalYear } }, create: { companyId, fiscalYear, ...data }, update: data });
    return r;
  }

  private async assertOpen(companyId: string, fiscalYear: number) {
    const row = await this.row(companyId, fiscalYear);
    if (row?.status === 'final') throw new BizException('finance.caLocked', 400, { company: companyId, year: fiscalYear });
    return row;
  }

  /** 保存草稿(重算覆盖);定稿后锁定 */
  async save(userId: string, companyId: string, fiscalYear: number) {
    await this.profiles.company(companyId);
    await this.assertOpen(companyId, fiscalYear);
    const r = await this.persist(userId, companyId, fiscalYear, 'draft');
    await this.audit.log(userId, 'finance.ca.save', `company:${companyId}`, { companyId, fiscalYear, allowance: r.total.allowance, lines: r.lines.length });
    return this.get(companyId, fiscalYear);
  }

  async finalize(userId: string, companyId: string, fiscalYear: number) {
    await this.profiles.company(companyId);
    await this.assertOpen(companyId, fiscalYear);
    const r = await this.persist(userId, companyId, fiscalYear, 'final');
    await this.audit.log(userId, 'finance.ca.finalize', `company:${companyId}`, { companyId, fiscalYear, allowance: r.total.allowance, pendingVerify: r.total.pendingVerifyCount });
    return this.get(companyId, fiscalYear);
  }

  async unfinalize(userId: string, companyId: string, fiscalYear: number) {
    await this.profiles.company(companyId);
    const row = await this.row(companyId, fiscalYear);
    if (!row || row.status !== 'final') throw new BizException('finance.caNotFinal', 400);
    await this.prisma.capitalAllowanceRun.update({ where: { id: row.id }, data: { status: 'draft', finalizedBy: null, finalizedAt: null } });
    await this.audit.log(userId, 'finance.ca.unfinalize', `company:${companyId}`, { companyId, fiscalYear, finalizedBy: row.finalizedBy, finalizedAt: row.finalizedAt });
    return this.get(companyId, fiscalYear);
  }
}

