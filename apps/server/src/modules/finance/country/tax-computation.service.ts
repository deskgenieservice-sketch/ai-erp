// ============================================================
// 年度税务计算表(公司 + 财年):会计利润 → 加回会计折旧 → 手工调整 → 可评税利润 → 亏损弥补 → 资本免税额 → 应税利润 → CIT / 发展税 / 最低有效税率
//   会计利润 = 财年内总账损益类(income / expense 科目,不含损益结转凭证)净贷方,本位币,取公司默认帐套(含下级帐套)。
//   会计折旧加回 = 财年内折旧凭证(sourceType=depreciation)在损益类科目上的净借方(与资产计提折旧凭证同一来源;进合同履约成本的折旧不在损益里,不加回)。
//   资本免税额:本年取定稿的资本免税额;没有定稿取实时计算并提示。可用额 = 本年 + 上年结转;抵扣上限 = 亏损弥补后利润 × caProfitCapPct%,余额结转。
//   上年结转(亏损 / 免税额):手填优先;没填且上年税务计算表已定稿,取上年结果的结转额。
//   CIT 税率按档案「小公司」取 smallCoCitRate 或 citRate;发展税:小公司免,否则 devLevyRate × 应税利润;
//   档案「最低有效税率」适用时 ETR = (CIT + 发展税)/ 会计利润,低于 minEtrRate 显示补税参考额,只作参考,待会计师确认。
//   参数全部列出取值与确认状态;有未确认参数时结果带警示。草稿可存,定稿锁定。
// ponytail: 亏损弥补不限年限、不拆分亏损年度;资本免税额抵扣上限的基数取「亏损弥补后的利润」(新法无明文,按保守口径),口径变化改 cap 一行。
// ponytail: 最低有效税率补税额只做参考值,不并入应缴合计。
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../../common/http';
import { PrismaService } from '../../../common/prisma';
import { AuditService } from '../../../core/core.module';
import { GlService } from '../gl.service';
import { PL_CATEGORIES, POSTED } from '../pl-closing';
import { CapitalAllowanceService } from './capital-allowance.service';
import { fiscalRange } from './fiscal';
import { CompanyTaxProfileService } from './profile.service';

const r2 = (v: number) => Math.round(v * 100) / 100;
const amt = z.number().finite().min(0).max(1e15);

export const adjustmentSchema = z.object({ desc: z.string().trim().min(1).max(100), amount: amt, type: z.enum(['add', 'deduct']) });
export const taxCompSaveSchema = z.object({
  companyId: z.string().min(1).max(40),
  fiscalYear: z.number().int().min(2000).max(2100),
  adjustments: z.array(adjustmentSchema).max(50).default([]),
  caBroughtForward: amt.nullish().transform((v) => v ?? null),
  lossBroughtForward: amt.nullish().transform((v) => v ?? null),
});
export type TaxCompInput = z.infer<typeof taxCompSaveSchema>;
type Adjustment = z.infer<typeof adjustmentSchema>;

const USED_PARAMS = ['citRate', 'smallCoCitRate', 'devLevyRate', 'minEtrRate', 'caProfitCapPct'];

@Injectable()
export class TaxComputationService {
  constructor(
    private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly gl: GlService,
    private readonly profiles: CompanyTaxProfileService, private readonly ca: CapitalAllowanceService,
  ) {}

  /** 总账取数:会计利润与会计折旧(本位币) */
  private async ledgerFigures(bookId: string, from: string, to: string) {
    const ids = await this.gl.bookIds(bookId, true);
    const pl = (await this.prisma.account.findMany({ where: { category: { in: PL_CATEGORIES } }, select: { code: true } })).map((a) => a.code);
    if (!pl.length) return { profit: 0, depreciation: 0 };
    const voucher = { bookId: { in: ids }, status: { in: POSTED }, period: { gte: from, lte: to } };
    const [p, d] = await Promise.all([
      this.prisma.voucherLine.aggregate({ where: { accountCode: { in: pl }, voucher: { ...voucher, sourceType: { not: 'pl_closing' } } }, _sum: { debit: true, credit: true } }),
      this.prisma.voucherLine.aggregate({ where: { accountCode: { in: pl }, voucher: { ...voucher, sourceType: 'depreciation' } }, _sum: { debit: true, credit: true } }),
    ]);
    return { profit: r2(Number(p._sum.credit ?? 0) - Number(p._sum.debit ?? 0)), depreciation: r2(Number(d._sum.debit ?? 0) - Number(d._sum.credit ?? 0)) };
  }

