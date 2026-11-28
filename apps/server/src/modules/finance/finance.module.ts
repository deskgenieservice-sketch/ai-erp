// 财务协同模块:借款单 / 差旅报销单 / 帐套 / 凭证自动生成与推送 / 科目余额表 / 财务系统对接
import { Body, Controller, Get, Logger, Module, OnModuleInit, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, pageQuery, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { bizToday } from '../../core/biz-date';
import { companyBookWhere } from '../../core/request-context';
import { AuditService } from '../../core/core.module';
import { DomainEvents } from '../../core/events';
import { Registry } from '../../core/registry';
import { DocAccessService } from '../../core/doc-access';
import { rootTripId, tripMatter } from './trip-matter';
import { DocEngineService } from '../docengine/doc-engine.service';
import { FINANCE_DEFS } from './finance.defs';
import { assetChange } from './asset-change.defs';
import { INVOICE_DEFS } from './invoice.defs';
import { CONNECTOR_SECRETS } from './connectors';
import { revaluationRows } from './fx-revaluation';
import { activateCurrency, FxFetchService } from './fx-fetch';
import { DEFAULT_ACCOUNT_KEYS, DEFAULT_ALERT_SETTINGS, FinanceSettings, MANUAL_RULES, POSTING_RULES } from './posting';
import { ArapController } from './arap.controller';
import { AssetController, AssetService } from './asset.service';
import { TaxController, TaxService } from './tax.service';
import { assertTaxCodeUsable } from './tax-code';
import { ArapService } from './arap.service';
import { CashierController } from './cashier.controller';
import { CashierService } from './cashier.service';
import { GlController } from './gl.controller';
import { GlService } from './gl.service';
import { ReconcileService } from './reconcile.service';
import { FundPlanController, FundPlanService } from './fund-plan';
import { FinanceAlertController, FinanceAlertService } from './alerts';
import { TaxCalendarService } from './country/calendar.service';
import { CountryController } from './country/country.controller';
import { EInvoiceController, EInvoiceService } from './country/einvoice.service';
import { CountryParamService } from './country/params.service';
import { CompanyTaxProfileService } from './country/profile.service';
import { AnnualPackService } from './country/annual-pack.service';
import { CapitalAllowanceService } from './country/capital-allowance.service';
import { TaxComputationService } from './country/tax-computation.service';
import { ReminderService } from '../collab/reminders';
import { budgetGuard, deptBudget } from './budget';
import { StatementsService } from './statements.service';
import { VoucherService } from './voucher.service';

const period = z.string().regex(/^\d{4}-\d{2}$/);

const settingsSchema = z.object({
  accounts: z.record(z.string().max(40), z.string().trim().min(1).max(40)),
  projectExpenseToContractCost: z.boolean(),
  enabledDocTypes: z.array(z.string().max(40)).max(50),
  autoApprove: z.boolean(),
  autoPush: z.boolean(),
  connector: z.enum(['manual', 'webhook', 'kingdee', 'yonyou', 'sap']),
  webhookUrl: z.union([z.url(), z.literal('')]),
  connectorConfig: z.record(z.string().max(40), z.string().trim().max(500)).default({}),
  reportWebhookUrl: z.union([z.url(), z.literal('')]).default(''),
  voucherWord: z.string().trim().min(1).max(4),
  taxDefaults: z.object({ sales: z.string().trim().max(40).default(''), purchase: z.string().trim().max(40).default('') }).default({ sales: '', purchase: '' }),
  allowImpairmentReversal: z.boolean().default(false),
  reportCurrency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default('USD'),
  fxAutoFetch: z.boolean().default(true),
  fxAlertPct: z.number().min(0.1).max(100).default(5),
  alerts: z.object({
    voucherFailureDays: z.number().int().min(0).max(365),
    cashGapWeeks: z.number().int().min(1).max(26),
    budgetWarnPct: z.number().min(1).max(100),
    planOverdueDays: z.number().int().min(0).max(365),
    planCriticalDays: z.number().int().min(0).max(3650),
    reconcile: z.boolean(),
    fxPending: z.boolean(),
    digestAi: z.boolean(),
    taxDueDays: z.number().int().min(0).max(60).default(7),
  }).default(DEFAULT_ALERT_SETTINGS),
  budget: z.object({
    deptAction: z.enum(['stop', 'warn', 'none']),
    projectAction: z.enum(['stop', 'warn', 'none']),
    docTypes: z.array(z.string().max(40)).max(50),
  }).optional(),
  contractOverpay: z.object({ percent: z.number().min(0).max(20), maxAmount: z.number().min(0).max(1e12).nullable() }).optional(),
  paymentTermTemplates: z.array(z.object({
    code: z.string().trim().min(1).max(30),
    name: z.string().trim().min(1).max(100),
    terms: z.array(z.object({ term: z.string().trim().min(1).max(60), percent: z.number().min(0).max(100), days: z.number().int().min(0).max(3650) })).min(1).max(20),
  })).max(50).optional(),
});

const bookSchema = z.object({
  code: z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9_.-]+$/),
  nameZh: z.string().trim().min(1).max(100),
  nameEn: z.string().trim().min(1).max(200),
  parentId: z.string().max(40).nullish(),
  externalCode: z.string().trim().max(40).nullish().transform((v) => v || null),
  startPeriod: period,
  closedPeriod: period.nullish().transform((v) => v || null),
  isActive: z.boolean().default(true),
  /** 记账本位币(三位大写,须是启用币种;空 = 继承上级 / 折算基准币) */
  baseCurrency: z.string().trim().regex(/^[A-Z]{3}$/).nullish().transform((v) => v || null),
  gaap: z.enum(['CAS', 'IFRS', 'IFRS_SME', 'OHADA', 'LOCAL']).optional(),
  fiscalStartMonth: z.coerce.number().int().min(1).max(12).optional(),
  /** 税务辖区(ISO 两位国家码) */
  jurisdiction: z.string().trim().regex(/^[A-Z]{2}$/).nullish().transform((v) => v || null),
  entityType: z.enum(['legal', 'branch', 'pe', 'project']).optional(),
  localChart: z.string().trim().max(40).nullish().transform((v) => v || null),
});

