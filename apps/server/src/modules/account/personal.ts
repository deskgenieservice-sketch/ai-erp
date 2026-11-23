// 个人设置:基本信息 / 紧急联系人 / 工作状态 / 通知偏好 / 个人收款银行卡 / 退出所有设备
//
// 谁能改什么(按实际场景定):
//   本人可改   手机、紧急联系人、工作状态、通知偏好;邮箱和银行卡要再输一次当前密码
//              (冒用账号改收款卡是最常见的付款诈骗,改完还会通知出纳、留审计日志)
//   只读展示   账号、姓名、部门、岗位、所属公司、角色 —— 由管理员 / 人事维护(用户管理、入职调岗单)
//   管理员录入 银行卡也可由管理员或人事在「用户管理」里代录(不用输本人密码),同样留痕并通知本人和出纳
//
// 银行卡规则:每个币种最多一张默认卡(事务里保证);删除 = 停用,单据里存的是卡号快照,不影响历史单据
import { Body, Controller, Delete, Get, Injectable, Module, Param, Post, Put, Query, Res } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Response } from 'express';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, Public } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { NotifyService, NotifyStreamService } from '../collab/collab.module';

/** 工作状态(顺序即界面顺序);颜色、文字在前端 workStatus.tsx */
export const WORK_STATUSES = ['online', 'busy', 'meeting', 'trip', 'break', 'off', 'leave'] as const;

/** 能看到别人完整卡号的权限:财务(付款核对)、出纳、用户管理、人事 */
const FULL_CARD_PERMS = ['finance:voucher:view', 'finance:cashier', 'system:user:manage', 'hr:employee:manage'];
/** 能替别人维护银行卡的权限(后台录入) */
const MANAGE_CARD_PERMS = ['system:user:manage', 'hr:employee:manage'];
/** 卡在这么多天内新增 / 改过,单据上提示「近期变更,付款前核对」 */
export const CARD_RECENT_DAYS = 30;

const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const phone = z.string().trim().regex(/^[+0-9 ()-]{0,30}$/, 'digits, spaces, + - ( ) only').nullish().transform((v) => v || null);
const password = z.string().min(1).max(128);

const profileSchema = z.object({ phone, emergencyName: optStr(50), emergencyRelation: optStr(30), emergencyPhone: phone });
const emailSchema = z.object({ email: z.union([z.string().trim().email().max(120), z.literal('')]).nullish().transform((v) => v || null), password });
const statusSchema = z.object({ workStatus: z.enum(WORK_STATUSES), workStatusNote: optStr(60) });
const prefsSchema = z.object({ todoMail: z.boolean() });
export const cardSchema = z.object({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'ISO currency code'),
  bankName: z.string().trim().min(1).max(100),
  accountName: z.string().trim().min(1).max(100),
  accountNo: z.string().trim().regex(/^[0-9A-Za-z -]{4,40}$/, 'digits and letters, 4-40'),
  bankCode: optStr(40),
  isDefault: z.boolean().default(false),
  remark: optStr(200),
});
type CardInput = z.infer<typeof cardSchema>;
const selfCardSchema = cardSchema.extend({ password });
const pwdOnly = z.object({ password });

const anyPerm = (u: AuthUser, perms: string[]) => perms.some((p) => hasPerm(u, p));
const last4 = (no: string) => no.replace(/\s/g, '').slice(-4);
export const maskCardNo = (no: string) => `****${last4(no)}`;

export interface CardView {
  id: string; currency: string; bankName: string; accountName: string; accountNo: string; bankCode: string | null;
  isDefault: boolean; remark: string | null; updatedAt: Date; createdAt: Date;
  /** 近期新增 / 修改过(付款前提示核对) */
  recentChange: boolean;
  /** 下拉用的一行文字:币种 · 银行 · 户名 · 尾号 */
  label: string;
}

// ---------------- 头像 ----------------
// 图片由前端裁成正方形并压到 256px 以内再上传,这里只收小图;显示走带签名的地址:
// <img> 带不上登录头,所以地址本身签名(只有登录后从接口拿到地址的人才知道),不能靠枚举用户 id 拿到别人照片。
const AVATAR_MAX = 300 * 1024;
const avatarSig = (userId: string, v: number) =>
  createHmac('sha256', process.env.JWT_SECRET ?? '').update(`avatar:${userId}:${v}`).digest('base64url').slice(0, 24);
