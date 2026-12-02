// 鉴权:全局 JWT 守卫 + 功能权限守卫
// - 默认所有接口需要登录;@Public() 放行
// - @RequirePerm('system:user:manage') 校验功能权限点;支持通配 "*"、"system:*"
// - 令牌里带 tokenVersion,与库里不一致即失效(改密/停用/重置后旧登录立即失效)
// - 多公司:个人只属于一家公司(主部门所属公司),只看本公司;管理员(*)默认看全部公司,
//   可用请求头 X-Company 只看某一家。deptId 为本人在当前公司的部门
import {
  CanActivate, createParamDecorator, ExecutionContext, Injectable, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { BizException } from './http';
import { maintenanceGate } from './maintenance-gate';
import { DataScopeService } from '../core/datascope';
import { bizToday } from '../core/biz-date';
import { setCurrentCompany, setCurrentUser } from '../core/request-context';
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
  /** 本人在当前公司的部门(新建单据默认挂这个部门) */
  deptId: string | null;
  deptIds: string[]; // 当前部门在前 + 主部门 + 兼职部门 + 在任岗位所在部门(去重)
  /** 当前公司;null = 不按公司限定(管理员选「全部公司」,或未归属任何公司) */
  companyId: string | null;
  /** 可进入的公司:管理员为全部公司,个人只有本人所属的一家 */
  companyIds: string[];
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

/**
 * 按用户 id 计算登录身份(权限、数据范围、当前公司):请求守卫与后台任务(如报表订阅推送)共用,口径一致。
 * 返回 null = 账号停用 / 到期 / 令牌版本不符
 */
export async function loadAuthUser(
  prisma: PrismaService, dataScope: DataScopeService, userId: string,
  opts: { tokenVersion?: number; wantedCompany?: string } = {},
): Promise<{ user: AuthUser; companiesUnder: string[] } | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      roles: { include: { role: true } },
      partTimeDepts: { select: { deptId: true } },
      positions: { select: { startDate: true, endDate: true, position: { select: { deptId: true, isActive: true } } } },
    },
  });
  // 限时账号到期即失效(不等定时任务封存);令牌版本不符(改密 / 停用后旧令牌)也算失效
  if (!user || !user.isActive || (opts.tokenVersion !== undefined && user.tokenVersion !== opts.tokenVersion) || (user.activeUntil && user.activeUntil < new Date())) return null;

  // 在任岗位(已开始、未到期)所在部门也算本人部门:兼岗即可在该部门办事
  const today = bizToday();
  const posDepts = user.positions
    .filter((p) => p.position.isActive && p.startDate.toISOString().slice(0, 10) <= today && (!p.endDate || p.endDate.toISOString().slice(0, 10) >= today))
    .map((p) => p.position.deptId);
  const allDepts = [...new Set([...(user.deptId ? [user.deptId] : []), ...user.partTimeDepts.map((p) => p.deptId), ...posDepts])];
  const permissions = [...new Set(user.roles.flatMap((r) => r.role.permissions))];

  // 当前公司:
  //   管理员(* 权限):可看全部公司 —— 默认「全部公司」(companyId = null,不按公司限定),请求头 X-Company 指定某家时只看该家;
  //   个人:只属于一家公司(主部门所属公司,无主部门时取任职部门所属的第一家),不能切换,请求头忽略
  const isAdmin = permissions.includes('*');
  const wanted = opts.wantedCompany ?? '';
  let companyIds: string[];
  let companyId: string | null;
  if (isAdmin) {
    companyIds = await dataScope.allCompanies();
    companyId = companyIds.includes(wanted) ? wanted : null;
  } else {
    const own = (await dataScope.companyOf(user.deptId)) ?? (await dataScope.companiesOf(allDepts))[0] ?? null;
    companyIds = own ? [own] : [];
    companyId = own;
  }
  let deptId = user.deptId;
  if (companyId && deptId && (await dataScope.companyOf(deptId)) !== companyId) {
    deptId = null;
    for (const d of allDepts) if ((await dataScope.companyOf(d)) === companyId) { deptId = d; break; }
  }

  const authUser: AuthUser = {
    id: user.id,
    username: user.username,
    nameZh: user.nameZh,
    nameEn: user.nameEn,
    deptId,
    deptIds: [...new Set([...(deptId ? [deptId] : []), ...allDepts])],
    companyId,
    companyIds,
    roles: user.roles.map((r) => r.role.code),
    permissions,
    roleScopes: user.roles.map((r) => ({
      dataScope: r.role.dataScope as DataScope,
      dataScopes: (r.role.dataScopes ?? {}) as Record<string, DataScope>,
      customDeptIds: r.role.customDeptIds,
    })),
    mustChangePwd: user.mustChangePwd,
  };
  return { user: authUser, companiesUnder: companyId ? await dataScope.companiesUnder(companyId) : [] };
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly dataScope: DataScopeService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (maintenanceGate.busy) throw new BizException('maintenance.inProgress', 503);
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = req.headers.authorization ?? '';
    // 只接受请求头里的令牌,不接受 URL 参数(避免令牌进访问日志);附件下载由前端 fetch 后生成 blob
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new UnauthorizedException();

    let payload: JwtPayload & { typ?: string };
    try {
      payload = await this.jwt.verifyAsync<JwtPayload & { typ?: string }>(token);
    } catch {
      throw new BizException('auth.expired', 401);
    }
    // 文件链接等专用令牌(带 typ)不能当登录令牌用
    if (payload.typ) throw new BizException('auth.expired', 401);

    // 每次请求从库里取用户与角色:停用账号、改权限立即生效
    // ponytail: 用户量大后加 Redis 缓存(按 userId 缓存 60s,改角色时清缓存)
    const loaded = await loadAuthUser(this.prisma, this.dataScope, payload.sub, { tokenVersion: payload.tv, wantedCompany: String(req.headers['x-company'] ?? '') });
    if (!loaded) throw new BizException('auth.expired', 401);
    setCurrentCompany(loaded.user.companyId, loaded.companiesUnder);
    setCurrentUser(loaded.user.id);
    req.user = loaded.user;
    const user = loaded.user;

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
