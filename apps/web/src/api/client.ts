// 统一请求封装:自动带 token 与语言;后端统一返回 { code, message, data }
import i18n from '../i18n';

const TOKEN_KEY = 'erp_token';

export const tokenStore = {
  get: () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set: (t: string) => { try { localStorage.setItem(TOKEN_KEY, t); } catch { /* 隐私模式下忽略 */ } },
  clear: () => { try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } },
};

/** 当前公司(多公司切换):随每个请求带 X-Company,服务端校验是否可进入 */
const COMPANY_KEY = 'erp_company';
export const companyStore = {
  get: () => { try { return localStorage.getItem(COMPANY_KEY); } catch { return null; } },
  set: (id: string) => { try { localStorage.setItem(COMPANY_KEY, id); } catch { /* 无痕模式等 */ } },
};

/** 鉴权 + 当前公司请求头 */
function authHeaders(token: string | null): Record<string, string> {
  const company = companyStore.get();
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(company ? { 'X-Company': company } : {}) };
}

export class ApiError extends Error {
  constructor(message: string, public code: number, public data?: unknown) {
    super(message);
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

export async function api<T = unknown>(
  path: string,
  opts: { method?: string; body?: unknown; query?: Query } = {},
): Promise<T> {
  const qs = opts.query
    ? '?' + new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString()
    : '';
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`/api${path}${qs}`, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': i18n.language,
        ...authHeaders(token),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(i18n.t('common.networkError'), 0);
  }
  const json = (await res.json().catch(() => null)) as { code: number; message: string; data: T } | null;
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    tokenStore.clear();
    if (!location.pathname.startsWith('/login')) location.href = `/login?redirect=${encodeURIComponent(location.pathname + location.search)}`;
  }
  if (!res.ok || !json || json.code !== 0) {
    throw new ApiError(json?.message ?? `HTTP ${res.status}`, json?.code ?? res.status, json?.data);
  }
  return json.data;
}

/**
 * 流式接口(服务端 SSE:每条 data: {json}):逐条回调 onEvent。signal 中止即断开连接(服务端随之停止)。
 * 流开始前的错误(未登录、参数校验)仍按普通接口的 JSON 返回,抛 ApiError
 */
export async function apiStream(path: string, body: unknown, onEvent: (e: Record<string, unknown>) => void, signal: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'Accept-Language': i18n.language, Accept: 'text/event-stream', ...authHeaders(tokenStore.get()) },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (signal.aborted) return;
    throw new ApiError(i18n.t('common.networkError'), 0, e);
  }
  if (!res.ok || !res.body || !res.headers.get('content-type')?.includes('text/event-stream')) {
    const json = (await res.json().catch(() => null)) as { code: number; message: string } | null;
    if (res.status === 401) {
      tokenStore.clear();
      if (!location.pathname.startsWith('/login')) location.href = `/login?redirect=${encodeURIComponent(location.pathname + location.search)}`;
    }
    throw new ApiError(json?.message ?? `HTTP ${res.status}`, json?.code ?? res.status);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, cut).trim();
        buf = buf.slice(cut + 2);
        if (line.startsWith('data:')) {
          try { onEvent(JSON.parse(line.slice(5)) as Record<string, unknown>); } catch { /* 非 JSON 行忽略 */ }
        }
      }
    }
  } catch (e) {
    if (!signal.aborted) throw new ApiError(i18n.t('common.networkError'), 0, e);
  }
}

export interface Paged<T> {
  total: number;
  items: T[];
}

/** 上传文件(multipart),字段名 file,其余字段一并提交 */
export async function upload<T = unknown>(path: string, file: File, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  Object.entries(fields).forEach(([k, v]) => form.append(k, v));
  form.append('file', file);
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    headers: { 'Accept-Language': i18n.language, ...authHeaders(token) },
    body: form,
  });
  const json = (await res.json().catch(() => null)) as { code: number; message: string; data: T } | null;
  if (!res.ok || !json || json.code !== 0) throw new ApiError(json?.message ?? `HTTP ${res.status}`, json?.code ?? res.status, json?.data);
  return json.data;
}

/** 多文件上传(multipart):字段名 files,其余字段一并提交(AI 识别用,可能耗时较长) */
export async function uploadFiles<T = unknown>(path: string, files: File[], fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  Object.entries(fields).forEach(([k, v]) => form.append(k, v));
  files.forEach((f) => form.append('files', f));
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'Accept-Language': i18n.language, ...authHeaders(token) },
      body: form,
    });
  } catch {
    throw new ApiError(i18n.t('common.networkError'), 0);
  }
  const json = (await res.json().catch(() => null)) as { code: number; message: string; data: T } | null;
  if (!res.ok || !json || json.code !== 0) throw new ApiError(json?.message ?? `HTTP ${res.status}`, json?.code ?? res.status, json?.data);
  return json.data;
}

/** 下载文件:带令牌请求后生成临时链接触发保存(令牌不出现在 URL 中) */
export async function download(path: string, fileName: string) {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, { headers: authHeaders(token) });
  if (!res.ok) {
    const json = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(json?.message ?? `HTTP ${res.status}`, res.status);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 取文件内容生成临时预览地址(带令牌请求,令牌不出现在 URL 中);用完应 URL.revokeObjectURL */
export async function fetchBlobUrl(path: string): Promise<string> {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, { headers: authHeaders(token) });
  if (!res.ok) throw new ApiError(`HTTP ${res.status}`, res.status);
  return URL.createObjectURL(await res.blob());
}
