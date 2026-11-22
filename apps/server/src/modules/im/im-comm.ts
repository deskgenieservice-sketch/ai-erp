// ============================================================
// 消息里的音视频通话与发邮件
//   通话:接入自建 Jitsi Meet(开源会议系统)。配置 JITSI_URL 后启用;
//         配了 JITSI_APP_ID + JITSI_APP_SECRET 时,每个参会人进房间都带本系统签发的令牌(Jitsi 开启令牌认证后只有本系统用户能进)。
//         发起通话 = 在会话里发一条「通话」消息并提醒成员;每个人点「加入」时再取自己的进房链接。
//   邮件:经 SMTP 发出(企业邮箱或自有邮件中转均可)。配置 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / MAIL_FROM 后启用;
//         MAIL_TRANSPORT=file 为开发测试模式:邮件只写成 .eml 文件(MAIL_FILE_DIR,默认 logs/mail),不真正发出。
//         发件人显示为本人姓名、地址用 MAIL_FROM,回复地址为本人邮箱;每封都留发信记录。
// 密钥只走环境变量,不进数据库与页面。
// ============================================================
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { DomainEvents } from '../../core/events';
import { NotifyService, uploadDir } from '../collab/collab.module';

/** 通话提醒有效期:发起后这段时间内,成员上线 / 刷新都会弹出来电提示 */
const RING_MS = 90_000;
/** 邮件附件合计上限 */
const MAX_ATTACH_BYTES = 20 * 1024 * 1024;

const jitsiBase = () => (process.env.JITSI_URL ?? '').trim().replace(/\/+$/, '');
const mailMode = (): 'file' | 'smtp' | null =>
  process.env.MAIL_TRANSPORT === 'file' ? 'file' : process.env.SMTP_HOST && process.env.MAIL_FROM ? 'smtp' : null;

const callSchema = z.object({ media: z.enum(['audio', 'video']) });
const email = z.string().trim().toLowerCase().email().max(200);
const mailSchema = z.object({
  conversationId: z.string().max(40).nullish(),
  to: z.array(email).min(1).max(20),
  cc: z.array(email).max(20).default([]),
  subject: z.string().trim().min(1).max(200),
  body: z.string().max(20000).default(''),
  attachmentIds: z.array(z.string().max(40)).max(10).default([]),
});

