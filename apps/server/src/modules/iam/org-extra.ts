// ============================================================
// 组织底座接口:岗位、任职、通讯录、印章台账、员工证件
// 权限:
//   岗位增删改、任职调整        system:org:manage(系统管理员)/ hr:employee:manage(人事)
//   岗位默认角色               system:role:assign(安全管理员,三员分立:岗位带出的角色等同于分配角色)
//   印章台账                   office:seal:manage
//   员工证件                   hr:employee:manage;本人可查看自己的
//   通讯录                     所有登录用户(不含银行账户等敏感信息)
// ============================================================
import { NotifyStreamService } from '../collab/collab.module';
import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, matchPerm, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { DUTY_KEYS, LEVEL_KEYS } from './perm-recommend';
import { assertPositionRolesFit, SodService } from './perm-recommend.controller';
import { AuditService } from '../../core/core.module';
import { OrgService } from '../../core/org';
import { bizTodayDate } from '../../core/biz-date';
import { fillNameEn, newPositionCode, optCode, optNameEn } from '../../core/auto-naming';

const code = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_.-]+$/, 'letters, digits, _ . -');
const nameZh = z.string().trim().min(1).max(60);
const nameEn = z.string().trim().min(1).max(100);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).transform((s) => new Date(`${s}T00:00:00.000Z`));
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => (v ? new Date(`${v}T00:00:00.000Z`) : null));

const canManageOrg = (u: AuthUser) => hasPerm(u, 'system:org:manage') || hasPerm(u, 'hr:employee:manage');
const dup = (e: unknown, key: string): never => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BizException('validation.failed', 400, undefined, [{ path: key, message: 'duplicate' }]);
  throw e;
};

// ---------------- 岗位 ----------------

const assignSchema = z.object({
  primaryId: z.string().max(40).nullish(),
  otherIds: z.array(z.string().max(40)).max(10).default([]),
  others: z.array(z.object({ id: z.string().max(40), startDate: optDate, endDate: optDate })).max(10).default([]),
});

const positionSchema = z.object({
  /** 编码可不填:新建 = 部门编码-01 起顺延,修改 = 不变;英文名选填,空 = 用中文名 */
  code: optCode, nameZh, nameEn: optNameEn(100),
  deptId: z.string().min(1).max(40),
  reportsToId: z.string().max(40).nullish().transform((v) => v || null),
  headcount: z.number().int().min(0).max(100000).nullish(),
  roleCodes: z.array(z.string().max(40)).max(20).optional(),
  /** 职责 / 层级:权限推荐用的归类(见 perm-recommend.ts) */
  duty: z.enum(DUTY_KEYS as [string, ...string[]]).nullish(),
  level: z.enum(LEVEL_KEYS as [string, ...string[]]).nullish(),
  description: optStr(500),
  isActive: z.boolean().default(true),
  sort: z.number().int().min(0).max(9999).default(0),
});

@Controller('iam/positions')
export class PositionController {
  constructor(private readonly prisma: PrismaService, private readonly org: OrgService, private readonly audit: AuditService, private readonly sod: SodService) {}

  /** 岗位列表(含在编人数、任职人);所有登录用户可读(流程配置、单据选岗位要用) */
  @Get()
  async list(@Query('deptId') deptId?: string) {
    const rows = await this.prisma.position.findMany({
      where: deptId ? { deptId } : {},
      orderBy: [{ sort: 'asc' }, { code: 'asc' }],
      include: { holders: { where: { user: { isActive: true } }, include: { user: { select: { id: true, nameZh: true, nameEn: true } } } } },
    });
    return rows.map(({ holders, ...p }) => ({
      ...p,
      occupied: holders.length,
      vacancy: p.headcount === null ? null : Math.max(0, p.headcount - holders.length),
      holders: holders.map((h) => ({ ...h.user, isPrimary: h.isPrimary, startDate: h.startDate, endDate: h.endDate })),
    }));
  }

  /** 汇报岗位不能形成环 */
  private async assertNoCycle(id: string | null, reportsToId: string | null) {
    let cur = reportsToId;
    for (let i = 0; cur && i < 50; i++) {
      if (cur === id) throw new BizException('validation.failed', 400, undefined, [{ path: 'reportsToId', message: 'reporting cycle' }]);
      cur = (await this.prisma.position.findUnique({ where: { id: cur }, select: { reportsToId: true } }))?.reportsToId ?? null;
    }
  }

