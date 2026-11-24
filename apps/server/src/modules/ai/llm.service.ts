// ============================================================
// 大模型调用层(全局)
// 统一走「兼容 OpenAI 的 /chat/completions」协议:OpenAI / DeepSeek / 通义 / 智谱 / Moonshot / 本地 Ollama 都能接
// API Key 加密存库(secret-box)或放环境变量 AI_API_KEY,不回传前端;地址和模型可在后台覆盖
// 备用模型:主模型连不上 / 报错时自动改用备用模型(流式只在还没输出任何内容时切换)
// 调用记录:每次调用写 AiCallLog(用途、单据、耗时、成败、走的主/备),不存提示词与回复正文
// ============================================================
import { AsyncLocalStorage } from 'node:async_hooks';
import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { maskKey, unseal } from './secret-box';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { currentUserId } from '../../core/request-context';
import { SettingsService, SystemModule } from '../system/system.module';

/** 多模态内容(兼容 OpenAI 协议):文本 + 图片(data URL) */
export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
}

interface FallbackOverride {
  enabled?: boolean;
  baseUrl?: string;
  model?: string;
  disableThinking?: boolean;
  provider?: string;
  apiKeySealed?: string;
}

export interface AiOverride {
  baseUrl?: string;
  model?: string;
  temperature?: number;
  /** 关闭思考(本地推理模型如 Qwen3 / DeepSeek 建议开启,回复快很多):请求带 reasoning_effort=none */
  disableThinking?: boolean;
  /** 模型来源(界面上的厂商预设,如 gb10 / deepseek / qwen / custom),只用于界面显示 */
  provider?: string;
  /** 云端模型 API Key(加密存储,见 secret-box.ts);为空时用环境变量 AI_API_KEY */
  apiKeySealed?: string;
  /** 备用模型(主模型不可用时自动切换) */
  fallback?: FallbackOverride;
}

/** 一个可调用的模型端点 */
interface Endpoint { baseUrl: string; model: string; apiKey: string; extraBody: Record<string, unknown>; temperature: number; which: 'primary' | 'fallback' }

/** 调用用途标签:由业务入口用 withAiTag 包住调用,记录到 AiCallLog */
export interface AiTag { kind: string; docType?: string; docId?: string }
const tagStore = new AsyncLocalStorage<AiTag>();
export function withAiTag<T>(tag: AiTag, fn: () => Promise<T>): Promise<T> {
  return tagStore.run(tag, fn);
}
/** 在当前异步链路里设置用途标签(方法开头调用一次即可,作用到本次请求后续的模型调用) */
export function setAiTag(tag: AiTag) {
  tagStore.enterWith(tag);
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

const textLen = (messages: ChatMessage[]) => messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : m.content.reduce((k, p) => k + (p.type === 'text' ? p.text.length : 0), 0)), 0);
const timeoutMs = () => Number(process.env.AI_TIMEOUT_MS) || 180_000;

@Injectable()
export class LlmService {
  private readonly logger = new Logger('LLM');
  constructor(private readonly settings: SettingsService, private readonly prisma: PrismaService) {}

  async config() {
    const o = await this.settings.get<AiOverride>('ai', {});
    const fb = o.fallback ?? {};
    return {
      baseUrl: (o.baseUrl || process.env.AI_BASE_URL || '').replace(/\/+$/, ''),
      model: o.model || process.env.AI_MODEL || '',
      temperature: o.temperature ?? 0.3,
      apiKey: unseal(o.apiKeySealed) || process.env.AI_API_KEY || '',
      keySource: o.apiKeySealed && unseal(o.apiKeySealed) ? 'ui' : process.env.AI_API_KEY ? 'env' : '',
      provider: o.provider || '',
      extraBody: { ...parseExtraBody(process.env.AI_EXTRA_BODY), ...(o.disableThinking ? { reasoning_effort: 'none' } : {}) },
      disableThinking: !!o.disableThinking,
      fallback: {
        enabled: !!fb.enabled && !!fb.baseUrl && !!fb.model,
        baseUrl: (fb.baseUrl || '').replace(/\/+$/, ''),
        model: fb.model || '',
        apiKey: unseal(fb.apiKeySealed) || '',
        provider: fb.provider || '',
        disableThinking: !!fb.disableThinking,
      },
    };
  }

  /** 主模型 + (启用时)备用模型,按顺序尝试 */
  private async endpoints(): Promise<Endpoint[]> {
    const c = await this.config();
    const list: Endpoint[] = [];
    if (c.baseUrl && c.model) list.push({ baseUrl: c.baseUrl, model: c.model, apiKey: c.apiKey, extraBody: c.extraBody, temperature: c.temperature, which: 'primary' });
    const f = c.fallback;
    if (f.enabled) list.push({ baseUrl: f.baseUrl, model: f.model, apiKey: f.apiKey, extraBody: f.disableThinking ? { reasoning_effort: 'none' } : {}, temperature: c.temperature, which: 'fallback' });
    if (!list.length) throw new BizException('ai.notConfigured', 503);
    return list;
  }

