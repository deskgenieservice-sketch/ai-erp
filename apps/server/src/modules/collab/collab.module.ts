// ============================================================
// 协同:消息中心 / 单据沟通(@提及)/ 附件 / 单据关联
// 这些能力对所有单据通用,通过 docType + docId 挂接,权限统一走 DocAccessService
// ============================================================
import {
  Body, Controller, Delete, Get, Global, Injectable, Module, Param, Post, Put, Query, Res, StreamableFile,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/auth';
import { BizException, pageQuery, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { DocAccessService } from '../../core/doc-access';
import { Registry } from '../../core/registry';

// ---------------- 消息 ----------------

export type NotifyKind = 'todo' | 'result' | 'cc' | 'mention' | 'system';

export interface NotifyInput {
  userIds: string[];
  kind: NotifyKind;
  title: string;
  content?: string;
  docType?: string;
  docId?: string;
}

@Injectable()
export class NotifyService {
  constructor(private readonly prisma: PrismaService, private readonly registry: Registry) {}

  /** 发送站内消息;链接按单据类型自动生成 */
  async send(input: NotifyInput) {
    const userIds = [...new Set(input.userIds)].filter(Boolean);
    if (!userIds.length) return;
    const link = input.docType && input.docId ? this.registry.docType(input.docType)?.route(input.docId) : undefined;
    await this.prisma.notification.createMany({
      data: userIds.map((userId) => ({
        userId, kind: input.kind, title: input.title.slice(0, 200), content: input.content?.slice(0, 1000),
        docType: input.docType, docId: input.docId, link,
      })),
    });
    // ponytail: 目前前端轮询未读数;P1+ 改为 SSE 推送,并接企业微信/邮件通道
  }
}

const notifyQuery = pageQuery.extend({
  kind: z.string().max(20).optional(),
  unread: z.enum(['1', '0']).optional(),
});

@Controller('notifications')
class NotificationController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() u: AuthUser, @Query(new ZodPipe(notifyQuery)) q: z.infer<typeof notifyQuery>) {
    const where = {
      userId: u.id,
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.unread === '1' ? { isRead: false } : {}),
    };
    const [total, items] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    return { total, items };
  }

  @Get('unread-count')
  async unread(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.notification.groupBy({ by: ['kind'], where: { userId: u.id, isRead: false }, _count: true });
    const byKind = Object.fromEntries(rows.map((r) => [r.kind, r._count]));
    return { total: rows.reduce((s, r) => s + r._count, 0), byKind };
  }

  @Put(':id/read')
  async read(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.prisma.notification.updateMany({ where: { id, userId: u.id }, data: { isRead: true } });
    return true;
  }

  @Put('read-all')
  async readAll(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ kind: z.string().max(20).optional() }))) dto: { kind?: string }) {
    await this.prisma.notification.updateMany({ where: { userId: u.id, isRead: false, ...(dto.kind ? { kind: dto.kind } : {}) }, data: { isRead: true } });
    return true;
  }
}

// ---------------- 单据沟通 ----------------

const commentSchema = z.object({
  content: z.string().trim().min(1).max(2000),
  mentionIds: z.array(z.string().max(40)).max(20).default([]),
});

@Controller('docs/:docType/:docId/comments')
class CommentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocAccessService,
    private readonly notify: NotifyService,
    private readonly registry: Registry,
  ) {}

  @Get()
  async list(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('docId') docId: string) {
    await this.access.assertCanView(u, docType, docId);
    const rows = await this.prisma.docComment.findMany({ where: { docType, docId }, orderBy: { createdAt: 'asc' } });
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.flatMap((r) => [r.userId, ...r.mentionIds]))] } },
      select: { id: true, nameZh: true, nameEn: true },
    });
    const byId = new Map(users.map((x) => [x.id, x]));
    return rows.map((r) => ({ ...r, user: byId.get(r.userId), mentions: r.mentionIds.map((id) => byId.get(id)).filter(Boolean) }));
  }

  @Post()
  async create(
    @CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('docId') docId: string,
    @Body(new ZodPipe(commentSchema)) dto: z.infer<typeof commentSchema>,
  ) {
    await this.access.assertCanView(u, docType, docId);
    const mentionIds = [...new Set(dto.mentionIds)].filter((id) => id !== u.id);
    const row = await this.prisma.docComment.create({ data: { docType, docId, userId: u.id, content: dto.content, mentionIds } });
    // 被 @ 的人获得查看权并收到消息
    await this.access.grant(docType, docId, mentionIds, 'mention');
    const def = this.registry.docType(docType);
    await this.notify.send({
      userIds: mentionIds, kind: 'mention', docType, docId,
      title: `${u.nameZh} 在「${def?.nameZh ?? docType}」中提到了你`, content: dto.content,
    });
    return row;
  }
}

// ---------------- 附件 ----------------

const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR || join(__dirname, '../../../../../uploads'));
const MAX_SIZE = 20 * 1024 * 1024;
const ALLOWED_EXT = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.zip', '.rar', '.7z', '.dwg', '.ofd']);

