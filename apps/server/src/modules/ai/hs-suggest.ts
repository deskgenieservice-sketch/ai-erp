// ============================================================
// HS 编码智能建议:模型只出候选 JSON,服务端校验编码格式后返回;建议仅供参考,以海关归类为准。
// ============================================================
import type { LlmService } from './llm.service';

export interface HsInput { nameZh: string; nameEn?: string; spec?: string; category?: string }

const HS_RE = /^\d{4}(\.?\d{2}){1,3}$/;
const NOTICE = { zh: '建议仅供参考,以海关归类为准', en: 'Suggestions are for reference only; the customs classification prevails.' };

export async function suggestHs(llm: LlmService, input: HsInput) {
  const system = [
    '你是进出口报关归类助手,熟悉 HS 编码(协调制度)与中国海关商品编码。根据物料信息给出最可能的 HS 编码候选,只输出一个 JSON 对象,不要解释:',
    '{"candidates":[{"code":"HS 编码,4 位章节起,6-10 位数字,如 8481.80 或 84818090","description":"该编码的商品描述(中文)","confidence":0到1的数字,"reason":"归类依据(≤60字)"}]}',
    '最多 3 个,按可能性从高到低;信息不足以判断时降低 confidence,不要编造不存在的编码。',
  ].join('\n');
  const user = [
    `品名(中文):${input.nameZh}`,
    input.nameEn ? `品名(英文):${input.nameEn}` : '',
    input.spec ? `规格型号:${input.spec}` : '',
    input.category ? `分类:${input.category}` : '',
  ].filter(Boolean).join('\n');
  const out = await llm.chatJson<{ candidates?: unknown }>([{ role: 'system', content: system }, { role: 'user', content: user }]);
  // 模型输出一律校验:编码格式不合格的丢弃,置信度夹到 0-1
  const candidates = (Array.isArray(out.candidates) ? out.candidates : [])
    .map((c) => {
      const o = (c ?? {}) as Record<string, unknown>;
      const code = typeof o.code === 'string' ? o.code.trim() : '';
      const conf = Number(o.confidence);
      return {
        code,
        description: typeof o.description === 'string' ? o.description.trim().slice(0, 200) : '',
        confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0,
        reason: typeof o.reason === 'string' ? o.reason.trim().slice(0, 200) : '',
      };
    })
    .filter((c) => HS_RE.test(c.code))
    .slice(0, 3);
  return { candidates, notice: NOTICE };
}