  @Post()
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(positionSchema)) raw: z.infer<typeof positionSchema>) {
    if (!canManageOrg(u)) throw new BizException('common.forbidden', 403);
    let code = raw.code;
    if (!code) {
      const dept = await this.prisma.org.findUnique({ where: { id: raw.deptId }, select: { code: true } });
      if (!dept) throw new BizException('common.notFound', 404);
      code = await newPositionCode(this.prisma, dept.code);
    }
    const dto = fillNameEn({ ...raw, code });
    if (dto.roleCodes?.length && !hasPerm(u, 'system:role:assign')) throw new BizException('common.forbidden', 403);
    await this.assertNoCycle(null, dto.reportsToId);
    if (dto.roleCodes?.length) await assertPositionRolesFit(this.prisma, dto.deptId, dto.roleCodes);
    const row = await this.prisma.position.create({ data: { ...dto, headcount: dto.headcount ?? null, roleCodes: dto.roleCodes ?? [] } }).catch((e) => dup(e, 'code'));
    await this.audit.log(u.id, 'iam.position.create', `position:${row.id}`, dto);
    return row;
  }

  /** 修改岗位;默认角色变化需安全管理员权限,保存后同步全部任职人的角色 */
  @Put(':id')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(positionSchema)) raw: z.infer<typeof positionSchema>) {
    const old = await this.prisma.position.findUnique({ where: { id } });
    if (!old) throw new BizException('common.notFound', 404);
    const dto = fillNameEn({ ...raw, code: raw.code || old.code }, old);
    const rolesChanged = dto.roleCodes !== undefined && [...dto.roleCodes].sort().join() !== [...old.roleCodes].sort().join();
    const structural = !canManageOrg(u);
    if (rolesChanged && !hasPerm(u, 'system:role:assign')) throw new BizException('common.forbidden', 403);
    // 只有安全管理员权限的人只能改默认角色与归类(职责 / 层级)
    const classChanged = (dto.duty !== undefined && dto.duty !== old.duty) || (dto.level !== undefined && dto.level !== old.level);
    if (structural && !rolesChanged && !classChanged) throw new BizException('common.forbidden', 403);
    if (structural && classChanged && !hasPerm(u, 'system:role:assign')) throw new BizException('common.forbidden', 403);
    await this.assertNoCycle(id, dto.reportsToId);
    let warnings: Awaited<ReturnType<typeof SodService.assertNoBlock>> = [];
    // 岗位换了部门:原有默认角色也要符合新部门的职能
    if (!rolesChanged && dto.deptId && dto.deptId !== old.deptId) await assertPositionRolesFit(this.prisma, dto.deptId, old.roleCodes);
    if (rolesChanged) {
      // 不能改自己任职岗位的默认角色(防止给自己授权);超级管理员除外
      if (!u.permissions.includes('*') && await this.prisma.userPosition.count({ where: { userId: u.id, positionId: id } })) {
        throw new BizException('iam.selfGrant', 403, { position: old.nameZh });
      }
      await assertPositionRolesFit(this.prisma, dto.deptId ?? old.deptId, dto.roleCodes!);
      const holders = await this.prisma.userPosition.findMany({ where: { positionId: id }, select: { userId: true } });
      warnings = SodService.assertNoBlock(await this.sod.simulate(holders.map((h) => h.userId), { positions: new Map([[id, dto.roleCodes!]]) }));
    }
    // 只有安全管理员权限的人:改默认角色与归类(职责 / 层级);有组织管理权限的人:全部字段
    const data = structural ? { roleCodes: dto.roleCodes, duty: dto.duty, level: dto.level } : { ...dto, headcount: dto.headcount ?? null, roleCodes: dto.roleCodes ?? old.roleCodes };
    const synced = await this.prisma.$transaction(async (tx) => {
      await tx.position.update({ where: { id }, data }).catch((e) => dup(e, 'code'));
      if (rolesChanged || (!structural && old.isActive !== dto.isActive)) return this.org.syncPositionHolders(tx, id);
      if (old.nameZh !== dto.nameZh) await tx.user.updateMany({ where: { positions: { some: { positionId: id, isPrimary: true } } }, data: { position: dto.nameZh } });
      return 0;
    });
    await this.audit.log(u.id, 'iam.position.update', `position:${id}`, { ...dto, syncedUsers: synced, ...(warnings.length ? { warnings: warnings.map((w) => `${w.name}:${w.key}`) } : {}) });
    return { synced, warnings };
  }

  @Delete(':id')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    if (!canManageOrg(u)) throw new BizException('common.forbidden', 403);
    const [holders, reports] = await Promise.all([
      this.prisma.userPosition.count({ where: { positionId: id } }),
      this.prisma.position.count({ where: { reportsToId: id } }),
    ]);
    // 还有已审批待生效 / 审批中的调岗单、入职单要用这个岗位时也不能删
    const pending = await this.prisma.hrTransfer.count({ where: { toPositionId: id, appliedAt: null, status: { in: ['approving', 'approved'] } } })
      + await this.prisma.hrOnboard.count({ where: { positionId: id, createdUserId: null, status: { in: ['approving', 'approved'] } } });
    if (holders || reports || pending) throw new BizException('iam.positionInUse');
    await this.prisma.position.delete({ where: { id } });
    await this.audit.log(u.id, 'iam.position.delete', `position:${id}`);
    return true;
  }

  /**
   * 能开通某权限点的岗位(权限申请时给员工挑):岗位默认角色里有角色包含该权限点。
   * 只返回岗位名称与部门,不暴露角色细节;任何登录用户可查
   */
  @Get('/for-perm')
  async forPerm(@Query('perm') perm: string) {
    if (!perm || perm.length > 80) return [];
    const roles = await this.prisma.role.findMany({ select: { code: true, permissions: true } });
    const codes = roles.filter((r) => r.permissions.some((g) => g !== '*' && matchPerm(g, perm))).map((r) => r.code);
    if (!codes.length) return [];
    const rows = await this.prisma.position.findMany({
      where: { isActive: true, roleCodes: { hasSome: codes } },
      include: { dept: { select: { nameZh: true, nameEn: true } } },
      orderBy: [{ deptId: 'asc' }, { code: 'asc' }],
    });
    return rows.map((p) => ({ id: p.id, code: p.code, nameZh: p.nameZh, nameEn: p.nameEn, dept: p.dept }));
  }

  /** 调整某人的任职(人员维护直接改;正式的入职/调岗/离职走人事单据) */
  @Put('/assign/:userId')
  async assign(@CurrentUser() u: AuthUser, @Param('userId') userId: string,
    @Body(new ZodPipe(assignSchema)) dto: z.infer<typeof assignSchema>) {
    if (!canManageOrg(u)) throw new BizException('common.forbidden', 403);
    // 兼岗可带起止日期(临时授权);otherIds 为不限期的兼岗(兼容旧调用)
    const others = [...dto.otherIds.map((id) => ({ id, startDate: null, endDate: null })), ...dto.others];
    const dates = new Map(others.map((o) => [o.id, o]));
    const ids = [...new Set([...(dto.primaryId ? [dto.primaryId] : []), ...others.map((o) => o.id)])];
    for (const o of others) {
      if (o.startDate && o.endDate && o.endDate < o.startDate) throw new BizException('validation.failed', 400, undefined, [{ path: 'endDate', message: 'end before start' }]);
    }
    if (ids.length && (await this.prisma.position.count({ where: { id: { in: ids }, isActive: true } })) !== ids.length) {
      throw new BizException('validation.failed', 400, undefined, [{ path: 'positionIds', message: 'position not found' }]);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.userPosition.deleteMany({ where: { userId, positionId: { notIn: ids } } });
      for (const pid of ids) {
        const isPrimary = pid === dto.primaryId;
        const d = isPrimary ? undefined : dates.get(pid);
        const period = {
          ...(d?.startDate ? { startDate: new Date(d.startDate) } : {}),
          endDate: d?.endDate ? new Date(d.endDate) : null, // 主岗不设截止日
        };
        await tx.userPosition.upsert({
          where: { userId_positionId: { userId, positionId: pid } },
          create: { userId, positionId: pid, isPrimary, ...period },
          update: { isPrimary, ...period },
        });
      }
      const primary = dto.primaryId ? await tx.position.findUnique({ where: { id: dto.primaryId } }) : null;
      await tx.user.update({ where: { id: userId }, data: { position: primary?.nameZh ?? null } });
      await this.org.syncPositionRoles(tx, userId);
    });
    await this.audit.log(u.id, 'iam.position.assign', `user:${userId}`, dto);
    return true;
  }
}

