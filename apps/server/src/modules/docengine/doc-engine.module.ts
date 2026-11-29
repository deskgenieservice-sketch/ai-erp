// 通用单据引擎:接口 /biz/:docType/*
import { Body, Controller, Delete, Get, Global, Headers, Module, OnModuleInit, Param, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { LlmService } from '../ai/llm.service';
import { BizException } from '../../common/http';
import { buildTemplate, parseLines } from './line-import';
import { PrismaService } from '../../common/prisma';
import { Registry } from '../../core/registry';
import { DraftController } from './drafts';
import { CustomFieldController } from './custom-fields.controller';
import { ReminderService } from '../collab/reminders';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/auth';
import { langFromHeader } from '../../common/i18n';
import { ZodPipe } from '../../common/http';
import { FieldPermsService } from '../../core/field-perms';
import { WorkflowModule } from '../workflow/workflow.module';
import { DocEngineService, listQuery } from './doc-engine.service';

const submitSchema = z.object({ ccUserIds: z.array(z.string().max(40)).max(20).default([]) }).default({ ccUserIds: [] });

@Controller('biz/:docType')
class DocEngineController {
  constructor(private readonly engine: DocEngineService, private readonly fieldPerms: FieldPermsService, private readonly llm: LlmService) {}

  /** 明细导入模板:style = cn 国内清单(中文表头)/ intl 国外清单(英文 BOQ 表头) */
  @Get('lines-template')
  async linesTemplate(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Query('style') style: string, @Res({ passthrough: true }) res: Response) {
    const def = this.engine.def(docType);
    this.engine.assertCanCreate(u, def);
    const st = style === 'intl' ? 'intl' : 'cn';
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${st === 'cn' ? `${def.nameZh}-清单模板` : `${def.nameEn} BOQ Template`}.xlsx`)}`,
    });
    return new StreamableFile(await buildTemplate(def, st));
  }

  /** 明细导入:只解析返回预览(不写库);认不出表头时用 AI 认列(未配置 AI 则提示按模板整理) */
  @Post('lines-import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024 } }))
  async linesImport(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @UploadedFile() file: Express.Multer.File | undefined, @Query('style') style: string) {
    const def = this.engine.def(docType);
    this.engine.assertCanCreate(u, def);
    if (!file) throw new BizException('validation.failed');
    const configured = (await this.llm.status()).configured;
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
    return parseLines(def, file.buffer, name, configured ? this.llm : null, style === 'intl' ? 'intl' : 'cn');
  }

  @Get('meta')
  async meta(@CurrentUser() u: AuthUser, @Param('docType') docType: string) {
    const def = this.engine.def(docType);
    return { ...this.engine.meta(def, u, await this.fieldPerms.forUser(u)), signedCopy: await this.engine.signedCopyMode(def.code) };
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.engine.list(this.engine.def(docType), u, q);
  }

  @Get('export')
  async export(
    @CurrentUser() u: AuthUser, @Param('docType') docType: string, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>,
    @Headers('accept-language') al: string, @Res({ passthrough: true }) res: Response,
  ) {
    const def = this.engine.def(docType);
    const buf = await this.engine.exportExcel(def, u, q, langFromHeader(al));
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${def.nameZh}-${new Date().toISOString().slice(0, 10)}.xlsx`)}`,
    });
    return new StreamableFile(buf);
  }

  /** 编辑中实时试算金额与派生字段(不保存) */
  @Post('compute')
  compute(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Body() body: unknown) {
    return this.engine.previewCompute(this.engine.def(docType), u, body);
  }

  @Get('defaults')
  defaults(@CurrentUser() u: AuthUser, @Param('docType') docType: string) {
    return this.engine.defaults(this.engine.def(docType), u);
  }

  @Get(':id/changes')
  changes(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string) {
    return this.engine.changeLog(this.engine.def(docType), u, id);
  }

  @Get(':id')
  detail(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string) {
    return this.engine.detail(this.engine.def(docType), u, id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Body() body: unknown) {
    return this.engine.create(this.engine.def(docType), u, body);
  }

  @Put(':id')
  update(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string, @Body() body: unknown) {
    return this.engine.update(this.engine.def(docType), u, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string) {
    return this.engine.remove(this.engine.def(docType), u, id);
  }

  @Post(':id/submit')
  submit(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string, @Body(new ZodPipe(submitSchema)) dto: z.infer<typeof submitSchema>) {
    return this.engine.submit(this.engine.def(docType), u, id, dto.ccUserIds);
  }

  @Post(':id/withdraw')
  withdraw(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string) {
    return this.engine.withdraw(this.engine.def(docType), u, id);
  }

  @Post(':id/push/:target')
  push(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string, @Param('target') target: string) {
    return this.engine.push(this.engine.def(docType), u, id, target);
  }
}

@Global()
@Module({ imports: [WorkflowModule], controllers: [DraftController, DocEngineController, CustomFieldController], providers: [DocEngineService], exports: [DocEngineService] })
export class DocEngineModule implements OnModuleInit {
  constructor(
    private readonly registry: Registry,
    private readonly prisma: PrismaService,
    private readonly reminders: ReminderService,
    private readonly engine: DocEngineService,
  ) {}

  onModuleInit() {
    // 提醒:暂存稿超过 N 天未完成
    this.reminders.register({
      code: 'draft_incomplete', nameZh: '暂存未完成提醒', nameEn: 'Incomplete drafts',
      defaults: { enabled: true, days: 1, repeatDays: 1, maxTimes: 3 },
      collect: async (st, now) => {
        const rows = await this.prisma.docDraft.findMany({ where: { updatedAt: { lt: new Date(now.getTime() - st.days * 864e5) } }, take: 2000 });
        return rows.map((d) => {
          const def = this.engine.listDefs().find((x) => x.code === d.docType);
          return {
            key: `${d.id}:${d.updatedAt.getTime()}`, userIds: [d.userId], docType: 'doc_draft', docId: d.id,
            title: `【未完成】您暂存的${def?.nameZh ?? ''}「${d.title ?? ''}」还有 ${d.missing.length} 项必填未填,请尽快完成`,
            content: d.missing.slice(0, 10).join('、'),
          };
        });
      },
    });
    // 提醒:单据保存后超过 N 天未提交(制单 / 驳回 / 撤回)
    this.reminders.register({
      code: 'doc_unsubmitted', nameZh: '保存未提交提醒', nameEn: 'Saved but not submitted',
      defaults: { enabled: true, days: 3, repeatDays: 3, maxTimes: 3 },
      collect: async (st, now) => {
        const before = new Date(now.getTime() - st.days * 864e5);
        const items = [];
        for (const def of this.engine.listDefs()) {
          for (const r of await this.engine.staleUnsubmitted(def, before)) {
            items.push({
              key: `${def.code}:${r.id}:${(r.updatedAt as Date).getTime()}`, userIds: [String(r.createdById)], docType: def.code, docId: String(r.id),
              title: `【未提交】您的${def.nameZh} ${r.docNo} 已保存 ${st.days} 天以上仍未提交`,
            });
          }
        }
        return items;
      },
    });
    // 暂存稿可挂附件(只有本人可见),转正式单据时附件随之转挂
    this.registry.registerDocType({
      code: 'doc_draft', nameZh: '暂存稿', nameEn: 'Draft', prefix: 'ZC',
      route: (id) => `/drafts/${id}`,
      canViewByScope: async (user, id) => (await this.prisma.docDraft.findUnique({ where: { id }, select: { userId: true } }))?.userId === user.id,
    });
  }
}