const voucherQuery = pageQuery.extend({
  bookId: z.string().max(40).optional(),
  status: z.string().max(20).optional(),
  period: period.optional(),
  keyword: z.string().trim().max(60).optional(),
  sourceType: z.string().max(40).optional(),
});

const linesSchema = z.object({
  lines: z.array(z.object({
    id: z.string().max(40), accountCode: z.string().trim().min(1).max(40),
    deptId: z.string().max(40).nullish(), projectId: z.string().max(40).nullish(), partnerId: z.string().max(40).nullish(),
    employeeId: z.string().max(40).nullish(), contractCode: z.string().max(40).nullish(),
  })).max(200),
});
const idsSchema = z.object({ ids: z.array(z.string().max(40)).min(1).max(500) });
const markSchema = z.object({ items: z.array(z.object({ id: z.string().max(40), externalId: z.string().max(60).optional() })).min(1).max(500) });
const fxQuery = z.object({ bookId: z.string().min(1).max(40), period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const reverseSchema = z.object({
  reason: z.string().trim().min(1).max(200),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});
/** 列表与详情带出红冲关系(原凭证 ↔ 红字凭证) */
const REVERSAL_REFS = {
  reversal: { select: { id: true, voucherNo: true, status: true } },
  reversalOf: { select: { id: true, voucherNo: true } },
} as const;
const mappingSchema = z.object({
  kind: z.enum(['partner', 'dept', 'project', 'employee']),
  items: z.array(z.object({ localId: z.string().max(40), externalCode: z.string().trim().max(60) })).max(2000),
});

function voucherWhere(q: z.infer<typeof voucherQuery>): Prisma.VoucherWhereInput {
  const company = companyBookWhere();
  return {
    ...(q.bookId ? { bookId: q.bookId } : {}),
    // 只看当前公司帐套里的凭证
    ...(company.companyId ? { book: company } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.period ? { period: q.period } : {}),
    ...(q.sourceType ? { sourceType: q.sourceType } : {}),
    ...(q.keyword ? { OR: [{ voucherNo: { contains: q.keyword } }, { sourceNo: { contains: q.keyword } }, { summary: { contains: q.keyword } }] } : {}),
  };
}

// 手工发起的凭证类型不在单据注册表里,用固定名称
const MANUAL_SOURCE_NAMES: Record<string, { nameZh: string; nameEn: string }> = {
  depreciation: { nameZh: '资产折旧', nameEn: 'Depreciation' },
  pl_closing: { nameZh: '损益结转', nameEn: 'P&L closing' },
  fx_revaluation: { nameZh: '汇兑重估', nameEn: 'FX revaluation' },
  vat_transfer: { nameZh: '增值税结转', nameEn: 'VAT transfer' },
  asset_disposal: { nameZh: '资产处置', nameEn: 'Asset disposal' },
  payroll_payment: { nameZh: '工资发放', nameEn: 'Payroll payment' },
};

@Controller('finance')
class FinanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vouchers: VoucherService,
    private readonly audit: AuditService,
    private readonly registry: Registry,
    private readonly access: DocAccessService,
    private readonly fx: FxFetchService,
  ) {}

  /**
   * 「一件事」的预算构成(差旅报销费用摊销区块显示用):原申请、补充申请(已批 / 待批)、已批预算合计、占用的报销。
   * 须能查看该出差 / 出国申请;校验以报销提交时服务端为准(trip-matter.ts)
   */
  @Get('trip-matter')
  async tripMatterInfo(@CurrentUser() u: AuthUser, @Query(new ZodPipe(z.object({ kind: z.enum(['domestic', 'overseas']), id: z.string().min(1).max(40) }))) q: { kind: 'domestic' | 'overseas'; id: string }) {
    const docType = q.kind === 'overseas' ? 'overseas_trip' : 'business_trip';
    const rootId = await rootTripId(this.prisma as unknown as Prisma.TransactionClient, q.kind, q.id);
    if (!rootId) throw new BizException('common.notFound', 404);
    await this.access.assertCanView(u, docType, rootId);
    const m = await tripMatter(this.prisma as unknown as Prisma.TransactionClient, q.kind, rootId);
    const row = (t: { id: string; docNo: string; status: string; currency: string; totalAmount: Prisma.Decimal; baseAmount: Prisma.Decimal; isSupplement: boolean }) =>
      ({ id: t.id, docNo: t.docNo, status: t.status, currency: t.currency, totalAmount: t.totalAmount, baseAmount: t.baseAmount, isSupplement: t.isSupplement });
    return {
      docType, rootId,
      trips: [m.root, ...m.supplements].filter((t): t is NonNullable<typeof t> => !!t).map(row),
      currency: m.currency, budget: m.budget, budgetBase: m.budgetBase, pending: m.pending, closed: m.closed,
      claims: m.claims,
    };
  }

  // ---------------- 设置 ----------------

  @Get('settings')
  @RequirePerm('finance:settings')
  async settings() {
    const s = await this.vouchers.settings();
    return {
      settings: s,
      accountKeys: Object.entries(DEFAULT_ACCOUNT_KEYS).map(([key, v]) => ({ key, nameZh: v.nameZh, nameEn: v.nameEn, defaultCode: v.code })),
      docTypes: this.registry.listDocTypes().map((d) => ({ code: d.code, nameZh: d.nameZh, nameEn: d.nameEn })),
      // 密钥只显示是否已在环境变量里配置,不回传内容
      secrets: Object.fromEntries(Object.entries(CONNECTOR_SECRETS).map(([k, env]) => [k, { env, set: !!process.env[env] }])),
    };
  }

  @Post('connector/test')
  @RequirePerm('finance:settings')
  testConnector() {
    return this.vouchers.testConnector();
  }

  /** 立即抓取汇率(手动触发:正在抓取时等待;结果见 FxFetchResult) */
  @Post('fx/fetch')
  @RequirePerm('finance:settings')
  async fxFetch(@CurrentUser() u: AuthUser) {
    const res = await this.fx.run(true);
    await this.audit.log(u.id, 'finance.fx.fetch', 'fx:fetch', res as unknown as Record<string, unknown>);
    return res;
  }

  @Put('settings')
  @RequirePerm('finance:settings')
  async saveSettings(@CurrentUser() u: AuthUser, @Body(new ZodPipe(settingsSchema)) dto: FinanceSettings) {
    const codes = Object.values(dto.accounts);
    const found = await this.prisma.account.findMany({ where: { code: { in: codes }, isLeaf: true, isActive: true }, select: { code: true } });
    const bad = codes.filter((c) => !found.some((f) => f.code === c));
    if (bad.length) throw new BizException('finance.accountInvalid', 400, { row: '-', code: bad.join(', ') });
    // 默认税码:非空时必须是存在、启用且方向匹配(销售=销项、采购=进项)的税码
    for (const [side, kind] of [['sales', 'vat_output'], ['purchase', 'vat_input']] as const) {
      const code = dto.taxDefaults[side];
      if (!code) continue;
      await assertTaxCodeUsable(this.prisma, code, kind, bizToday());
    }
    await this.vouchers.saveSettings(dto, u.id);
    return this.settings();
  }

  // ---------------- 帐套 ----------------

  @Get('books')
  @RequirePerm('finance:voucher:view')
  async books() {
    const [books, counts] = await Promise.all([
      // 只列当前公司的帐套(多公司各自记账)
      this.prisma.accountBook.findMany({ where: companyBookWhere(), orderBy: [{ type: 'asc' }, { code: 'asc' }] }),
      this.prisma.voucher.groupBy({ by: ['bookId'], _count: true }),
    ]);
    const projects = await this.prisma.project.findMany({ where: { id: { in: books.map((b) => b.projectId).filter(Boolean) as string[] } }, select: { id: true, code: true } });
    return books.map((b) => ({ ...b, projectCode: projects.find((p) => p.id === b.projectId)?.code ?? null, voucherCount: counts.find((c) => c.bookId === b.id)?._count ?? 0 }));
  }

  /** 帐套本位币选了停用币种:自动启用(返回 true 表示刚启用,调用方在写库后触发一次汇率抓取) */
  private async activateBaseCurrency(code: string | null | undefined) {
    if (!code) return false;
    if (!(await this.prisma.currency.findUnique({ where: { code }, select: { code: true } }))) throw new BizException('finance.fxRateMissing', 400, { currency: code });
    return activateCurrency(this.prisma, code);
  }

  @Post('books')
  @RequirePerm('finance:settings')
  async createBook(@CurrentUser() u: AuthUser, @Body(new ZodPipe(bookSchema)) dto: z.infer<typeof bookSchema>) {
    const activated = await this.activateBaseCurrency(dto.baseCurrency);
    const row = await this.prisma.accountBook.create({ data: { ...dto, parentId: dto.parentId ?? null, type: 'company', companyId: u.companyId } });
    if (activated) this.fx.triggerAsync(`book ${row.code}`);
    await this.audit.log(u.id, 'finance.book.create', `book:${row.id}`, dto);
    return row;
  }

  @Put('books/:id')
  @RequirePerm('finance:settings')
  async updateBook(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(bookSchema)) dto: z.infer<typeof bookSchema>) {
    const old = await this.prisma.accountBook.findFirst({ where: { id, ...companyBookWhere() } });
    if (!old) throw new BizException('common.notFound', 404);
    if (dto.parentId === id) throw new BizException('iam.orgCycle');
    // 已有凭证的帐套不能改本位币和财年起始月(历史金额口径会错乱)
    const changed = (dto.baseCurrency !== undefined && dto.baseCurrency !== old.baseCurrency) || (dto.fiscalStartMonth !== undefined && dto.fiscalStartMonth !== old.fiscalStartMonth);
    if (changed && (await this.prisma.voucher.count({ where: { bookId: id } })) > 0) throw new BizException('finance.bookCurrencyLocked');
    // 帐套编码已出现在凭证号里,不允许修改
    const activated = await this.activateBaseCurrency(dto.baseCurrency);
    const row = await this.prisma.accountBook.update({ where: { id }, data: { ...dto, code: old.code, parentId: dto.parentId ?? null } });
    if (activated) this.fx.triggerAsync(`book ${old.code}`);
    await this.audit.log(u.id, 'finance.book.update', `book:${id}`, { before: { closedPeriod: old.closedPeriod, externalCode: old.externalCode }, after: dto });
    return row;
  }

  // ---------------- 凭证 ----------------

  /** 凭证来源单据类型(供凭证页筛选下拉):取已接入凭证规则的类型 */
  @Get('voucher-source-types')
  @RequirePerm('finance:voucher:view')
  voucherSourceTypes() {
    const docs = new Map(this.registry.listDocTypes().map((d) => [d.code, d]));
    return Object.keys(POSTING_RULES).map((code) => {
      const d = docs.get(code);
      const m = MANUAL_RULES.has(code) ? MANUAL_SOURCE_NAMES[code] : undefined;
      return { code, nameZh: d?.nameZh ?? m?.nameZh ?? code, nameEn: d?.nameEn ?? m?.nameEn ?? code };
    });
  }

  @Get('vouchers')
  @RequirePerm('finance:voucher:view')
  async list(@Query(new ZodPipe(voucherQuery)) q: z.infer<typeof voucherQuery>) {
    const where = voucherWhere(q);
    const [total, items, byStatus] = await Promise.all([
      this.prisma.voucher.count({ where }),
      this.prisma.voucher.findMany({ where, orderBy: [{ period: 'desc' }, { voucherNo: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { book: { select: { code: true, nameZh: true, nameEn: true } }, ...REVERSAL_REFS } }),
      this.prisma.voucher.groupBy({ by: ['status'], where: { ...where, status: undefined }, _count: true }),
    ]);
    return { total, items, byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count])) };
  }

  @Get('vouchers/export')
  @RequirePerm('finance:voucher:view')
  async export(@CurrentUser() u: AuthUser, @Query(new ZodPipe(voucherQuery)) q: z.infer<typeof voucherQuery>, @Res({ passthrough: true }) res: Response) {
    const buf = await this.vouchers.exportExcel(voucherWhere(q));
    await this.audit.log(u.id, 'finance.voucher.export', 'finance:voucher', q);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`凭证-${q.period ?? new Date().toISOString().slice(0, 7)}.xlsx`)}`,
    });
    return new StreamableFile(buf);
  }

  /** 凭证生成失败清单(当前公司) */
  @Get('vouchers/failures')
  @RequirePerm('finance:voucher:view')
  failures() {
    return this.vouchers.failures();
  }

  @Get('vouchers/:id')
  @RequirePerm('finance:voucher:view')
  async detail(@Param('id') id: string) {
    const v = await this.prisma.voucher.findUnique({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } }, book: true, ...REVERSAL_REFS } });
    if (!v) throw new BizException('common.notFound', 404);
    const accounts = await this.prisma.account.findMany({ where: { code: { in: v.lines.map((l) => l.accountCode) } } });
    const route = this.registry.docType(v.sourceType)?.route(v.sourceId);
    return { ...v, sourceRoute: route, lines: v.lines.map((l) => ({ ...l, account: accounts.find((a) => a.code === l.accountCode) ?? null })) };
  }

  @Put('vouchers/:id/lines')
  @RequirePerm('finance:voucher:manage')
  async updateLines(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(linesSchema)) dto: z.infer<typeof linesSchema>) {
    await this.vouchers.updateLines(id, u, dto.lines);
    return true;
  }

  @Post('vouchers/:id/approve')
  @RequirePerm('finance:voucher:manage')
  async approve(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.vouchers.approve(id, u);
    return true;
  }

  @Post('vouchers/approve-batch')
  @RequirePerm('finance:voucher:manage')
  async approveBatch(@CurrentUser() u: AuthUser, @Body(new ZodPipe(idsSchema)) dto: z.infer<typeof idsSchema>) {
    const results = [];
    for (const id of dto.ids) {
      try { await this.vouchers.approve(id, u); results.push({ id, ok: true }); } catch (e) { results.push({ id, ok: false, message: e instanceof BizException ? e.key : String(e) }); }
    }
    return results;
  }

  @Post('vouchers/:id/unapprove')
  @RequirePerm('finance:voucher:manage')
  async unapprove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.vouchers.unapprove(id, u);
    return true;
  }

  @Post('vouchers/:id/void')
  @RequirePerm('finance:voucher:manage')
  async voidVoucher(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.vouchers.void(id, u);
    return true;
  }

  @Post('vouchers/:id/reverse')
  @RequirePerm('finance:voucher:manage')
  reverse(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(reverseSchema)) dto: z.infer<typeof reverseSchema>) {
    return this.vouchers.reverse(id, u, dto.reason, dto.date ?? undefined);
  }

  @Post('vouchers/:id/regenerate')
  @RequirePerm('finance:voucher:manage')
  regenerate(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.vouchers.regenerate(id, u);
  }

  @Post('vouchers/push')
  @RequirePerm('finance:voucher:manage')
  push(@CurrentUser() u: AuthUser, @Body(new ZodPipe(idsSchema)) dto: z.infer<typeof idsSchema>) {
    return this.vouchers.push(dto.ids, u);
  }

  @Post('vouchers/mark-pushed')
  @RequirePerm('finance:voucher:manage')
  async markPushed(@CurrentUser() u: AuthUser, @Body(new ZodPipe(markSchema)) dto: z.infer<typeof markSchema>) {
    await this.vouchers.markPushed(dto.items, u);
    return true;
  }

  // ---------------- 期末调汇 ----------------

  /** 预览:各外币货币性科目的原币余额、期末汇率、账面本位币余额与调整额 */
  @Get('fx-revaluation/preview')
  @RequirePerm('finance:voucher:view')
  async fxPreview(@Query(new ZodPipe(fxQuery)) q: z.infer<typeof fxQuery>) {
    const rows = await revaluationRows(this.prisma, q.bookId, q.period);
    const existing = await this.prisma.voucher.findFirst({
      where: { sourceType: 'fx_revaluation', sourceId: `${q.bookId}|${q.period}`, status: { not: 'void' }, reversalOfId: null, reversal: { is: null } },
      select: { id: true, voucherNo: true, status: true },
    });
    const n = (d: Prisma.Decimal) => Number(d);
    return {
      existing,
      rows: rows.map((r) => ({ ...r, orig: n(r.orig), base: n(r.base), rate: n(r.rate), target: n(r.target), diff: n(r.diff) })),
      totalDiff: rows.reduce((s, r) => s + n(r.diff), 0),
    };
  }

  /** 生成调汇凭证(待审核);同一帐套同一期间只能有一张有效调汇凭证,以前期间的调汇凭证须先审核 */
  @Post('fx-revaluation')
  @RequirePerm('finance:voucher:manage')
  async fxRevalue(@CurrentUser() u: AuthUser, @Body(new ZodPipe(fxQuery)) dto: z.infer<typeof fxQuery>) {
    const book = await this.prisma.accountBook.findFirst({ where: { id: dto.bookId, ...companyBookWhere() } });
    if (!book) throw new BizException('common.notFound', 404);
    const pendingEarlier = await this.prisma.voucher.findFirst({ where: { bookId: book.id, sourceType: 'fx_revaluation', status: 'pending', period: { lt: dto.period } } });
    if (pendingEarlier) throw new BizException('finance.fxPendingEarlier', 400, { no: pendingEarlier.voucherNo });
    const sourceId = `${book.id}|${dto.period}`;
    const exists = await this.prisma.voucher.findFirst({ where: { sourceType: 'fx_revaluation', sourceId, status: { not: 'void' }, reversalOfId: null, reversal: { is: null } } });
    if (exists) throw new BizException('finance.fxDone', 400, { no: exists.voucherNo });
    const ids = await this.vouchers.generate('fx_revaluation', sourceId);
    await this.audit.log(u.id, 'finance.fx_revaluation', `book:${book.id}`, { period: dto.period, vouchers: ids });
    return { ids };
  }

  @Post('vouchers/backfill')
  @RequirePerm('finance:voucher:manage')
  backfill(@CurrentUser() u: AuthUser) {
    return this.vouchers.backfill(u);
  }

  /** 重试生成:ids 为空 = 全部 */
  @Post('vouchers/failures/retry')
  @RequirePerm('finance:voucher:manage')
  retryFailures(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ ids: z.array(z.string().min(1).max(40)).max(500).optional() }))) dto: { ids?: string[] }) {
    return this.vouchers.retryFailures(u, dto.ids);
  }

  // ---------------- 科目余额表 ----------------

  @Get('trial-balance')
  @RequirePerm('finance:voucher:view')
  trialBalance(@Query(new ZodPipe(z.object({ bookId: z.string().max(40), period, includeChildren: z.enum(['1', '0']).default('0'), projectId: z.string().max(40).optional() }))) q: { bookId: string; period: string; includeChildren: '1' | '0'; projectId?: string }) {
    return this.vouchers.trialBalance(q.bookId, q.period, q.includeChildren === '1', q.projectId);
  }

  // ---------------- 主数据对照与初始化导出 ----------------

  @Get('mappings')
  @RequirePerm('finance:settings')
  mappings(@Query('kind') kind: string) {
    return this.prisma.externalMapping.findMany({ where: { system: 'finance', ...(kind ? { kind } : {}) } });
  }

  @Put('mappings')
  @RequirePerm('finance:settings')
  async saveMappings(@CurrentUser() u: AuthUser, @Body(new ZodPipe(mappingSchema)) dto: z.infer<typeof mappingSchema>) {
    await this.prisma.$transaction(dto.items.map((it) => (it.externalCode
      ? this.prisma.externalMapping.upsert({
        where: { system_kind_localId: { system: 'finance', kind: dto.kind, localId: it.localId } },
        create: { system: 'finance', kind: dto.kind, localId: it.localId, externalCode: it.externalCode },
        update: { externalCode: it.externalCode },
      })
      : this.prisma.externalMapping.deleteMany({ where: { system: 'finance', kind: dto.kind, localId: it.localId } }))));
    await this.audit.log(u.id, 'finance.mapping.update', `mapping:${dto.kind}`, { count: dto.items.length });
    return true;
  }

  /** 财务系统初始化包:帐套、科目、部门、项目、往来单位、员工(含已维护的外部编码) */
  @Get('export/masterdata')
  @RequirePerm('finance:settings')
  async exportMasterdata(@CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    const [books, accounts, orgs, projects, partners, users, maps] = await Promise.all([
      this.prisma.accountBook.findMany({ orderBy: { code: 'asc' } }), this.prisma.account.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.org.findMany({ orderBy: { code: 'asc' } }), this.prisma.project.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.partner.findMany({ orderBy: { code: 'asc' } }), this.prisma.user.findMany({ where: { isActive: true }, orderBy: { username: 'asc' } }),
      this.prisma.externalMapping.findMany({ where: { system: 'finance' } }),
    ]);
    const ext = (kind: string, id: string) => maps.find((m) => m.kind === kind && m.localId === id)?.externalCode ?? '';
    const wb = new ExcelJS.Workbook();
    const sheet = (name: string, cols: [string, string, number][], rows: Record<string, unknown>[]) => {
      const ws = wb.addWorksheet(name);
      ws.columns = cols.map(([header, key, width]) => ({ header, key, width }));
      ws.getRow(1).font = { bold: true };
      rows.forEach((r) => ws.addRow(r));
    };
    sheet('帐套', [['编码', 'code', 14], ['名称', 'nameZh', 30], ['类型', 'type', 10], ['上级帐套', 'parent', 14], ['外部帐套号', 'externalCode', 14], ['启用期间', 'startPeriod', 10]],
      books.map((b) => ({ ...b, parent: books.find((x) => x.id === b.parentId)?.code ?? '' })));
    sheet('会计科目', [['编码', 'code', 12], ['名称', 'nameZh', 26], ['上级', 'parentCode', 10], ['类别', 'category', 10], ['方向', 'direction', 8], ['末级', 'isLeaf', 6], ['部门', 'auxDept', 6], ['项目', 'auxProject', 6], ['往来', 'auxPartner', 6], ['员工', 'auxEmployee', 6], ['合同', 'auxContract', 6], ['外部编码', 'externalCode', 12]], accounts);
    sheet('部门', [['编码', 'code', 12], ['名称', 'nameZh', 24], ['类型', 'type', 10], ['外部编码', 'ext', 12]], orgs.map((o) => ({ ...o, ext: ext('dept', o.id) })));
    sheet('项目', [['项目编码', 'code', 14], ['名称', 'nameZh', 30], ['类型', 'kind', 12], ['状态', 'status', 8], ['外部编码', 'ext', 12]], projects.map((p) => ({ ...p, ext: ext('project', p.id) })));
    sheet('往来单位', [['编码', 'code', 14], ['名称', 'nameZh', 30], ['类型', 'kinds', 20], ['税号', 'taxNo', 18], ['外部编码', 'ext', 12]], partners.map((p) => ({ ...p, kinds: p.kinds.join(','), ext: ext('partner', p.id) })));
    sheet('员工', [['账号', 'username', 14], ['姓名', 'nameZh', 12], ['外部编码', 'ext', 12]], users.map((x) => ({ username: x.username, nameZh: x.nameZh, ext: ext('employee', x.id) })));
    await this.audit.log(u.id, 'finance.export_masterdata', 'finance:masterdata');
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('财务系统初始化数据.xlsx')}`,
    });
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }
}