export const avatarUrl = (userId: string, updatedAt: Date) => `/api/avatars/${userId}/${updatedAt.getTime()}/${avatarSig(userId, updatedAt.getTime())}`;
const avatarSchema = z.object({ dataUrl: z.string().max(Math.ceil(AVATAR_MAX * 1.4) + 64) });
/** 按文件头判断真实类型,不信前端声明的 MIME */
function sniffImage(buf: Buffer): string | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

/** 银行卡读写(本人与后台共用);所有写操作留审计并通知相关人 */
@Injectable()
export class BankCardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
  ) {}

  canSeeFull(viewer: AuthUser, userId: string) {
    return viewer.id === userId || anyPerm(viewer, FULL_CARD_PERMS);
  }

  toView(c: { id: string; currency: string; bankName: string; accountName: string; accountNo: string; bankCode: string | null; isDefault: boolean; remark: string | null; updatedAt: Date; createdAt: Date }, full: boolean): CardView {
    const accountNo = full ? c.accountNo : maskCardNo(c.accountNo);
    return {
      ...c, accountNo,
      recentChange: Date.now() - c.updatedAt.getTime() < CARD_RECENT_DAYS * 864e5,
      label: `${c.currency} · ${c.bankName} · ${c.accountName} · ${maskCardNo(c.accountNo)}`,
    };
  }

  async list(viewer: AuthUser, userId: string) {
    const rows = await this.prisma.userBankCard.findMany({
      where: { userId, isActive: true },
      orderBy: [{ currency: 'asc' }, { isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    const full = this.canSeeFull(viewer, userId);
    return rows.map((r) => this.toView(r, full));
  }

  /** 某人某币种的默认卡(单据新建时预选);该币种没有默认卡就取任一默认卡 */
  async defaultCard(db: Prisma.TransactionClient | PrismaService, userId: string, currency?: string | null) {
    const rows = await db.userBankCard.findMany({ where: { userId, isActive: true, isDefault: true }, orderBy: { createdAt: 'asc' } });
    return rows.find((r) => r.currency === currency) ?? rows[0] ?? null;
  }

  private async checkCurrency(db: Prisma.TransactionClient, code: string) {
    const cur = await db.currency.findUnique({ where: { code } });
    if (!cur) throw new BizException('validation.failed', 400, undefined, [{ path: 'currency', message: 'unknown currency' }]);
  }

  /** 设某张卡为默认:同币种其他卡取消默认 */
  private async makeDefault(db: Prisma.TransactionClient, userId: string, id: string, currency: string) {
    await db.userBankCard.updateMany({ where: { userId, currency, id: { not: id } }, data: { isDefault: false } });
    await db.userBankCard.update({ where: { id }, data: { isDefault: true } });
  }

  /** 该币种没有默认卡时,把最早的一张有效卡设为默认(保证每个币种总有一张默认) */
  private async ensureDefault(db: Prisma.TransactionClient, userId: string, currency: string) {
    const has = await db.userBankCard.count({ where: { userId, currency, isActive: true, isDefault: true } });
    if (has) return;
    const first = await db.userBankCard.findFirst({ where: { userId, currency, isActive: true }, orderBy: { createdAt: 'asc' } });
    if (first) await db.userBankCard.update({ where: { id: first.id }, data: { isDefault: true } });
  }

  private async ownCard(db: Prisma.TransactionClient, userId: string, id: string) {
    const c = await db.userBankCard.findFirst({ where: { id, userId, isActive: true } });
    if (!c) throw new BizException('common.notFound', 404);
    return c;
  }

  async create(actor: AuthUser, userId: string, dto: CardInput) {
    const card = await this.prisma.$transaction(async (tx) => {
      await this.checkCurrency(tx, dto.currency);
      const c = await tx.userBankCard.create({ data: { userId, ...dto, isDefault: false, createdById: actor.id } });
      if (dto.isDefault) await this.makeDefault(tx, userId, c.id, c.currency);
      else await this.ensureDefault(tx, userId, c.currency);
      return c;
    });
    await this.changed(actor, userId, 'add', card);
    return { id: card.id };
  }

  async update(actor: AuthUser, userId: string, id: string, dto: CardInput) {
    const card = await this.prisma.$transaction(async (tx) => {
      const old = await this.ownCard(tx, userId, id);
      await this.checkCurrency(tx, dto.currency);
      const c = await tx.userBankCard.update({ where: { id }, data: { ...dto, isDefault: false } });
      if (dto.isDefault) await this.makeDefault(tx, userId, id, c.currency);
      // 改了币种或取消默认:原币种与新币种都要保证还有默认卡
      await this.ensureDefault(tx, userId, old.currency);
      await this.ensureDefault(tx, userId, c.currency);
      return c;
    });
    await this.changed(actor, userId, 'edit', card);
    return true;
  }

  async setDefault(actor: AuthUser, userId: string, id: string) {
    const card = await this.prisma.$transaction(async (tx) => {
      const c = await this.ownCard(tx, userId, id);
      await this.makeDefault(tx, userId, id, c.currency);
      return c;
    });
    await this.changed(actor, userId, 'default', card);
    return true;
  }

  async remove(actor: AuthUser, userId: string, id: string) {
    const card = await this.prisma.$transaction(async (tx) => {
      const c = await this.ownCard(tx, userId, id);
      await tx.userBankCard.update({ where: { id }, data: { isActive: false, isDefault: false } });
      await this.ensureDefault(tx, userId, c.currency);
      return c;
    });
    await this.changed(actor, userId, 'remove', card);
    return true;
  }

  /** 留痕 + 通知:出纳都会收到(付款前核对);别人代改时本人也会收到 */
  private async changed(actor: AuthUser, userId: string, action: 'add' | 'edit' | 'default' | 'remove', c: { id: string; currency: string; bankName: string; accountNo: string }) {
    await this.audit.log(actor.id, `user.bank_card.${action}`, `user:${userId}`, { cardId: c.id, currency: c.currency, bankName: c.bankName, last4: last4(c.accountNo), byOther: actor.id !== userId });
    const [owner, cashiers] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { nameZh: true, username: true } }),
      this.prisma.userRole.findMany({ where: { user: { isActive: true }, role: { permissions: { has: 'finance:cashier' } } }, select: { userId: true } }),
    ]);
    const verb = { add: '新增', edit: '修改', default: '设为默认', remove: '删除' }[action];
    const what = `${c.currency} ${c.bankName} ${maskCardNo(c.accountNo)}`;
    const ids = new Set(cashiers.map((x) => x.userId));
    if (actor.id !== userId) ids.add(userId);
    ids.delete(actor.id);
    if (!ids.size) return;
    await this.notify.send({
      userIds: [...ids], kind: 'system',
      title: `${owner?.nameZh ?? ''}(${owner?.username ?? ''})的收款银行卡已${verb}`,
      content: `${what}${actor.id !== userId ? '(由管理员代为操作)' : ''}。付款给该员工前请核对收款卡。`,
    });
  }
}

