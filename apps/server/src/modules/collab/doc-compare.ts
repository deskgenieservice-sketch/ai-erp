// ============================================================
// 文件对比:调用 doc-diff 服务(docdiff-web 的 /api/compare)比对两份附件
//   自动:签订里程碑之后,比对「签署版」与「合同正文(审批时的版本)」,有关键差异时提醒发起人
//   手动:单据附件里任选两份比对;合同正文 vs 范本
// 服务地址与令牌走环境变量 DOC_COMPARE_URL / DOC_COMPARE_TOKEN;未配置或连不上时记为「不可用」,不影响流程
// ============================================================
import { Body, Controller, forwardRef, Get, Inject, Injectable, Logger, OnModuleInit, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { DocAccessService } from '../../core/doc-access';
import { DomainEvents } from '../../core/events';
import { Registry } from '../../core/registry';
import { NotifyService, uploadDir } from './collab.module';

const TIMEOUT_MS = 180_000;
const MAX_DIFFS = 100;

type Kind = 'signed_vs_body' | 'body_vs_template' | 'manual';

interface DiffResult {
  similarity?: number;
  stats?: Record<string, number>;
  pairs?: { anchor?: string; kind?: string; a?: string; b?: string; diffs?: { kind?: string; a?: string; b?: string; ctx_a?: string; ctx_b?: string }[] }[];
  missing_in_b?: { anchor?: string; text?: string }[];
  added_in_b?: { anchor?: string; text?: string }[];
}

/** 把 doc-diff 的结果压成差异摘要(关键差异在前) */
function summarize(r: DiffResult) {
  const out: { kind: string; anchor: string; a: string; b: string; ctxA?: string; ctxB?: string }[] = [];
  for (const p of r.pairs ?? []) {
    for (const d of p.diffs ?? []) {
      if (d.kind === 'punct' || d.kind === 'ocr') continue;
      // a / b 是字级改动,ctxA / ctxB 是所在整句(人工核对看整句)
      out.push({
        kind: d.kind ?? p.kind ?? 'wording', anchor: p.anchor ?? '', a: (d.a ?? '').slice(0, 200), b: (d.b ?? '').slice(0, 200),
        ctxA: (p.a ?? d.ctx_a ?? '').slice(0, 300), ctxB: (p.b ?? d.ctx_b ?? '').slice(0, 300),
      });
    }
  }
  for (const m of r.missing_in_b ?? []) out.push({ kind: 'missing', anchor: m.anchor ?? '', a: String(m.text ?? m).slice(0, 300), b: '' });
  for (const m of r.added_in_b ?? []) out.push({ kind: 'added', anchor: m.anchor ?? '', a: '', b: String(m.text ?? m).slice(0, 300) });
  const rank: Record<string, number> = { critical: 0, missing: 1, added: 2, wording: 3 };
  return out.sort((x, y) => (rank[x.kind] ?? 9) - (rank[y.kind] ?? 9)).slice(0, MAX_DIFFS);
}

@Injectable()
export class DocCompareService implements OnModuleInit {
  private readonly logger = new Logger('DocCompare');

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEvents,
    private readonly registry: Registry,
    @Inject(forwardRef(() => NotifyService)) private readonly notify: NotifyService,
  ) {}

  get configured() {
    return Boolean(process.env.DOC_COMPARE_URL);
  }

  onModuleInit() {
    // 签订之后自动比对签署版与审批时的正文(异步,不阻塞办理)
    this.events.on('workflow.milestone', async (p) => {
      if (p.event !== 'signed') return;
      try {
        await this.autoSigned(String(p.docType), String(p.docId));
      } catch (e) {
        this.logger.warn(`auto compare ${p.docType}:${p.docId} failed: ${e}`);
      }
    });
  }

  async available() {
    if (!this.configured) return false;
    try {
      const r = await fetch(`${process.env.DOC_COMPARE_URL}/api/health`, { signal: AbortSignal.timeout(3000) });
      return r.ok;
    } catch {
      return false;
    }
  }

  /** 最新一份某分类的附件 */
  private latest(docType: string, docId: string, category: string) {
    return this.prisma.attachment.findFirst({ where: { docType, docId, category }, orderBy: { createdAt: 'desc' } });
  }

  async autoSigned(docType: string, docId: string) {
    const [body, signed] = await Promise.all([this.latest(docType, docId, 'body'), this.latest(docType, docId, 'signed')]);
    if (!body || !signed) return null;
    const row = await this.run(docType, docId, body.id, signed.id, 'signed_vs_body', signed.uploadedById);
    const critical = Number((row.stats as Record<string, number> | null)?.critical ?? 0) + Number((row.stats as Record<string, number> | null)?.missing ?? 0);
    if (row.status === 'done' && critical > 0) {
      const inst = await this.prisma.wfInstance.findFirst({ where: { docType, docId }, orderBy: { createdAt: 'desc' } });
      const pending = inst ? await this.prisma.wfTask.findMany({ where: { instanceId: inst.id, status: 'pending' }, select: { assigneeId: true } }) : [];
      const def = this.registry.docType(docType);
      await this.notify.send({
        userIds: [...new Set([...(inst ? [inst.initiatorId] : []), ...pending.map((t) => t.assigneeId)])], kind: 'system', docType, docId,
        title: `【比对】${def?.nameZh ?? ''} ${inst?.docNo ?? ''} 的签署版与审批时的正文有 ${critical} 处关键差异 / 缺失条款,请在备案前核对`,
      });
    }
    return row;
  }

  /** 比对两份附件并记录;服务不可用时记为 unavailable */
  async run(docType: string, docId: string, aId: string, bId: string, kind: Kind, userId: string | null) {
    const [a, b] = await Promise.all([this.prisma.attachment.findUnique({ where: { id: aId } }), this.prisma.attachment.findUnique({ where: { id: bId } })]);
    if (!a || !b || a.docType !== docType || a.docId !== docId || b.docType !== docType || b.docId !== docId) throw new BizException('common.notFound', 404);
    const base = { docType, docId, kind, aAttachmentId: aId, bAttachmentId: bId, createdById: userId };
    if (!this.configured) return this.prisma.docCompare.create({ data: { ...base, status: 'unavailable', error: 'DOC_COMPARE_URL not configured' } });
    try {
      const form = new FormData();
      form.append('file_a', new Blob([await readFile(join(uploadDir(), a.storagePath))], { type: a.mime }), a.fileName);
      form.append('file_b', new Blob([await readFile(join(uploadDir(), b.storagePath))], { type: b.mime }), b.fileName);
      form.append('ocr', 'on');
      form.append('report', 'on');
      const token = process.env.DOC_COMPARE_TOKEN;
      const res = await fetch(`${process.env.DOC_COMPARE_URL}/api/compare`, {
        method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS), headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const json = (await res.json().catch(() => ({}))) as { result?: DiffResult; report_html?: string; error?: string };
      if (!res.ok || !json.result) {
        return this.prisma.docCompare.create({ data: { ...base, status: res.status >= 500 || res.status === 401 ? 'unavailable' : 'failed', error: String(json.error ?? `HTTP ${res.status}`).slice(0, 500) } });
      }
      const report = json.report_html ? await this.saveReport(docType, docId, a.fileName, b.fileName, json.report_html, userId ?? a.uploadedById) : null;
      return this.prisma.docCompare.create({
        data: {
          ...base, status: 'done', similarity: json.result.similarity ?? null,
          stats: (json.result.stats ?? {}) as Prisma.InputJsonValue, diffs: summarize(json.result) as unknown as Prisma.InputJsonValue,
          reportAttachmentId: report?.id ?? null,
        },
      });
    } catch (e) {
      return this.prisma.docCompare.create({ data: { ...base, status: 'unavailable', error: String(e).slice(0, 500) } });
    }
  }

  /** 报告存为单据附件(分类 compare_report),和其他附件一样按单据权限下载 */
  private async saveReport(docType: string, docId: string, nameA: string, nameB: string, html: string, userId: string) {
    const buf = Buffer.from(html, 'utf8');
    const now = new Date();
    const rel = join(String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), `${randomUUID()}.html`);
    await mkdir(join(uploadDir(), rel, '..'), { recursive: true });
    await writeFile(join(uploadDir(), rel), buf);
    return this.prisma.attachment.create({
      data: {
        docType, docId, category: 'compare_report', fileName: `比对报告_${nameA}_vs_${nameB}.html`.slice(0, 200), mime: 'text/html', size: buf.length,
        storagePath: rel, sha256: createHash('sha256').update(buf).digest('hex'), uploadedById: userId,
      },
    });
  }
}

