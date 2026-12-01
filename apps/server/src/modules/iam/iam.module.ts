// ============================================================
// 权限管理(IAM):组织架构 / 用户 / 角色 / 审计日志
// 三员分立:
//   system:org:manage、system:user:manage  → 系统管理员
//   system:role:manage、system:role:assign → 安全管理员
//   system:audit                            → 审计管理员
// ============================================================
import { Body, Controller, Delete, Get, Logger, Module, OnModuleDestroy, OnModuleInit, Param, Post, Put, Query } from '@nestjs/common';
import { PermInsightController, PermRecommendController, SodService } from './perm-recommend.controller';
import { BIZ_MODULES, CORE_FEATURES, expandModules, INDUSTRIES, INDUSTRY_KEYS, MODULE_KEYS, modulesForIndustries } from '../../core/biz-modules';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { BizException, pageQuery, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { DataScopeService } from '../../core/datascope';
import { Registry } from '../../core/registry';
import { passwordSchema } from '../auth/auth.module';
import { DocEngineService } from '../docengine/doc-engine.service';
import { ENTITIES } from '../masterdata/entities';
import { STOCK_FIELD_RESOURCE } from '../trade/stock-cost';
import { OrgService } from '../../core/org';
import { buildPermRequestDef } from './perm-request.defs';
import { DirectoryController, EmployeeDocController, PositionController, SealController } from './org-extra';
import { ReminderService } from '../collab/reminders';
import { BulkImportController } from './bulk-import';
import { bizDayEnd, bizToday, bizTodayDate } from '../../core/biz-date';
import { allocateUsername, vipCodes } from './username';
import { currencyOfCountry } from '../../core/country';
import { fillNameEn, newDeptCode, optCode, optNameEn } from '../../core/auto-naming';
import { activateCurrency, FxFetchService } from '../finance/fx-fetch';
import { FinanceModule } from '../finance/finance.module';

const DATA_SCOPES = ['self', 'dept', 'deptTree', 'company', 'all', 'custom', 'project'] as const;
const code = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/, 'letters, digits, _ or -');
const nameZh = z.string().trim().min(1).max(60);
const nameEn = z.string().trim().min(1).max(100);

/** 生成临时密码:字母 + 数字,满足密码策略 */
function tempPassword() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const pick = (s: string) => s[randomInt(s.length)];
  return Array.from({ length: 6 }, () => pick(letters)).join('') + pick(digits) + pick(digits);
}

// ---------------- 组织 ----------------

const orgSchema = z.object({
  /** 部门编码可不填(按编码规则自动生成);公司新建时必填;修改时留空 = 不变 */
  code: optCode,
  nameZh,
  /** 英文名选填,空 = 用中文名 */
  nameEn: optNameEn(100),
  type: z.enum(['company', 'dept']),
  /** 公司选择的行业(部门忽略):只用于推荐模块与展示 */
  industries: z.array(z.enum(INDUSTRY_KEYS as [string, ...string[]])).max(INDUSTRY_KEYS.length).default([]),
  /** 公司开通的业务模块(部门忽略):保存时自动补齐依赖;新建不传 = 按行业推荐,修改不传 = 保持不变 */
  modules: z.array(z.enum(MODULE_KEYS as [string, ...string[]])).max(MODULE_KEYS.length).optional(),
  parentId: z.string().nullish(),
  leaderId: z.string().nullish(),
  sort: z.number().int().min(0).max(9999).default(0),
  /** 公司注册国家(ISO 两位大写,可空;部门忽略):决定默认帐套的本位币和税务辖区 */
  country: z.string().trim().regex(/^[A-Z]{2}$/).nullish().transform((v) => v || null),
});

