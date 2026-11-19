// ============================================================
// 财务系统对接(连接器)
// 推送内容是「标准凭证报文」(VoucherPayload):科目、辅助核算都已转换成外部系统编码,
// 各连接器只负责把它翻译成对方接口的格式并处理认证。
//   manual  — 导出 Excel,在财务系统里导入,再在本系统「标记已推送」
//   webhook — HTTP POST 报文到中间件,HMAC-SHA256 签名,响应返回外部凭证号
//   kingdee — 金蝶云星空 WebAPI:ValidateUser 登录(会话 Cookie)→ DynamicFormService.Save(FormId = GL_VOUCHER)
//   yonyou  — 用友 U8+ OpenAPI:system/token 取令牌 → system/tradeid 取交易号 → api/voucher/add
//   sap     — SAP S/4HANA:SOAP 服务 JournalEntryBulkCreateRequest(通信用户 Basic 认证)
// 非敏感参数(地址、帐套、用户名、辅助核算映射)在「财务设置」里配置;密码 / 密钥只从环境变量读取:
//   KINGDEE_PASSWORD、YONYOU_APP_SECRET、SAP_PASSWORD、FINANCE_WEBHOOK_SECRET
// 金蝶 / 用友 / SAP 按各自官方开放接口文档实现,上线前须用对方测试帐套联调一次(字段映射因实施而异)。
// ============================================================
import { createHmac, randomUUID } from 'node:crypto';
import { BizException } from '../../common/http';

export interface VoucherPayload {
  /** 外部帐套号(项目帐套未配置时用上级公司帐套号,并通过项目辅助核算归集) */
  book: string;
  voucherNo: string;
  word: string;
  date: string;
  period: string;
  summary: string;
  attachments: number;
  source: { type: string; id: string; no: string };
  lines: {
    seq: number;
    summary: string;
    account: string;
    accountName: string;
    debit: number;
    credit: number;
    currency: string;
    rate: number;
    origAmount: number;
    aux: { dept?: string; project?: string; partner?: string; employee?: string; contract?: string };
  }[];
}

export interface PushResult {
  externalId: string | null;
}

export interface FinanceConnector {
  readonly name: string;
  push(payload: VoucherPayload): Promise<PushResult>;
  /** 连接测试(登录 / 取令牌),返回说明文字 */
  test?(): Promise<string>;
}

/** 连接器参数(非敏感,存财务设置) */
export type ConnectorConfig = Record<string, string>;

/** 各连接器需要的环境变量(密码 / 密钥) */
export const CONNECTOR_SECRETS: Record<string, string> = {
  webhook: 'FINANCE_WEBHOOK_SECRET', kingdee: 'KINGDEE_PASSWORD', yonyou: 'YONYOU_APP_SECRET', sap: 'SAP_PASSWORD',
};

const TIMEOUT = 20_000;
const fail = (reason: string, status = 502) => new BizException('finance.connectorFailed', status, { reason: reason.slice(0, 300) });
const need = (cfg: ConnectorConfig, ...keys: string[]) => {
  const miss = keys.filter((k) => !cfg[k]?.trim());
  if (miss.length) throw fail(`missing config: ${miss.join(', ')}`, 400);
};
const secret = (name: string) => {
  const v = process.env[CONNECTOR_SECRETS[name]];
  if (!v) throw fail(`env ${CONNECTOR_SECRETS[name]} not set`, 400);
  return v;
};
const withSlash = (u: string) => (u.endsWith('/') ? u : `${u}/`);

async function http(url: string, init: RequestInit): Promise<{ status: number; text: string; headers: Headers }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
  } catch (e) {
    throw fail(e instanceof Error ? e.message : String(e));
  }
  return { status: res.status, text: await res.text(), headers: res.headers };
}

function parseJson<T>(text: string): T {
  try { return JSON.parse(text) as T; } catch { throw fail(`invalid JSON response: ${text.slice(0, 120)}`); }
}

// ---------------- 手工 / Webhook ----------------

class ManualConnector implements FinanceConnector {
  readonly name = 'manual';
  async push(): Promise<PushResult> {
    throw new BizException('finance.connectorManual');
  }
}

class WebhookConnector implements FinanceConnector {
  readonly name = 'webhook';
  constructor(private readonly url: string) {}