@Controller('me')
class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly cards: BankCardService,
    private readonly stream: NotifyStreamService,
  ) {}

  private async checkPassword(userId: string, pwd: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
    if (!(await bcrypt.compare(pwd, u.passwordHash))) throw new BizException('auth.oldPwdWrong');
  }

  /** 个人设置页一次取齐:可改项 + 只读项(账号、姓名、部门、岗位、公司、角色) */
  @Get('profile')
  async profile(@CurrentUser() me: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: me.id },
      select: {
        username: true, nameZh: true, nameEn: true, email: true, phone: true, position: true, locale: true, lastLoginAt: true,
        emergencyName: true, emergencyRelation: true, emergencyPhone: true, workStatus: true, workStatusNote: true, workStatusAt: true, notifyPrefs: true,
        dept: { select: { nameZh: true, nameEn: true } },
        roles: { select: { role: { select: { nameZh: true, nameEn: true } } } },
        positions: { select: { isPrimary: true, position: { select: { nameZh: true, nameEn: true } } } },
      },
    });
    const { roles, positions, notifyPrefs, ...rest } = u;
    return {
      ...rest,
      roles: roles.map((r) => r.role),
      positions: positions.map((p) => ({ ...p.position, isPrimary: p.isPrimary })),
      notifyPrefs: { todoMail: true, ...((notifyPrefs ?? {}) as { todoMail?: boolean }) },
    };
  }

  @Put('profile')
  async updateProfile(@CurrentUser() me: AuthUser, @Body(new ZodPipe(profileSchema)) dto: z.infer<typeof profileSchema>) {
    await this.prisma.user.update({ where: { id: me.id }, data: dto });
    await this.audit.log(me.id, 'user.profile.update', `user:${me.id}`, { fields: Object.keys(dto) });
    return true;
  }

  /** 改邮箱要验证当前密码:邮箱接收待办邮件,被人改掉就收不到提醒了 */
  @Put('email')
  async updateEmail(@CurrentUser() me: AuthUser, @Body(new ZodPipe(emailSchema)) dto: z.infer<typeof emailSchema>) {
    await this.checkPassword(me.id, dto.password);
    await this.prisma.user.update({ where: { id: me.id }, data: { email: dto.email } });
    await this.audit.log(me.id, 'user.email.update', `user:${me.id}`, { email: dto.email });
    return true;
  }

  /** 上传头像(dataUrl:前端裁剪压缩后的 JPEG / PNG / WebP) */
  @Put('avatar')
  async setAvatar(@CurrentUser() me: AuthUser, @Body(new ZodPipe(avatarSchema)) dto: z.infer<typeof avatarSchema>) {
    const m = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dto.dataUrl);
    const buf = m ? Buffer.from(m[1], 'base64') : null;
    const mime = buf ? sniffImage(buf) : null;
    if (!buf || !mime || buf.length > AVATAR_MAX) {
      throw new BizException('validation.failed', 400, undefined, [{ path: 'dataUrl', message: 'JPEG / PNG / WebP image, at most 300 KB' }]);
    }
    const a = await this.prisma.userAvatar.upsert({ where: { userId: me.id }, create: { userId: me.id, data: buf, mime }, update: { data: buf, mime } });
    await this.audit.log(me.id, 'user.avatar.update', `user:${me.id}`, { bytes: buf.length });
    this.stream.presenceChanged(); // 让在线的同事刷新通讯录里的头像
    return { url: avatarUrl(me.id, a.updatedAt) };
  }

  /** 恢复默认头像(姓名首字) */
  @Delete('avatar')
  async clearAvatar(@CurrentUser() me: AuthUser) {
    await this.prisma.userAvatar.deleteMany({ where: { userId: me.id } });
    this.stream.presenceChanged();
    return true;
  }

  @Put('status')
  async updateStatus(@CurrentUser() me: AuthUser, @Body(new ZodPipe(statusSchema)) dto: z.infer<typeof statusSchema>) {
    await this.prisma.user.update({ where: { id: me.id }, data: { ...dto, workStatusAt: new Date() } });
    this.stream.presenceChanged();
    return true;
  }

  @Put('notify-prefs')
  async updatePrefs(@CurrentUser() me: AuthUser, @Body(new ZodPipe(prefsSchema)) dto: z.infer<typeof prefsSchema>) {
    await this.prisma.user.update({ where: { id: me.id }, data: { notifyPrefs: dto } });
    return true;
  }

  /** 退出所有设备:令牌版本 +1,所有已登录的地方(包括当前这台)立即失效 */
  @Post('logout-all')
  async logoutAll(@CurrentUser() me: AuthUser) {
    await this.prisma.user.update({ where: { id: me.id }, data: { tokenVersion: { increment: 1 } } });
    await this.audit.log(me.id, 'auth.logout_all', `user:${me.id}`);
    return true;
  }

  // ---- 本人银行卡(写操作都要当前密码)----

  @Get('bank-cards')
  myCards(@CurrentUser() me: AuthUser) {
    return this.cards.list(me, me.id);
  }

  @Post('bank-cards')
  async addCard(@CurrentUser() me: AuthUser, @Body(new ZodPipe(selfCardSchema)) dto: z.infer<typeof selfCardSchema>) {
    const { password: pwd, ...card } = dto;
    await this.checkPassword(me.id, pwd);
    return this.cards.create(me, me.id, card);
  }

  @Put('bank-cards/:id')
  async editCard(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body(new ZodPipe(selfCardSchema)) dto: z.infer<typeof selfCardSchema>) {
    const { password: pwd, ...card } = dto;
    await this.checkPassword(me.id, pwd);
    return this.cards.update(me, me.id, id, card);
  }

  @Post('bank-cards/:id/default')
  async defaultCard(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body(new ZodPipe(pwdOnly)) dto: z.infer<typeof pwdOnly>) {
    await this.checkPassword(me.id, dto.password);
    return this.cards.setDefault(me, me.id, id);
  }

  @Post('bank-cards/:id/remove')
  async removeCard(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body(new ZodPipe(pwdOnly)) dto: z.infer<typeof pwdOnly>) {
    await this.checkPassword(me.id, dto.password);
    return this.cards.remove(me, me.id, id);
  }
}

