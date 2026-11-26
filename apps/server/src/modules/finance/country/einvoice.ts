// ============================================================
// 电子发票接入商适配器(P3 尼日利亚国家包 · 第二批 B)
// 系统不直连 NRS:接入要经 NRS 认可的接入商(APP / System Integrator),本系统只把报文交给接入商,取回 IRN / 加密印章 / QR。
//   manual  — 不外发:用户在接入商门户拿到 IRN / QR 后在系统里回填,submit 只置 pending
//   webhook — HTTP POST 报文到配置的 URL,鉴权 secret 只从环境变量读(变量名写在配置里),超时 15 秒
// 配置存 Setting `einvoice:provider`:{ provider, url?, secretEnv? };密钥内容永不进库、不回传。
// 约定的 webhook 响应:{ "status": "validated|reported|pending|rejected", "irn": "...", "qr": "...", "message": "..." }(也可包在 data 里);
//   没给 status 但给了 irn,按已校验处理(B2C 按已上报)。
// ponytail: 报文字段按 UBL / BIS Billing 3.0 核心,NRS 官方字段规范未取得,待接入商确认;换接入商只需新增一个 EInvoiceProvider 实现。
// ============================================================
import { z } from 'zod';
import { BizException } from '../../../common/http';

export const EINV_STATUSES = ['none', 'pending', 'validated', 'rejected', 'reported'] as const;
export type EInvStatus = (typeof EINV_STATUSES)[number];
/** 已完成:不再预警 */
export const EINV_DONE: EInvStatus[] = ['validated', 'reported'];

export const EINV_SETTING_KEY = 'einvoice:provider';
export const EINV_SOURCE = 'https://sovos.com/regulatory-updates/vat/nigeria-nrs-publishes-e-invoicing-timeline/';
const TIMEOUT = 15_000;
/** 密钥环境变量必须以 EINVOICE_ 开头,防止配置成 DATABASE_URL 之类把其它密钥发给外部地址 */
const SECRET_ENV_RE = /^EINVOICE_[A-Z0-9_]{1,50}$/;

export const providerConfigSchema = z.object({
  provider: z.enum(['manual', 'webhook']),
  url: z.union([z.url({ protocol: /^https?$/ }), z.literal('')]).default(''),
  secretEnv: z.union([z.string().trim().regex(SECRET_ENV_RE), z.literal('')]).default(''),
});
export type ProviderConfig = z.infer<typeof providerConfigSchema>;
export const DEFAULT_PROVIDER: ProviderConfig = { provider: 'manual', url: '', secretEnv: '' };

/** UBL / BIS Billing 3.0 核心字段(英文 UBL 术语;官方字段规范未取得,按 BIS 3.0 核心,待接入商确认) */
export interface EInvoicePayload {
  standard: 'UBL-BIS-Billing-3.0';
  invoiceNumber: string;
  issueDate: string;
  invoiceTypeCode: '380';
  documentCurrencyCode: string;
  /** 交易类型:B2B / B2G 须先报校验;B2C 可先开票 24 小时内上报 */
  transactionType: 'B2B' | 'B2C';
  supplier: { tin: string | null; registrationNumber: string | null; vatNumber: string | null; name: string; address: string | null; country: string | null };
  customer: { name: string; tin: string | null; address: string | null; country: string | null };
  invoiceLines: { id: number; description: string; quantity: number; unitPrice: number; lineExtensionAmount: number; vatRate: number; vatAmount: number }[];
  legalMonetaryTotal: { taxExclusiveAmount: number; taxAmount: number; taxInclusiveAmount: number };
}

export interface EInvoiceResult { status: EInvStatus; irn?: string | null; qr?: string | null; message?: string | null }

export interface EInvoiceProvider {
  readonly code: string;
  submit(payload: EInvoicePayload): Promise<EInvoiceResult>;
  /** 连接测试,返回说明文字;失败抛 BizException */
  test?(): Promise<string>;
}

const fail = (reason: string, status = 502) => new BizException('einvoice.providerFailed', status, { reason: reason.slice(0, 300) });

class ManualProvider implements EInvoiceProvider {
  readonly code = 'manual';
  async submit(): Promise<EInvoiceResult> {
    return { status: 'pending', message: 'manual: submit the invoice on the integrator portal, then fill back IRN / QR' };
  }
  async test() {
    return 'manual';
  }
}

class WebhookProvider implements EInvoiceProvider {
  readonly code = 'webhook';
  constructor(private readonly url: string, private readonly secretEnv: string) {}

  private headers() {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.secretEnv) {
      const v = process.env[this.secretEnv];
      if (!v) throw fail(`env ${this.secretEnv} not set`, 400);
      h.Authorization = `Bearer ${v}`;
    }
    return h;
  }

  private async post(body: unknown, event: string) {
    if (!this.url) throw fail('webhook url not configured', 400);
    const headers = { ...this.headers(), 'X-Erp-Event': event };
    let res: Response;
    try {
      res = await fetch(this.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT) });
    } catch (e) {
      throw fail(e instanceof Error ? e.message : String(e));
    }
    return { status: res.status, text: await res.text() };
  }

  async submit(payload: EInvoicePayload): Promise<EInvoiceResult> {
    const res = await this.post(payload, 'einvoice.submit');
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(res.text) as Record<string, unknown>; } catch { /* 非 JSON 响应按空处理 */ }
    const d = (json.data && typeof json.data === 'object' ? json.data : json) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 4000) : null);
    const message = str(d.message) ?? str(json.message);
    if (res.status >= 300) return { status: 'rejected', message: `HTTP ${res.status} ${message ?? res.text.slice(0, 200)}` };
    const irn = str(d.irn);
    const qr = str(d.qr);
    const st = str(d.status);
    if (st && (EINV_STATUSES as readonly string[]).includes(st) && st !== 'none') return { status: st as EInvStatus, irn, qr, message };
    if (irn) return { status: payload.transactionType === 'B2C' ? 'reported' : 'validated', irn, qr, message };
    return { status: 'pending', message: message ?? 'no irn in response' };
  }

  async test() {
    const res = await this.post({ ping: true }, 'einvoice.test');
    if (res.status >= 300) throw fail(`HTTP ${res.status} ${res.text.slice(0, 200)}`);
    return `HTTP ${res.status}`;
  }
}

/** 按配置取适配器 */
export function providerFor(cfg: ProviderConfig): EInvoiceProvider {
  return cfg.provider === 'webhook' ? new WebhookProvider(cfg.url ?? '', cfg.secretEnv ?? '') : new ManualProvider();
}

// ---------------- 是否需要电子发票 ----------------

type Tier = 'large' | 'medium' | 'emerging' | 'none';
const FROM_KEY: Record<Exclude<Tier, 'none'>, string> = { large: 'einvLargeFrom', medium: 'einvMediumFrom', emerging: 'einvEmergingFrom' };

/** 档位 + 该档上线日参数 + 开票日 → 是否需要(tier 为 none、参数缺失 / 非法、开票日早于上线日都不需要) */
export function einvRequiredBy(tier: Tier, params: Record<string, unknown>, invoiceDate: string): boolean {
  if (tier === 'none') return false;
  const from = params[FROM_KEY[tier]];
  if (typeof from !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return false;
  return invoiceDate >= from;
}