  async push(payload: VoucherPayload): Promise<PushResult> {
    if (!this.url) throw fail('webhook url not configured', 400);
    const body = JSON.stringify(payload);
    const sig = createHmac('sha256', process.env.FINANCE_WEBHOOK_SECRET ?? process.env.WEBHOOK_SECRET ?? '').update(body).digest('hex');
    const res = await http(this.url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Erp-Signature': sig, 'X-Erp-Event': 'finance.voucher' }, body,
    });
    if (res.status >= 300) throw fail(`HTTP ${res.status} ${res.text.slice(0, 200)}`);
    // 约定响应:{ "externalId": "记-12" } 或 { "data": { "externalId": "..." } }
    let json: { externalId?: string; data?: { externalId?: string } } = {};
    try { json = JSON.parse(res.text); } catch { /* 允许空响应 */ }
    return { externalId: json.externalId ?? json.data?.externalId ?? null };
  }
}

// ---------------- 金蝶云星空 ----------------

/**
 * 配置:serverUrl(如 https://xxx.ik3cloud.com/k3cloud/)、acctId(数据中心 ID)、username、voucherGroup(凭证字编码,默认 PRE001)、
 *      flexDept / flexProject / flexPartner / flexEmployee(核算维度在凭证分录 FDetailID 下的字段名,如 FFLEX5;不填则不传该维度)
 */
class KingdeeConnector implements FinanceConnector {
  readonly name = 'kingdee';
  constructor(private readonly cfg: ConnectorConfig) {}

  private url(service: string) {
    return `${withSlash(this.cfg.serverUrl)}Kingdee.BOS.WebApi.ServicesStub.${service}.common.kdsvc`;
  }

  /** 登录,返回会话 Cookie */
  private async login(): Promise<string> {
    need(this.cfg, 'serverUrl', 'acctId', 'username');
    const res = await http(this.url('AuthService.ValidateUser'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acctID: this.cfg.acctId, username: this.cfg.username, password: secret('kingdee'), lcid: 2052 }),
    });
    const json = parseJson<{ LoginResultType?: number; Message?: string }>(res.text);
    // LoginResultType:1 成功,-5 需要选择组织等也视为登录成功
    if (res.status >= 300 || !(json.LoginResultType === 1 || json.LoginResultType === -5)) throw fail(`login failed: ${json.Message ?? res.status}`);
    const cookies = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).filter(Boolean);
    if (!cookies.length) throw fail('login succeeded but no session cookie returned');
    return cookies.join('; ');
  }

  async test() {
    await this.login();
    return 'login ok';
  }

  async push(p: VoucherPayload): Promise<PushResult> {
    const cookie = await this.login();
    const flex = (key: string, value?: string) => (this.cfg[key] && value ? { [`FDETAILID__${this.cfg[key]}`]: { FNUMBER: value } } : {});
    const model = {
      FAccountBookID: { FNumber: p.book },
      FDate: p.date,
      FVOUCHERGROUPID: { FNumber: this.cfg.voucherGroup || 'PRE001' },
      FATTACHMENTS: p.attachments,
      FEntity: p.lines.map((l) => ({
        FEXPLANATION: l.summary,
        FACCOUNTID: { FNumber: l.account },
        FCURRENCYID: { FNumber: l.currency },
        FEXCHANGERATE: l.rate,
        FAMOUNTFOR: l.origAmount,
        FDEBIT: l.debit,
        FCREDIT: l.credit,
        FDetailID: {
          ...flex('flexDept', l.aux.dept), ...flex('flexProject', l.aux.project),
          ...flex('flexPartner', l.aux.partner), ...flex('flexEmployee', l.aux.employee),
        },
      })),
    };
    const res = await http(this.url('DynamicFormService.Save'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ formid: 'GL_VOUCHER', data: JSON.stringify({ NeedReturnFields: ['FBillNo'], IsDeleteEntry: true, Model: model }) }),
    });
    type SaveResult = { Result?: { ResponseStatus?: { IsSuccess?: boolean; Errors?: { Message?: string }[] }; Id?: number | string; Number?: string } };
    const json = parseJson<SaveResult>(res.text);
    const st = json.Result?.ResponseStatus;
    if (res.status >= 300 || !st?.IsSuccess) throw fail(st?.Errors?.map((e) => e.Message).join('; ') || `HTTP ${res.status}`);
    return { externalId: String(json.Result?.Number ?? json.Result?.Id ?? '') || null };
  }
}

// ---------------- 用友 U8+ OpenAPI ----------------

/**
 * 配置:baseUrl(默认 https://api.yonyouup.com)、fromAccount(开发者帐号)、toAccount(企业帐号)、appKey、enter(制单人)
 * 辅助核算按 U8 字段传:部门 dept_id、人员 person_id、往来单位 cust_id(应收 / 预收)/ supplier_id(其他)、项目 item_id(项目大类 itemClass)
 */
class YonyouConnector implements FinanceConnector {
  readonly name = 'yonyou';
  constructor(private readonly cfg: ConnectorConfig) {}

  private base() {
    return withSlash(this.cfg.baseUrl || 'https://api.yonyouup.com');
  }

