// 登录 / 当前用户 / 修改密码 / 语言偏好
import { Body, Controller, Get, Headers, Ip, Module, Post, Put } from '@nestjs/common';
import { visibleModules } from '../../core/biz-modules';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { AllowWhenPwdExpired, AuthUser, CurrentUser, Public } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

/** 密码策略:≥8 位,同时包含字母和数字 */
export const passwordSchema = z.string().min(8).max(64)
  .regex(/[A-Za-z]/, 'must contain letters')
  .regex(/\d/, 'must contain digits');

const loginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128),
});
const changePwdSchema = z.object({ oldPassword: z.string().min(1).max(128), newPassword: passwordSchema });
const localeSchema = z.object({ locale: z.enum(['zh-CN', 'en-US']) });

@Controller('auth')
class AuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  private sign(user: { id: string; tokenVersion: number }) {
    return this.jwt.signAsync({ sub: user.id, tv: user.tokenVersion });
  }

  @Public()
  @Post('login')
  async login(@Body(new ZodPipe(loginSchema)) dto: z.infer<typeof loginSchema>, @Ip() ip: string, @Headers('user-agent') ua?: string) {
    const user = await this.prisma.user.findUnique({ where: { username: dto.username } });
    // 用户不存在、已停用、密码错误一律返回同样提示,避免枚举账号;
    // 限时账号到期(含已被封存的)放到密码验证通过之后再明确告知,临时员工知道该找谁,外人也探不到账号
    const expired = Boolean(user?.activeUntil && user.activeUntil < new Date());
    if (!user || (!user.isActive && !expired)) throw new BizException('auth.invalid', 401);
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new BizException('auth.locked', 423, { minutes });
    }
    if (!(await bcrypt.compare(dto.password, user.passwordHash))) {
      const failed = user.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null },
      });
      await this.audit.log(user.id, lock ? 'auth.locked' : 'auth.login_failed', `user:${user.id}`, { ip, failed });
      if (lock) throw new BizException('auth.locked', 423, { minutes: LOCK_MINUTES });
      throw new BizException('auth.invalid', 401);
    }
    if (expired) {
      await this.audit.log(user.id, 'auth.login_expired', `user:${user.id}`, { ip });
      throw new BizException('auth.accountExpired', 403);
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await this.audit.log(user.id, 'auth.login', `user:${user.id}`, { ip, ua: ua?.slice(0, 200) });
    return { token: await this.sign(user), mustChangePwd: user.mustChangePwd };
  }

  @AllowWhenPwdExpired()
  @Get('me')
  async me(@CurrentUser() u: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    // 当前部门 / 当前公司按请求头 X-Company 解析(见 AuthGuard);companies 用于顶栏切换
    const orgs = await this.prisma.org.findMany({
      where: { id: { in: [...u.companyIds, ...(u.deptId ? [u.deptId] : [])] } },
      select: { id: true, nameZh: true, nameEn: true, industries: true, modules: true, sort: true, code: true },
      orderBy: [{ sort: 'asc' }, { code: 'asc' }],
    });
    const dept = orgs.find((o) => o.id === u.deptId);
    const companies = orgs.filter((o) => u.companyIds.includes(o.id)).map((o) => ({ id: o.id, nameZh: o.nameZh, nameEn: o.nameEn, industries: o.industries, modules: o.modules }));
    const company = companies.find((c) => c.id === u.companyId) ?? null;
    return {
      id: user.id,
      username: user.username,
      nameZh: user.nameZh,
      nameEn: user.nameEn,
      email: user.email,
      phone: user.phone,
      position: user.position,
      locale: user.locale,
      lastLoginAt: user.lastLoginAt,
      mustChangePwd: user.mustChangePwd,
      workStatus: user.workStatus,
      workStatusNote: user.workStatusNote,
      dept: dept ? { id: dept.id, nameZh: dept.nameZh, nameEn: dept.nameEn } : null,
      company,
      companies,
      /** 当前视图下可用的业务模块(菜单按它显示;全部公司 = 各公司的并集) */
      modules: await visibleModules(this.prisma, u),
      /** 管理员可切换公司(含「全部公司」);个人只属于一家公司 */
      canSwitchCompany: u.permissions.includes('*'),
      deptIds: u.deptIds,
      roles: u.roles,
      permissions: u.permissions,
    };
  }

  /** 修改密码:成功后旧令牌全部失效,返回新令牌 */
  @AllowWhenPwdExpired()
  @Post('change-password')
  async changePassword(@CurrentUser() u: AuthUser, @Body(new ZodPipe(changePwdSchema)) dto: z.infer<typeof changePwdSchema>) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    if (!(await bcrypt.compare(dto.oldPassword, user.passwordHash))) throw new BizException('auth.oldPwdWrong');
    if (dto.oldPassword === dto.newPassword) throw new BizException('auth.pwdSame');
    const updated = await this.prisma.user.update({
      where: { id: u.id },
      data: { passwordHash: await bcrypt.hash(dto.newPassword, 10), mustChangePwd: false, tokenVersion: { increment: 1 } },
    });
    await this.audit.log(u.id, 'auth.change_password', `user:${u.id}`);
    return { token: await this.sign(updated) };
  }

  @Put('locale')
  async setLocale(@CurrentUser() u: AuthUser, @Body(new ZodPipe(localeSchema)) dto: z.infer<typeof localeSchema>) {
    await this.prisma.user.update({ where: { id: u.id }, data: { locale: dto.locale } });
    return true;
  }
}

@Module({ controllers: [AuthController] })
export class AuthModule {}
