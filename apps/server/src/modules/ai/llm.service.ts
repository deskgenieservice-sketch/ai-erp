// ============================================================
// 大模型调用层(全局)
// 统一走「兼容 OpenAI 的 /chat/completions」协议:OpenAI / DeepSeek / 通义 / 智谱 / Moonshot / 本地 Ollama 都能接
// API Key 只放环境变量(AI_API_KEY),不进数据库、不回传前端;地址和模型可在后台覆盖
// ============================================================
import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { maskKey, unseal } from './secret-box';
import { BizException } from '../../common/http';
import { SettingsService, SystemModule } from '../system/system.module';

/** 多模态内容(兼容 OpenAI 协议):文本 + 图片(data URL) */
export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
}

interface AiOverride {
  baseUrl?: string;
  model?: string;
  temperature?: number;
  /** 关闭思考(本地推理模型如 Qwen3 / DeepSeek 建议开启,回复快很多):请求带 reasoning_effort=none */
  disableThinking?: boolean;
  /** 模型来源(界面上的厂商预设,如 gb10 / deepseek / qwen / custom),只用于界面显示 */
  provider?: string;
  /** 云端模型 API Key(加密存储,见 secret-box.ts);为空时用环境变量 AI_API_KEY */
  apiKeySealed?: string;
}