export function uploadDir() {
  return UPLOAD_DIR;
}

@Controller('attachments')
class AttachmentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocAccessService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@CurrentUser() u: AuthUser, @Query('docType') docType: string, @Query('docId') docId: string) {
    if (!docType || !docId) throw new BizException('validation.failed');
    await this.access.assertCanView(u, docType, docId);
    const rows = await this.prisma.attachment.findMany({ where: { docType, docId }, orderBy: { createdAt: 'asc' } });
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.uploadedById) } }, select: { id: true, nameZh: true, nameEn: true } });
    return rows.map(({ storagePath: _p, ...r }) => ({ ...r, uploader: users.find((x) => x.id === r.uploadedById) }));
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SIZE } }))
  async upload(
    @CurrentUser() u: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { docType?: string; docId?: string },
  ) {
    const { docType, docId } = body;
    if (!file || !docType || !docId) throw new BizException('validation.failed');
    await this.access.assertCanView(u, docType, docId);
    // multer 默认按 latin1 解析文件名,中文名需转回 utf8
    const fileName = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200);
    const ext = extname(fileName).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) throw new BizException('file.typeNotAllowed', 400, { ext });

    const now = new Date();
    const rel = join(String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), `${randomUUID()}${ext}`);
    const abs = join(UPLOAD_DIR, rel);
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, file.buffer);
    const row = await this.prisma.attachment.create({
      data: {
        docType, docId, fileName, mime: file.mimetype, size: file.size, storagePath: rel,
        sha256: createHash('sha256').update(file.buffer).digest('hex'), uploadedById: u.id,
      },
    });
    await this.audit.log(u.id, 'attachment.upload', `${docType}:${docId}`, { fileName, size: file.size });
    const { storagePath: _p, ...out } = row;
    return out;
  }

  @Get(':id/download')
  async download(@CurrentUser() u: AuthUser, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const a = await this.prisma.attachment.findUnique({ where: { id } });
    if (!a) throw new BizException('common.notFound', 404);
    await this.access.assertCanView(u, a.docType, a.docId);
    res.set({
      'Content-Type': a.mime || 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.fileName)}`,
    });
    return new StreamableFile(createReadStream(join(UPLOAD_DIR, a.storagePath)));
  }

  @Delete(':id')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const a = await this.prisma.attachment.findUnique({ where: { id } });
    if (!a) throw new BizException('common.notFound', 404);
    if (a.uploadedById !== u.id) throw new BizException('common.forbidden', 403);
    await this.prisma.attachment.delete({ where: { id } });
    await unlink(join(UPLOAD_DIR, a.storagePath)).catch(() => undefined);
    await this.audit.log(u.id, 'attachment.delete', `${a.docType}:${a.docId}`, { fileName: a.fileName });
    return true;
  }
}

// ---------------- 单据关联 ----------------

@Injectable()
export class DocLinkService {
  constructor(private readonly prisma: PrismaService) {}

  /** 建立上下游关系;下推生成单据时调用 */
  link(from: { type: string; id: string }, to: { type: string; id: string }, relation: 'push' | 'reference' | 'offset') {
    return this.prisma.docLink.upsert({
      where: { fromType_fromId_toType_toId: { fromType: from.type, fromId: from.id, toType: to.type, toId: to.id } },
      create: { fromType: from.type, fromId: from.id, toType: to.type, toId: to.id, relation },
      update: { relation },
    });
  }
}

@Controller('links')
class LinkController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocAccessService,
    private readonly registry: Registry,
  ) {}

  /** 上查(来源单据)+ 下查(后续单据) */
  @Get(':docType/:docId')
  async list(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('docId') docId: string) {
    await this.access.assertCanView(u, docType, docId);
    const [up, down] = await Promise.all([
      this.prisma.docLink.findMany({ where: { toType: docType, toId: docId } }),
      this.prisma.docLink.findMany({ where: { fromType: docType, fromId: docId } }),
    ]);
    const describe = async (type: string, id: string, relation: string, direction: 'up' | 'down') => {
      const idx = await this.prisma.searchIndex.findUnique({ where: { docType_docId: { docType: type, docId: id } } });
      const def = this.registry.docType(type);
      return {
        direction, relation, docType: type, docId: id, typeNameZh: def?.nameZh, typeNameEn: def?.nameEn,
        docNo: idx?.docNo, title: idx?.title, amount: idx?.amount, currency: idx?.currency, status: idx?.status,
        route: def?.route(id), canView: await this.access.canView(u, type, id),
      };
    };
    return Promise.all([
      ...up.map((l) => describe(l.fromType, l.fromId, l.relation, 'up')),
      ...down.map((l) => describe(l.toType, l.toId, l.relation, 'down')),
    ]);
  }
}

@Global()
@Module({
  controllers: [NotificationController, CommentController, AttachmentController, LinkController],
  providers: [NotifyService, DocLinkService],
  exports: [NotifyService, DocLinkService],
})
export class CollabModule {}