/** 单据里选收款卡用:任何登录用户可取某员工的卡列表(卡号只显示尾号,本人 / 财务 / 人事看完整) */
@Controller('bank-card-options')
class BankCardOptionsController {
  constructor(private readonly cards: BankCardService, private readonly prisma: PrismaService) {}

  @Get()
  options(@CurrentUser() me: AuthUser, @Query('userId') userId?: string) {
    if (!userId || userId.length > 40) return [];
    return this.cards.list(me, userId);
  }

  /** 单据详情显示所选卡:含已删除(停用)的卡,供出纳核对「近期变更」 */
  @Get(':id')
  async one(@CurrentUser() me: AuthUser, @Param('id') id: string) {
    const c = await this.prisma.userBankCard.findUnique({ where: { id } });
    if (!c) throw new BizException('common.notFound', 404);
    const { userId, isActive, ...card } = c;
    return { ...this.cards.toView({ ...card }, this.cards.canSeeFull(me, userId)), isActive, userId };
  }
}

/** 后台代录:管理员 / 人事维护某员工的银行卡(不需要本人密码,留痕并通知本人) */
@Controller('iam/users/:userId/bank-cards')
class UserBankCardAdminController {
  constructor(private readonly cards: BankCardService, private readonly prisma: PrismaService) {}