@Controller('iam/orgs')
class OrgController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly dataScope: DataScopeService,
    private readonly fx: FxFetchService,
  ) {}

  /** 业务模块目录与行业推荐(新建公司向导、公司「业务模块」页签用) */
  @Get('biz-modules')
  bizModules() {
    return { modules: BIZ_MODULES, industries: INDUSTRIES, core: CORE_FEATURES };
  }

  /** 平铺返回,前端组装树;附带人数 */
  @Get()
  async list() {
    const [orgs, counts] = await Promise.all([
      this.prisma.org.findMany({ orderBy: [{ sort: 'asc' }, { code: 'asc' }] }),
      this.prisma.user.groupBy({ by: ['deptId'], where: { isActive: true }, _count: true }),
    ]);
    const cnt = new Map(counts.map((c) => [c.deptId, c._count]));
    return orgs.map((o) => ({ ...o, userCount: cnt.get(o.id) ?? 0 }));
  }

  @Post()
  @RequirePerm('system:org:manage')
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(orgSchema)) raw: z.infer<typeof orgSchema>) {
    const code = raw.code || (raw.type === 'dept' ? await newDeptCode(this.prisma) : '');
    if (!code) throw new BizException('validation.failed', 400, undefined, [{ path: 'code', message: 'required' }]);
    const dto = fillNameEn({ ...raw, code });
    let activated = false;
    const row = await this.prisma.$transaction(async (tx) => {
      const isCompany = dto.type === 'company';
      const modules = isCompany ? expandModules(dto.modules ?? modulesForIndustries(dto.industries)) : [];
      const org = await tx.org.create({ data: { ...dto, industries: isCompany ? dto.industries : [], modules, parentId: dto.parentId ?? null, leaderId: dto.leaderId ?? null } });
      // 新公司自动建默认帐套(每家公司独立记账);编码与公司相同,重名时加后缀
      if (dto.type === 'company') {
        const taken = await tx.accountBook.findUnique({ where: { code: dto.code } });
        const baseCurrency = currencyOfCountry(org.country) ?? null;
        // 本位币在币种表里但处于停用:自动启用(事务提交后触发一次汇率抓取)
        activated = await activateCurrency(tx, baseCurrency);
        await tx.accountBook.create({
          data: {
            code: taken ? `${dto.code}-${org.id.slice(-4)}` : dto.code, nameZh: dto.nameZh, nameEn: dto.nameEn,
            type: 'company', isDefault: true, companyId: org.id, startPeriod: bizToday().slice(0, 7),
            baseCurrency, jurisdiction: org.country ?? null,
          },
        });
      }
      return org;
    });
    if (activated) this.fx.triggerAsync(`org ${row.code}`);
    this.dataScope.invalidateOrgs();
    await this.audit.log(u.id, 'iam.org.create', `org:${row.id}`, dto);
    return row;
  }

  @Put(':id')
  @RequirePerm('system:org:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(orgSchema)) raw: z.infer<typeof orgSchema>) {
    if (raw.parentId) {
      // 不允许把节点挪到自己的下级下面,形成环
      const subtree = await this.dataScope.descendants([id]);
      if (subtree.includes(raw.parentId)) throw new BizException('iam.orgCycle');
    }
    const isCompany = raw.type === 'company';
    const before = await this.prisma.org.findUnique({ where: { id }, select: { modules: true, code: true, nameZh: true, nameEn: true } });
    if (!before) throw new BizException('common.notFound', 404);
    const dto = fillNameEn({ ...raw, code: raw.code || before.code }, before);
    // 模块:部门清空;公司传了就补齐依赖后覆盖,没传保持原值
    const modules = !isCompany ? [] : dto.modules ? expandModules(dto.modules) : before.modules;
    const row = await this.prisma.org.update({ where: { id }, data: { ...dto, industries: isCompany ? dto.industries : [], modules, parentId: dto.parentId ?? null, leaderId: dto.leaderId ?? null } });
    this.dataScope.invalidateOrgs();
    const added = modules.filter((m) => !before.modules.includes(m));
    const removed = before.modules.filter((m) => !modules.includes(m));
    await this.audit.log(u.id, 'iam.org.update', `org:${id}`, { ...dto, modules, ...(added.length || removed.length ? { modulesAdded: added, modulesRemoved: removed } : {}) });
    return row;
  }

  @Delete(':id')
  @RequirePerm('system:org:manage')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const [children, users, partTime] = await Promise.all([
      this.prisma.org.count({ where: { parentId: id } }),
      this.prisma.user.count({ where: { deptId: id } }),
      this.prisma.userPartTimeDept.count({ where: { deptId: id } }),
    ]);
    if (children || users) throw new BizException('iam.orgNotEmpty');
    if (partTime) throw new BizException('iam.orgHasPartTime');
    await this.prisma.org.delete({ where: { id } });
    this.dataScope.invalidateOrgs();
    await this.audit.log(u.id, 'iam.org.delete', `org:${id}`);
    return true;
  }
}