  private async token(): Promise<string> {
    need(this.cfg, 'fromAccount', 'appKey');
    const q = new URLSearchParams({ from_account: this.cfg.fromAccount, app_key: this.cfg.appKey, app_secret: secret('yonyou') });
    const res = await http(`${this.base()}system/token?${q}`, { method: 'GET' });
    const json = parseJson<{ errcode?: string; errmsg?: string; token?: { id?: string } }>(res.text);
    if (json.errcode !== '0' || !json.token?.id) throw fail(`token failed: ${json.errmsg ?? res.status}`);
    return json.token.id;
  }

  async test() {
    await this.token();
    return 'token ok';
  }

  async push(p: VoucherPayload): Promise<PushResult> {
    need(this.cfg, 'toAccount');
    const token = await this.token();
    const common = { from_account: this.cfg.fromAccount, app_key: this.cfg.appKey, token };
    const t = await http(`${this.base()}system/tradeid?${new URLSearchParams(common)}`, { method: 'GET' });
    const trade = parseJson<{ errcode?: string; errmsg?: string; trade?: { id?: string } }>(t.text);
    if (trade.errcode !== '0' || !trade.trade?.id) throw fail(`tradeid failed: ${trade.errmsg ?? t.status}`);
    const receivable = (this.cfg.customerAccounts || '1122,2203').split(',').map((s) => s.trim());
    const [year, month] = p.period.split('-');
    const voucher = {
      voucher_type: p.word, fiscal_year: year, accounting_period: String(Number(month)), date: p.date,
      enter: this.cfg.enter || 'ERP', attachment_number: p.attachments,
      entry: p.lines.map((l) => ({
        abstract: l.summary, account_code: l.account,
        natural_debit_currency: l.debit, natural_credit_currency: l.credit,
        currency: l.currency, exchange_rate2: l.rate,
        ...(l.debit ? { foreign_debit_currency: l.origAmount } : { foreign_credit_currency: l.origAmount }),
        ...(l.aux.dept ? { dept_id: l.aux.dept } : {}),
        ...(l.aux.employee ? { person_id: l.aux.employee } : {}),
        ...(l.aux.partner ? (receivable.includes(l.account) ? { cust_id: l.aux.partner } : { supplier_id: l.aux.partner }) : {}),
        ...(l.aux.project ? { item_classcode: this.cfg.itemClass || '00', item_id: l.aux.project } : {}),
      })),
    };
    const q = new URLSearchParams({ ...common, to_account: this.cfg.toAccount, tradeid: trade.trade.id });
    const res = await http(`${this.base()}api/voucher/add?${q}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voucher }),
    });
    const json = parseJson<{ errcode?: string; errmsg?: string; id?: string; voucher_no?: string }>(res.text);
    if (json.errcode !== '0') throw fail(json.errmsg || `HTTP ${res.status}`);
    return { externalId: json.voucher_no ?? json.id ?? null };
  }
}

// ---------------- SAP S/4HANA ----------------

const xml = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tag = (name: string, value: unknown, attrs = '') => (value === undefined || value === null || value === '' ? '' : `<${name}${attrs}>${xml(value)}</${name}>`);

/**
 * 配置:endpointUrl(JournalEntryCreateRequestConfirmation_In 服务地址)、username(通信用户)、baseCurrency(公司代码货币,默认 CNY)、
 *      documentType(凭证类型,默认 SA)、debtorAccounts / creditorAccounts(统驭科目编码,逗号分隔:这些分录按客户 / 供应商行项目传)
 * 金额:借方为正、贷方为负;往来科目分录用 DebtorItem / CreditorItem,其余用 Item(总账科目)
 */
class SapConnector implements FinanceConnector {
  readonly name = 'sap';
  constructor(private readonly cfg: ConnectorConfig) {}

  private auth() {
    need(this.cfg, 'endpointUrl', 'username');
    return `Basic ${Buffer.from(`${this.cfg.username}:${secret('sap')}`).toString('base64')}`;
  }

  async test() {
    const res = await http(`${this.cfg.endpointUrl}${this.cfg.endpointUrl.includes('?') ? '&' : '?'}wsdl`, { method: 'GET', headers: { Authorization: this.auth() } });
    if (res.status >= 300) throw fail(`HTTP ${res.status}`);
    return 'service reachable';
  }

  envelope(p: VoucherPayload) {
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const baseCur = this.cfg.baseCurrency || 'CNY';
    const list = (k: string) => (this.cfg[k] || '').split(',').map((s) => s.trim()).filter(Boolean);
    const debtors = list('debtorAccounts');
    const creditors = list('creditorAccounts');
    const items = p.lines.map((l) => {
      const debit = l.debit !== 0;
      const sign = debit ? 1 : -1;
      const base = (debit ? l.debit : l.credit) * sign;
      const orig = l.origAmount * sign;
      const amounts = `<AmountInTransactionCurrency currencyCode="${xml(l.currency)}">${orig.toFixed(2)}</AmountInTransactionCurrency>`
        + `<AmountInCompanyCodeCurrency currencyCode="${xml(baseCur)}">${base.toFixed(2)}</AmountInCompanyCodeCurrency>`
        + `<DebitCreditCode>${debit ? 'S' : 'H'}</DebitCreditCode>${tag('DocumentItemText', l.summary.slice(0, 50))}`;
      if (l.aux.partner && debtors.includes(l.account)) {
        return `<DebtorItem><ReferenceDocumentItem>${l.seq}</ReferenceDocumentItem>${tag('Debtor', l.aux.partner)}${amounts}</DebtorItem>`;
      }
      if (l.aux.partner && creditors.includes(l.account)) {
        return `<CreditorItem><ReferenceDocumentItem>${l.seq}</ReferenceDocumentItem>${tag('Creditor', l.aux.partner)}${amounts}</CreditorItem>`;
      }
      const assignment = tag('CostCenter', l.aux.dept) + tag('WBSElement', l.aux.project);
      return `<Item><ReferenceDocumentItem>${l.seq}</ReferenceDocumentItem>${tag('GLAccount', l.account)}${amounts}${assignment ? `<AccountAssignment>${assignment}</AccountAssignment>` : ''}</Item>`;
    }).join('');
    const header = (id: string) => `<MessageHeader><ID>${id}</ID><CreationDateTime>${now}</CreationDateTime></MessageHeader>`;
    return `<?xml version="1.0" encoding="UTF-8"?>`
      + `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:sfin="http://sap.com/xi/SAPSCORE/SFIN">`
      + `<soapenv:Header/><soapenv:Body><sfin:JournalEntryBulkCreateRequest>${header(randomUUID().replace(/-/g, ''))}`
      + `<JournalEntryCreateRequest>${header(randomUUID().replace(/-/g, ''))}<JournalEntry>`
      + `<OriginalReferenceDocumentType>BKPFF</OriginalReferenceDocumentType>${tag('OriginalReferenceDocument', p.voucherNo.slice(-20))}`
      + `<OriginalReferenceDocumentLogicalSystem>${xml(this.cfg.logicalSystem || 'AIERP')}</OriginalReferenceDocumentLogicalSystem>`
      + `<BusinessTransactionType>RFBU</BusinessTransactionType>${tag('AccountingDocumentType', this.cfg.documentType || 'SA')}`
      + `${tag('DocumentReferenceID', p.voucherNo.slice(-16))}${tag('DocumentHeaderText', p.summary.slice(0, 25))}`
      + `${tag('CreatedByUser', this.cfg.username)}${tag('CompanyCode', p.book)}${tag('DocumentDate', p.date)}${tag('PostingDate', p.date)}`
      + `${items}</JournalEntry></JournalEntryCreateRequest></sfin:JournalEntryBulkCreateRequest></soapenv:Body></soapenv:Envelope>`;
  }

  async push(p: VoucherPayload): Promise<PushResult> {
    const res = await http(this.cfg.endpointUrl, {
      method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8', Authorization: this.auth(), SOAPAction: '' }, body: this.envelope(p),
    });
    if (res.status >= 300) throw fail(`HTTP ${res.status} ${res.text.replace(/<[^>]+>/g, ' ').trim().slice(0, 200)}`);
    // 日志最高严重级别 ≥ 3(错误)或没有返回会计凭证号都算失败
    const severity = Number(/<MaximumSeverityCode>(\d)<\/MaximumSeverityCode>/.exec(res.text)?.[1] ?? 0);
    const doc = /<AccountingDocument>([^<]+)<\/AccountingDocument>/.exec(res.text)?.[1];
    if (severity >= 3 || !doc || /^0+$/.test(doc)) {
      const notes = [...res.text.matchAll(/<Note>([^<]+)<\/Note>/g)].map((m) => m[1]).join('; ');
      throw fail(notes || 'no accounting document returned');
    }
    const year = /<FiscalYear>([^<]+)<\/FiscalYear>/.exec(res.text)?.[1];
    return { externalId: year ? `${doc}/${year}` : doc };
  }
}

export function createConnector(kind: string, webhookUrl: string, config: ConnectorConfig = {}): FinanceConnector {
  switch (kind) {
    case 'webhook': return new WebhookConnector(webhookUrl);
    case 'kingdee': return new KingdeeConnector(config);
    case 'yonyou': return new YonyouConnector(config);
    case 'sap': return new SapConnector(config);
    default: return new ManualConnector();
  }
}
