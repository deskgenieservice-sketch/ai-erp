// ============================================================
// 电子发票数据层(P3 尼日利亚国家包 · 第二批 B)
//   ① einvRequired:按公司税务档案的电子发票分档 + 该档上线日参数,判断某开票日的发票是否需要电子发票
//   ② buildEInvoicePayload:生成 UBL / BIS Billing 3.0 核心字段报文 + 问题清单(NTA s.153 法定必填项、发票号是否连续)
//   ③ 提交 / 手工回填:状态流转 none → pending → validated / reported / rejected;接入商见 einvoice.ts
//   ④ 预警规则 einvoice_missing 在 alerts.ts,读这里的 einvRequired
//   原则:缺票、未完成电子发票都不阻断任何业务流程(审批、过账照常),这里只做提示与预警,审批 / 过账流程里没有任何电子发票校验。
// ponytail: 销项发票登记单只有表头(价税合计 + 税额 + 税码),报文只出一行汇总明细;要逐行明细时从来源单据(合同 / 发货单)的行带出。
// ponytail: 发票号连续性只按「同公司 + 同前缀 + 尾部数字」查前一号是否存在;不同号段并行、年度重置编号的场景要按规则细化。
// ============================================================
import { Body, Controller, Get, Injectable, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../../common/auth';
import { BizException, ZodPipe } from '../../../common/http';
import { PrismaService } from '../../../common/prisma';
import { companyOfOrg } from '../../../core/books';
import { AuditService } from '../../../core/core.module';
import { companyBookWhere } from '../../../core/request-context';
import { CompanyTaxProfileService } from './profile.service';
import {
  DEFAULT_PROVIDER, EINV_DONE, EINV_SETTING_KEY, EINV_STATUSES, EInvoicePayload, EInvoiceResult, EInvStatus, einvRequiredBy, ProviderConfig, providerConfigSchema, providerFor,
} from './einvoice';

const r2 = (v: number) => Math.round(v * 100) / 100;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const json = (v: unknown) => v as Prisma.InputJsonValue;

export interface EInvoiceIssue { code: string; level: 'error' | 'warn'; params?: Record<string, unknown> }
type Tier = 'large' | 'medium' | 'emerging' | 'none';
interface Requirement { required: boolean; tier: Tier | null; from: string | null }
type CtxCache = Map<string, Awaited<ReturnType<CompanyTaxProfileService['context']>>>;
type InvoiceRow = Prisma.InvoiceGetPayload<object>;

@Injectable()
export class EInvoiceService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly profiles: CompanyTaxProfileService) {}

  // ---------------- 接入商配置 ----------------

  async config(): Promise<ProviderConfig> {
    const row = await this.prisma.setting.findUnique({ where: { key: EINV_SETTING_KEY } });
    const p = providerConfigSchema.safeParse(row?.value);
    return p.success ? p.data : DEFAULT_PROVIDER;
  }

  /** 配置 + 密钥是否已在环境变量里配置(只给是否,不回传内容) */
  async configView() {
    const cfg = await this.config();
    return { config: cfg, secretSet: cfg.secretEnv ? !!process.env[cfg.secretEnv] : null };
  }

  async saveConfig(userId: string, dto: ProviderConfig) {
    if (dto.provider === 'webhook' && !dto.url) throw new BizException('einvoice.urlRequired');
    const value = { provider: dto.provider, url: dto.url, secretEnv: dto.secretEnv };
    await this.prisma.setting.upsert({ where: { key: EINV_SETTING_KEY }, create: { key: EINV_SETTING_KEY, value, updatedBy: userId }, update: { value, updatedBy: userId } });
    await this.audit.log(userId, 'finance.einvoice.provider.save', 'finance:einvoice', value);
    return this.configView();
  }

  async testProvider() {
    const p = providerFor(await this.config());
    return { ok: true, message: (await p.test?.()) ?? p.code };
  }

  // ---------------- 是否需要电子发票 ----------------

  private async ctxOf(companyId: string, cache: CtxCache) {
    if (!cache.has(companyId)) {
      try {
        cache.set(companyId, await this.profiles.context(companyId));
      } catch (e) {
        if (!(e instanceof BizException)) throw e;
        cache.set(companyId, null);
      }
    }
    return cache.get(companyId) ?? null;
  }

  async requirement(companyId: string | null, invoiceDate: string | Date, cache: CtxCache = new Map()): Promise<Requirement> {
    const none: Requirement = { required: false, tier: null, from: null };
    if (!companyId) return none;
    const c = await this.ctxOf(companyId, cache);
    if (!c) return none;
    const tier = c.ctx.einvoiceTier;
    const date = typeof invoiceDate === 'string' ? invoiceDate.slice(0, 10) : ymd(invoiceDate);
    const key = tier === 'large' ? 'einvLargeFrom' : tier === 'medium' ? 'einvMediumFrom' : tier === 'emerging' ? 'einvEmergingFrom' : null;
    const from = key && typeof c.params[key] === 'string' ? String(c.params[key]) : null;
    return { required: einvRequiredBy(tier, c.params, date), tier, from };
  }

  /** 共享判断:公司在开票日是否需要电子发票(tier 为 none、或开票日早于该档上线日都不需要) */
  async einvRequired(companyId: string | null, invoiceDate: string | Date, cache?: CtxCache): Promise<boolean> {
    return (await this.requirement(companyId, invoiceDate, cache)).required;
  }

  // ---------------- 报文 ----------------

  private scope() {
    return companyBookWhere().companyId?.in;
  }

  /** 销项发票:必须存在、是销项、所属公司在当前请求的公司范围内 */
  private async load(invoiceId: string) {
    const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId } });
    if (!inv) throw new BizException('common.notFound', 404);
    const companyId = await companyOfOrg(this.prisma, inv.deptId);
    const scope = this.scope();
    if (scope && (!companyId || !scope.includes(companyId))) throw new BizException('common.notFound', 404);
    if (inv.direction !== 'out') throw new BizException('einvoice.notOutgoing');
    return { inv, companyId };
  }

  /** 发票号连续性:同公司 + 同前缀的销项发票,号码大于最小号时前一号必须存在 */
  private async sequenceGap(inv: InvoiceRow, companyId: string | null) {
    const m = /^(.*?)(\d+)$/.exec(inv.invoiceNo);
    if (!m) return null;
    const n = Number(m[2]);
    const rows = await this.prisma.invoice.findMany({
      where: { direction: 'out', invoiceNo: { startsWith: m[1] }, status: { notIn: ['rejected', 'cancelled'] } }, select: { invoiceNo: true, deptId: true },
    });
    const nums = new Set<number>();
    const comp = new Map<string, string | null>();
    for (const r of rows) {
      const mm = /^(.*?)(\d+)$/.exec(r.invoiceNo);
      if (!mm || mm[1] !== m[1]) continue;
      if (!comp.has(r.deptId)) comp.set(r.deptId, await companyOfOrg(this.prisma, r.deptId));
      if (comp.get(r.deptId) === companyId) nums.add(Number(mm[2]));
    }
    if (nums.size < 2 || n <= Math.min(...nums) || nums.has(n - 1)) return null;
    return `${m[1]}${String(n - 1).padStart(m[2].length, '0')}`;
  }

  /** 生成报文 + 问题清单(法定必填项缺什么、发票号是否跳号);问题只提示,不阻断 */
  async buildEInvoicePayload(invoiceId: string) {
    const { inv, companyId } = await this.load(invoiceId);
    return this.build(inv, companyId);
  }

  private async build(inv: InvoiceRow, companyId: string | null) {
    const [org, prof, partner, taxCode] = await Promise.all([
      companyId ? this.prisma.org.findUnique({ where: { id: companyId } }) : null,
      companyId ? this.prisma.companyTaxProfile.findUnique({ where: { companyId } }) : null,
      this.prisma.partner.findUnique({ where: { id: inv.partnerId } }),
      inv.taxCode ? this.prisma.taxCode.findUnique({ where: { code: inv.taxCode } }) : null,
    ]);
    const total = r2(Number(inv.totalAmount));
    const tax = r2(Number(inv.taxAmount));
    const net = r2(total - tax);
    const rate = taxCode ? Number(taxCode.rate) : net > 0 ? r2((tax / net) * 100) : 0;
    const b2c = inv.einvB2c;
    const supplierName = org?.nameEn || org?.nameZh || '';
    const buyerName = partner?.nameEn || partner?.nameZh || '';
    const payload: EInvoicePayload = {
      standard: 'UBL-BIS-Billing-3.0',
      invoiceNumber: inv.invoiceNo,
      issueDate: ymd(inv.invoiceDate),
      invoiceTypeCode: '380',
      documentCurrencyCode: inv.currency,
      transactionType: b2c ? 'B2C' : 'B2B',
      supplier: {
        tin: prof?.tin ?? null, registrationNumber: prof?.rcNumber ?? null, vatNumber: prof?.vatNo ?? null, name: supplierName,
        address: prof?.registeredAddress ?? null, country: prof?.country ?? org?.country ?? null,
      },
      customer: { name: buyerName, tin: partner?.taxNo ?? null, address: partner?.address ?? null, country: partner?.country ?? null },
      invoiceLines: [{
        id: 1, description: inv.remark?.trim() || `Invoice ${inv.invoiceNo}`, quantity: 1, unitPrice: net, lineExtensionAmount: net, vatRate: rate, vatAmount: tax,
      }],
      legalMonetaryTotal: { taxExclusiveAmount: net, taxAmount: tax, taxInclusiveAmount: total },
    };

    // NTA s.153 法定必填项:供应商 TIN、按序编号的发票号、供应商名称地址、RC、供应日期、购方名称、总金额、VAT 额与税率
    const issues: EInvoiceIssue[] = [];
    const miss = (ok: unknown, code: string, level: EInvoiceIssue['level'] = 'error') => { if (!ok) issues.push({ code, level }); };
    miss(payload.supplier.tin, 'supplier_tin');
    miss(payload.supplier.registrationNumber, 'supplier_rc');
    miss(payload.supplier.name, 'supplier_name');
    miss(payload.supplier.address, 'supplier_address');
    miss(payload.invoiceNumber, 'invoice_no');
    miss(payload.issueDate, 'issue_date');
    miss(payload.customer.name, 'buyer_name');
    miss(total > 0, 'total_amount');
    // 税额为 0 又没有税码:税率不明(零税率发票请确认),提醒而非报错
    miss(tax > 0 || !!taxCode, 'vat_rate', 'warn');
    if (!b2c) miss(payload.customer.tin, 'buyer_tin', 'warn');
    const prev = await this.sequenceGap(inv, companyId);
    if (prev) issues.push({ code: 'seq_gap', level: 'warn', params: { prev } });
    return { payload, issues };
  }

  // ---------------- 详情 / 提交 / 回填 ----------------

  private view(inv: InvoiceRow) {
    return {
      invoiceId: inv.id, docNo: inv.docNo, invoiceNo: inv.invoiceNo, status: inv.status, einvStatus: inv.einvStatus, einvIrn: inv.einvIrn, einvQr: inv.einvQr, einvMessage: inv.einvMessage,
      einvSubmittedAt: inv.einvSubmittedAt, einvValidatedAt: inv.einvValidatedAt, einvB2c: inv.einvB2c,
    };
  }

  async detail(invoiceId: string) {
    const { inv, companyId } = await this.load(invoiceId);
    const req = await this.requirement(companyId, inv.invoiceDate);
    const { payload, issues } = await this.build(inv, companyId);
    return { ...this.view(inv), required: req.required, tier: req.tier, from: req.from, provider: (await this.config()).provider, payload, issues };
  }

  private async apply(userId: string, inv: InvoiceRow, res: EInvoiceResult, action: string, payload?: EInvoicePayload) {
    const now = new Date();
    const done = EINV_DONE.includes(res.status);
    const irn = res.irn ?? undefined;
    const upd = await this.prisma.invoice.update({
      where: { id: inv.id },
      data: {
        einvStatus: res.status, einvMessage: res.message ?? null, einvSubmittedAt: inv.einvSubmittedAt ?? now,
        ...(irn !== undefined ? { einvIrn: irn } : {}), ...(res.qr != null ? { einvQr: res.qr } : {}),
        ...(done ? { einvValidatedAt: now, ...(irn && !inv.irn ? { irn } : {}) } : { einvValidatedAt: null }),
        ...(payload ? { einvPayload: json(payload) } : {}),
      },
    });
    await this.audit.log(userId, `finance.einvoice.${action}`, 'finance:einvoice', { invoiceId: inv.id, invoiceNo: inv.invoiceNo, from: inv.einvStatus, to: res.status, irn: res.irn ?? null, message: res.message ?? null });
    return this.view(upd);
  }

  /** 提交给接入商:manual 只置 pending;webhook 失败(网络 / HTTP 错误 / 被拒)记 einvMessage 并置 rejected;配置不全抛 400 */
  async submit(userId: string, invoiceId: string) {
    const { inv, companyId } = await this.load(invoiceId);
    if (inv.status === 'rejected' || inv.status === 'cancelled') throw new BizException('einvoice.invoiceInvalid');
    if (EINV_DONE.includes(inv.einvStatus as EInvStatus)) throw new BizException('einvoice.alreadyDone');
    const { payload } = await this.build(inv, companyId);
    let res: EInvoiceResult;
    try {
      res = await providerFor(await this.config()).submit(payload);
    } catch (e) {
      if (!(e instanceof BizException) || e.getStatus() !== 502) throw e;
      res = { status: 'rejected', message: String(e.params?.reason ?? e.key) };
    }
    return this.apply(userId, inv, res, 'submit', payload);
  }

  /** 手工回填:用户在接入商门户拿到 IRN / QR 后填回,或标记被拒 */
  async fillManual(userId: string, invoiceId: string, dto: z.infer<typeof manualSchema>) {
    const { inv } = await this.load(invoiceId);
    if (inv.status === 'rejected' || inv.status === 'cancelled') throw new BizException('einvoice.invoiceInvalid');
    return this.apply(userId, inv, { status: dto.status, irn: dto.irn ?? null, qr: dto.qr ?? null, message: dto.message ?? null }, 'manual');
  }

  // ---------------- 列表 ----------------

  async list(q: z.infer<typeof listQuery>) {
    const scope = this.scope();
    const where: Prisma.InvoiceWhereInput = {
      direction: 'out', status: { notIn: ['rejected', 'cancelled'] },
      ...(q.from || q.to ? { invoiceDate: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
    };
    const rows = await this.prisma.invoice.findMany({ where, orderBy: [{ invoiceDate: 'desc' }, { docNo: 'desc' }], take: 2000 });
    const partners = new Map((await this.prisma.partner.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.partnerId))] } }, select: { id: true, nameZh: true, nameEn: true } })).map((p) => [p.id, p]));
    const comp = new Map<string, string | null>();
    const cache: CtxCache = new Map();
    const counts: Record<string, number> = Object.fromEntries(EINV_STATUSES.map((s) => [s, 0]));
    const list: Record<string, unknown>[] = [];
    for (const r of rows) {
      if (!comp.has(r.deptId)) comp.set(r.deptId, await companyOfOrg(this.prisma, r.deptId));
      const companyId = comp.get(r.deptId) ?? null;
      if (scope && (!companyId || !scope.includes(companyId))) continue;
      if (q.companyId && companyId !== q.companyId) continue;
      const required = await this.einvRequired(companyId, r.invoiceDate, cache);
      if (!required && r.einvStatus === 'none') continue;
      counts[r.einvStatus] = (counts[r.einvStatus] ?? 0) + 1;
      if (q.status && r.einvStatus !== q.status) continue;
      const p = partners.get(r.partnerId);
      list.push({
        ...this.view(r), companyId, required, invoiceDate: ymd(r.invoiceDate), partnerNameZh: p?.nameZh ?? null, partnerNameEn: p?.nameEn ?? null,
        totalAmount: Number(r.totalAmount), currency: r.currency,
      });
    }
    return { list, counts };
  }
}

