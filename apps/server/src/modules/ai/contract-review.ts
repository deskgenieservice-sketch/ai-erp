// ============================================================
// 合同条款智能审查:取单据表头 / 明细摘要 + 附件里的 PDF / 文本,按合同类型给模型一份审查清单,
// 模型只输出 JSON(风险条目),服务端用 zod 校验并截断,校验失败重试一次;结果不落库(由前端决定是否存为讨论记录)。
// ============================================================
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { BizException } from '../../common/http';
import type { Db } from '../../common/prisma';
import type { LlmService } from './llm.service';

export type ReviewKind = 'construction' | 'subcontract' | 'trade_sale' | 'trade_purchase';

/** 单文件 / 总计字符上限(控制提示词长度) */
const FILE_MAX = 30_000;
const TOTAL_MAX = 60_000;
const TEXT_EXT = new Set(['.txt', '.md', '.csv']);

/** 各类合同的审查清单(中英文条款都要能识别) */
const CHECKLISTS: Record<ReviewKind, { title: string; items: string[] }> = {
  construction: {
    title: '工程施工主合同(业主方合同,承包商视角)',
    items: [
      '付款条件与节点(Payment terms / milestones / certification period)',
      '预付款及预付款保函(Advance payment & guarantee)',
      '履约保函(Performance bond / guarantee)',
      '质保金比例与返还(Retention & release / DLP)',
      '误期罚款 LD 及其上限(Liquidated damages cap)',
      '变更与签证程序(Variation / change order procedure)',
      '价格调整 / 汇率条款(Price adjustment / fluctuation / exchange rate)',
      '税费:尼日利亚 VAT 7.5% 与预提税 WHT 由谁承担(Taxes, VAT, WHT, tax gross-up)',
      '不可抗力(Force majeure)',
      '暂停与终止(Suspension & termination)',
      '争议解决:仲裁地 / 仲裁规则(Dispute resolution, seat, rules)',
      '适用法律(Governing law)',
      '工期与延期索赔(Time for completion & extension of time claims)',
      '保险(Insurance: CAR, third party, workers)',
    ],
  },
  subcontract: {
    title: '工程分包合同(总包方视角)',
    items: [
      '背靠背条款(Back-to-back with main contract)',
      'pay-when-paid / pay-if-paid 付款条件',
      '质保金(Retention)',
      '罚款传递(Pass-through of LD / penalties)',
      '变更(Variations)',
      '终止(Termination)',
      '安全责任(HSE responsibility)',
    ],
  },
  trade_sale: {
    title: '国际贸易销售合同(卖方视角)',
    items: [
      'Incoterms 与风险转移(Incoterms 2020, risk transfer)',
      '付款方式:T/T、LC 条款及软条款(Payment, L/C terms, soft clauses)',
      '检验与索赔期(Inspection & claim period)',
      '所有权转移(Title transfer / retention of title)',
      '交期与罚则(Delivery time & late-delivery penalty)',
      '包装与唛头(Packing & shipping marks)',
      '汇率 / 币种(Currency & exchange rate)',
      '不可抗力(Force majeure)',
      '争议解决(Dispute resolution, governing law)',
    ],
  },
  trade_purchase: {
    title: '国际贸易采购合同 / 订单(买方视角)',
    items: [
      'Incoterms 与风险转移(Incoterms 2020, risk transfer)',
      '付款方式:T/T、LC 条款及软条款(Payment, L/C terms, soft clauses)',
      '检验与索赔期(Inspection & claim period)',
      '所有权转移(Title transfer)',
      '交期与罚则(Delivery time & late-delivery penalty)',
      '包装与唛头(Packing & shipping marks)',
      '汇率 / 币种(Currency & exchange rate)',
      '不可抗力(Force majeure)',
      '争议解决(Dispute resolution, governing law)',
    ],
  },
};

const clip = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

/** 模型输出校验:字段截断,条目最多 40 条;风险等级不在白名单内视为校验失败(触发重试) */
const resultSchema = z.object({
  summary: clip(1000),
  items: z.array(z.object({
    clause: clip(100),
    risk: z.preprocess((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v), z.enum(['high', 'medium', 'low', 'missing'])),
    finding: clip(800),
    suggestion: clip(800),
    quote: clip(400).optional(),
  })).transform((a) => a.slice(0, 40)),
});
export type ContractReviewResult = z.infer<typeof resultSchema>;

