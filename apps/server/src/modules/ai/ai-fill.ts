// ============================================================
// AI 辅助填表(所有单据通用,按单据定义驱动)
//   输入:一段描述 + 文件(PDF / 图片 / Word / Excel / 文本),或已上传的单据附件(经办结果识别)
//   输出:表头与明细的建议值,每个字段带原文依据与把握程度;由人逐条核对后才能保存
// 防错:
//   - 下拉只接受选项值;引用字段(往来单位、物料、项目……)模型只给名称,由服务端在目录里匹配,
//     唯一命中才填、多个命中列候选让人选、找不到标「未匹配」,绝不凭空造编码
//   - 金额由代码复核:明细数量 × 单价、明细合计与原文总额是否一致
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { AuthUser, hasPerm } from '../../common/auth';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { DocAccessService } from '../../core/doc-access';
import { uploadDir } from '../collab/collab.module';
import type { DocDef, FieldMeta, StageDef } from '../docengine/doc-def';
import { DocEngineService } from '../docengine/doc-engine.service';
import { ContentPart, LlmService } from './llm.service';
import { bizToday } from '../../core/biz-date';

export const FILL_MAX_FILES = 5;
export const FILL_MAX_SIZE = 15 * 1024 * 1024;
const MAX_TEXT = 30_000;
const MAX_IMAGES = 3;
const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

export interface FillFile { buffer: Buffer; mimetype: string; originalname: string }

export interface FilledField {
  key: string;
  label: string;
  /** 建议值(引用字段为 id / 编码);未匹配或不唯一时为 null */
  value: unknown;
  /** 显示文本(引用字段为名称) */
  display: string;
  status: 'filled' | 'ambiguous' | 'unmatched' | 'invalid';
  evidence?: string;
  confidence?: number;
  candidates?: { value: string; label: string }[];
}

const BUILTIN: FieldMeta[] = [
  { key: 'docDate', labelZh: '单据日期', labelEn: 'Date', type: 'date' },
  { key: 'currency', labelZh: '币种', labelEn: 'Currency', type: 'ref', ref: 'currency' },
  { key: 'remark', labelZh: '备注', labelEn: 'Remark', type: 'text' },
];

/** pdf 文本(unpdf);扫描件取不到文字时返回空串,交给图片通道 */
async function pdfText(buf: Buffer) {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  return String(text).trim();
}

