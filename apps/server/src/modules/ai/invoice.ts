// ============================================================
// 发票识别:图片走多模态模型(看图识别),PDF 先抽取文字再让模型结构化(电子发票 PDF 带文字层)
// 识别结果一律按白名单 / 格式校验后回填,金额、日期不合法的字段置空,不编造;
// 同一发票号已在其他报销单(审批中 / 已审批)使用时给出重复报销提示,提交报销单时还会再拦截一次。
// ============================================================
import { extractText, getDocumentProxy } from 'unpdf';
import { BizException } from '../../common/http';
import type { Db } from '../../common/prisma';
import type { ContentPart, LlmService } from './llm.service';

export const INVOICE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const INVOICE_MAX = 10 * 1024 * 1024;

export interface InvoiceFields {
  invoiceNo: string | null; invoiceCode: string | null; date: string | null; sellerName: string | null; sellerTaxNo: string | null;
  buyerName: string | null; currency: string | null; amount: number | null; taxAmount: number | null; totalAmount: number | null;
  items: { name: string; amount: number | null }[]; subjectCode: string | null;
}

const num = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v.replace(/[,,\s]/g, '')) : Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};
const str = (v: unknown, max = 100) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const date = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null);

/** PDF 文字层(扫描件没有文字层时返回空串) */
async function pdfText(buf: Buffer): Promise<string> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: true });
    return String(text).replace(/\s+\n/g, '\n').trim().slice(0, 8000);
  } catch {
    throw new BizException('ai.invoiceFile', 400);
  }
}

export async function recognizeInvoice(llm: LlmService, db: Db, file: { buffer: Buffer; mimetype: string }) {
  if (!INVOICE_MIMES.includes(file.mimetype)) throw new BizException('ai.invoiceFile', 400);
  const [subjects, currencies] = await Promise.all([
    db.expenseSubject.findMany({ where: { isActive: true }, select: { id: true, code: true, nameZh: true } }),
    db.currency.findMany({ where: { isActive: true }, select: { code: true } }),
  ]);
  const prompt = [
    '你是发票识别助手。从发票 / 收据中提取信息,只输出一个 JSON 对象,不要任何解释:',
    '{"invoiceNo":"发票号码","invoiceCode":"发票代码或null","date":"开票日期 YYYY-MM-DD","sellerName":"销售方","sellerTaxNo":"销售方税号或null","buyerName":"购买方或null",',
    '"currency":"ISO 币种代码(人民币 CNY、奈拉 NGN、美元 USD 等)","amount":不含税金额数字,"taxAmount":税额数字,"totalAmount":价税合计数字,"items":[{"name":"项目名称","amount":数字}],"subjectCode":"最匹配的费用科目编码"}',
    `可选费用科目(code=名称):${subjects.map((s) => `${s.code}=${s.nameZh}`).join(';')}`,
    '看不清或没有的字段填 null,不要猜测;金额只填数字。',
  ].join('\n');
  let content: string | ContentPart[];
  if (file.mimetype === 'application/pdf') {
    const text = await pdfText(file.buffer);
    if (!text) throw new BizException('ai.invoiceNoText', 400);
    content = `以下是发票 PDF 的文字内容:\n${text}`;
  } else {
    content = [
      { type: 'text', text: '请识别这张发票 / 收据。' },
      { type: 'image_url', image_url: { url: `data:${file.mimetype};base64,${file.buffer.toString('base64')}` } },
    ];
  }
  const raw = await llm.chatJson<Record<string, unknown>>([{ role: 'system', content: prompt }, { role: 'user', content }], { json: typeof content === 'string' });
  const currency = str(raw.currency, 3)?.toUpperCase() ?? null;
  const invoice: InvoiceFields = {
    invoiceNo: str(raw.invoiceNo, 40), invoiceCode: str(raw.invoiceCode, 40), date: date(raw.date),
    sellerName: str(raw.sellerName), sellerTaxNo: str(raw.sellerTaxNo, 40), buyerName: str(raw.buyerName),
    currency: currencies.some((c) => c.code === currency) ? currency : null,
    amount: num(raw.amount), taxAmount: num(raw.taxAmount), totalAmount: num(raw.totalAmount),
    items: (Array.isArray(raw.items) ? raw.items : []).slice(0, 20).map((x) => ({ name: str((x as Record<string, unknown>).name, 60) ?? '', amount: num((x as Record<string, unknown>).amount) })),
    subjectCode: subjects.some((s) => s.code === raw.subjectCode) ? String(raw.subjectCode) : null,
  };
  // 价税合计最醒目、最不容易识别错:三者对不上时以「价税合计 − 税额」校正不含税金额
  if (invoice.totalAmount !== null && invoice.taxAmount !== null && invoice.taxAmount <= invoice.totalAmount
    && (invoice.amount === null || Math.abs(invoice.amount + invoice.taxAmount - invoice.totalAmount) > 0.01)) {
    invoice.amount = Math.round((invoice.totalAmount - invoice.taxAmount) * 100) / 100;
  }
  const total = invoice.totalAmount ?? (invoice.amount !== null ? invoice.amount + (invoice.taxAmount ?? 0) : null);
  return {
    invoice,
    duplicate: invoice.invoiceNo ? await findDuplicate(db, invoice.invoiceNo) : null,
    // 可直接追加到报销明细的一行(报销按价税合计)
    line: total
      ? {
        subjectId: subjects.find((s) => s.code === invoice.subjectCode)?.id ?? null, occurDate: invoice.date, currency: invoice.currency ?? 'CNY',
        amount: total, invoiceNo: invoice.invoiceNo, description: [invoice.sellerName, invoice.items[0]?.name].filter(Boolean).join(' ').slice(0, 200),
      }
      : null,
  };
}

/** 发票号已在其他报销单(审批中 / 已审批)使用 */
export async function findDuplicate(db: Db, invoiceNo: string, excludeClaimId?: string) {
  const hit = await db.expenseClaimLine.findFirst({
    where: { invoiceNo, claim: { status: { in: ['approving', 'approved'] }, ...(excludeClaimId ? { id: { not: excludeClaimId } } : {}) } },
    select: { claim: { select: { id: true, docNo: true, status: true } } },
  });
  return hit ? hit.claim : null;
}