// ---------------- 用户 ----------------

const userQuery = pageQuery.extend({
  keyword: z.string().trim().max(60).optional(),
  deptId: z.string().max(40).optional(),
  status: z.enum(['active', 'inactive', 'locked', 'expired']).optional(),
});

const userSchema = z.object({
  // 新建时:不填 = 系统随机生成 7 位编码;填写只接受 VIP 号段(见 username.ts)。编辑时不可改
  username: z.string().trim().max(40).regex(/^[A-Za-z0-9_.-]*$/).optional(),
  nameZh,
  /** 英文名选填,空 = 用中文名 */
  nameEn: optNameEn(100),
  email: z.union([z.email(), z.literal('')]).nullish(),
  phone: z.string().trim().max(30).nullish(),
  // 收款银行卡改为多卡(UserBankCard),在用户管理的「银行卡」里维护:/iam/users/:userId/bank-cards
  position: z.string().trim().max(60).nullish(),
  deptId: z.string().min(1),
  // 兼职部门:不传表示不变,传空数组表示清空
  partTimeDeptIds: z.array(z.string().min(1).max(40)).max(10).optional(),
  locale: z.enum(['zh-CN', 'en-US']).default('zh-CN'),
});
const createUserSchema = userSchema.extend({ password: passwordSchema.optional() });
// 启用 / 停用 / 设有效期:须输入当前管理员自己的登录密码;activeUntil = 有效期至(YYYY-MM-DD,含当天),null = 长期
const activeSchema = z.object({
  isActive: z.boolean(),
  password: z.string().min(1).max(200),
  activeUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});
const assignSchema = z.object({ roleIds: z.array(z.string()).max(20) });