  /** 按输入计算(只算不存) */
  async compute(companyId: string, fiscalYear: number, input: { adjustments: Adjustment[]; caBroughtForward: number | null; lossBroughtForward: number | null }) {
    const c = await this.ca.context(companyId);
    if (!c.bookId) throw new BizException('finance.taxCompNoBook', 400);
    const ctx = await this.profiles.context(companyId);
    if (!ctx) throw new BizException('finance.countryNoPack', 404, { country: c.pack.code });
    const { from, to } = fiscalRange(fiscalYear, c.fiscalStartMonth);
    const num = (k: string) => Number(c.values[k]);
    const warnings: string[] = [];

    const { profit, depreciation } = await this.ledgerFigures(c.bookId, from, to);
    const addAdj = r2(input.adjustments.filter((a) => a.type === 'add').reduce((s, a) => s + a.amount, 0));
    const deductAdj = r2(input.adjustments.filter((a) => a.type === 'deduct').reduce((s, a) => s + a.amount, 0));
    const assessable = r2(profit + depreciation + addAdj - deductAdj);

    // 上年结转:手填优先,否则取上年已定稿税务计算表
    const prev = await this.prisma.taxComputation.findUnique({ where: { companyId_fiscalYear: { companyId, fiscalYear: fiscalYear - 1 } } });
    const prevResult = prev?.status === 'final' ? (prev.result as { loss?: { carriedForward?: number }; ca?: { carriedForward?: number } }) : null;
    const lossBf = input.lossBroughtForward ?? prevResult?.loss?.carriedForward ?? 0;
    const caBf = input.caBroughtForward ?? prevResult?.ca?.carriedForward ?? 0;

    // 亏损弥补
    const lossUsed = r2(Math.min(lossBf, Math.max(assessable, 0)));
    const lossCf = r2(lossBf - lossUsed + Math.max(-assessable, 0));
    const afterLoss = r2(Math.max(assessable, 0) - lossUsed);

    // 资本免税额
    const final = await this.ca.finalResult(companyId, fiscalYear);
    const caRun = final ?? (await this.ca.compute(companyId, fiscalYear));
    if (!final) warnings.push('caNotFinal');
    if (caRun.total.pendingVerifyCount) warnings.push('caPendingVerify');
    const caCurrent = caRun.total.allowance;
    const caAvailable = r2(caCurrent + caBf);
    const capPct = num('caProfitCapPct');
    const caCap = r2((afterLoss * capPct) / 100);
    const caUsed = r2(Math.min(caAvailable, caCap));
    const caCf = r2(caAvailable - caUsed);
    const taxable = r2(Math.max(afterLoss - caUsed, 0));

    const small = ctx.ctx.smallCompany;
    const citRate = small ? num('smallCoCitRate') : num('citRate');
    const cit = r2((taxable * citRate) / 100);
    const levyRate = small ? 0 : num('devLevyRate');
    const levy = r2((taxable * levyRate) / 100);

    // 最低有效税率:ETR = (CIT + 发展税) / 会计利润
    const etrApplies = ctx.ctx.minEtr;
    const minRate = num('minEtrRate');
    const etr = etrApplies && profit > 0 ? r2(((cit + levy) / profit) * 100) : null;
    const belowMin = etr !== null && etr < minRate;
    const topUp = belowMin ? r2(Math.max((profit * minRate) / 100 - (cit + levy), 0)) : 0;

    const params = USED_PARAMS.map((k) => ({ key: k, value: c.values[k], status: c.status[k] }));
    const pending = [...params, ...caRun.params].filter((p) => p.status !== 'confirmed').map((p) => p.key);
    const pendingParams = [...new Set(pending)];
    if (pendingParams.length) warnings.push('paramsPending');
    return {
      companyId, fiscalYear, periodFrom: from, periodTo: to,
      accountingProfit: profit, depreciationAddBack: depreciation, adjustments: input.adjustments, adjustmentsAdd: addAdj, adjustmentsDeduct: deductAdj,
      assessableProfit: assessable,
      loss: { broughtForward: r2(lossBf), used: lossUsed, carriedForward: lossCf },
      profitAfterLoss: afterLoss,
      ca: {
        source: final ? 'final' : 'live', current: caCurrent, broughtForward: r2(caBf), available: caAvailable, capPct, cap: caCap, used: caUsed, carriedForward: caCf,
        pendingVerifyCount: caRun.total.pendingVerifyCount,
      },
      taxableProfit: taxable,
      smallCompany: small, citRate, cit, devLevyRate: levyRate, devLevy: levy, devLevyBasis: 'taxableProfit',
      minEtr: { applies: etrApplies, etr, rate: minRate, belowMin, topUp, note: 'reference' },
      totalTax: r2(cit + levy),
      params, pendingParams, warnings,
    };
  }