// ---------------- 通讯录 ----------------

@Controller('iam/directory')
export class DirectoryController {
  constructor(private readonly prisma: PrismaService, private readonly stream: NotifyStreamService) {}

  /** 通讯录:组织树 + 在职人员(姓名、部门、岗位、电话、邮箱) */
  @Get()
  async directory(@Query('keyword') keyword?: string) {
    const kw = keyword?.trim().slice(0, 60);
    const [orgs, users] = await Promise.all([
      this.prisma.org.findMany({ orderBy: [{ type: 'asc' }, { sort: 'asc' }], select: { id: true, code: true, nameZh: true, nameEn: true, type: true, parentId: true, leaderId: true } }),
      this.prisma.user.findMany({
        where: {
          isActive: true,
          ...(kw ? { OR: [{ nameZh: { contains: kw } }, { nameEn: { contains: kw, mode: 'insensitive' } }, { username: { contains: kw, mode: 'insensitive' } }, { phone: { contains: kw } }, { position: { contains: kw } }] } : {}),
        },
        orderBy: { username: 'asc' },
        select: {
          id: true, username: true, nameZh: true, nameEn: true, deptId: true, phone: true, email: true, position: true,
          workStatus: true, workStatusNote: true,
          partTimeDepts: { select: { deptId: true } },
          positions: { select: { isPrimary: true, position: { select: { id: true, nameZh: true, nameEn: true, deptId: true } } } },
          roles: { select: { role: { select: { code: true } } } },
        },
      }),
    ]);
    // 只挂系统管理类角色(超级管理员、三员)的账号不是业务联系人,不进通讯录
    const SYSTEM_ROLES = ['super_admin', 'sysadmin', 'secadmin', 'auditor'];
    const people = users.filter((u) => !u.roles.length || u.roles.some((r) => !SYSTEM_ROLES.includes(r.role.code)));
    return {
      orgs,
      // 工作状态只对真实在线(登录且开着页面)的人返回;没返回状态 = 此人没上线
      users: people.map(({ partTimeDepts, positions, roles: _r, workStatus, workStatusNote, ...x }) => ({
        ...x,
        online: this.stream.isOnline(x.id),
        workStatus: this.stream.isOnline(x.id) ? workStatus : null,
        workStatusNote: this.stream.isOnline(x.id) ? workStatusNote : null,
        partTimeDeptIds: partTimeDepts.map((p) => p.deptId),
        positions: positions.map((p) => ({ ...p.position, isPrimary: p.isPrimary })).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)),
      })),
    };
  }
}

