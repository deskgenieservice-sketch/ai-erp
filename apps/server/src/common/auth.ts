// 鉴权:全局 JWT 守卫 + 功能权限守卫
// - 默认所有接口需要登录;@Public() 放行
// - @RequirePerm('system:user:manage') 校验功能权限点;支持通配 "*"、"system:*"
// - 令牌里带 tokenVersion,与库里不一致即失效(改密/停用/重置后旧登录立即失效)
import {
  CanActivate, createParamDecorator, ExecutionContext, Injectable, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { BizException } from './http';
import { PrismaService } from './prisma';

export type DataScope = 'self' | 'dept' | 'deptTree' | 'company' | 'all' | 'custom' | 'project';

export interface RoleScope {
  dataScope: DataScope;
  dataScopes: Record<string, DataScope>;
  customDeptIds: string[];
}

export interface AuthUser {
  id: string;
  username: string;
  nameZh: string;
  nameEn: string;
  deptId: string | null;
  deptIds: string[]; // 主部门在前 + 兼职部门(去重)
  roles: string[];
  permissions: string[];
  roleScopes: RoleScope[];
  mustChangePwd: boolean;
}

export interface JwtPayload {
  sub: string;
  tv: number;
}

export const IS_PUBLIC = 'isPublic';
export const PERMS = 'perms';
export const ALLOW_PWD_CHANGE = 'allowPwdChange';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const RequirePerm = (...perms: string[]) => SetMetadata(PERMS, perms);
/** 必须改密的用户也允许访问(改密、获取当前用户等) */
export const AllowWhenPwdExpired = () => SetMetadata(ALLOW_PWD_CHANGE, true);

export const CurrentUser = createParamDecorator((_d: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<Request & { user: AuthUser }>().user;
});

/** 权限点匹配:"*" 全部;"expense:*" 匹配 expense 下所有权限 */
export function matchPerm(granted: string, required: string): boolean {
  if (granted === '*' || granted === required) return true;
  if (granted.endsWith(':*')) return required.startsWith(granted.slice(0, -1));
  return false;
}

export function hasPerm(user: Pick<AuthUser, 'permissions'>, perm: string): boolean {
  return user.permissions.some((g) => matchPerm(g, perm));
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = req.headers.authorization ?? '';
    // 只接受请求头里的令牌,不接受 URL 参数(避免令牌进访问日志);附件下载由前端 fetch 后生成 blob
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new UnauthorizedException();

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new BizException('auth.expired', 401);
    }

    // 每次请求从库里取用户与角色:停用账号、改权限立即生效
    // ponytail: 用户量大后加 Redis 缓存(按 userId 缓存 60s,改角色时清缓存)
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { roles: { include: { role: true } }, partTimeDepts: { select: { deptId: true } } },
    });
    if (!user || !user.isActive || user.tokenVersion !== payload.tv) throw new BizException('auth.expired', 401);

    req.user = {
      id: user.id,
      username: user.username,
      nameZh: user.nameZh,
      nameEn: user.nameEn,
      deptId: user.deptId,
      deptIds: [...new Set([...(user.deptId ? [user.deptId] : []), ...user.partTimeDepts.map((p) => p.deptId)])],
      roles: user.roles.map((r) => r.role.code),
      permissions: [...new Set(user.roles.flatMap((r) => r.role.permissions))],
      roleScopes: user.roles.map((r) => ({
        dataScope: r.role.dataScope as DataScope,
        dataScopes: (r.role.dataScopes ?? {}) as Record<string, DataScope>,
        customDeptIds: r.role.customDeptIds,
      })),
      mustChangePwd: user.mustChangePwd,
    };

    if (user.mustChangePwd && !this.reflector.getAllAndOverride<boolean>(ALLOW_PWD_CHANGE, targets)) {
      throw new BizException('auth.mustChangePwd', 403);
    }

    const perms = this.reflector.getAllAndOverride<string[]>(PERMS, targets);
    if (perms?.length && !perms.every((p) => hasPerm(req.user!, p))) {
      throw new BizException('common.forbidden', 403);
    }
    return true;
  }
}