  private row(companyId: string, fiscalYear: number) {
    return this.prisma.taxComputation.findUnique({ where: { companyId_fiscalYear: { companyId, fiscalYear } } });
  }

  private inputsOf(row: Awaited<ReturnType<TaxComputationService['row']>>) {
    return {
      adjustments: ((row?.adjustments ?? []) as unknown as Adjustment[]),
      caBroughtForward: row?.caBroughtForward == null ? null : Number(row.caBroughtForward),
      lossBroughtForward: row?.lossBroughtForward == null ? null : Number(row.lossBroughtForward),
    };
  }

  /** 查看:定稿 = 保存的结果;否则按草稿输入(没有则空输入)实时计算 */
  async get(companyId: string, fiscalYear: number) {
    await this.profiles.company(companyId);
    const row = await this.row(companyId, fiscalYear);
    const inputs = this.inputsOf(row);
    const final = row?.status === 'final';
    const result = final ? (row!.result as unknown as Awaited<ReturnType<TaxComputationService['compute']>>) : await this.compute(companyId, fiscalYear, inputs);
    return { companyId, fiscalYear, status: row?.status ?? 'draft', saved: !!row, finalizedAt: row?.finalizedAt ?? null, updatedAt: row?.updatedAt ?? null, inputs, result };
  }

  private async persist(userId: string, dto: TaxCompInput, status: 'draft' | 'final') {
    const result = await this.compute(dto.companyId, dto.fiscalYear, dto);
    const data = {
      status, adjustments: dto.adjustments as unknown as Prisma.InputJsonValue, result: result as unknown as Prisma.InputJsonValue,
      caBroughtForward: dto.caBroughtForward === null ? null : new Prisma.Decimal(dto.caBroughtForward),
      lossBroughtForward: dto.lossBroughtForward === null ? null : new Prisma.Decimal(dto.lossBroughtForward),
      createdBy: userId, ...(status === 'final' ? { finalizedBy: userId, finalizedAt: new Date() } : { finalizedBy: null, finalizedAt: null }),
    };
    await this.prisma.taxComputation.upsert({ where: { companyId_fiscalYear: { companyId: dto.companyId, fiscalYear: dto.fiscalYear } }, create: { companyId: dto.companyId, fiscalYear: dto.fiscalYear, ...data }, update: data });
    return result;
  }

  private async assertOpen(companyId: string, fiscalYear: number) {
    const row = await this.row(companyId, fiscalYear);
    if (row?.status === 'final') throw new BizException('finance.taxCompLocked', 400, { year: fiscalYear });
    return row;
  }

  async save(userId: string, dto: TaxCompInput) {
    await this.profiles.company(dto.companyId);
    await this.assertOpen(dto.companyId, dto.fiscalYear);
    const r = await this.persist(userId, dto, 'draft');
    await this.audit.log(userId, 'finance.taxcomp.save', `company:${dto.companyId}`, { companyId: dto.companyId, fiscalYear: dto.fiscalYear, adjustments: dto.adjustments, caBroughtForward: dto.caBroughtForward, lossBroughtForward: dto.lossBroughtForward, taxableProfit: r.taxableProfit });
    return this.get(dto.companyId, dto.fiscalYear);
  }

  /** 定稿:按已保存的草稿输入重算并锁定(没有草稿按空输入) */
  async finalize(userId: string, companyId: string, fiscalYear: number) {
    await this.profiles.company(companyId);
    const row = await this.assertOpen(companyId, fiscalYear);
    const r = await this.persist(userId, { companyId, fiscalYear, ...this.inputsOf(row) }, 'final');
    await this.audit.log(userId, 'finance.taxcomp.finalize', `company:${companyId}`, { companyId, fiscalYear, taxableProfit: r.taxableProfit, totalTax: r.totalTax, pendingParams: r.pendingParams });
    return this.get(companyId, fiscalYear);
  }

  async unfinalize(userId: string, companyId: string, fiscalYear: number) {
    await this.profiles.company(companyId);
    const row = await this.row(companyId, fiscalYear);
    if (!row || row.status !== 'final') throw new BizException('finance.taxCompNotFinal', 400);
    await this.prisma.taxComputation.update({ where: { id: row.id }, data: { status: 'draft', finalizedBy: null, finalizedAt: null } });
    await this.audit.log(userId, 'finance.taxcomp.unfinalize', `company:${companyId}`, { companyId, fiscalYear, finalizedBy: row.finalizedBy, finalizedAt: row.finalizedAt });
    return this.get(companyId, fiscalYear);
  }
}