// ---------------- 印章台账 ----------------

export const SEAL_KINDS = ['company', 'contract', 'finance', 'legal', 'project'] as const;
const sealSchema = z.object({
  code, nameZh, nameEn,
  kind: z.enum(SEAL_KINDS),
  companyId: z.string().max(40).nullish().transform((v) => v || null),
  keeperPositionId: z.string().max(40).nullish().transform((v) => v || null),
  isActive: z.boolean().default(true),
  remark: optStr(500),
});

@Controller('office/seals')
export class SealController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** 印章列表(所有登录用户可读:用印申请选印章、看保管人) */
  @Get()
  async list() {
    const rows = await this.prisma.seal.findMany({ orderBy: [{ kind: 'asc' }, { code: 'asc' }] });
    const pos = await this.prisma.position.findMany({
      where: { id: { in: rows.map((r) => r.keeperPositionId).filter(Boolean) as string[] } },
      include: { holders: { where: { user: { isActive: true } }, include: { user: { select: { id: true, nameZh: true, nameEn: true } } } } },
    });
    return rows.map((r) => {
      const p = pos.find((x) => x.id === r.keeperPositionId);
      return { ...r, keeperPosition: p ? { id: p.id, code: p.code, nameZh: p.nameZh, nameEn: p.nameEn } : null, keepers: p?.holders.map((h) => h.user) ?? [] };
    });
  }

  @Post()
  @RequirePerm('office:seal:manage')
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(sealSchema)) dto: z.infer<typeof sealSchema>) {
    const row = await this.prisma.seal.create({ data: dto }).catch((e) => dup(e, 'code'));
    await this.audit.log(u.id, 'office.seal.create', `seal:${row.id}`, dto);
    return row;
  }

  @Put(':id')
  @RequirePerm('office:seal:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(sealSchema)) dto: z.infer<typeof sealSchema>) {
    await this.prisma.seal.update({ where: { id }, data: dto }).catch((e) => dup(e, 'code'));
    await this.audit.log(u.id, 'office.seal.update', `seal:${id}`, dto);
    return true;
  }
}