const runSchema = z.object({
  docType: z.string().min(1).max(64), docId: z.string().min(1).max(40),
  aId: z.string().min(1).max(40), bId: z.string().min(1).max(40),
  kind: z.enum(['manual', 'body_vs_template', 'signed_vs_body']).default('manual'),
});

@Controller('doc-compare')
export class DocCompareController {
  constructor(private readonly svc: DocCompareService, private readonly prisma: PrismaService, private readonly access: DocAccessService) {}

  @Get('status')
  async status() {
    return { configured: this.svc.configured, available: await this.svc.available() };
  }

  @Get()
  async list(@CurrentUser() u: AuthUser, @Query('docType') docType: string, @Query('docId') docId: string) {
    if (!docType || !docId) throw new BizException('validation.failed');
    await this.access.assertCanView(u, docType, docId);
    const rows = await this.prisma.docCompare.findMany({ where: { docType, docId }, orderBy: { createdAt: 'desc' }, take: 50 });
    const atts = await this.prisma.attachment.findMany({ where: { id: { in: rows.flatMap((r) => [r.aAttachmentId, r.bAttachmentId]) } }, select: { id: true, fileName: true, category: true } });
    const name = (id: string) => atts.find((x) => x.id === id) ?? null;
    return rows.map((r) => ({ ...r, similarity: r.similarity?.toString() ?? null, a: name(r.aAttachmentId), b: name(r.bAttachmentId) }));
  }

  /** 手动比对同一单据的两份附件(同步执行,扫描件 OCR 可能要几十秒) */
  @Post()
  async run(@CurrentUser() u: AuthUser, @Body(new ZodPipe(runSchema)) dto: z.infer<typeof runSchema>) {
    await this.access.assertCanView(u, dto.docType, dto.docId);
    if (dto.aId === dto.bId) throw new BizException('validation.failed', 400, undefined, [{ path: 'bId', message: 'same file' }]);
    const row = await this.svc.run(dto.docType, dto.docId, dto.aId, dto.bId, dto.kind, u.id);
    return { ...row, similarity: row.similarity?.toString() ?? null };
  }
}