@Controller('im')
export class ImCommController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly events: DomainEvents,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
  ) {}

  private async member(u: AuthUser, conversationId: string) {
    const m = await this.prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: u.id } }, include: { conversation: true } });
    if (!m) throw new BizException('common.notFound', 404);
    return m;
  }

  /** 前端据此显示 / 隐藏「语音」「视频」「邮件」按钮 */
  @Get('capabilities')
  async capabilities(@CurrentUser() u: AuthUser) {
    const me = await this.prisma.user.findUnique({ where: { id: u.id }, select: { email: true } });
    return { call: !!jitsiBase(), mail: !!mailMode(), mailTest: mailMode() === 'file', myEmail: me?.email ?? null };
  }

  // ---------------- 通话 ----------------

  /** 发起语音 / 视频通话:会话里发一条通话消息并提醒其他成员 */
  @Post('conversations/:id/call')
  async startCall(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(callSchema)) dto: z.infer<typeof callSchema>) {
    if (!jitsiBase()) throw new BizException('im.callNotConfigured');
    const m = await this.member(u, id);
    if (m.conversation.dissolvedAt) throw new BizException('im.dissolved');
    const room = `erp-${randomBytes(9).toString('hex')}`;
    const label = dto.media === 'video' ? '视频通话' : '语音通话';
    const now = new Date();
    const msg = await this.prisma.chatMessage.create({
      data: { conversationId: id, senderId: u.id, kind: 'call', content: label, meta: { media: dto.media, room }, createdAt: now },
    });
    await this.prisma.conversation.update({ where: { id }, data: { lastMessageAt: now } });
    const others = (await this.prisma.conversationMember.findMany({ where: { conversationId: id, userId: { not: u.id } }, select: { userId: true } })).map((x) => x.userId);
    await this.notify.send({ userIds: others, kind: 'remind', title: `【${label}】${u.nameZh} 发起了${label}`, content: m.conversation.name ?? '', docType: 'chat', docId: id });
    this.events.emit('notify.changed', { userIds: [u.id, ...others] });
    await this.audit.log(u.id, 'im.call', `chat:${id}`, { media: dto.media });
    return { messageId: msg.id, url: this.joinUrl(u, room, dto.media) };
  }

  /** 加入通话:返回本人的进房链接(按需带令牌) */
  @Get('calls/:messageId/join')
  async join(@CurrentUser() u: AuthUser, @Param('messageId') messageId: string) {
    if (!jitsiBase()) throw new BizException('im.callNotConfigured');
    const msg = await this.prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!msg || msg.kind !== 'call' || msg.deletedAt || msg.recalledAt) throw new BizException('common.notFound', 404);
    await this.member(u, msg.conversationId);
    const meta = (msg.meta ?? {}) as { media?: string; room?: string };
    if (!meta.room) throw new BizException('common.notFound', 404);
    return { url: this.joinUrl(u, meta.room, meta.media === 'video' ? 'video' : 'audio') };
  }

  /** 正在呼叫我的通话(前端收到推送后查询,弹出来电提示) */
  @Get('calls/incoming')
  async incoming(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.chatMessage.findMany({
      where: {
        kind: 'call', senderId: { not: u.id }, createdAt: { gt: new Date(Date.now() - RING_MS) }, deletedAt: null, recalledAt: null,
        NOT: { hiddenFor: { has: u.id } }, conversation: { members: { some: { userId: u.id } }, dissolvedAt: null },
      },
      include: { conversation: { select: { id: true, kind: true, name: true } } },
      orderBy: { createdAt: 'desc' }, take: 5,
    });
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.senderId) } }, select: { id: true, nameZh: true, nameEn: true } });
    return rows.map((r) => ({
      messageId: r.id, conversationId: r.conversationId, conversationKind: r.conversation.kind, conversationName: r.conversation.name,
      media: ((r.meta ?? {}) as { media?: string }).media === 'video' ? 'video' : 'audio', sender: users.find((x) => x.id === r.senderId) ?? null, createdAt: r.createdAt,
    }));
  }

  /** Jitsi 进房链接:显示名为本人姓名,语音通话默认关摄像头;配置了 APP_SECRET 时带令牌 */
  private joinUrl(u: AuthUser, room: string, media: 'audio' | 'video') {
    const appId = process.env.JITSI_APP_ID;
    const secret = process.env.JITSI_APP_SECRET;
    const token = appId && secret
      ? this.jwt.sign(
        { aud: 'jitsi', iss: appId, sub: process.env.JITSI_DOMAIN ?? '*', room, context: { user: { id: u.id, name: u.nameZh } } },
        { secret, algorithm: 'HS256', expiresIn: '2h' },
      )
      : null;
    const hash = [
      `userInfo.displayName=${encodeURIComponent(JSON.stringify(u.nameZh))}`,
      'config.prejoinConfig.enabled=false',
      `config.startWithVideoMuted=${media === 'audio'}`,
    ].join('&');
    return `${jitsiBase()}/${room}${token ? `?jwt=${token}` : ''}#${hash}`;
  }

  // ---------------- 邮件 ----------------

  @Get('mail')
  async sent(@CurrentUser() u: AuthUser, @Query('page') page?: string) {
    const p = Math.max(Number(page) || 1, 1);
    const [total, items] = await Promise.all([
      this.prisma.mailLog.count({ where: { userId: u.id } }),
      this.prisma.mailLog.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 20, take: 20, omit: { body: true } }),
    ]);
    return { total, items };
  }

  /** 发邮件;附件只能取自本人所在会话里的文件。在会话里发起的,会在会话留一条发信记录 */
  @Post('mail')
  async send(@CurrentUser() u: AuthUser, @Body(new ZodPipe(mailSchema)) dto: z.infer<typeof mailSchema>) {
    const mode = mailMode();
    if (!mode) throw new BizException('im.mailNotConfigured');
    if (dto.conversationId) await this.member(u, dto.conversationId);

    const atts = dto.attachmentIds.length
      ? await this.prisma.attachment.findMany({ where: { id: { in: dto.attachmentIds }, docType: 'chat' } })
      : [];
    if (atts.length !== dto.attachmentIds.length) throw new BizException('validation.failed', 400, undefined, [{ path: 'attachmentIds', message: 'invalid' }]);
    for (const a of atts) await this.member(u, String(a.docId));
    if (atts.reduce((n, a) => n + a.size, 0) > MAX_ATTACH_BYTES) throw new BizException('im.mailTooLarge');

    const me = await this.prisma.user.findUnique({ where: { id: u.id }, select: { email: true, nameZh: true } });
    const fromAddr = mode === 'file' ? (process.env.MAIL_FROM ?? 'erp@localhost') : String(process.env.MAIL_FROM);
    const message = {
      from: { name: me?.nameZh ?? u.nameZh, address: fromAddr.replace(/^.*<([^>]+)>.*$/, '$1') },
      replyTo: me?.email ?? undefined,
      to: dto.to, cc: dto.cc.length ? dto.cc : undefined,
      subject: dto.subject, text: dto.body,
      attachments: atts.map((a) => ({ filename: a.fileName, path: join(uploadDir(), a.storagePath), contentType: a.mime })),
    };

    let status = 'sent';
    let error: string | null = null;
    let messageId: string | null = null;
    try {
      if (mode === 'file') {
        const info = await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' }).sendMail(message);
        const dir = resolve(process.env.MAIL_FILE_DIR ?? join(process.cwd(), '../../logs/mail'));
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, `${new Date().toISOString().replace(/[:.]/g, '')}-${randomBytes(3).toString('hex')}.eml`), info.message as Buffer);
        messageId = info.messageId;
      } else {
        const port = Number(process.env.SMTP_PORT ?? 465);
        const info = await nodemailer.createTransport({
          host: process.env.SMTP_HOST, port, secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
          auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } : undefined,
          connectionTimeout: 20_000,
        }).sendMail(message);
        messageId = info.messageId;
      }
    } catch (e) {
      status = 'failed';
      error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    }

    const log = await this.prisma.mailLog.create({
      data: { userId: u.id, conversationId: dto.conversationId ?? null, to: dto.to, cc: dto.cc, subject: dto.subject, body: dto.body, attachmentIds: dto.attachmentIds, status, error, messageId },
    });
    await this.audit.log(u.id, 'im.mail', `mail:${log.id}`, { to: dto.to.length, cc: dto.cc.length, status });
    if (status === 'failed') throw new BizException('im.mailFailed', 502, { reason: error });

    if (dto.conversationId) {
      const now = new Date();
      await this.prisma.chatMessage.create({
        data: { conversationId: dto.conversationId, senderId: u.id, kind: 'mail', content: `发送了邮件《${dto.subject}》`, meta: { to: dto.to, subject: dto.subject, mailId: log.id }, createdAt: now },
      });
      await this.prisma.conversation.update({ where: { id: dto.conversationId }, data: { lastMessageAt: now } });
      const ids = (await this.prisma.conversationMember.findMany({ where: { conversationId: dto.conversationId }, select: { userId: true } })).map((x) => x.userId);
      this.events.emit('notify.changed', { userIds: ids });
    }
    return { id: log.id, status, test: mode === 'file' };
  }
}