async function docxText(buf: Buffer) {
  const zip = await JSZip.loadAsync(buf);
  const xml = (await zip.file('word/document.xml')?.async('string')) ?? '';
  return xml.replace(/<w:tab\/>/g, '\t').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

async function xlsxText(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const out: string[] = [];
  wb.eachSheet((ws) => {
    out.push(`# ${ws.name}`);
    let n = 0;
    ws.eachRow((row) => {
      if (n++ > 300) return;
      out.push((row.values as unknown[]).slice(1).map((v) => (v && typeof v === 'object' && 'result' in (v as object) ? (v as { result: unknown }).result : v) ?? '').join('\t'));
    });
  });
  return out.join('\n');
}

@Injectable()
export class AiFillService {
  constructor(
    private readonly llm: LlmService,
    private readonly prisma: PrismaService,
    private readonly engine: DocEngineService,
    private readonly access: DocAccessService,
    private readonly audit: AuditService,
  ) {}

  /** 把文件转成模型输入:文字类抽文字,图片(含扫描 PDF 取不到字的)走多模态 */
  private async readFiles(files: FillFile[]) {
    const texts: string[] = [];
    const images: ContentPart[] = [];
    for (const f of files.slice(0, FILL_MAX_FILES)) {
      const ext = extname(f.originalname).toLowerCase();
      let t = '';
      if (f.mimetype === 'application/pdf' || ext === '.pdf') t = await pdfText(f.buffer).catch(() => '');
      else if (ext === '.docx') t = await docxText(f.buffer).catch(() => '');
      else if (ext === '.xlsx') t = await xlsxText(f.buffer).catch(() => '');
      else if (['.txt', '.csv', '.md'].includes(ext) || f.mimetype.startsWith('text/')) t = f.buffer.toString('utf8');
      else if (IMAGE_MIMES.includes(f.mimetype)) {
        if (images.length < MAX_IMAGES) images.push({ type: 'image_url', image_url: { url: `data:${f.mimetype};base64,${f.buffer.toString('base64')}` } });
        continue;
      } else throw new BizException('ai.fillFileType', 400, { name: f.originalname });
      if (t) texts.push(`【文件 ${f.originalname}】\n${t}`);
      else throw new BizException('ai.fillNoText', 400, { name: f.originalname });
    }
    return { text: texts.join('\n\n').slice(0, MAX_TEXT), images };
  }

  /** 已上传的单据附件(经办结果识别:签署版、水单、签认件……) */
  async attachmentFiles(user: AuthUser, docType: string, docId: string, ids: string[]) {
    await this.access.assertCanView(user, docType, docId);
    const rows = await this.prisma.attachment.findMany({ where: { id: { in: ids }, docType, docId } });
    return Promise.all(rows.map(async (a) => ({ buffer: await readFile(join(uploadDir(), a.storagePath)), mimetype: a.mime, originalname: a.fileName })));
  }

  private describe(f: FieldMeta) {
    const hint: Record<string, string> = {
      text: '文本', textarea: '文本', number: '数字', money: '金额数字', date: '日期 YYYY-MM-DD', boolean: 'true/false',
      datetime: '日期时间 YYYY-MM-DD HH:mm(24 小时制;原文只说了日期、没说时刻的,开始填 09:00、结束填 18:00;只说上午的填 09:00–12:00,只说下午的填 13:00–18:00)',
    };
    if (f.type === 'select') return `${f.key}(${f.labelZh}):选项值之一 [${(f.options ?? []).map((o) => `${o.value}=${o.labelZh}`).join(', ')}]`;
    if (f.type === 'ref') {
      const r = f.ref ?? '';
      const what = r === 'contractType' ? '合同类型名称(如 房屋租赁、技术服务、施工分包、采购、保密协议)' : r === 'contractTemplate' ? '不要填(由用户选择范本)' : r === 'currency' ? 'ISO 币种代码,如 CNY / NGN / USD' : r === 'expenseAccount' ? '费用科目名称或编码' : r.startsWith('doc:') ? '单据编号' : '名称原文(系统会去目录里匹配,不要编造编码)';
      return `${f.key}(${f.labelZh}):${what}`;
    }
    return `${f.key}(${f.labelZh}):${hint[f.type] ?? '文本'}`;
  }

  /**
   * 填表:按单据定义(或某个办理阶段的结果字段)让模型抽取,再逐字段校验与匹配
   * stage:经办结果识别时传阶段 key,只抽该阶段字段
   */
  async fill(user: AuthUser, docType: string, input: { text?: string; files: FillFile[]; stage?: string | null }) {
    const def = this.engine.def(docType);
    if (!input.stage && !hasPerm(user, `${def.perm}:create`)) throw new BizException('common.forbidden', 403);
    const stage: StageDef | undefined = input.stage ? this.engine.stagesOf(def).find((s) => s.key === input.stage) : undefined;
    if (input.stage && !stage) throw new BizException('validation.failed', 400, undefined, [{ path: 'stage', message: 'unknown stage' }]);
    const headerFields = stage ? stage.fields ?? [] : [...BUILTIN, ...def.fields.filter((f) => !f.readonly && !f.hidden && f.type !== 'json'), ...(def.amountFromHeader ? [{ key: 'totalAmount', labelZh: '金额', labelEn: 'Amount', type: 'money' } as FieldMeta] : [])];
    const lineFields = !stage && def.lineSchema ? (def.lineColumns ?? []).filter((c) => !c.readonly) : [];
    const { text: fileText, images } = await this.readFiles(input.files);
    const userText = [input.text?.trim(), fileText].filter(Boolean).join('\n\n');
    if (!userText && !images.length) throw new BizException('ai.fillEmpty', 400);

    const prompt = [
      `你是企业 ERP 的填单助手。根据用户提供的信息填写「${def.nameZh}${stage ? ` - ${stage.nameZh}` : ''}」,只输出一个 JSON 对象,不要解释:`,
      `{"header":{字段:值},${lineFields.length ? '"lines":[{字段:值}],' : ''}"evidence":{字段:"原文依据,不超过 40 字"},"confidence":{字段:0到1的把握程度}${lineFields.length ? ',"total":原文写明的总金额数字或null' : ''}}`,
      '规则:只填原文里有依据的字段,没有依据的不要出现(不要猜);日期 YYYY-MM-DD;金额、数量只填数字;下拉字段填选项值;引用字段填原文中的名称或编号。',
      '例外:①说明类文字字段(事由、原因、用途、目的、任务、说明、内容简介等),用户要求代写、或对话里已有足够信息时,根据已知内容简要代写(一句话,不超过 30 字,不要编造原文没有的事实),evidence 写「代写」;②能由已知内容直接推算的可以填(天数按日历天:结束日期 − 开始日期 + 1,开始在中午 12 点及以后减 0.5,结束在中午 12 点及以前减 0.5,最少 0.5),evidence 写「推算」。',
      '用户消息里「已填内容」是表单当前的值,仅作上下文,不要重复输出这些字段;只输出需要新填或用户明确要求修改的字段。',
      `今天是 ${bizToday()}。`,
      '表头字段:',
      ...headerFields.map((f) => `- ${this.describe(f)}`),
      ...(lineFields.length ? ['明细字段(每行一个对象):', ...lineFields.map((f) => `- ${this.describe(f)}`)] : []),
    ].join('\n');
    const content: string | ContentPart[] = images.length
      ? [{ type: 'text', text: userText || '请根据图片内容填写。' }, ...images]
      : userText;
    const started = Date.now();
    const raw = await this.llm.chatJson<{ header?: Record<string, unknown>; lines?: Record<string, unknown>[]; evidence?: Record<string, string>; confidence?: Record<string, number>; total?: unknown }>(
      [{ role: 'system', content: prompt }, { role: 'user', content }], { json: !images.length },
    );

    const ev = raw.evidence ?? {};
    const conf = raw.confidence ?? {};
    const header: FilledField[] = [];
    const resolvedHeader: Record<string, unknown> = {};
    for (const f of headerFields) {
      const v = raw.header?.[f.key];
      if (v === undefined || v === null || v === '') continue;
      const r = await this.coerce(f, v, resolvedHeader);
      header.push({ key: f.key, label: f.labelZh, ...r, evidence: typeof ev[f.key] === 'string' ? ev[f.key].slice(0, 80) : undefined, confidence: typeof conf[f.key] === 'number' ? conf[f.key] : undefined });
      if (r.status === 'filled') resolvedHeader[f.key] = r.value;
    }
    const lines: FilledField[][] = [];
    for (const l of (Array.isArray(raw.lines) ? raw.lines : []).slice(0, 200)) {
      const row: FilledField[] = [];
      for (const f of lineFields) {
        const v = l?.[f.key];
        if (v === undefined || v === null || v === '') continue;
        row.push({ key: f.key, label: f.labelZh, ...(await this.coerce(f, v, resolvedHeader)) });
      }
      if (row.length) lines.push(row);
    }

    // 代码复核
    const warnings: string[] = [];
    const num = (x: unknown) => (x === null || x === undefined || x === '' || Number.isNaN(Number(x)) ? null : Number(x));
    if (lines.length && lineFields.some((c) => c.key === 'qty') && lineFields.some((c) => c.key === 'price')) {
      let sum = new Prisma.Decimal(0);
      lines.forEach((row, i) => {
        const qty = num(row.find((x) => x.key === 'qty')?.value);
        const price = num(row.find((x) => x.key === 'price')?.value);
        if (qty === null || price === null) warnings.push(`第 ${i + 1} 行缺数量或单价,请补填`);
        else sum = sum.add(new Prisma.Decimal(qty).mul(price).toDecimalPlaces(2));
      });
      const total = num(raw.total);
      if (total !== null && !sum.eq(new Prisma.Decimal(total).toDecimalPlaces(2))) {
        warnings.push(`明细数量 × 单价合计 ${sum.toFixed(2)} 与原文总额 ${total.toFixed(2)} 不一致,请核对(可能含税价 / 折扣 / 运费)`);
      }
    }
    for (const f of header) {
      if (f.status === 'ambiguous') warnings.push(`「${f.label}」在目录中匹配到多个,请从候选中选择`);
      if (f.status === 'unmatched') warnings.push(`「${f.label}」在目录中没找到「${f.display}」,请手工选择或先建档`);
      if (f.status === 'invalid') warnings.push(`「${f.label}」的值「${f.display}」格式不对,已忽略`);
    }
    await this.audit.log(user.id, 'ai.fill', `${docType}:${stage?.key ?? 'form'}`, { fields: header.map((h) => h.key), lines: lines.length, files: input.files.length, ms: Date.now() - started });
    return { docType, stage: stage?.key ?? null, header, lines, warnings, ms: Date.now() - started };
  }

  /** 单个字段:类型校验、下拉映射、引用字段在目录中匹配 */
  private async coerce(f: FieldMeta, v: unknown, ctx: Record<string, unknown>): Promise<Omit<FilledField, 'key' | 'label'>> {
    const s = String(v).trim();
    switch (f.type) {
      case 'number':
      case 'money': {
        const n = Number(String(v).replace(/[,\s]/g, ''));
        return Number.isFinite(n) ? { value: n, display: String(n), status: 'filled' } : { value: null, display: s, status: 'invalid' };
      }
      case 'date':
        return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? { value: s, display: s, status: 'filled' } : { value: null, display: s, status: 'invalid' };
      case 'boolean':
        return { value: v === true || s === 'true' || s === '是', display: v === true || s === 'true' || s === '是' ? '是' : '否', status: 'filled' };
      case 'select': {
        const o = (f.options ?? []).find((x) => x.value === s || x.labelZh === s || x.labelEn.toLowerCase() === s.toLowerCase());
        return o ? { value: o.value, display: o.labelZh, status: 'filled' } : { value: null, display: s, status: 'invalid' };
      }
      case 'ref':
        return this.matchRef(f, s, ctx);
      default:
        return { value: s.slice(0, f.type === 'textarea' ? 2000 : 200), display: s.slice(0, 200), status: 'filled' };
    }
  }

  /** 引用字段在目录里匹配:完全相等 > 包含;唯一命中才填 */
  private async matchRef(f: FieldMeta, name: string, ctx: Record<string, unknown>): Promise<Omit<FilledField, 'key' | 'label'>> {
    const ref = f.ref ?? '';
    const kw = name.slice(0, 100);
    const ci = { contains: kw, mode: 'insensitive' as const };
    let rows: { value: string; label: string; exact: boolean }[] = [];
    const exact = (...xs: (string | null | undefined)[]) => xs.some((x) => x && x.toLowerCase() === kw.toLowerCase());
    if (ref === 'partner') {
      const r = await this.prisma.partner.findMany({ where: { isActive: true, ...(f.refFilter?.kind ? { kinds: { has: f.refFilter.kind } } : {}), OR: [{ code: { equals: kw, mode: 'insensitive' } }, { nameZh: ci }, { nameEn: ci }] }, take: 8 });
      rows = r.map((x) => ({ value: x.id, label: `${x.code} ${x.nameZh}`, exact: exact(x.code, x.nameZh, x.nameEn) }));
    } else if (ref === 'item') {
      const r = await this.prisma.item.findMany({ where: { isActive: true, OR: [{ code: { equals: kw, mode: 'insensitive' } }, { nameZh: ci }, { nameEn: ci }] }, take: 8 });
      rows = r.map((x) => ({ value: x.id, label: `${x.code} ${x.nameZh}`, exact: exact(x.code, x.nameZh, x.nameEn) }));
    } else if (ref === 'project') {
      const r = await this.prisma.project.findMany({ where: { status: 'active', OR: [{ code: { equals: kw, mode: 'insensitive' } }, { nameZh: ci }, { nameEn: ci }] }, take: 8 });
      rows = r.map((x) => ({ value: x.id, label: `${x.code} ${x.nameZh}`, exact: exact(x.code, x.nameZh, x.nameEn) }));
    } else if (ref === 'warehouse') {
      const r = await this.prisma.warehouse.findMany({ where: { OR: [{ code: { equals: kw, mode: 'insensitive' } }, { nameZh: ci }, { nameEn: ci }] }, take: 8 });
      rows = r.map((x) => ({ value: x.id, label: x.nameZh, exact: exact(x.code, x.nameZh, x.nameEn) }));
    } else if (ref === 'dept' || ref === 'company') {
      const r = await this.prisma.org.findMany({ where: { type: ref === 'dept' ? 'dept' : 'company', OR: [{ code: { equals: kw, mode: 'insensitive' } }, { nameZh: ci }, { nameEn: ci }] }, take: 8 });
      rows = r.map((x) => ({ value: x.id, label: x.nameZh, exact: exact(x.code, x.nameZh, x.nameEn) }));
    } else if (ref === 'user') {
      const r = await this.prisma.user.findMany({ where: { isActive: true, OR: [{ username: { equals: kw, mode: 'insensitive' } }, { nameZh: ci }, { nameEn: ci }] }, take: 8 });
      rows = r.map((x) => ({ value: x.id, label: x.nameZh, exact: exact(x.username, x.nameZh, x.nameEn) }));
    } else if (ref === 'position') {
      const r = await this.prisma.position.findMany({ where: { isActive: true, OR: [{ code: { equals: kw, mode: 'insensitive' } }, { nameZh: ci }, { nameEn: ci }], ...(ctx.targetDeptId ? { deptId: String(ctx.targetDeptId) } : ctx.toDeptId ? { deptId: String(ctx.toDeptId) } : {}) }, take: 8 });
      rows = r.map((x) => ({ value: x.id, label: x.nameZh, exact: exact(x.code, x.nameZh, x.nameEn) }));
    } else if (ref === 'currency') {
      const c = await this.prisma.currency.findFirst({ where: { code: kw.toUpperCase().slice(0, 3) } });
      rows = c ? [{ value: c.code, label: c.code, exact: true }] : [];
    } else if (ref === 'bankAccount') {
      const r = await this.prisma.bankAccount.findMany({ where: { isActive: true, OR: [{ code: { equals: kw, mode: 'insensitive' } }, { nameZh: ci }, { nameEn: ci }, { accountNo: { contains: kw.replace(/\s/g, '') } }] }, take: 8 });
      rows = r.map((x) => ({ value: x.id, label: `${x.nameZh} · ${x.currency}`, exact: exact(x.code, x.nameZh, x.nameEn) }));
    } else if (ref === 'taxCode') {
      const r = await this.prisma.taxCode.findMany({ where: { isActive: true, OR: [{ code: { equals: kw, mode: 'insensitive' } }, { nameZh: ci }] }, take: 8 });
      rows = r.map((x) => ({ value: x.code, label: x.nameZh, exact: exact(x.code, x.nameZh) }));
    } else if (ref === 'contractType') {
      // 合同类型:按编码 / 中英文名匹配(如「租赁」会命中出租、设备租赁、房屋租赁,多个时让用户从候选里选)
      const r = await this.prisma.contractType.findMany({ where: { isActive: true, OR: [{ code: { equals: kw, mode: 'insensitive' } }, { nameZh: ci }, { nameEn: ci }] }, take: 8 });
      rows = r.map((x) => ({ value: x.code, label: x.nameZh, exact: exact(x.code, x.nameZh, x.nameEn) }));
    } else if (ref === 'expenseAccount') {
      const r = await this.prisma.account.findMany({ where: { reimbursable: true, isLeaf: true, isActive: true, OR: [{ code: kw }, { nameZh: ci }] }, take: 8 });
      rows = r.map((x) => ({ value: x.code, label: `${x.code} ${x.nameZh}`, exact: exact(x.code, x.nameZh) }));
    } else if (ref.startsWith('doc:') && !ref.startsWith('doc:@')) {
      const target = this.engine.listDefs().find((d) => d.code === ref.slice(4));
      if (target) {
        const r = await (this.prisma as unknown as Record<string, { findMany(a: object): Promise<Record<string, unknown>[]> }>)[target.model].findMany({
          where: { ...target.fixed, status: 'approved', OR: [{ docNo: kw }, ...(target.fields.some((x) => x.key === 'contractNo') ? [{ contractNo: kw }] : [])] }, take: 5,
        });
        rows = r.map((x) => ({ value: String(x.id), label: String(x.docNo), exact: true }));
      }
    }
    const exacts = rows.filter((r) => r.exact);
    const pick = exacts.length === 1 ? exacts[0] : rows.length === 1 ? rows[0] : null;
    if (pick) return { value: pick.value, display: pick.label, status: 'filled' };
    if (rows.length) return { value: null, display: name, status: 'ambiguous', candidates: rows.map(({ value, label }) => ({ value, label })) };
    return { value: null, display: name, status: 'unmatched' };
  }
}