// ---------------- 接口 ----------------

const idParam = z.string().min(1).max(40);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const listQuery = z.object({
  status: z.enum(EINV_STATUSES).optional(),
  companyId: idParam.optional(),
  from: date.optional(),
  to: date.optional(),
});
const manualSchema = z.object({
  irn: z.string().trim().max(200).nullish().transform((v) => v || null),
  qr: z.string().trim().max(4000).nullish().transform((v) => v || null),
  status: z.enum(['validated', 'reported', 'rejected']),
  message: z.string().trim().max(1000).nullish().transform((v) => v || null),
}).refine((v) => v.status === 'rejected' || !!v.irn, { path: ['irn'], message: 'irn required' });

@Controller('finance/einvoice')
export class EInvoiceController {
  constructor(private readonly svc: EInvoiceService) {}

  @Get('provider')
  @RequirePerm('finance:settings')
  provider() {
    return this.svc.configView();
  }

  @Put('provider')
  @RequirePerm('finance:settings')
  saveProvider(@CurrentUser() u: AuthUser, @Body(new ZodPipe(providerConfigSchema)) dto: ProviderConfig) {
    return this.svc.saveConfig(u.id, dto);
  }

  @Post('provider/test')
  @RequirePerm('finance:settings')
  testProvider() {
    return this.svc.testProvider();
  }

  @Get()
  @RequirePerm('finance:voucher:view')
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.svc.list(q);
  }

  @Get(':invoiceId/payload')
  @RequirePerm('finance:voucher:view')
  payload(@Param('invoiceId', new ZodPipe(idParam)) id: string) {
    return this.svc.detail(id);
  }

  @Post(':invoiceId/submit')
  @RequirePerm('finance:voucher:manage')
  submit(@CurrentUser() u: AuthUser, @Param('invoiceId', new ZodPipe(idParam)) id: string) {
    return this.svc.submit(u.id, id);
  }

  @Put(':invoiceId/manual')
  @RequirePerm('finance:voucher:manage')
  manual(@CurrentUser() u: AuthUser, @Param('invoiceId', new ZodPipe(idParam)) id: string, @Body(new ZodPipe(manualSchema)) dto: z.infer<typeof manualSchema>) {
    return this.svc.fillManual(u.id, id, dto);
  }
}