@Controller('iam/users')
class UserController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly dataScope: DataScopeService,
    private readonly sod: SodService,
  ) {}

  @Get()
  @RequirePerm('system:user:manage')
  async list(@Query(new ZodPipe(userQuery)) q: z.infer<typeof userQuery>) {
    const tree = q.deptId ? await this.dataScope.descendants([q.deptId]) : null;
    const where: Prisma.UserWhereInput = {
      ...(q.keyword ? { OR: [{ username: { contains: q.keyword, mode: 'insensitive' } }, { nameZh: { contains: q.keyword } }, { nameEn: { contains: q.keyword, mode: 'insensitive' } }] } : {}),
      // 按部门筛选:主部门或兼职部门在该部门(含下级)内
      ...(tree ? { AND: [{ OR: [{ deptId: { in: tree } }, { partTimeDepts: { some: { deptId: { in: tree } } } }] }] } : {}),
      ...(q.status === 'active' ? { isActive: true }
        : q.status === 'inactive' ? { isActive: false }
          : q.status === 'locked' ? { lockedUntil: { gt: new Date() } }
            // 到期封存:限时账号已过有效期(定时任务封存前也算)
            : q.status === 'expired' ? { activeUntil: { lt: new Date() } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where, orderBy: { username: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
        include: { dept: true, roles: { include: { role: true } }, partTimeDepts: { include: { dept: true } }, positions: { include: { position: { select: { id: true, code: true, nameZh: true, nameEn: true } } } } },
      }),
    ]);
    return {
      total,
      items: rows.map(({ passwordHash: _h, roles, dept, partTimeDepts, positions, ...x }) => ({
        positions: positions.map((p) => ({ ...p.position, isPrimary: p.isPrimary, startDate: p.startDate, endDate: p.endDate })),
        ...x,
        dept: dept && { id: dept.id, nameZh: dept.nameZh, nameEn: dept.nameEn },
        partTimeDepts: partTimeDepts.map((p) => ({ id: p.dept.id, nameZh: p.dept.nameZh, nameEn: p.dept.nameEn })),
        // 筛选部门时,主部门不在范围内(靠兼职命中)的标记为兼职
        isPartTime: Boolean(tree && !(x.deptId && tree.includes(x.deptId))),
        roles: roles.map((r) => ({ id: r.role.id, code: r.role.code, nameZh: r.role.nameZh, nameEn: r.role.nameEn, source: r.source })),
        locked: Boolean(x.lockedUntil && x.lockedUntil > new Date()),
        expired: Boolean(x.activeUntil && x.activeUntil < new Date()),
        // 有效期按业务时区的日期给前端显示(存的是当天结束时刻,浏览器按本地时区换算会差一天)
        activeUntilDate: x.activeUntil ? bizToday(x.activeUntil) : null,
      })),
    };
  }

  /** 校验兼职部门:不含主部门、必须存在;返回去重后的列表 */
  private async checkPartTime(deptId: string, ids: string[]) {
    const uniq = [...new Set(ids)];
    const bad = (message: string) => new BizException('validation.failed', 400, undefined, [{ path: 'partTimeDeptIds', message }]);
    if (uniq.includes(deptId)) throw bad('part-time dept cannot be the primary dept');
    if (uniq.length && (await this.prisma.org.count({ where: { id: { in: uniq } } })) !== uniq.length) throw bad('dept not found');
    return uniq;
  }

  /** 新建用户:未给密码则生成临时密码,首次登录强制修改 */
  @Post()
  @RequirePerm('system:user:manage')
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(createUserSchema)) dto: z.infer<typeof createUserSchema>) {
    const plain = dto.password ?? tempPassword();
    const { password: _p, partTimeDeptIds, username: wanted, ...data } = fillNameEn(dto);
    const partTime = await this.checkPartTime(dto.deptId, partTimeDeptIds ?? []);
    const username = await allocateUsername(this.prisma, wanted);
    try {
      const row = await this.prisma.user.create({
        data: {
          ...data, username, email: data.email || null, passwordHash: await bcrypt.hash(plain, 10), mustChangePwd: true,
          partTimeDepts: { create: partTime.map((deptId) => ({ deptId })) },
        },
      });
      await this.audit.log(u.id, 'iam.user.create', `user:${row.id}`, { username: row.username });
      return { id: row.id, username: row.username, tempPassword: dto.password ? undefined : plain };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BizException('iam.usernameTaken');
      throw e;
    }
  }

  @Put(':id')
  @RequirePerm('system:user:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(userSchema.omit({ username: true }))) dto: Omit<z.infer<typeof userSchema>, 'username'>) {
    const before = await this.prisma.user.findUnique({ where: { id }, select: { nameZh: true, nameEn: true } });
    if (!before) throw new BizException('common.notFound', 404);
    const { partTimeDeptIds, ...data } = fillNameEn(dto, before);
    const partTime = partTimeDeptIds ? await this.checkPartTime(dto.deptId, partTimeDeptIds) : undefined;
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { ...data, email: dto.email || null } });
      if (partTime) {
        await tx.userPartTimeDept.deleteMany({ where: { userId: id } });
        await tx.userPartTimeDept.createMany({ data: partTime.map((deptId) => ({ userId: id, deptId })) });
      } else {
        // 未传兼职部门时,若新主部门恰是原兼职部门,去掉该兼职关联
        await tx.userPartTimeDept.deleteMany({ where: { userId: id, deptId: dto.deptId } });
      }
    });
    await this.audit.log(u.id, 'iam.user.update', `user:${id}`, dto);
    return true;
  }

  /** VIP 号段占用情况(新建用户时选号) */
  @Get('vip-codes')
  @RequirePerm('system:user:manage')
  vip() {
    return vipCodes(this.prisma);
  }

  /**
   * 启用 / 停用 / 改有效期:须输入当前管理员自己的密码确认(输错记审计)。
   * 启用时可限时(activeUntil,含当天,业务时区当天结束);到期由定时任务封存,数据全部保留。停用时令牌立即失效。
   */
  @Put(':id/active')
  @RequirePerm('system:user:manage')
  async setActive(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(activeSchema)) dto: z.infer<typeof activeSchema>) {
    if (id === u.id) throw new BizException('iam.cannotDisableSelf');
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { passwordHash: true } });
    if (!(await bcrypt.compare(dto.password, me.passwordHash))) {
      await this.audit.log(u.id, 'iam.user.active_denied', `user:${id}`, { isActive: dto.isActive });
      throw new BizException('iam.badAdminPassword', 400);
    }
    // ponytail: 管理员密码确认没有单独限次;要防暴力试错时,复用登录的失败计数 + 锁定
    let activeUntil: Date | null = null;
    if (dto.isActive && dto.activeUntil) {
      if (dto.activeUntil < bizToday()) throw new BizException('iam.activeUntilPast');
      activeUntil = bizDayEnd(dto.activeUntil);
    }
    await this.prisma.user.update({
      where: { id },
      data: dto.isActive
        ? { isActive: true, activeUntil }
        : { isActive: false, tokenVersion: { increment: 1 } },
    });
    await this.audit.log(u.id, dto.isActive ? 'iam.user.enable' : 'iam.user.disable', `user:${id}`, dto.isActive ? { activeUntil: dto.activeUntil ?? null } : undefined);
    // 停用的用户若是部门负责人,提示管理员改负责人(不自动清空;审批会自动上溯)
    const leaderOf = dto.isActive ? [] : (await this.prisma.org.findMany({ where: { leaderId: id }, select: { nameZh: true }, orderBy: { code: 'asc' } })).map((o) => o.nameZh);
    return { leaderOf };
  }

  /** 重置密码:返回一次性临时密码,首次登录强制修改 */
  @Post(':id/reset-password')
  @RequirePerm('system:user:manage')
  async resetPassword(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const plain = tempPassword();
    await this.prisma.user.update({
      where: { id },
      data: { passwordHash: await bcrypt.hash(plain, 10), mustChangePwd: true, failedLogins: 0, lockedUntil: null, tokenVersion: { increment: 1 } },
    });
    await this.audit.log(u.id, 'iam.user.reset_password', `user:${id}`);
    return { tempPassword: plain };
  }

  @Post(':id/unlock')
  @RequirePerm('system:user:manage')
  async unlock(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.prisma.user.update({ where: { id }, data: { failedLogins: 0, lockedUntil: null } });
    await this.audit.log(u.id, 'iam.user.unlock', `user:${id}`);
    return true;
  }

  /** 分配角色:安全管理员职责(与用户管理分离) */
  @Put(':id/roles')
  @RequirePerm('system:role:assign')
  async assignRoles(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(assignSchema)) dto: z.infer<typeof assignSchema>) {
    // 防止越权:只有超级管理员能分配含 "*" 的角色
    const roles = await this.prisma.role.findMany({ where: { id: { in: dto.roleIds } } });
    if (roles.some((r) => r.permissions.includes('*')) && !u.permissions.includes('*')) throw new BizException('common.forbidden', 403);
    // 不能给自己分配角色(三员分立:安全管理员不能自我授权);超级管理员除外
    if (id === u.id && !u.permissions.includes('*')) throw new BizException('iam.selfAssign', 403);
    // 职责冲突:三员互斥等 block 级拒绝,其余返回提示
    const warnings = SodService.assertNoBlock(await this.sod.simulate([id], { manualRoleIds: new Map([[id, dto.roleIds]]) }));
    // 只重置手工分配的角色;岗位带出的角色(source = position)随任职变化,不在这里改
    await this.prisma.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: id, source: 'manual' } });
      const viaPosition = new Set((await tx.userRole.findMany({ where: { userId: id, source: 'position' } })).map((r) => r.roleId));
      await tx.userRole.createMany({ data: dto.roleIds.filter((r) => !viaPosition.has(r)).map((roleId) => ({ userId: id, roleId, source: 'manual' })) });
    });
    await this.audit.log(u.id, 'iam.user.assign_roles', `user:${id}`, { roles: roles.map((r) => r.code), ...(warnings.length ? { warnings: warnings.map((w) => w.key) } : {}) });
    return { warnings };
  }
}