/** PDF 文字层;扫描件或损坏文件返回空串(审查时跳过,不中断) */
async function pdfText(buf: Buffer): Promise<string> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: true });
    return String(text).replace(/\s+\n/g, '\n').trim();
  } catch {
    return '';
  }
}

/** 读该单据附件里的 PDF / 文本,单文件与总量都截断 */
async function attachmentTexts(db: Db, uploadRoot: string, docType: string, docId: string) {
  const rows = await db.attachment.findMany({ where: { docType, docId }, orderBy: { createdAt: 'asc' } });
  const out: { name: string; text: string }[] = [];
  let total = 0;
  for (const a of rows) {
    if (total >= TOTAL_MAX) break;
    const ext = extname(a.fileName).toLowerCase();
    if (ext !== '.pdf' && !TEXT_EXT.has(ext)) continue;
    let buf: Buffer;
    try {
      buf = await readFile(join(uploadRoot, a.storagePath));
    } catch {
      continue;
    }
    const raw = ext === '.pdf' ? await pdfText(buf) : buf.toString('utf8');
    const text = raw.trim().slice(0, Math.min(FILE_MAX, TOTAL_MAX - total));
    if (!text) continue;
    total += text.length;
    out.push({ name: a.fileName, text });
  }
  return out;
}

export async function reviewContract(
  llm: LlmService, db: Db, uploadRoot: string,
  input: { kind: ReviewKind; docType: string; docId: string; describe: string },
): Promise<ContractReviewResult & { attachments: string[] }> {
  const atts = await attachmentTexts(db, uploadRoot, input.docType, input.docId);
  const list = CHECKLISTS[input.kind];
  const system = [
    `你是企业法务与商务风控助手,负责审查${list.title}的条款风险。`,
    '请依据下面提供的单据信息与合同文本,逐项对照审查清单(中英文条款都要识别),只输出一个 JSON 对象,不要任何解释:',
    '{"summary":"整体评价与最需关注的 3 点(≤300字)","items":[{"clause":"条款名称","risk":"high|medium|low|missing","finding":"发现的问题或现状","suggestion":"修改 / 谈判建议","quote":"原文关键摘录,没有则省略"}]}',
    'risk 含义:high=明显不利或重大风险;medium=需关注;low=基本合理;missing=合同中未约定该条款。',
    `审查清单:\n${list.items.map((x, i) => `${i + 1}. ${x}`).join('\n')}`,
    '规则:只依据提供的材料,材料中找不到的条款标 missing,不要编造原文;quote 必须是材料中的原话;清单之外发现的重大风险也可追加;最多 40 条。',
    atts.length ? '' : '注意:该单据没有可读取的合同文本附件,只能依据表头信息审查,请在 summary 中说明这一局限,并把无法判断的条款标为 missing。',
  ].filter(Boolean).join('\n');
  const user = [
    `【单据信息】\n${input.describe.slice(0, 12_000)}`,
    ...atts.map((a) => `【附件:${a.name}】\n${a.text}`),
  ].join('\n\n');

  // 模型偶发输出不合规 JSON 或字段不对:重试一次,仍失败再报错
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw: unknown;
    try {
      raw = await llm.chatJson<unknown>([{ role: 'system', content: system }, { role: 'user', content: user }]);
    } catch (e) {
      if (e instanceof BizException && e.key === 'ai.parseFailed') continue;
      throw e;
    }
    const parsed = resultSchema.safeParse(raw);
    if (parsed.success) return { ...parsed.data, attachments: atts.map((a) => a.name) };
  }
  throw new BizException('ai.parseFailed', 502);
}

const RISK_LABEL: Record<string, string> = { high: '高风险', medium: '中风险', low: '低风险', missing: '缺失条款' };
const RISK_ORDER = ['high', 'missing', 'medium', 'low'];

/** 把审查结果格式化为可读文本(存为单据讨论记录) */
export function formatReviewComment(r: ContractReviewResult): string {
  const items = [...r.items].sort((a, b) => RISK_ORDER.indexOf(a.risk) - RISK_ORDER.indexOf(b.risk));
  return [
    '【合同条款智能审查】',
    `总评:${r.summary}`,
    ...items.map((x, i) => `${i + 1}. [${RISK_LABEL[x.risk]}] ${x.clause}\n   发现:${x.finding}\n   建议:${x.suggestion}${x.quote ? `\n   原文:${x.quote}` : ''}`),
    '(本审查由系统智能生成,仅供参考,以法务意见为准)',
  ].join('\n').slice(0, 20_000);
}

export const resultInputSchema = resultSchema;