// ---------------- 员工证件 ----------------

export const EMPLOYEE_DOC_KINDS = ['passport', 'visa', 'work_permit', 'cerpac', 'residence', 'id_card', 'driver', 'other'] as const;
const employeeDocSchema = z.object({
  userId: z.string().min(1).max(40),
  kind: z.enum(EMPLOYEE_DOC_KINDS),
  docNo: z.string().trim().min(1).max(60),
  country: optStr(60),
  issuedAt: optDate,
  expiresAt: optDate,
  remark: optStr(500),
});

@Controller('hr/employee-documents')
export class EmployeeDocController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** 证件列表:人事看全部(可按人员 / 到期天数筛选),普通员工只看自己的 */
  @Get()
  async list(@CurrentUser() u: AuthUser, @Query('userId') userId?: string, @Query('expiringDays') expiringDays?: string) {
    const manage = hasPerm(u, 'hr:employee:manage');
    const days = Number(expiringDays);
    const where: Prisma.EmployeeDocumentWhereInput = {
      ...(manage ? (userId ? { userId } : {}) : { userId: u.id }),
      ...(Number.isFinite(days) && days > 0 ? { expiresAt: { lte: new Date(Date.now() + days * 864e5) } } : {}),
    };
    const rows = await this.prisma.employeeDocument.findMany({
      where, orderBy: [{ expiresAt: 'asc' }], take: 1000,
      include: { user: { select: { id: true, nameZh: true, nameEn: true, deptId: true, isActive: true } } },
    });
    const today = bizTodayDate();
    return rows.map((r) => ({ ...r, daysLeft: r.expiresAt ? Math.round((r.expiresAt.getTime() - today.getTime()) / 864e5) : null }));
  }

  @Post()
  @RequirePerm('hr:employee:manage')
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(employeeDocSchema)) dto: z.infer<typeof employeeDocSchema>) {
    if (dto.issuedAt && dto.expiresAt && dto.expiresAt < dto.issuedAt) throw new BizException('validation.failed', 400, undefined, [{ path: 'expiresAt', message: 'before issue date' }]);
    const row = await this.prisma.employeeDocument.create({ data: { ...dto, createdById: u.id } });
    await this.audit.log(u.id, 'hr.employee_doc.create', `employee_document:${row.id}`, { userId: dto.userId, kind: dto.kind });
    return row;
  }

  @Put(':id')
  @RequirePerm('hr:employee:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(employeeDocSchema)) dto: z.infer<typeof employeeDocSchema>) {
    if (dto.issuedAt && dto.expiresAt && dto.expiresAt < dto.issuedAt) throw new BizException('validation.failed', 400, undefined, [{ path: 'expiresAt', message: 'before issue date' }]);
    await this.prisma.employeeDocument.update({ where: { id }, data: dto });
    await this.audit.log(u.id, 'hr.employee_doc.update', `employee_document:${id}`, { kind: dto.kind });
    return true;
  }

  @Delete(':id')
  @RequirePerm('hr:employee:manage')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.prisma.employeeDocument.delete({ where: { id } });
    await this.audit.log(u.id, 'hr.employee_doc.delete', `employee_document:${id}`);
    return true;
  }
}