/** 厂商特有参数,如关闭思考:AI_EXTRA_BODY={"reasoning_effort":"none"} */
function parseExtraBody(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    new Logger('LLM').warn('AI_EXTRA_BODY 不是合法 JSON,已忽略');
    return {};
  }
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger('LLM');
  constructor(private readonly settings: SettingsService) {}

  async config() {
    const o = await this.settings.get<AiOverride>('ai', {});
    return {
      baseUrl: (o.baseUrl || process.env.AI_BASE_URL || '').replace(/\/+$/, ''),
      model: o.model || process.env.AI_MODEL || '',
      temperature: o.temperature ?? 0.3,
      apiKey: unseal(o.apiKeySealed) || process.env.AI_API_KEY || '',
      keySource: o.apiKeySealed && unseal(o.apiKeySealed) ? 'ui' : process.env.AI_API_KEY ? 'env' : '',
      provider: o.provider || '',
      extraBody: { ...parseExtraBody(process.env.AI_EXTRA_BODY), ...(o.disableThinking ? { reasoning_effort: 'none' } : {}) },
      disableThinking: !!o.disableThinking,
    };
  }

  async status() {
    const c = await this.config();
    return {
      configured: Boolean(c.baseUrl && c.model), baseUrl: c.baseUrl, model: c.model, temperature: c.temperature, disableThinking: c.disableThinking,
      provider: c.provider, hasKey: Boolean(c.apiKey), keySource: c.keySource, keyMask: maskKey(c.apiKey),
    };
  }

  /** 列出某接口地址可用的模型(调用 OpenAI 兼容的 GET /models);Key 不传时用已保存的 */
  async listModels(baseUrl: string, apiKey?: string): Promise<string[]> {
    // 已保存的 Key 只发往保存时的同一地址(换了厂商必须重新填 Key,防止把 A 厂商的 Key 发给 B)
    const c = await this.config();
    const origin = (u: string) => { try { return new URL(u).origin; } catch { return ''; } };
    const key = apiKey || (c.baseUrl && origin(c.baseUrl) === origin(baseUrl) ? c.apiKey : '');
    let res: Response;
    try {
      res = await fetch(`${baseUrl.replace(/\/+$/, '')}/models`, {
        headers: key ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      // 不回显底层错误细节(避免被用来探测内网)
      throw new BizException('ai.callFailed', 502, { reason: e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'connect failed' });
    }
    if (!res.ok) throw new BizException('ai.callFailed', 502, { reason: `HTTP ${res.status}` });
    const body = (await res.json().catch(() => ({}))) as { data?: { id?: string }[]; models?: { name?: string }[] };
    const ids = (body.data ?? []).map((m) => m.id).concat((body.models ?? []).map((m) => m.name)).filter((x): x is string => !!x);
    return [...new Set(ids)].sort();
  }

  async chat(messages: ChatMessage[], opts: { json?: boolean; temperature?: number } = {}): Promise<string> {
    const c = await this.config();
    if (!c.baseUrl || !c.model) throw new BizException('ai.notConfigured', 503);
    let res: Response;
    try {
      res = await fetch(`${c.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}) },
        body: JSON.stringify({
          model: c.model,
          messages,
          temperature: opts.temperature ?? c.temperature,
          stream: false,
          ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
          ...c.extraBody,
        }),
        signal: AbortSignal.timeout(Number(process.env.AI_TIMEOUT_MS) || 180_000),
      });
    } catch (e) {
      throw new BizException('ai.callFailed', 502, { reason: e instanceof Error ? e.message : String(e) });
    }
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      this.logger.warn(`LLM ${res.status}: ${text}`);
      throw new BizException('ai.callFailed', 502, { reason: `HTTP ${res.status}` });
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    // 部分推理模型会输出 <think>…</think>,这里去掉
    return (data.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  }

  /**
   * 流式对话(OpenAI 兼容 stream:true):每收到一段可见文本就回调 onDelta;signal 中止时(用户点「停止」/断开)立即停止上游请求。
   * 推理模型的 <think>…</think> 思考段不输出(跨片段也能识别);返回完整可见文本
   */
  async chatStream(messages: ChatMessage[], onDelta: (text: string) => void, signal: AbortSignal): Promise<string> {
    const c = await this.config();
    if (!c.baseUrl || !c.model) throw new BizException('ai.notConfigured', 503);
    let res: Response;
    try {
      res = await fetch(`${c.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}) },
        body: JSON.stringify({ model: c.model, messages, temperature: c.temperature, stream: true, ...c.extraBody }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(Number(process.env.AI_TIMEOUT_MS) || 180_000)]),
      });
    } catch (e) {
      if (signal.aborted) return '';
      throw new BizException('ai.callFailed', 502, { reason: e instanceof Error ? e.message : String(e) });
    }
    if (!res.ok || !res.body) {
      const text = (await res.text().catch(() => '')).slice(0, 300);
      this.logger.warn(`LLM stream ${res.status}: ${text}`);
      throw new BizException('ai.callFailed', 502, { reason: `HTTP ${res.status}` });
    }
    let raw = '';
    let sent = 0;
    let buf = '';
    // 可见文本 = 去掉思考段;末尾若是半个「<think>」先不发,等下一段再定
    const visible = () => {
      const v = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
      const tail = v.lastIndexOf('<');
      return tail >= 0 && '<think>'.startsWith(v.slice(tail)) ? v.slice(0, tail) : v;
    };
    const decoder = new TextDecoder();
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buf += decoder.decode(chunk, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const d = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] };
            raw += d.choices?.[0]?.delta?.content ?? '';
          } catch { /* 心跳或非 JSON 行 */ }
        }
        const v = visible();
        if (v.length > sent) { onDelta(v.slice(sent)); sent = v.length; }
      }
    } catch (e) {
      if (!signal.aborted) throw new BizException('ai.callFailed', 502, { reason: e instanceof Error ? e.message : String(e) });
    }
    const v = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
    if (v.length > sent) onDelta(v.slice(sent));
    return v.trim();
  }

  /** 让模型输出 JSON 并稳健解析(容忍 ```json 包裹) */
  async chatJson<T>(messages: ChatMessage[], opts: { json?: boolean } = {}): Promise<T> {
    // 带图片的请求部分本地模型不支持 response_format,可关掉(提示词里仍要求只输出 JSON)
    const raw = await this.chat(messages, { json: opts.json ?? true, temperature: 0 });
    const m = raw.match(/\{[\s\S]*\}/);
    try {
      return JSON.parse(m ? m[0] : raw) as T;
    } catch {
      throw new BizException('ai.parseFailed', 502);
    }
  }
}

@Global()
@Module({ imports: [SystemModule], providers: [LlmService], exports: [LlmService] })
export class LlmModule {}