// ---------------- 角色 ----------------

const scopeEnum = z.enum(DATA_SCOPES);
const roleSchema = z.object({
  code,
  nameZh,
  nameEn,
  description: z.string().trim().max(200).nullish(),
  permissions: z.array(z.string().max(80)).max(200),
  dataScope: scopeEnum,
  dataScopes: z.record(z.string().max(64), scopeEnum).default({}),
  customDeptIds: z.array(z.string()).max(200).default([]),
  // 字段权限:{ "purchase_order.price": "hidden" };不配置的字段可见
  fieldPerms: z.record(z.string().max(120), z.enum(['hidden', 'readonly'])).default({}),
  sort: z.number().int().min(0).max(9999).default(0),
});

@Controller('iam/roles')
class RoleController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly registry: Registry,
    private readonly engine: DocEngineService,
  ) {}

  /** 角色列表:用户管理(分配角色)与角色管理都要用 */
  @Get()
  async list(@CurrentUser() u: AuthUser) {
    const allowed = ['system:role:manage', 'system:role:assign', 'system:user:manage', 'system:workflow', 'kb:manage'];
    if (!allowed.some((p) => hasPerm(u, p))) {
      throw new BizException('common.forbidden', 403);
    }
    const rows = await this.prisma.role.findMany({ orderBy: [{ sort: 'asc' }, { code: 'asc' }], include: { _count: { select: { users: true } } } });
    return rows.map(({ _count, ...r }) => ({ ...r, userCount: _count.users }));
  }

  /** 权限点树(按模块分组)+ 支持数据权限的资源 */
  @Get('meta')
  @RequirePerm('system:role:manage')
  meta() {
    return {
      modules: this.registry.listModules()
        .filter((m) => m.permissions?.length)
        .map((m) => ({ code: m.code, nameZh: m.nameZh, nameEn: m.nameEn, permissions: m.permissions })),
      resources: this.registry.listDocTypes().map((d) => ({ code: d.code, nameZh: d.nameZh, nameEn: d.nameEn })),
      dataScopes: DATA_SCOPES,
      // 可配置字段权限的资源:引擎单据(表头 + 明细列)与主数据
      fieldResources: [
        ...this.engine.listDefs().map((d) => ({
          code: d.code, nameZh: d.nameZh, nameEn: d.nameEn,
          fields: [...d.fields, ...(d.lineColumns ?? [])].filter((f) => !f.readonly || f.type === 'money').map((f) => ({ key: f.key, nameZh: f.labelZh, nameEn: f.labelEn })),
        })),
        ...ENTITIES.map((e) => ({ code: e.key, nameZh: e.nameZh, nameEn: e.nameEn, fields: e.fields.map((f) => ({ key: f.key, nameZh: f.labelZh, nameEn: f.labelEn })) })),
        STOCK_FIELD_RESOURCE,
      ],
    };
  }

  @Get(':id/users')
  @RequirePerm('system:role:manage')
  async members(@Param('id') id: string) {
    const rows = await this.prisma.userRole.findMany({ where: { roleId: id }, include: { user: { include: { dept: true } } } });
    return rows.map((r) => ({ id: r.user.id, username: r.user.username, nameZh: r.user.nameZh, nameEn: r.user.nameEn, dept: r.user.dept && { nameZh: r.user.dept.nameZh, nameEn: r.user.dept.nameEn } }));
  }

  @Post()
  @RequirePerm('system:role:manage')
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(roleSchema)) dto: z.infer<typeof roleSchema>) {
    this.guardWildcard(u, dto.permissions);
    try {
      const row = await this.prisma.role.create({ data: { ...dto, dataScopes: dto.dataScopes, fieldPerms: dto.fieldPerms } });
      await this.audit.log(u.id, 'iam.role.create', `role:${row.id}`, dto);
      return row;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BizException('iam.codeTaken');
      throw e;
    }
  }

  @Put(':id')
  @RequirePerm('system:role:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(roleSchema)) dto: z.infer<typeof roleSchema>) {
    const old = await this.prisma.role.findUnique({ where: { id } });
    if (!old) throw new BizException('common.notFound', 404);
    this.guardWildcard(u, dto.permissions);
    // 内置角色编码不可改
    const row = await this.prisma.role.update({ where: { id }, data: { ...dto, code: old.isSystem ? old.code : dto.code } });
    await this.audit.log(u.id, 'iam.role.update', `role:${id}`, { before: { permissions: old.permissions, dataScope: old.dataScope, fieldPerms: old.fieldPerms }, after: dto });
    return row;
  }

  @Delete(':id')
  @RequirePerm('system:role:manage')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const role = await this.prisma.role.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
    if (!role) throw new BizException('common.notFound', 404);
    if (role.isSystem) throw new BizException('iam.roleIsSystem');
    if (role._count.users) throw new BizException('iam.roleInUse');
    await this.prisma.role.delete({ where: { id } });
    await this.audit.log(u.id, 'iam.role.delete', `role:${id}`, { code: role.code });
    return true;
  }

  /** 只有超级管理员才能授予通配权限 */
  private guardWildcard(u: AuthUser, perms: string[]) {
    if (perms.some((p) => p === '*' || p.endsWith(':*')) && !u.permissions.includes('*')) {
      throw new BizException('common.forbidden', 403);
    }
  }
}