  async status() {
    const c = await this.config();
    return {
      configured: Boolean(c.baseUrl && c.model), baseUrl: c.baseUrl, model: c.model, temperature: c.temperature, disableThinking: c.disableThinking,
      provider: c.provider, hasKey: Boolean(c.apiKey), keySource: c.keySource, keyMask: maskKey(c.apiKey),
      fallback: { enabled: c.fallback.enabled, baseUrl: c.fallback.baseUrl, model: c.fallback.model, provider: c.fallback.provider, disableThinking: c.fallback.disableThinking, hasKey: !!c.fallback.apiKey, keyMask: maskKey(c.fallback.apiKey) },
    };
  }

  /** 列出某接口地址可用的模型(调用 OpenAI 兼容的 GET /models);Key 不传时用已保存的(主或备,按地址匹配) */
  async listModels(baseUrl: string, apiKey?: string): Promise<string[]> {
    // 已保存的 Key 只发往保存时的同一地址(换了厂商必须重新填 Key,防止把 A 厂商的 Key 发给 B)
    const c = await this.config();
    const origin = (u: string) => { try { return new URL(u).origin; } catch { return ''; } };
    const saved = [c, c.fallback].find((x) => x.baseUrl && origin(x.baseUrl) === origin(baseUrl))?.apiKey ?? '';
    const key = apiKey || saved;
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

  /** 写调用记录(失败只记日志,不影响业务) */
  private log(ep: Endpoint | null, started: number, messages: ChatMessage[], out: string, error?: string) {
    const tag = tagStore.getStore();
    this.prisma.aiCallLog.create({
      data: {
        userId: currentUserId(), kind: tag?.kind ?? 'other', docType: tag?.docType ?? null, docId: tag?.docId ?? null,
        model: ep?.model ?? '', endpoint: ep?.which ?? 'primary', ok: !error, error: error?.slice(0, 300) ?? null,
        ms: Date.now() - started, inChars: textLen(messages), outChars: out.length,
      },
    }).catch((e: unknown) => this.logger.warn(`AiCallLog: ${e instanceof Error ? e.message : String(e)}`));
  }

  private async post(ep: Endpoint, body: object, signal: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${ep.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(ep.apiKey ? { Authorization: `Bearer ${ep.apiKey}` } : {}) },
        body: JSON.stringify({ model: ep.model, ...body, ...ep.extraBody }),
        signal,
      });
    } catch (e) {
      throw new BizException('ai.callFailed', 502, { reason: e instanceof Error ? e.message : String(e) });
    }
    if (!res.ok || !res.body) {
      const text = (await res.text().catch(() => '')).slice(0, 300);
      this.logger.warn(`LLM[${ep.which}] ${res.status}: ${text}`);
      throw new BizException('ai.callFailed', 502, { reason: `HTTP ${res.status}` });
    }
    return res;
  }

  async chat(messages: ChatMessage[], opts: { json?: boolean; temperature?: number } = {}): Promise<string> {
    const eps = await this.endpoints();
    let lastErr: unknown;
    for (const ep of eps) {
      const started = Date.now();
      try {
        const res = await this.post(ep, {
          messages, temperature: opts.temperature ?? ep.temperature, stream: false,
          ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
        }, AbortSignal.timeout(timeoutMs()));
        const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        // 部分推理模型会输出 <think>…</think>,这里去掉
        const out = (data.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
        this.log(ep, started, messages, out);
        return out;
      } catch (e) {
        lastErr = e;
        this.log(ep, started, messages, '', e instanceof BizException ? String(e.params?.reason ?? e.key) : String(e));
        if (ep !== eps[eps.length - 1]) this.logger.warn(`主模型调用失败,改用备用模型 ${eps[eps.length - 1].model}`);
      }
    }
    throw lastErr;
  }

  /**
   * 流式对话(OpenAI 兼容 stream:true):每收到一段可见文本就回调 onDelta;signal 中止时(用户点「停止」/断开)立即停止上游请求。
   * 推理模型的 <think>…</think> 思考段不输出(跨片段也能识别);返回完整可见文本。
   * 主模型在输出任何内容之前失败时改用备用模型;已经输出了一部分再断开就直接报错(避免两段拼接)
   */
  async chatStream(messages: ChatMessage[], onDelta: (text: string) => void, signal: AbortSignal): Promise<string> {
    const eps = await this.endpoints();
    let lastErr: unknown;
    for (const ep of eps) {
      const started = Date.now();
      let sentAny = false;
      try {
        const out = await this.streamOnce(ep, messages, (t) => { sentAny = true; onDelta(t); }, signal);
        this.log(ep, started, messages, out, signal.aborted ? 'aborted' : undefined);
        return out;
      } catch (e) {
        lastErr = e;
        this.log(ep, started, messages, '', e instanceof BizException ? String(e.params?.reason ?? e.key) : String(e));
        if (sentAny || signal.aborted) break;
      }
    }
    throw lastErr;
  }

  private async streamOnce(ep: Endpoint, messages: ChatMessage[], onDelta: (text: string) => void, signal: AbortSignal): Promise<string> {
    let res: Response;
    try {
      res = await this.post(ep, { messages, temperature: ep.temperature, stream: true }, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs())]));
    } catch (e) {
      if (signal.aborted) return '';
      throw e;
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
