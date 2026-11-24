// ============================================================
// 内部通信:围绕工作的沟通(不替代微信 / WhatsApp)
//   - 单聊、群聊;部门群、项目群按组织架构与项目成员自动建群、自动增减成员(每小时同步 + 手动同步)
//   - 消息:文字、文件 / 图片(附件 docType = chat)、单据卡片(发送人须能查看该单据,接收人获得查看权,
//     与单据内 @ 提及一致)、@ 提及、撤回(2 分钟内)
//   - 未读数并入消息角标的 SSE 推送(notify.changed)
// ponytail: 消息分页按时间倒序取,群消息不做已读名单;需要音视频 / 手机推送时再接 OpenIM 一类专用系统
// ============================================================
import { Body, Controller, Delete, Get, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { DocAccessService } from '../../core/doc-access';
import { DomainEvents } from '../../core/events';
import { Registry } from '../../core/registry';
import { NotifyService } from '../collab/collab.module';
import { ImCommController } from './im-comm';
import { LlmService, setAiTag } from '../ai/llm.service';
import { uploadDir } from '../collab/collab.module';
import { randomUUID } from 'node:crypto';
import { copyFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';

const RECALL_MS = 2 * 60_000;

/** 消息附加信息里可公开给前端的部分(通话:媒体类型;邮件:收件人与主题) */
function publicMeta(kind: string, meta: unknown) {
  const m = (meta ?? {}) as Record<string, unknown>;
  if (kind === 'call') return { media: m.media === 'video' ? 'video' : 'audio' };
  if (kind === 'mail') return { to: Array.isArray(m.to) ? m.to : [], subject: String(m.subject ?? '') };
  return null;
}

const sendSchema = z.object({
  kind: z.enum(['text', 'file', 'doc']).default('text'),
  content: z.string().trim().max(4000).default(''),
  attachmentId: z.string().max(40).optional(),
  docType: z.string().max(64).optional(),
  docId: z.string().max(40).optional(),
  mentions: z.array(z.string().max(40)).max(50).default([]),
  /** 引用(回复)本会话里的某条消息 */
  quoteId: z.string().max(40).optional(),
});
const groupSchema = z.object({ name: z.string().trim().min(1).max(60), memberIds: z.array(z.string().max(40)).min(1).max(500) });

/** 部门群 / 项目群同步 */
@Injectable()
export class ImSyncService {
  private readonly logger = new Logger('ImSync');
  constructor(private readonly prisma: PrismaService) {}

  async unreadCount(userId: string) {
    const [{ n }] = await this.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "ChatMessage" m
      JOIN "ConversationMember" cm ON cm."conversationId" = m."conversationId" AND cm."userId" = ${userId}
      WHERE m."createdAt" > COALESCE(cm."lastReadAt", cm."joinedAt") AND m."senderId" <> ${userId} AND m."recalledAt" IS NULL AND m."deletedAt" IS NULL
        AND NOT (${userId} = ANY(m."hiddenFor")) AND cm.muted = false`;
    return Number(n);
  }

  /** 让会话成员恰好等于 want(保留成员原有的已读位置) */
  private async setMembers(conversationId: string, want: Set<string>) {
    const cur = (await this.prisma.conversationMember.findMany({ where: { conversationId }, select: { userId: true } })).map((x) => x.userId);
    const add = [...want].filter((x) => !cur.includes(x));
    const remove = cur.filter((x) => !want.has(x));
    if (add.length) await this.prisma.conversationMember.createMany({ data: add.map((userId) => ({ conversationId, userId })), skipDuplicates: true });
    if (remove.length) await this.prisma.conversationMember.deleteMany({ where: { conversationId, userId: { in: remove } } });
    return add.length + remove.length;
  }

  async syncAll() {
    let changed = 0;
    const depts = await this.prisma.org.findMany({ where: { type: 'dept' }, select: { id: true, nameZh: true } });
    for (const d of depts) {
      const users = await this.prisma.user.findMany({ where: { isActive: true, OR: [{ deptId: d.id }, { partTimeDepts: { some: { deptId: d.id } } }] }, select: { id: true } });
      if (!users.length) continue;
      const c = await this.prisma.conversation.upsert({ where: { deptId: d.id }, update: { name: `${d.nameZh}(部门群)` }, create: { kind: 'dept', deptId: d.id, name: `${d.nameZh}(部门群)` } });
      changed += await this.setMembers(c.id, new Set(users.map((u) => u.id)));
    }
    const projects = await this.prisma.project.findMany({ where: { status: 'active' }, select: { id: true, code: true, nameZh: true, managerId: true } });
    for (const p of projects) {
      const pm = await this.prisma.projectMember.findMany({ where: { projectId: p.id, user: { isActive: true } }, select: { userId: true } });
      const ids = new Set([...pm.map((x) => x.userId), ...(p.managerId ? [p.managerId] : [])]);
      if (ids.size < 2) continue;
      const c = await this.prisma.conversation.upsert({ where: { projectId: p.id }, update: { name: `${p.code} ${p.nameZh}(项目群)` }, create: { kind: 'project', projectId: p.id, name: `${p.code} ${p.nameZh}(项目群)` } });
      changed += await this.setMembers(c.id, ids);
    }
    if (changed) this.logger.log(`synced dept / project groups, ${changed} membership changes`);
    return { changed };
  }
}

@Controller('im')
class ImController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocAccessService,
    private readonly events: DomainEvents,
    private readonly registry: Registry,
    private readonly audit: AuditService,
    private readonly sync: ImSyncService,
    private readonly notify: NotifyService,
    private readonly llm: LlmService,
  ) {}

  private async member(u: AuthUser, conversationId: string) {
    const m = await this.prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: u.id } }, include: { conversation: true } });
    if (!m) throw new BizException('common.notFound', 404);
    return m;
  }

  private changed(userIds: string[]) {
    if (userIds.length) this.events.emit('notify.changed', { userIds });
  }

  /** 我的会话:最近消息、未读数、单聊对方 */
  @Get('conversations')
  async conversations(@CurrentUser() u: AuthUser) {
    const mine = await this.prisma.conversationMember.findMany({
      where: { userId: u.id },
      include: { conversation: { include: { members: { select: { userId: true } }, messages: { orderBy: { createdAt: 'desc' }, take: 10 } } } },
    });
    // 本人删除过的会话:没有新消息前不出现在列表
    const shown = mine.filter((m) => !m.clearedAt || (m.conversation.lastMessageAt && m.conversation.lastMessageAt > m.clearedAt));
    const peerIds = mine.filter((m) => m.conversation.kind === 'direct').flatMap((m) => m.conversation.members.map((x) => x.userId)).filter((id) => id !== u.id);
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set([...peerIds, ...mine.flatMap((m) => m.conversation.messages.map((x) => x.senderId))])] } }, select: { id: true, nameZh: true, nameEn: true } });
    const unread = await this.prisma.$queryRaw<{ conversationId: string; n: bigint }[]>`
      SELECT m."conversationId", count(*) AS n FROM "ChatMessage" m
      JOIN "ConversationMember" cm ON cm."conversationId" = m."conversationId" AND cm."userId" = ${u.id}
      WHERE m."createdAt" > COALESCE(cm."lastReadAt", cm."joinedAt") AND m."senderId" <> ${u.id} AND m."recalledAt" IS NULL AND m."deletedAt" IS NULL
        AND NOT (${u.id} = ANY(m."hiddenFor"))
      GROUP BY m."conversationId"`;
    return shown.map((m) => {
      const c = m.conversation;
      const peer = c.kind === 'direct' ? users.find((x) => x.id === c.members.find((y) => y.userId !== u.id)?.userId) : null;
      // 最近一条本人可见的消息(跳过本人删除前的、本人隐藏的)
      const last = c.messages.find((x) => (!m.clearedAt || x.createdAt > m.clearedAt) && !x.hiddenFor.includes(u.id));
      return {
        id: c.id, kind: c.kind, name: peer?.nameZh ?? c.name, nameEn: peer?.nameEn ?? c.name, peerId: peer?.id ?? null, memberCount: c.members.length,
        role: m.role, muted: m.muted, lastMessageAt: c.lastMessageAt, dissolved: !!c.dissolvedAt,
        last: last ? { kind: last.kind, content: last.recalledAt || last.deletedAt ? '' : last.content.slice(0, 80), recalled: !!last.recalledAt, deleted: !!last.deletedAt, sender: users.find((x) => x.id === last.senderId)?.nameZh ?? '' } : null,
        unread: Number(unread.find((x) => x.conversationId === c.id)?.n ?? 0),
      };
    }).sort((a, b) => (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0));
  }

  /** 发起单聊(已有则返回原会话) */
  @Post('direct')
  async direct(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ userId: z.string().min(1).max(40) }))) dto: { userId: string }) {
    if (dto.userId === u.id) throw new BizException('validation.failed');
    const peer = await this.prisma.user.findFirst({ where: { id: dto.userId, isActive: true }, select: { id: true } });
    if (!peer) throw new BizException('common.notFound', 404);
    const key = [u.id, dto.userId].sort().join(':');
    const c = await this.prisma.conversation.upsert({
      where: { directKey: key }, update: {},
      create: { kind: 'direct', directKey: key, createdById: u.id, members: { create: [{ userId: u.id }, { userId: dto.userId }] } },
    });
    // 本人删过这个会话又主动发起:回到列表(之前的记录仍不显示)
    await this.prisma.conversationMember.updateMany({ where: { conversationId: c.id, userId: u.id, clearedAt: { not: null } }, data: { clearedAt: new Date() } });
    await this.prisma.conversation.update({ where: { id: c.id }, data: { lastMessageAt: new Date() } });
    return { id: c.id };
  }

  @Post('groups')
  async group(@CurrentUser() u: AuthUser, @Body(new ZodPipe(groupSchema)) dto: z.infer<typeof groupSchema>) {
    const ids = [...new Set(dto.memberIds.filter((x) => x !== u.id))];
    const n = await this.prisma.user.count({ where: { id: { in: ids }, isActive: true } });
    if (n !== ids.length) throw new BizException('validation.failed', 400, undefined, [{ path: 'memberIds', message: 'user not found' }]);
    const c = await this.prisma.conversation.create({
      data: { kind: 'group', name: dto.name, createdById: u.id, lastMessageAt: new Date(), members: { create: [{ userId: u.id, role: 'owner' }, ...ids.map((userId) => ({ userId }))] } },
    });
    await this.prisma.chatMessage.create({ data: { conversationId: c.id, senderId: u.id, kind: 'system', content: `${u.nameZh} 创建了群聊「${dto.name}」` } });
    this.changed(ids);
    return { id: c.id };
  }

  /** 群成员调整(群主);部门群 / 项目群由系统同步,不能手工改 */
  @Put('groups/:id/members')
  async members(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(z.object({ add: z.array(z.string().max(40)).max(200).default([]), remove: z.array(z.string().max(40)).max(200).default([]) }))) dto: { add: string[]; remove: string[] }) {
    const m = await this.member(u, id);
    if (m.conversation.kind !== 'group' || m.role !== 'owner') throw new BizException('common.forbidden', 403);
    const add = dto.add.filter((x) => x !== u.id);
    if (add.length) await this.prisma.conversationMember.createMany({ data: add.map((userId) => ({ conversationId: id, userId })), skipDuplicates: true });
    const remove = dto.remove.filter((x) => x !== u.id);
    if (remove.length) await this.prisma.conversationMember.deleteMany({ where: { conversationId: id, userId: { in: remove } } });
    return true;
  }

  @Get('conversations/:id/members')
  async memberList(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.member(u, id);
    const rows = await this.prisma.conversationMember.findMany({ where: { conversationId: id } });
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, nameZh: true, nameEn: true, position: true } });
    return rows.map((r) => ({ ...users.find((x) => x.id === r.userId), role: r.role }));
  }

  /** 消息:按时间倒序分页(before = 某条消息时间之前) */
  @Get('conversations/:id/messages')
  async messages(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('before') before?: string, @Query('limit') limit?: string) {
    const me = await this.member(u, id);
    const take = Math.min(Math.max(Number(limit) || 50, 1), 100);
    const range = { ...(before ? { lt: new Date(before) } : {}), ...(me.clearedAt ? { gt: me.clearedAt } : {}) };
    const rows = await this.prisma.chatMessage.findMany({
      where: { conversationId: id, NOT: { hiddenFor: { has: u.id } }, ...(Object.keys(range).length ? { createdAt: range } : {}) }, orderBy: { createdAt: 'desc' }, take,
    });
    const quoteIds = [...new Set(rows.map((r) => r.quoteId).filter(Boolean) as string[])];
    const quoted = quoteIds.length ? await this.prisma.chatMessage.findMany({ where: { id: { in: quoteIds } } }) : [];
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set([...rows, ...quoted].map((r) => r.senderId))] } }, select: { id: true, nameZh: true, nameEn: true } });
    const atts = await this.prisma.attachment.findMany({ where: { id: { in: [...rows, ...quoted].map((r) => r.attachmentId).filter(Boolean) as string[] } }, select: { id: true, fileName: true, mime: true, size: true } });
    // 引用摘要:原消息撤回 / 删除后只显示提示
    const quoteView = (qid: string | null) => {
      const q = qid ? quoted.find((x) => x.id === qid) : null;
      if (!q) return null;
      const gone = !!q.recalledAt || !!q.deletedAt;
      const att = atts.find((a) => a.id === q.attachmentId);
      return {
        id: q.id, kind: q.kind, gone, sender: users.find((x) => x.id === q.senderId) ?? null,
        content: gone ? '' : (q.kind === 'file' ? (att?.fileName ?? q.content) : q.content).slice(0, 120),
        attachment: gone || !att ? null : att,
      };
    };
    return rows.reverse().map((r) => {
      const gone = !!r.recalledAt || !!r.deletedAt;
      return {
      id: r.id, kind: r.kind, senderId: r.senderId, sender: users.find((x) => x.id === r.senderId) ?? null, createdAt: r.createdAt, mentions: r.mentions,
      recalled: !!r.recalledAt, deleted: !!r.deletedAt, content: gone ? '' : r.content,
      quote: quoteView(r.quoteId), forwarded: r.forwarded, translations: gone ? null : (r.translations ?? null),
      meta: gone ? null : publicMeta(r.kind, r.meta),
      attachment: gone ? null : atts.find((a) => a.id === r.attachmentId) ?? null,
      doc: gone || !r.docType ? null : { docType: r.docType, docId: r.docId, route: this.registry.docType(r.docType)?.route(String(r.docId)) ?? null, nameZh: this.registry.docType(r.docType)?.nameZh ?? r.docType },
    };
    });
  }

  @Post('conversations/:id/messages')
  async send(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(sendSchema)) dto: z.infer<typeof sendSchema>) {
    const m = await this.member(u, id);
    if (m.conversation.dissolvedAt) throw new BizException('im.dissolved');
    const memberIds = (await this.prisma.conversationMember.findMany({ where: { conversationId: id }, select: { userId: true } })).map((x) => x.userId);
    let content = dto.content;
    if (dto.kind === 'text' && !content) throw new BizException('validation.failed', 400, undefined, [{ path: 'content', message: 'empty' }]);
    if (dto.kind === 'file') {
      const a = dto.attachmentId ? await this.prisma.attachment.findUnique({ where: { id: dto.attachmentId } }) : null;
      if (!a || a.docType !== 'chat' || a.docId !== id) throw new BizException('validation.failed', 400, undefined, [{ path: 'attachmentId', message: 'invalid' }]);
      content = content || a.fileName;
    }
    if (dto.kind === 'doc') {
      if (!dto.docType || !dto.docId) throw new BizException('validation.failed');
      // 分享单据:发送人须能查看;接收人获得查看权(与单据内 @ 提及一致)
      await this.access.assertCanView(u, dto.docType, dto.docId);
      const idx = await this.prisma.searchIndex.findFirst({ where: { docType: dto.docType, docId: dto.docId }, select: { docNo: true, title: true } }).catch(() => null);
      content = content || `${this.registry.docType(dto.docType)?.nameZh ?? ''} ${idx?.docNo ?? ''} ${idx?.title ?? ''}`.trim();
      await this.access.grant(dto.docType, dto.docId, memberIds.filter((x) => x !== u.id), 'mention');
      await this.audit.log(u.id, 'im.share_doc', `${dto.docType}:${dto.docId}`, { conversationId: id });
    }
    const mentions = dto.mentions.filter((x) => memberIds.includes(x));
    if (dto.quoteId && !(await this.prisma.chatMessage.count({ where: { id: dto.quoteId, conversationId: id } }))) {
      throw new BizException('validation.failed', 400, undefined, [{ path: 'quoteId', message: 'invalid' }]);
    }
    const msg = await this.prisma.chatMessage.create({
      data: { conversationId: id, senderId: u.id, kind: dto.kind, quoteId: dto.quoteId ?? null, content: content.slice(0, 4000), attachmentId: dto.kind === 'file' ? dto.attachmentId : null, docType: dto.kind === 'doc' ? dto.docType : null, docId: dto.kind === 'doc' ? dto.docId : null, mentions },
    });
    await this.prisma.conversation.update({ where: { id }, data: { lastMessageAt: msg.createdAt } });
    await this.prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: id, userId: u.id } }, data: { lastReadAt: msg.createdAt } });
    // @ 提及额外发一条站内消息(群里消息多,@ 的人不容易漏)
    if (mentions.length) {
      await this.notify.send({ userIds: mentions.filter((x) => x !== u.id), kind: 'mention', title: `【群聊】${u.nameZh} 在「${m.conversation.name ?? '会话'}」中提到了您`, content, docType: 'chat', docId: id });
    }
    this.changed(memberIds.filter((x) => x !== u.id));
    return { id: msg.id, createdAt: msg.createdAt };
  }

  @Post('conversations/:id/read')
  async read(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.member(u, id);
    await this.prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: id, userId: u.id } }, data: { lastReadAt: new Date() } });
    this.changed([u.id]);
    return true;
  }

  @Post('messages/:id/recall')
  async recall(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const msg = await this.prisma.chatMessage.findUnique({ where: { id } });
    if (!msg || msg.senderId !== u.id) throw new BizException('common.notFound', 404);
    if (Date.now() - msg.createdAt.getTime() > RECALL_MS) throw new BizException('im.recallExpired');
    await this.prisma.chatMessage.update({ where: { id }, data: { recalledAt: new Date() } });
    const memberIds = (await this.prisma.conversationMember.findMany({ where: { conversationId: msg.conversationId }, select: { userId: true } })).map((x) => x.userId);
    this.changed(memberIds);
    return true;
  }

  // ---------------- 删除 ----------------

  /** 删除会话(只对本人):此前的消息本人不再看到,会话从列表移除;有新消息时重新出现 */
  @Delete('conversations/:id')
  async removeConversation(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.member(u, id);
    const now = new Date();
    await this.prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: id, userId: u.id } }, data: { clearedAt: now, lastReadAt: now } });
    this.changed([u.id]);
    return true;
  }

  /** 删除单条消息(只对本人隐藏) */
  @Post('messages/:id/hide')
  async hideMessage(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const msg = await this.prisma.chatMessage.findUnique({ where: { id }, select: { conversationId: true, hiddenFor: true } });
    if (!msg) throw new BizException('common.notFound', 404);
    await this.member(u, msg.conversationId);
    if (!msg.hiddenFor.includes(u.id)) await this.prisma.chatMessage.update({ where: { id }, data: { hiddenFor: { push: u.id } } });
    this.changed([u.id]);
    return true;
  }

  /** 群主删除群内消息(对所有人删除,原位置显示「已被群主删除」);只限自建群 */
  @Delete('messages/:id')
  async deleteMessage(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const msg = await this.prisma.chatMessage.findUnique({ where: { id } });
    if (!msg) throw new BizException('common.notFound', 404);
    const m = await this.member(u, msg.conversationId);
    if (m.conversation.kind !== 'group' || m.role !== 'owner') throw new BizException('common.forbidden', 403);
    if (msg.kind === 'system') throw new BizException('validation.failed');
    if (!msg.deletedAt) await this.prisma.chatMessage.update({ where: { id }, data: { deletedAt: new Date(), deletedById: u.id } });
    await this.audit.log(u.id, 'im.delete_message', `chat:${msg.conversationId}`, { messageId: id, senderId: msg.senderId });
    this.changed(await this.memberIds(msg.conversationId));
    return true;
  }

  /** 群主解散群聊(只限自建群):保留聊天记录,不能再发消息 */
  @Post('conversations/:id/dissolve')
  async dissolve(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const m = await this.member(u, id);
    if (m.conversation.kind !== 'group' || m.role !== 'owner') throw new BizException('common.forbidden', 403);
    if (m.conversation.dissolvedAt) return true;
    const now = new Date();
    await this.prisma.conversation.update({ where: { id }, data: { dissolvedAt: now, lastMessageAt: now } });
    await this.prisma.chatMessage.create({ data: { conversationId: id, senderId: u.id, kind: 'system', content: `${u.nameZh} 解散了群聊`, createdAt: now } });
    await this.audit.log(u.id, 'im.dissolve', `chat:${id}`);
    this.changed(await this.memberIds(id));
    return true;
  }

  /** 退出群聊(只限自建群;群主不能退出,请解散) */
  @Post('conversations/:id/leave')
  async leave(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const m = await this.member(u, id);
    if (m.conversation.kind !== 'group') throw new BizException('im.autoGroup');
    if (m.role === 'owner') throw new BizException('im.ownerCannotLeave');
    await this.prisma.conversationMember.delete({ where: { conversationId_userId: { conversationId: id, userId: u.id } } });
    if (!m.conversation.dissolvedAt) {
      const now = new Date();
      await this.prisma.chatMessage.create({ data: { conversationId: id, senderId: u.id, kind: 'system', content: `${u.nameZh} 退出了群聊`, createdAt: now } });
      await this.prisma.conversation.update({ where: { id }, data: { lastMessageAt: now } });
    }
    this.changed([u.id, ...(await this.memberIds(id))]);
    return true;
  }

  // ---------------- 多选:批量删除、转发;翻译 ----------------

  /** 批量删除(只对本人隐藏) */
  @Post('messages/hide-batch')
  async hideBatch(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ ids: z.array(z.string().max(40)).min(1).max(200) }))) dto: { ids: string[] }) {
    const mine = (await this.prisma.conversationMember.findMany({ where: { userId: u.id }, select: { conversationId: true } })).map((x) => x.conversationId);
    const n = await this.prisma.$executeRaw`
      UPDATE "ChatMessage" SET "hiddenFor" = array_append("hiddenFor", ${u.id})
      WHERE id = ANY(${dto.ids}) AND "conversationId" = ANY(${mine}) AND NOT (${u.id} = ANY("hiddenFor"))`;
    this.changed([u.id]);
    return { hidden: n };
  }

  /**
   * 转发:把选中的消息逐条复制到目标会话(文字、文件、单据卡片;通话 / 邮件 / 系统消息跳过)。
   * 文件另存一份(各会话附件互不影响);单据卡片须本人能查看,目标会话成员获得查看权
   */
  @Post('messages/forward')
  async forward(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({
    messageIds: z.array(z.string().max(40)).min(1).max(50), conversationIds: z.array(z.string().max(40)).min(1).max(10),
  }))) dto: { messageIds: string[]; conversationIds: string[] }) {
    const src = await this.prisma.chatMessage.findMany({ where: { id: { in: dto.messageIds }, recalledAt: null, deletedAt: null, kind: { in: ['text', 'file', 'doc'] } }, orderBy: { createdAt: 'asc' } });
    for (const cid of new Set(src.map((m) => m.conversationId))) await this.member(u, cid);
    let sent = 0;
    for (const target of dto.conversationIds) {
      const m = await this.member(u, target);
      if (m.conversation.dissolvedAt) throw new BizException('im.dissolved');
      const memberIds = await this.memberIds(target);
      for (const msg of src) {
        let attachmentId: string | null = null;
        if (msg.kind === 'file') {
          attachmentId = await this.copyAttachment(u, msg.attachmentId, target);
          if (!attachmentId) continue;
        }
        if (msg.kind === 'doc' && msg.docType && msg.docId) {
          await this.access.assertCanView(u, msg.docType, msg.docId);
          await this.access.grant(msg.docType, msg.docId, memberIds.filter((x) => x !== u.id), 'mention');
        }
        const now = new Date();
        await this.prisma.chatMessage.create({
          data: { conversationId: target, senderId: u.id, kind: msg.kind, content: msg.content, attachmentId, docType: msg.docType, docId: msg.docId, forwarded: true, createdAt: now },
        });
        await this.prisma.conversation.update({ where: { id: target }, data: { lastMessageAt: now } });
        sent++;
      }
      await this.prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: target, userId: u.id } }, data: { lastReadAt: new Date() } });
      this.changed(memberIds.filter((x) => x !== u.id));
    }
    await this.audit.log(u.id, 'im.forward', 'chat', { messages: src.length, targets: dto.conversationIds.length });
    return { sent };
  }

  /** 复制聊天附件到另一个会话(另存一份文件,删除互不影响) */
  private async copyAttachment(u: AuthUser, attachmentId: string | null, targetConversationId: string) {
    const a = attachmentId ? await this.prisma.attachment.findUnique({ where: { id: attachmentId } }) : null;
    if (!a) return null;
    const rel = join(dirname(a.storagePath), `${randomUUID()}${extname(a.storagePath)}`);
    await copyFile(join(uploadDir(), a.storagePath), join(uploadDir(), rel));
    const row = await this.prisma.attachment.create({
      data: { docType: 'chat', docId: targetConversationId, fileName: a.fileName, mime: a.mime, size: a.size, storagePath: rel, sha256: a.sha256, uploadedById: u.id },
    });
    return row.id;
  }

  /** 翻译(AI):不指定目标语言时,中文译成英文、其他译成中文;译文缓存在消息上 */
  @Post('messages/:id/translate')
  async translate(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(z.object({ target: z.enum(['zh', 'en']).optional() }))) dto: { target?: 'zh' | 'en' }) {
    const msg = await this.prisma.chatMessage.findUnique({ where: { id } });
    if (!msg || msg.recalledAt || msg.deletedAt || msg.kind !== 'text') throw new BizException('common.notFound', 404);
    await this.member(u, msg.conversationId);
    const cjk = (msg.content.match(/[\u4e00-\u9fff]/g) ?? []).length;
    const target = dto.target ?? (cjk / Math.max(msg.content.replace(/\s/g, '').length, 1) > 0.3 ? 'en' : 'zh');
    const cache = (msg.translations ?? {}) as Record<string, string>;
    if (cache[target]) return { target, text: cache[target] };
    if (!(await this.llm.status()).configured) throw new BizException('im.aiNotConfigured');
    setAiTag({ kind: 'im' });
    const text = (await this.llm.chat([
      { role: 'system', content: `You are a professional translator for a company's internal chat. Translate the user's message into ${target === 'zh' ? 'Simplified Chinese' : 'English'}. Keep names, numbers, document numbers and emoji unchanged. Output only the translation.` },
      { role: 'user', content: msg.content.slice(0, 4000) },
    ], { temperature: 0 })).trim();
    await this.prisma.chatMessage.update({ where: { id }, data: { translations: { ...cache, [target]: text } } });
    await this.audit.log(u.id, 'ai.translate', `chat:${msg.conversationId}`, { messageId: id, target });
    return { target, text };
  }

  private async memberIds(conversationId: string) {
    return (await this.prisma.conversationMember.findMany({ where: { conversationId }, select: { userId: true } })).map((x) => x.userId);
  }

  /** 搜索我参与的会话里的消息 */
  @Get('search')
  async search(@CurrentUser() u: AuthUser, @Query('q') q?: string) {
    const kw = (q ?? '').trim().slice(0, 60);
    if (!kw) return [];
    const mine = await this.prisma.conversationMember.findMany({ where: { userId: u.id }, select: { conversationId: true, clearedAt: true } });
    // 本人删过的会话只搜删除之后的消息;跳过撤回、群主删除、本人隐藏的
    const rows = await this.prisma.chatMessage.findMany({
      where: {
        OR: mine.map((m) => ({ conversationId: m.conversationId, ...(m.clearedAt ? { createdAt: { gt: m.clearedAt } } : {}) })),
        recalledAt: null, deletedAt: null, NOT: { hiddenFor: { has: u.id } }, content: { contains: kw, mode: 'insensitive' },
      },
      orderBy: { createdAt: 'desc' }, take: 50,
    });
    return rows.map((r) => ({ id: r.id, conversationId: r.conversationId, content: r.content.slice(0, 200), createdAt: r.createdAt }));
  }

  /** 立即同步部门群 / 项目群(管理员) */
  @Post('sync')
  @RequirePerm('system:org:manage')
  syncNow() {
    return this.sync.syncAll();
  }

  @Get('unread')
  async unread(@CurrentUser() u: AuthUser) {
    return { unread: await this.sync.unreadCount(u.id) };
  }
}

@Module({ controllers: [ImController, ImCommController], providers: [ImSyncService], exports: [ImSyncService] })
export class ImModule implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(private readonly registry: Registry, private readonly sync: ImSyncService, private readonly prisma: PrismaService) {}

  onModuleInit() {
    // 聊天里的文件 / 图片挂在会话上:会话成员可见
    this.registry.registerDocType({
      code: 'chat', nameZh: '聊天文件', nameEn: 'Chat File', prefix: 'IM',
      route: (id) => `/im?c=${id}`,
      canViewByScope: async (user, id) => Boolean(await this.prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: id, userId: user.id } } })),
    });
    this.registry.registerModule({
      code: 'im', nameZh: '内部通信', nameEn: 'Messenger',
      apps: [{ code: 'im', category: 'office', nameZh: '消息', nameEn: 'Messenger', icon: 'MessageOutlined', color: '#1677ff', route: '/im', status: 'ready', sort: 0 }],
    });
    const run = () => this.sync.syncAll().catch((e) => new Logger('ImSync').warn(`sync failed: ${e}`));
    setTimeout(run, 30_000).unref();
    this.timer = setInterval(run, 3600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}

