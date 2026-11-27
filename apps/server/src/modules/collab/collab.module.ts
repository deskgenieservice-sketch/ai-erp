// ============================================================
// 协同:消息中心 / 单据沟通(@提及)/ 附件 / 单据关联
// 这些能力对所有单据通用,通过 docType + docId 挂接,权限统一走 DocAccessService
// ============================================================
import { NotifyMailService } from './notify-mail';
import {
  Body, Controller, Delete, Get, Global, Injectable, Module, OnModuleDestroy, Param, Post, Put, Query, Req, Res, StreamableFile,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import type { Request, Response } from 'express';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, Public } from '../../common/auth';
import { BizException, pageQuery, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { DocAccessService } from '../../core/doc-access';
import { DomainEvents } from '../../core/events';
import { ReminderController, ReminderService } from './reminders';
import { DocCompareController, DocCompareService } from './doc-compare';
import { Registry } from '../../core/registry';

// ---------------- 消息 ----------------

export type NotifyKind = 'todo' | 'result' | 'cc' | 'mention' | 'system' | 'remind';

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: Registry,
    private readonly events: DomainEvents,
  ) {}

  /** 未读数据(按类型分组);轮询接口与 SSE 推送共用同一结构 */
  async unreadSummary(userId: string) {
    const rows = await this.prisma.notification.groupBy({ by: ['kind'], where: { userId, isRead: false }, _count: true });
    const byKind = Object.fromEntries(rows.map((r) => [r.kind, r._count]));
    // 内部通信未读(免打扰的会话不计)
    const [{ n }] = await this.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "ChatMessage" m
      JOIN "ConversationMember" cm ON cm."conversationId" = m."conversationId" AND cm."userId" = ${userId}
      WHERE m."createdAt" > COALESCE(cm."lastReadAt", cm."joinedAt") AND m."senderId" <> ${userId} AND m."recalledAt" IS NULL AND cm.muted = false`;
    return { total: rows.reduce((s, r) => s + r._count, 0), byKind, im: Number(n) };
  }

  /** 某些用户的未读数发生变化(新消息 / 已读);所有写入点统一经此发事件 */
  changed(userIds: string[]) {
    if (userIds.length) this.events.emit('notify.changed', { userIds });
  }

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
    this.changed(userIds);
    // 外部通道接口:待办 / 催办 / 提醒 / @ 提及 / 结果 发出 notification.outbound 事件;
    // 只有在「系统集成 → Webhook」里明确订阅了该事件时才会投递(由对接 WhatsApp / 企业微信 / 邮件的中转服务接收),默认不外发
    if (['todo', 'remind', 'mention', 'result'].includes(input.kind)) {
      const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true, nameZh: true, phone: true, email: true, locale: true, notifyPrefs: true } });
      this.events.emit('notification.outbound', {
        kind: input.kind, title: input.title.slice(0, 200), content: input.content?.slice(0, 1000) ?? null, link: link ?? null,
        // mailOff:本人在个人设置里关了「待办邮件」,邮件通道跳过(webhook 等其他通道仍照常)
        recipients: users.map((u) => ({ userId: u.id, username: u.username, name: u.nameZh, phone: u.phone, email: u.email, locale: u.locale, mailOff: (u.notifyPrefs as { todoMail?: boolean } | null)?.todoMail === false })),
      });
    }
  }
}

/** 通知 SSE:票据签发 + 连接管理 */
@Injectable()
export class NotifyStreamService implements OnModuleDestroy {
  // ponytail: 票据与事件总线都在进程内存里,仅适用单实例部署;
  //   多实例需把 notify.changed 换成 Redis pub/sub 或 PG LISTEN/NOTIFY,票据改存 Redis(带 TTL)
  private readonly tickets = new Map<string, { userId: string; tv: number; expires: number }>();
  private readonly conns = new Map<string, Set<() => Promise<void>>>();
  private readonly timer: NodeJS.Timeout;
  /**
   * 在线 = 此人至少有一个页面连着这条推送通道(登录后每个页面顶栏都会连)。关页面、退出、断网即断开。
   * presenceTick:有人上线 / 下线 / 改工作状态就 +1,随推送带给所有在线的人,前端据此刷新通讯录。
   * ponytail: 连接表在进程内存里,只适用单实例;多实例要换 Redis 存在线表。
   */
  private presenceTick = 0;
  private readonly offlineTimers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly prisma: PrismaService, private readonly notify: NotifyService, events: DomainEvents) {
    events.on('notify.changed', (p) => this.push((p.userIds as string[]) ?? []));
    // 清理过期未使用的票据
    this.timer = setInterval(() => {
      const now = Date.now();
      for (const [k, v] of this.tickets) if (v.expires < now) this.tickets.delete(k);
    }, 30_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    for (const t of this.offlineTimers.values()) clearTimeout(t);
  }

  /** 此人此刻是否真实在线(刚断开的 8 秒宽限期内仍算在线:刷新页面不会闪成离线) */
  isOnline(userId: string) {
    return !!this.conns.get(userId)?.size || this.offlineTimers.has(userId);
  }

  /** 在线状态或工作状态变了:通知所有在线的人刷新通讯录 */
  presenceChanged() {
    this.presenceTick += 1;
    for (const set of this.conns.values()) set.forEach((send) => void send());
  }

  async issueTicket(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { tokenVersion: true } });
    if (!user) throw new BizException('auth.expired', 401);
    const ticket = randomBytes(24).toString('base64url');
    this.tickets.set(ticket, { userId, tv: user.tokenVersion, expires: Date.now() + 60_000 });
    return ticket;
  }

  /** 一次性:取出即删 */
  consumeTicket(ticket?: string) {
    if (!ticket) return null;
    const t = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    return t && t.expires >= Date.now() ? t : null;
  }

  attach(t: { userId: string; tv: number }, req: Request, res: Response) {
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // 关闭 nginx 缓冲
    });
    res.flushHeaders();

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      this.conns.get(t.userId)?.delete(send);
      if (!this.conns.get(t.userId)?.size) {
        this.conns.delete(t.userId);
        // 刷新页面会先断开再重连:等 8 秒仍没连回来才算下线,避免通讯录里一闪一闪
        clearTimeout(this.offlineTimers.get(t.userId));
        this.offlineTimers.set(t.userId, setTimeout(() => {
          this.offlineTimers.delete(t.userId);
          if (!this.conns.get(t.userId)?.size) this.presenceChanged();
        }, 8_000));
      }
      res.end();
    };
    /** 推送前校验账号仍有效且令牌版本未变(登出/改密/停用后断开) */
    const send = async () => {
      if (closed) return;
      try {
        const user = await this.prisma.user.findUnique({ where: { id: t.userId }, select: { isActive: true, tokenVersion: true } });
        if (!user || !user.isActive || user.tokenVersion !== t.tv) return close();
        const data = await this.notify.unreadSummary(t.userId);
        if (!closed) res.write(`data: ${JSON.stringify({ ...data, presence: this.presenceTick })}\n\n`);
      } catch {
        close();
      }
    };
    const heartbeat = setInterval(() => !closed && res.write(': ping\n\n'), 25_000);

    let set = this.conns.get(t.userId);
    const cameOnline = !set?.size && !this.offlineTimers.has(t.userId);
    clearTimeout(this.offlineTimers.get(t.userId));
    this.offlineTimers.delete(t.userId);
    if (!set) this.conns.set(t.userId, (set = new Set()));
    set.add(send);
    req.on('close', close);
    // 刚上线:通知大家(含本人这条连接);只是又开了一个页面则只推给这条
    if (cameOnline) this.presenceChanged();
    else void send();
  }

  private push(userIds: string[]) {
    for (const id of new Set(userIds)) this.conns.get(id)?.forEach((send) => void send());
  }
}

const notifyQuery = pageQuery.extend({
  kind: z.string().max(20).optional(),
  unread: z.enum(['1', '0']).optional(),
});

@Controller('notifications')
class NotificationController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notify: NotifyService,
    private readonly stream: NotifyStreamService,
  ) {}

  /** 申请 SSE 一次性票据(EventSource 不能带 Authorization 头) */
  @Post('stream-ticket')
  async streamTicket(@CurrentUser() u: AuthUser) {
    return { ticket: await this.stream.issueTicket(u.id) };
  }

  /**
   * 未读数 SSE 推送:?ticket= 换取用户,无效 → 401。
   * 直接操作 Response(不用 @Sse),这样既不会被统一返回结构包装,也能发 `: ping` 注释心跳。
   */
  @Public()
  @Get('stream')
  async open(@Query('ticket') ticket: string | undefined, @Req() req: Request, @Res() res: Response) {
    const t = this.stream.consumeTicket(ticket);
    if (!t) throw new BizException('auth.expired', 401);
    this.stream.attach(t, req, res);
  }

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
    return this.notify.unreadSummary(u.id);
  }

  @Put(':id/read')
  async read(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.prisma.notification.updateMany({ where: { id, userId: u.id }, data: { isRead: true } });
    this.notify.changed([u.id]);
    return true;
  }

  @Put('read-all')
  async readAll(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ kind: z.string().max(20).optional() }))) dto: { kind?: string }) {
    await this.prisma.notification.updateMany({ where: { userId: u.id, isRead: false, ...(dto.kind ? { kind: dto.kind } : {}) }, data: { isRead: true } });
    this.notify.changed([u.id]);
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

/** 浏览器可直接显示的类型(其余一律下载,防止在本站域名下执行 HTML / SVG 等) */
const INLINE_MIME = /^(application\/pdf|image\/(png|jpe?g|gif|webp|bmp)|text\/plain|audio\/[\w.+-]+|video\/[\w.+-]+)$/i;
/** 文件链接有效期(打开 / 拖到桌面保存用) */
const FILE_LINK_TTL = '10m';

@Controller('attachments')
class AttachmentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocAccessService,
    private readonly audit: AuditService,
    private readonly jwt: JwtService,
  ) {}

  /**
   * 文件链接:校验查看权限后签发 10 分钟有效的链接,浏览器可直接打开(预览 / 交给电脑上的软件)或拖到桌面保存。
   * 链接自带签名,不需要登录头;只给本人用,不要转发
   */
  @Post(':id/link')
  async link(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const a = await this.prisma.attachment.findUnique({ where: { id } });
    if (!a) throw new BizException('common.notFound', 404);
    await this.access.assertCanView(u, a.docType, a.docId);
    const token = this.jwt.sign({ typ: 'file', att: a.id, sub: u.id }, { expiresIn: FILE_LINK_TTL });
    const path = `/api/attachments/f/${token}/${encodeURIComponent(a.fileName)}`;
    return { url: path, download: `${path}?dl=1`, mime: a.mime, fileName: a.fileName, inline: INLINE_MIME.test(a.mime ?? '') };
  }

  @Public()
  @Get('f/:token/:name')
  async byLink(@Param('token') token: string, @Query('dl') dl: string | undefined, @Res({ passthrough: true }) res: Response) {
    let p: { typ?: string; att?: string; sub?: string };
    try {
      p = await this.jwt.verifyAsync(token);
    } catch {
      throw new BizException('auth.expired', 401);
    }
    if (p.typ !== 'file' || !p.att) throw new BizException('common.notFound', 404);
    const [a, user] = await Promise.all([
      this.prisma.attachment.findUnique({ where: { id: p.att } }),
      this.prisma.user.findUnique({ where: { id: String(p.sub) }, select: { isActive: true } }),
    ]);
    if (!a || !user?.isActive) throw new BizException('common.notFound', 404);
    const inline = !dl && INLINE_MIME.test(a.mime ?? '');
    res.set({
      'Content-Type': a.mime === 'text/plain' ? 'text/plain; charset=utf-8' : a.mime || 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.fileName)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'sandbox',
      'Cache-Control': 'private, max-age=600',
    });
    return new StreamableFile(createReadStream(join(UPLOAD_DIR, a.storagePath)));
  }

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
    @Body() body: { docType?: string; docId?: string; category?: string; taskId?: string },
  ) {
    const { docType, docId } = body;
    if (!file || !docType || !docId) throw new BizException('validation.failed');
    // 分类(如合同正文、签署版、批复件)由单据定义声明,这里只校验格式;taskId 须是本人在该单据上的待办
    const category = body.category ? String(body.category) : null;
    if (category && !/^[a-z][a-z0-9_]{0,39}$/.test(category)) throw new BizException('validation.failed', 400, undefined, [{ path: 'category', message: 'invalid' }]);
    let taskId: string | null = null;
    if (body.taskId) {
      const t = await this.prisma.wfTask.findFirst({ where: { id: String(body.taskId), assigneeId: u.id, instance: { docType, docId } }, select: { id: true } });
      if (!t) throw new BizException('validation.failed', 400, undefined, [{ path: 'taskId', message: 'invalid' }]);
      taskId = t.id;
    }
    await this.access.assertCanView(u, docType, docId);
    // 个人签名所有人可看,但只能本人上传
    if (docType === 'user_signature' && docId !== u.id) throw new BizException('common.forbidden', 403);
    // 合同范本人人可下载,但只有「合同范本管理」权限的人能上传,且范本须存在
    if (docType === 'contract_template') {
      if (!hasPerm(u, 'legal:template:manage')) throw new BizException('common.forbidden', 403);
      if (!(await this.prisma.contractTemplate.count({ where: { id: docId } }))) throw new BizException('common.notFound', 404);
    }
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
        docType, docId, category, taskId, fileName, mime: file.mimetype, size: file.size, storagePath: rel,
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
    // 单据提交审批后附件随单据锁定(签署版、付款水单等是凭据);只有当前待办里刚上传、还没确认的可以删除重传
    const inst = await this.prisma.wfInstance.findFirst({ where: { docType: a.docType, docId: a.docId }, orderBy: { createdAt: 'desc' }, select: { status: true } });
    if (inst && ['running', 'approved'].includes(inst.status)) {
      const ownPending = a.taskId ? await this.prisma.wfTask.findFirst({ where: { id: a.taskId, assigneeId: u.id, status: 'pending' }, select: { id: true } }) : null;
      if (!ownPending) throw new BizException('collab.attachmentLocked');
    }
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
  controllers: [NotificationController, CommentController, AttachmentController, LinkController, ReminderController, DocCompareController],
  providers: [NotifyService, NotifyStreamService, DocLinkService, ReminderService, DocCompareService, NotifyMailService],
  exports: [NotifyService, NotifyStreamService, DocLinkService, ReminderService, DocCompareService],
})
export class CollabModule {}