// ---------------- 审计日志 ----------------

const auditQuery = pageQuery.extend({
  userId: z.string().max(40).optional(),
  action: z.string().max(80).optional(),
  target: z.string().max(120).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

@Controller('iam/audit')
class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePerm('system:audit')
  async list(@Query(new ZodPipe(auditQuery)) q: z.infer<typeof auditQuery>) {
    const where: Prisma.AuditLogWhereInput = {
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.action ? { action: { startsWith: q.action } } : {}),
      ...(q.target ? { target: { contains: q.target } } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(new Date(q.to).getTime() + 86_400_000) } : {}) } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId).filter(Boolean) as string[] } }, select: { id: true, username: true, nameZh: true, nameEn: true } });
    return { total, items: rows.map((r) => ({ ...r, user: users.find((x) => x.id === r.userId) ?? null })) };
  }
}

@Module({ imports: [FinanceModule], controllers: [OrgController, UserController, RoleController, AuditController, PositionController, DirectoryController, SealController, EmployeeDocController, BulkImportController, PermRecommendController, PermInsightController], providers: [SodService] })
export class IamModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('IAM');
  private timer?: NodeJS.Timeout;
  constructor(
    private readonly registry: Registry, private readonly prisma: PrismaService, private readonly reminders: ReminderService,
    private readonly engine: DocEngineService, private readonly org: OrgService, private readonly audit: AuditService,
  ) {}

  /** 限时账号到期封存:停用 + 令牌失效;单据、审批记录等数据不动(登录与令牌校验另有到期拦截,这里只是把状态落库) */
  async sealExpired() {
    const due = await this.prisma.user.findMany({ where: { isActive: true, activeUntil: { lt: new Date() } }, select: { id: true, username: true } });
    for (const x of due) {
      await this.prisma.user.update({ where: { id: x.id }, data: { isActive: false, tokenVersion: { increment: 1 } } });
      await this.audit.log(null, 'iam.user.expire', `user:${x.id}`, { username: x.username });
    }
    if (due.length) this.logger.log(`sealed ${due.length} expired account(s)`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  onModuleInit() {
    // 到期封存:启动后 1 分钟跑一次,之后每小时一次
    const run = () => this.sealExpired().catch((e) => this.logger.warn(`seal expired accounts failed: ${e}`));
    setTimeout(run, 60_000).unref();
    this.timer = setInterval(run, 3600_000);
    this.timer.unref();
    // 权限申请单(临时兼任岗位)
    const permReq = buildPermRequestDef(this.org);
    this.engine.register(permReq);
    // 提醒:员工证件到期前 N 天起提醒本人与人事
    this.reminders.register({
      code: 'employee_doc_expiry', nameZh: '员工证件到期提醒', nameEn: 'Employee document expiry',
      defaults: { enabled: true, days: 60, repeatDays: 14, maxTimes: 5 },
      collect: async (st, now) => {
        const today = bizTodayDate(now);
        const rows = await this.prisma.employeeDocument.findMany({
          where: { expiresAt: { not: null, lte: new Date(today.getTime() + st.days * 864e5), gte: new Date(today.getTime() - 30 * 864e5) }, user: { isActive: true } },
          include: { user: { select: { nameZh: true } } },
        });
        if (!rows.length) return [];
        const hr = await this.prisma.userRole.findMany({ where: { user: { isActive: true }, role: { permissions: { has: 'hr:employee:manage' } } }, select: { userId: true } });
        const hrIds = [...new Set(hr.map((h) => h.userId))];
        return rows.map((d) => {
          const left = Math.round((d.expiresAt!.getTime() - today.getTime()) / 864e5);
          return {
            key: `${d.id}:${d.expiresAt!.toISOString().slice(0, 10)}`, userIds: [d.userId, ...hrIds], docType: 'employee_document', docId: d.id,
            title: left >= 0 ? `【证件到期】${d.user.nameZh} 的证件 ${d.docNo} 将于 ${left} 天后到期,请及时办理续签` : `【证件过期】${d.user.nameZh} 的证件 ${d.docNo} 已过期 ${-left} 天`,
          };
        });
      },
    });
    // 个人签名图片(打印审批单时显示在各节点意见旁):本人上传,所有登录用户可查看
    this.registry.registerDocType({
      code: 'user_signature', nameZh: '个人签名', nameEn: 'Signature', prefix: 'QM',
      route: () => '/profile',
      canViewByScope: async () => true,
    });
    // 员工证件挂附件(证件扫描件):本人或人事可见
    this.registry.registerDocType({
      code: 'employee_document', nameZh: '员工证件', nameEn: 'Employee Document', prefix: 'ZJ',
      route: () => '/hr/employee-documents',
      canViewByScope: async (user, id) => {
        if (hasPerm(user, 'hr:employee:manage')) return true;
        const row = await this.prisma.employeeDocument.findUnique({ where: { id }, select: { userId: true } });
        return row?.userId === user.id;
      },
    });
    this.registry.registerModule({
      code: 'iam',
      nameZh: '权限管理',
      nameEn: 'Access Control',
      permissions: [
        { code: 'system:org:manage', nameZh: '组织架构维护', nameEn: 'Manage organization' },
        { code: 'system:user:manage', nameZh: '用户维护(新建/停用/重置密码)', nameEn: 'Manage users' },
        { code: 'system:role:manage', nameZh: '角色定义(权限点/数据范围)', nameEn: 'Define roles' },
        { code: 'system:role:assign', nameZh: '为用户分配角色', nameEn: 'Assign roles to users' },
        { code: 'system:audit', nameZh: '查看审计日志', nameEn: 'View audit log' },
        { code: 'hr:employee:manage', nameZh: '人事:岗位任职与员工证件维护', nameEn: 'HR: positions & employee documents' },
        { code: 'office:seal:manage', nameZh: '印章台账维护', nameEn: 'Manage seal register' },
        { code: 'iam:permreq:view', nameZh: '权限申请-查看', nameEn: 'Access Request - view' },
        { code: 'iam:permreq:create', nameZh: '权限申请-新建/提交', nameEn: 'Access Request - create & submit' },
      ],
      apps: [
        { code: 'org', category: 'system', nameZh: '组织架构', nameEn: 'Organization', icon: 'ApartmentOutlined', color: '#fa8c16', route: '/admin/orgs', status: 'ready', perm: 'system:org:manage', sort: 3 },
        { code: 'users', category: 'system', nameZh: '用户管理', nameEn: 'Users', icon: 'TeamOutlined', color: '#2f54eb', route: '/admin/users', status: 'ready', perm: 'system:user:manage', sort: 4 },
        { code: 'roles', category: 'system', nameZh: '角色权限', nameEn: 'Roles & Permissions', icon: 'SafetyCertificateOutlined', color: '#eb2f96', route: '/admin/roles', status: 'ready', perm: 'system:role:manage', sort: 5 },
        { code: 'positions', category: 'system', nameZh: '岗位管理', nameEn: 'Positions', icon: 'ClusterOutlined', color: '#fa541c', route: '/admin/positions', status: 'ready', perm: 'system:org:manage', sort: 3 },
        { code: 'seals', category: 'office', nameZh: '印章台账', nameEn: 'Seal Register', icon: 'SafetyOutlined', color: '#cf1322', route: '/office/seals', status: 'ready', sort: 20 },
        { code: 'employee-documents', category: 'office', nameZh: '员工证件', nameEn: 'Employee Documents', icon: 'IdcardOutlined', color: '#eb2f96', route: '/hr/employee-documents', status: 'ready', sort: 21 },
        { code: 'perm_request', category: 'office', nameZh: '权限申请', nameEn: 'Access Request', icon: 'KeyOutlined', color: '#722ed1', route: '/biz/perm_request', status: 'ready', perm: 'iam:permreq:view', sort: 30 },
        { code: 'audit', category: 'system', nameZh: '审计日志', nameEn: 'Audit Log', icon: 'FileSearchOutlined', color: '#595959', route: '/admin/audit', status: 'ready', perm: 'system:audit', sort: 9 },
      ],
    });
  }
}