  private async guard(u: AuthUser, userId: string) {
    if (!anyPerm(u, MANAGE_CARD_PERMS)) throw new BizException('common.forbidden', 403);
    const exists = await this.prisma.user.count({ where: { id: userId } });
    if (!exists) throw new BizException('common.notFound', 404);
  }

  @Get()
  async list(@CurrentUser() u: AuthUser, @Param('userId') userId: string) {
    await this.guard(u, userId);
    return this.cards.list(u, userId);
  }

  @Post()
  async add(@CurrentUser() u: AuthUser, @Param('userId') userId: string, @Body(new ZodPipe(cardSchema)) dto: CardInput) {
    await this.guard(u, userId);
    return this.cards.create(u, userId, dto);
  }

  @Put(':id')
  async edit(@CurrentUser() u: AuthUser, @Param('userId') userId: string, @Param('id') id: string, @Body(new ZodPipe(cardSchema)) dto: CardInput) {
    await this.guard(u, userId);
    return this.cards.update(u, userId, id, dto);
  }

  @Post(':id/default')
  async setDefault(@CurrentUser() u: AuthUser, @Param('userId') userId: string, @Param('id') id: string) {
    await this.guard(u, userId);
    return this.cards.setDefault(u, userId, id);
  }

  @Post(':id/remove')
  async remove(@CurrentUser() u: AuthUser, @Param('userId') userId: string, @Param('id') id: string) {
    await this.guard(u, userId);
    return this.cards.remove(u, userId, id);
  }
}

@Controller('avatars')
class AvatarController {
  constructor(private readonly prisma: PrismaService) {}

  /** 所有设了头像的人的头像地址(带签名);没设的不在表里,界面显示姓名首字 */
  @Get()
  async map() {
    const rows = await this.prisma.userAvatar.findMany({ select: { userId: true, updatedAt: true } });
    return Object.fromEntries(rows.map((r) => [r.userId, avatarUrl(r.userId, r.updatedAt)]));
  }

  /** 头像图片:不要求登录头(给 <img> 用),但地址必须带正确签名;版本号变了地址就变,可长缓存 */
  @Public()
  @Get(':userId/:v/:sig')
  async image(@Param('userId') userId: string, @Param('v') v: string, @Param('sig') sig: string, @Res() res: Response) {
    const expect = Buffer.from(avatarSig(userId, Number(v)));
    const got = Buffer.from(sig);
    const a = expect.length === got.length && timingSafeEqual(expect, got)
      ? await this.prisma.userAvatar.findUnique({ where: { userId } })
      : null;
    if (!a || a.updatedAt.getTime() !== Number(v)) { res.status(404).end(); return; }
    res.set({
      'Content-Type': a.mime, 'Content-Length': String(a.data.length),
      'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
    });
    res.end(Buffer.from(a.data));
  }
}

@Module({
  controllers: [MeController, BankCardOptionsController, UserBankCardAdminController, AvatarController],
  providers: [BankCardService],
  exports: [BankCardService],
})
export class PersonalModule {}