@Module({ controllers: [FinanceController, GlController, CashierController, ArapController, AssetController, TaxController, FundPlanController, FinanceAlertController, CountryController, EInvoiceController], providers: [VoucherService, FxFetchService, ReconcileService, FundPlanService, FinanceAlertService, CountryParamService, CompanyTaxProfileService, TaxCalendarService, CapitalAllowanceService, TaxComputationService, AnnualPackService, EInvoiceService, GlService, StatementsService, CashierService, ArapService, AssetService, TaxService], exports: [VoucherService, FxFetchService] })
export class FinanceModule implements OnModuleInit {
  private readonly logger = new Logger('Finance');

  constructor(
    private readonly engine: DocEngineService,
    private readonly registry: Registry,
    private readonly events: DomainEvents,
    private readonly vouchers: VoucherService,
    private readonly reminders: ReminderService,
    private readonly alerts: FinanceAlertService,
  ) {}

  onModuleInit() {
    // 财务预警:每小时扫描并通知财务 + 每日摘要(调度复用提醒服务)
    this.alerts.registerReminders(this.reminders);
    [...FINANCE_DEFS, ...INVOICE_DEFS, assetChange, deptBudget].forEach((d) => this.engine.register(d));
    // 预算控制:报销 / 差旅 / 付款申请 / 对下结算……提交时按凭证规则试算占用,超支按财务设置拦截或提醒
    this.registry.addSubmitGuard(budgetGuard(this.registry, () => this.vouchers.settings()));

    // 业务单据审批通过 → 自动生成凭证(失败只记日志,可在凭证管理里「补生成」)
    // 记账时点:默认批复即生成;单据定义了 postOn(如付款类 = 出纳付款里程碑)时,到该里程碑才生成
    const gen = async (docType: string, docId: string) => {
      try {
        await this.vouchers.generate(docType, docId);
      } catch (e) {
        this.logger.warn(`voucher for ${docType}:${docId} failed: ${e instanceof BizException ? e.key : e}`);
      }
    };
    this.events.on('workflow.finished', async (p) => {
      if (p.result !== 'approved') return;
      const dt = this.registry.docType(String(p.docType));
      // 单据定义了记账时点、且本单流程确实配了对应经办节点:等到该里程碑再生成
      if (dt?.postOn && dt.postOn !== 'approved' && (await dt.flowIncludes?.(String(p.docId), dt.postOn))) return;
      await gen(String(p.docType), String(p.docId));
    });
    this.events.on('workflow.milestone', async (p) => {
      const postOn = this.registry.docType(String(p.docType))?.postOn;
      if (postOn && postOn === p.event) await gen(String(p.docType), String(p.docId));
    });

    this.registry.registerModule({
      code: 'finance',
      nameZh: '财务协同',
      nameEn: 'Finance',
      permissions: [
        ...[...FINANCE_DEFS, ...INVOICE_DEFS, assetChange, deptBudget].flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'finance:voucher:view', nameZh: '查看凭证与科目余额表', nameEn: 'View vouchers & trial balance' },
        { code: 'finance:voucher:manage', nameZh: '凭证审核与推送', nameEn: 'Review & push vouchers' },
        { code: 'finance:settings', nameZh: '财务设置(科目、资金账户、币种汇率、税码、国家参数、帐套、对接)', nameEn: 'Finance settings (accounts, bank accounts, currencies & FX, tax codes, country parameters, books, integration)' },
        { code: 'finance:cashier', nameZh: '出纳(资金日报、日记账、银行对账)', nameEn: 'Cashier (fund report, journals, bank reconciliation)' },
        { code: 'finance:fundplan:view', nameZh: '资金预测查看', nameEn: 'View cash forecast' },
        { code: 'finance:fundplan:edit', nameZh: '维护全部合同收付款计划', nameEn: 'Edit all contract payment plans' },
      ],
      apps: [
        ...[...FINANCE_DEFS, ...INVOICE_DEFS, assetChange, deptBudget].map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'vouchers', category: 'finance', nameZh: '凭证管理', nameEn: 'Vouchers', icon: 'AuditOutlined', color: '#1677ff', route: '/finance/vouchers', status: 'ready', perm: 'finance:voucher:view', sort: 7 },
        { code: 'trial-balance', category: 'finance', nameZh: '科目余额表', nameEn: 'Trial Balance', icon: 'FundOutlined', color: '#52c41a', route: '/finance/trial-balance', status: 'ready', perm: 'finance:voucher:view', sort: 8 },
        { code: 'asset-register', category: 'finance', nameZh: '资产清单与折旧', nameEn: 'Asset Register & Depreciation', icon: 'CalculatorOutlined', color: '#2f54eb', route: '/finance/assets', status: 'ready', perm: 'finance:asset:view', sort: 8 },
        { code: 'tax-ledger', category: 'finance', nameZh: '税务台账', nameEn: 'Tax Ledger', icon: 'FileProtectOutlined', color: '#cf1322', route: '/finance/tax', status: 'ready', perm: 'finance:voucher:view', sort: 8 },
        { code: 'cash-forecast', category: 'finance', nameZh: '资金预测', nameEn: 'Cash Forecast', icon: 'LineChartOutlined', color: '#13c2c2', route: '/finance/cash-forecast', status: 'ready', perm: 'finance:fundplan:view', sort: 8 },
        { code: 'budget-execution', category: 'finance', nameZh: '预算执行', nameEn: 'Budget Execution', icon: 'DashboardOutlined', color: '#722ed1', route: '/finance/budget-execution', status: 'ready', perm: 'finance:budget:view', sort: 8 },
        { code: 'finance-alerts', category: 'finance', nameZh: '财务预警', nameEn: 'Finance Alerts', icon: 'AlertOutlined', color: '#cf1322', route: '/finance/alerts', status: 'ready', perm: 'finance:voucher:view', sort: 8 },
        { code: 'einvoice', category: 'finance', nameZh: '电子发票', nameEn: 'E-Invoicing', icon: 'FileDoneOutlined', color: '#389e0d', route: '/finance/einvoice', status: 'ready', perm: 'finance:voucher:view', sort: 8 },
        { code: 'tax-calendar', category: 'finance', nameZh: '税务日历', nameEn: 'Tax Calendar', icon: 'CalendarOutlined', color: '#d4380d', route: '/finance/tax-calendar', status: 'ready', perm: 'finance:voucher:view', sort: 8 },
        { code: 'country-params', category: 'finance', nameZh: '国家包参数', nameEn: 'Country Pack Parameters', icon: 'GlobalOutlined', color: '#08979c', route: '/finance/country-params', status: 'ready', perm: 'finance:voucher:view', sort: 9 },
        { code: 'arap', category: 'finance', nameZh: '往来核销与账龄', nameEn: 'AR/AP Aging', icon: 'ReconciliationOutlined', color: '#fa8c16', route: '/finance/arap', status: 'ready', perm: 'finance:voucher:view', sort: 8 },
        { code: 'cashier', category: 'finance', nameZh: '出纳管理', nameEn: 'Cashier', icon: 'WalletOutlined', color: '#13c2c2', route: '/finance/cashier', status: 'ready', perm: 'finance:cashier', sort: 8 },
        { code: 'finance-settings', category: 'finance', nameZh: '财务设置与对接', nameEn: 'Finance Settings', icon: 'ApiOutlined', color: '#722ed1', route: '/finance/settings', status: 'ready', perm: 'finance:settings', sort: 9 },
      ],
    });
  }
}

