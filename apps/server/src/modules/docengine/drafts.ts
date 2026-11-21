// ============================================================
// 暂存稿:必填项没填完时也能保存(不进正式单据表、不占编号),进入「未完成填报」待办并定期提醒;
// 填完后正常保存(带 _draftId),转为正式单据,暂存稿删除,暂存期间上传的附件转挂到正式单据。
// 「未完成填报」= 暂存稿 + 已保存但未提交(制单 / 驳回 / 撤回)的正式单据
// ============================================================
import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import type { DocDef } from './doc-def';
import { DocEngineService } from './doc-engine.service';

const MAX_DRAFT_BYTES = 200_000;
const UNSUBMITTED = ['draft', 'rejected', 'withdrawn'];
const BUILTIN_REQUIRED: { key: string; labelZh: string }[] = [
  { key: 'docDate', labelZh: '单据日期' }, { key: 'deptId', labelZh: '部门' }, { key: 'ownerId', labelZh: '业务员' }, { key: 'currency', labelZh: '币种' },
];

/** 按单据定义找出缺少的必填项(表头必填、至少一行明细、明细必填列) */
export function missingRequired(def: DocDef, data: Record<string, unknown>) {
  const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
  const out: string[] = [];
  for (const f of BUILTIN_REQUIRED) if (empty(data[f.key])) out.push(f.labelZh);
  for (const f of def.fields) if (f.required && !f.readonly && empty(data[f.key])) out.push(f.labelZh);
  if (def.amountFromHeader && !(Number(data.totalAmount) > 0)) out.push('金额');
  if (def.lineSchema) {
    const lines = Array.isArray(data.lines) ? (data.lines as Record<string, unknown>[]) : [];
    if (!lines.length) out.push('明细');
    lines.forEach((l, i) => {
      for (const c of def.lineColumns ?? []) if (c.required && !c.readonly && empty(l?.[c.key])) out.push(`第${i + 1}行${c.labelZh}`);
    });
  }
  return [...new Set(out)];
}

const saveSchema = z.object({
  docType: z.string().min(1).max(64),
  data: z.record(z.string().max(64), z.unknown()),
});

@Controller('drafts')
export class DraftController {
  constructor(private readonly prisma: PrismaService, private readonly engine: DocEngineService) {}

  private title(def: DocDef, data: Record<string, unknown>) {
    try {
      return def.title(data).slice(0, 200);
    } catch {
      return def.nameZh;
    }
  }

  /** 新建暂存稿 */
  @Post()
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(saveSchema)) dto: z.infer<typeof saveSchema>) {
    const def = this.engine.def(dto.docType);
    if (!hasPerm(u, `${def.perm}:create`)) throw new BizException('common.forbidden', 403);
    const data = this.clean(dto.data);
    const missing = missingRequired(def, data);
    const row = await this.prisma.docDraft.create({ data: { docType: def.code, userId: u.id, title: this.title(def, data), data: data as Prisma.InputJsonValue, missing } });
    return { id: row.id, missing };
  }

  /** 更新暂存稿 */
  @Put(':id')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(saveSchema.pick({ data: true }))) dto: { data: Record<string, unknown> }) {
    const row = await this.own(u, id);
    const def = this.engine.def(row.docType);
    const data = this.clean(dto.data);
    const missing = missingRequired(def, data);
    await this.prisma.docDraft.update({ where: { id }, data: { title: this.title(def, data), data: data as Prisma.InputJsonValue, missing, remindedAt: null, remindCount: 0 } });
    return { id, missing };
  }

  /** 去掉内部字段,限制大小(防止把整页数据塞进来) */
  private clean(data: Record<string, unknown>) {
    const { _draftId: _d, _source: _s, id: _i, docNo: _n, status: _st, ...rest } = data;
    if (Buffer.byteLength(JSON.stringify(rest)) > MAX_DRAFT_BYTES) throw new BizException('validation.failed', 400, undefined, [{ path: 'data', message: 'too large' }]);
    return rest;
  }

  private async own(u: AuthUser, id: string) {
    const row = await this.prisma.docDraft.findUnique({ where: { id } });
    if (!row || row.userId !== u.id) throw new BizException('common.notFound', 404);
    return row;
  }

  /** 未完成填报:我的暂存稿 + 我已保存未提交的单据 */
  @Get()
  async mine(@CurrentUser() u: AuthUser) {
    const drafts = await this.prisma.docDraft.findMany({ where: { userId: u.id }, orderBy: { updatedAt: 'desc' }, take: 200 });
    const unsubmitted: { docType: string; id: string; docNo: string; title: string; status: string; updatedAt: unknown }[] = [];
    for (const def of this.engine.listDefs()) {
      const rows = await this.engine.unsubmittedOf(def, u.id);
      for (const r of rows) unsubmitted.push({ docType: def.code, id: String(r.id), docNo: String(r.docNo), title: this.title(def, r), status: String(r.status), updatedAt: r.updatedAt });
    }
    const name = (code: string) => {
      const d = this.engine.listDefs().find((x) => x.code === code);
      return { nameZh: d?.nameZh ?? code, nameEn: d?.nameEn ?? code };
    };
    return {
      drafts: drafts.map((d) => ({ id: d.id, docType: d.docType, ...name(d.docType), title: d.title, missing: d.missing, createdAt: d.createdAt, updatedAt: d.updatedAt })),
      unsubmitted: unsubmitted.map((x) => ({ ...x, ...name(x.docType) })),
    };
  }

  /** 角标计数 */
  @Get('count')
  async count(@CurrentUser() u: AuthUser) {
    const drafts = await this.prisma.docDraft.count({ where: { userId: u.id } });
    let unsubmitted = 0;
    for (const def of this.engine.listDefs()) unsubmitted += (await this.engine.unsubmittedOf(def, u.id)).length;
    return { drafts, unsubmitted, total: drafts + unsubmitted };
  }

  @Get(':id')
  async detail(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const row = await this.own(u, id);
    return { id: row.id, docType: row.docType, data: row.data, missing: row.missing, updatedAt: row.updatedAt };
  }

  @Delete(':id')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.own(u, id);
    await this.prisma.$transaction([
      this.prisma.docDraft.delete({ where: { id } }),
      this.prisma.attachment.deleteMany({ where: { docType: 'doc_draft', docId: id } }),
    ]);
    return true;
  }
}

export { UNSUBMITTED };
