// ============================================================
// 财务系统对接(连接器)
// 推送内容是「标准凭证报文」(VoucherPayload):科目、辅助核算都已转换成外部系统编码。
// 已实现:
//   manual  — 导出 Excel,在财务系统里导入,再在本系统「标记已推送」
//   webhook — HTTP POST 报文到中间件/财务系统接口,HMAC-SHA256 签名,响应返回外部凭证号
// 预留:kingdee(金蝶云星空)/ yonyou(用友 U8+/BIP)/ sap —— 在对应类里按其开放接口实现 push() 即可,
//      报文转换只需从 VoucherPayload 映射,业务侧代码不用改。
// ============================================================
import { createHmac } from 'node:crypto';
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
}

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
    if (!this.url) throw new BizException('finance.connectorFailed', 400, { reason: 'webhook url not configured' });
    const body = JSON.stringify(payload);
    const sig = createHmac('sha256', process.env.FINANCE_WEBHOOK_SECRET ?? process.env.WEBHOOK_SECRET ?? '').update(body).digest('hex');
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Erp-Signature': sig, 'X-Erp-Event': 'finance.voucher' },
        body,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new BizException('finance.connectorFailed', 502, { reason: e instanceof Error ? e.message : String(e) });
    }
    const text = await res.text();
    if (!res.ok) throw new BizException('finance.connectorFailed', 502, { reason: `HTTP ${res.status} ${text.slice(0, 200)}` });
    // 约定响应:{ "externalId": "记-12" } 或 { "data": { "externalId": "..." } }
    let json: { externalId?: string; data?: { externalId?: string } } = {};
    try { json = JSON.parse(text); } catch { /* 允许空响应 */ }
    return { externalId: json.externalId ?? json.data?.externalId ?? null };
  }
}

/** 预留:各财务软件的开放接口(认证、报文格式各不相同),上线时在此实现 */
class NotImplementedConnector implements FinanceConnector {
  constructor(readonly name: string) {}
  async push(): Promise<PushResult> {
    // kingdee:金蝶云星空 WebAPI —— 登录 ValidateUser 后调用 Save(FormId=GL_VOUCHER)
    // yonyou :用友 U8+ EAI / BIP 开放平台 —— 凭证新增接口
    // sap    :BAPI_ACC_DOCUMENT_POST 或 S/4HANA Journal Entry API
    throw new BizException('finance.connectorNotImplemented', 501, { name: this.name });
  }
}

export function createConnector(kind: string, webhookUrl: string): FinanceConnector {
  switch (kind) {
    case 'webhook': return new WebhookConnector(webhookUrl);
    case 'kingdee':
    case 'yonyou':
    case 'sap': return new NotImplementedConnector(kind);
    default: return new ManualConnector();
  }
}
