// ============================================================
// 开通引导(首次使用):公司信息 → 行业与模块 → 部门 → 岗位与权限 → 人员 → 财务底座
//   进度按实际数据判断(不靠手工打勾);每步可「以后再做」;全部可随时回来继续。
//   状态存 Setting 'setup':{ state: pending | done, mode, skipped[], modulesConfirmed }。
//   没有这条设置 = 已完成(存量系统、演示库不弹引导);只有 seed:prod 全新初始化会写 pending。
// 见 docs/ARCHITECTURE.md §19
// ============================================================
import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { expandModules, INDUSTRY_KEYS, MODULE_KEYS } from '../../core/biz-modules';
import { AuditService } from '../../core/core.module';
import { DataScopeService } from '../../core/datascope';
import { OrgService } from '../../core/org';
import { FinanceModule } from '../finance/finance.module';
import { activateCurrency, FxFetchService } from '../finance/fx-fetch';
import { classifyPosition, DUTY_KEYS, FUNCTION_KEYS, LEVEL_KEYS, NEVER_RECOMMEND, recommendRoles } from '../iam/perm-recommend';
import { allocateUsername } from '../iam/username';
import { SettingsService, SystemModule } from '../system/system.module';
import { deptTemplates } from './setup-templates';

export const SETUP_KEY = 'setup';
export const STEP_KEYS = ['company', 'modules', 'depts', 'positions', 'people', 'finance'] as const;
type StepKey = typeof STEP_KEYS[number];
interface SetupState { state?: 'pending' | 'done'; mode?: 'recommended' | 'custom' | 'later'; skipped?: string[]; modulesConfirmed?: boolean }

const DEFAULT_COMPANY_NAME = '本公司';
const code = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_.-]+$/);
const name = z.string().trim().min(1).max(100);

function tempPassword() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  return Array.from({ length: 6 }, () => letters[randomInt(letters.length)]).join('') + digits[randomInt(digits.length)] + digits[randomInt(digits.length)];
}

const companySchema = z.object({
  nameZh: name, nameEn: z.string().trim().min(1).max(200), code,
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  baseCurrency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  startPeriod: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
});
const modulesSchema = z.object({
  industries: z.array(z.enum(INDUSTRY_KEYS as [string, ...string[]])).max(INDUSTRY_KEYS.length),
  modules: z.array(z.enum(MODULE_KEYS as [string, ...string[]])).max(MODULE_KEYS.length),
});
const deptsSchema = z.object({
  depts: z.array(z.object({ code, nameZh: name, nameEn: z.string().trim().min(1).max(200), function: z.enum(FUNCTION_KEYS as [string, ...string[]]).nullish() })).min(1).max(100),
});
const positionsSchema = z.object({
  positions: z.array(z.object({
    deptId: z.string().min(1).max(40), code, nameZh: name, nameEn: z.string().trim().min(1).max(200),
    duty: z.enum(DUTY_KEYS as [string, ...string[]]).nullish(), level: z.enum(LEVEL_KEYS as [string, ...string[]]).nullish(),
  })).min(1).max(300),
});
const leadersSchema = z.object({ items: z.array(z.object({ deptId: z.string().min(1).max(40), leaderId: z.string().max(40).nullish() })).min(1).max(200) });
const personSchema = z.object({
  nameZh: name, nameEn: z.string().trim().min(1).max(200),
  email: z.union([z.email(), z.literal('')]).nullish(),
  deptId: z.string().min(1).max(40), positionId: z.string().min(1).max(40),
  /** 同时设为本部门负责人 */
  asLeader: z.boolean().default(false),
});
const stepSchema = z.object({ key: z.enum(STEP_KEYS), skipped: z.boolean() });
const modeSchema = z.object({ mode: z.enum(['recommended', 'custom', 'later']) });

/** 引导只给能管组织的人(超级管理员 / 系统管理员) */
const canSetup = (u: AuthUser) => hasPerm(u, 'system:org:manage');

@Controller('setup')
class SetupController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly dataScope: DataScopeService,
    private readonly org: OrgService,
    private readonly fx: FxFetchService,
  ) {}

  private async state(): Promise<SetupState> {
    const row = await this.prisma.setting.findUnique({ where: { key: SETUP_KEY } });
    return row ? (row.value as SetupState) : { state: 'done' };
  }

  private async saveState(patch: Partial<SetupState>, userId: string) {
    await this.settings.set(SETUP_KEY, { ...(await this.state()), ...patch }, userId);
  }

  /** 引导针对的公司 = 第一家顶级公司(集团的子公司在组织架构里用「新增公司」向导建) */
  private async rootCompany() {
    const co = await this.prisma.org.findFirst({ where: { type: 'company', parentId: null }, orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
    if (!co) throw new BizException('common.notFound', 404);
    return co;
  }

  private async rootBook(companyId: string) {
    return this.prisma.accountBook.findFirst({ where: { companyId, isDefault: true }, orderBy: { code: 'asc' } });
  }

  /** 公司下的全部部门 id(含下级) */
  private async deptsOf(companyId: string) {
    const all = await this.dataScope.descendants([companyId]);
    return this.prisma.org.findMany({ where: { id: { in: all }, type: 'dept' }, orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
  }

  /** 进度:每步完成与否按实际数据判断 */
  @Get('status')
  async status(@CurrentUser() u: AuthUser) {
    const st = await this.state();
    if (!canSetup(u)) return { needed: false, state: st.state ?? 'done' };
    const co = await this.rootCompany();
    const [book, depts, positions, banks] = await Promise.all([
      this.rootBook(co.id), this.deptsOf(co.id),
      this.prisma.position.findMany({ where: { isActive: true }, select: { roleCodes: true } }),
      this.prisma.bankAccount.count({ where: { isActive: true } }),
    ]);
    const adminRoleUsers = await this.prisma.userRole.findMany({ where: { role: { code: { in: NEVER_RECOMMEND } } }, select: { userId: true, role: { select: { code: true } } } });
    const adminIds = new Set(adminRoleUsers.map((r) => r.userId));
    const people = await this.prisma.user.count({ where: { isActive: true, id: { notIn: [...adminIds] } } });
    const threeAdmins = ['sysadmin', 'secadmin', 'auditor'].filter((c) => adminRoleUsers.some((r) => r.role.code === c)).length;
    const noLeader = depts.filter((d) => !d.leaderId).length;
    const noRoles = positions.filter((p) => !p.roleCodes.length).length;
    const done: Record<StepKey, boolean> = {
      company: !!co.country && !!book?.baseCurrency && co.nameZh !== DEFAULT_COMPANY_NAME,
      modules: !!st.modulesConfirmed || co.modules.length > 0,
      depts: depts.length > 0,
      positions: positions.length > 0 && noRoles === 0,
      people: people > 0 && depts.length > 0 && noLeader === 0,
      finance: !!book?.baseCurrency && banks > 0,
    };
    const skipped = st.skipped ?? [];
    const steps = STEP_KEYS.map((key) => ({ key, done: done[key], skipped: !done[key] && skipped.includes(key) }));
    return {
      needed: st.state === 'pending', state: st.state ?? 'done', mode: st.mode ?? null,
      doneCount: steps.filter((s) => s.done).length, total: steps.length, steps,
      company: { id: co.id, code: co.code, nameZh: co.nameZh, nameEn: co.nameEn, country: co.country, industries: co.industries, modules: co.modules },
      book: book ? { id: book.id, code: book.code, baseCurrency: book.baseCurrency, startPeriod: book.startPeriod } : null,
      counts: { depts: depts.length, positions: positions.length, positionsWithoutRoles: noRoles, people, deptsWithoutLeader: noLeader, threeAdmins, bankAccounts: banks },
    };
  }

  @Post('mode')
  @RequirePerm('system:org:manage')
  async mode(@CurrentUser() u: AuthUser, @Body(new ZodPipe(modeSchema)) dto: z.infer<typeof modeSchema>) {
    await this.saveState({ mode: dto.mode }, u.id);
    await this.audit.log(u.id, 'setup.mode', undefined, dto);
    return true;
  }

  @Post('step')
  @RequirePerm('system:org:manage')
  async step(@CurrentUser() u: AuthUser, @Body(new ZodPipe(stepSchema)) dto: z.infer<typeof stepSchema>) {
    const skipped = new Set((await this.state()).skipped ?? []);
    if (dto.skipped) skipped.add(dto.key); else skipped.delete(dto.key);
    await this.saveState({ skipped: [...skipped] }, u.id);
    return true;
  }

  @Post('finish')
  @RequirePerm('system:org:manage')
  async finish(@CurrentUser() u: AuthUser) {
    await this.saveState({ state: 'done' }, u.id);
    await this.audit.log(u.id, 'setup.finish');
    return true;
  }

  /** 重新打开引导(以后加公司、加模块时回来用) */
  @Post('reopen')
  @RequirePerm('system:org:manage')
  async reopen(@CurrentUser() u: AuthUser) {
    await this.saveState({ state: 'pending' }, u.id);
    return true;
  }

  /** ① 公司信息:名称、国家、本位币、启用期间;本位币与启用期间同步到公司默认帐套 */
  @Post('company')
  @RequirePerm('system:org:manage')
  async company(@CurrentUser() u: AuthUser, @Body(new ZodPipe(companySchema)) dto: z.infer<typeof companySchema>) {
    const co = await this.rootCompany();
    const book = await this.rootBook(co.id);
    const currency = await this.prisma.currency.findUnique({ where: { code: dto.baseCurrency } });
    if (!currency) throw new BizException('setup.currencyUnknown', 400, { code: dto.baseCurrency });
    // 帐套已经有凭证时不能再改本位币 / 启用期间(会让历史账失真)
    if (book && (book.baseCurrency !== dto.baseCurrency || book.startPeriod !== dto.startPeriod) && await this.prisma.voucher.count({ where: { bookId: book.id } })) {
      throw new BizException('setup.bookInUse', 400);
    }
    const taken = dto.code !== co.code && await this.prisma.org.findUnique({ where: { code: dto.code } });
    if (taken) throw new BizException('iam.codeTaken', 400);
    let activated = false;
    await this.prisma.$transaction(async (tx) => {
      await tx.org.update({ where: { id: co.id }, data: { nameZh: dto.nameZh, nameEn: dto.nameEn, code: dto.code, country: dto.country } });
      activated = await activateCurrency(tx, dto.baseCurrency);
      const data = { baseCurrency: dto.baseCurrency, startPeriod: dto.startPeriod, jurisdiction: dto.country, nameZh: `${dto.nameZh}帐套`, nameEn: `${dto.nameEn} Ledger` };
      if (book) await tx.accountBook.update({ where: { id: book.id }, data });
      else await tx.accountBook.create({ data: { ...data, code: dto.code, type: 'company', isDefault: true, companyId: co.id } });
    });
    if (activated) this.fx.triggerAsync(`setup ${dto.code}`);
    this.dataScope.invalidateOrgs();
    await this.audit.log(u.id, 'setup.company', `org:${co.id}`, dto);
    return true;
  }

  /** ② 行业与模块(依赖自动补齐;空 = 只用常开功能,也算确认过) */
  @Post('modules')
  @RequirePerm('system:org:manage')
  async modules(@CurrentUser() u: AuthUser, @Body(new ZodPipe(modulesSchema)) dto: z.infer<typeof modulesSchema>) {
    const co = await this.rootCompany();
    const modules = expandModules(dto.modules);
    await this.prisma.org.update({ where: { id: co.id }, data: { industries: dto.industries, modules } });
    await this.saveState({ modulesConfirmed: true }, u.id);
    await this.audit.log(u.id, 'setup.modules', `org:${co.id}`, { industries: dto.industries, modules, before: co.modules });
    return { modules };
  }

  /** ③④ 推荐的部门与岗位(按公司已开通模块),标出已建的 */
  @Get('templates')
  @RequirePerm('system:org:manage')
  async templates() {
    const co = await this.rootCompany();
    const rolePerms = new Map((await this.prisma.role.findMany({ select: { code: true, permissions: true } })).map((r) => [r.code, r.permissions]));
    const tpl = deptTemplates(co.modules);
    const orgCodes = new Set((await this.prisma.org.findMany({ where: { code: { in: tpl.map((t) => t.code) } }, select: { code: true } })).map((o) => o.code));
    const posCodes = new Set((await this.prisma.position.findMany({ where: { code: { in: tpl.flatMap((t) => t.positions.map((x) => x.code)) } }, select: { code: true } })).map((x) => x.code));
    return tpl.map((d) => ({
      ...d, exists: orgCodes.has(d.code),
      positions: d.positions.map((x) => ({ ...x, exists: posCodes.has(x.code), roles: recommendRoles({ fn: d.function, duty: x.duty, level: x.level }, rolePerms, co.modules).roles })),
    }));
  }

  /** ③ 建部门(挂在公司下;编码已存在的跳过) */
  @Post('depts')
  @RequirePerm('system:org:manage')
  async depts(@CurrentUser() u: AuthUser, @Body(new ZodPipe(deptsSchema)) dto: z.infer<typeof deptsSchema>) {
    const co = await this.rootCompany();
    const existing = new Set((await this.prisma.org.findMany({ where: { code: { in: dto.depts.map((d) => d.code) } }, select: { code: true } })).map((o) => o.code));
    const fresh = dto.depts.filter((d) => !existing.has(d.code));
    await this.prisma.$transaction(fresh.map((d, i) => this.prisma.org.create({
      data: { code: d.code, nameZh: d.nameZh, nameEn: d.nameEn, type: 'dept', parentId: co.id, function: d.function ?? null, sort: (i + 1) * 10 },
    })));
    this.dataScope.invalidateOrgs();
    await this.audit.log(u.id, 'setup.depts', `org:${co.id}`, { created: fresh.map((d) => d.code), skipped: [...existing] });
    return { created: fresh.length, skipped: existing.size };
  }

  /** ④ 建岗位:默认角色按「部门职能 + 职责 + 层级」推荐(有分配角色权限才写入,三员分立) */
  @Post('positions')
  @RequirePerm('system:org:manage')
  async positions(@CurrentUser() u: AuthUser, @Body(new ZodPipe(positionsSchema)) dto: z.infer<typeof positionsSchema>) {
    const co = await this.rootCompany();
    const allowed = new Set((await this.deptsOf(co.id)).map((d) => d.id));
    const deptRows = await this.prisma.org.findMany({ where: { id: { in: [...new Set(dto.positions.map((x) => x.deptId))] } }, select: { id: true, function: true } });
    const fnOf = new Map(deptRows.map((d) => [d.id, d.function]));
    if (dto.positions.some((x) => !allowed.has(x.deptId))) throw new BizException('setup.deptNotInCompany', 400);
    const rolePerms = new Map((await this.prisma.role.findMany({ select: { code: true, permissions: true } })).map((r) => [r.code, r.permissions]));
    const canRoles = hasPerm(u, 'system:role:assign');
    const existing = new Set((await this.prisma.position.findMany({ where: { code: { in: dto.positions.map((x) => x.code) } }, select: { code: true } })).map((x) => x.code));
    const fresh = dto.positions.filter((x) => !existing.has(x.code));
    await this.prisma.$transaction(fresh.map((x, i) => {
      // 职责 / 层级没选:按岗位名称(结合部门职能)自动判断,判断结果一并保存
      const guess = classifyPosition(x.nameZh, x.nameEn, fnOf.get(x.deptId));
      const duty = x.duty ?? guess.duty ?? null;
      const level = x.level ?? guess.level;
      return this.prisma.position.create({
        data: {
          code: x.code, nameZh: x.nameZh, nameEn: x.nameEn, deptId: x.deptId, duty, level, sort: (i + 1) * 10,
          roleCodes: canRoles ? recommendRoles({ fn: fnOf.get(x.deptId), duty, level }, rolePerms, co.modules).roles : [],
        },
      });
    }));
    await this.audit.log(u.id, 'setup.positions', `org:${co.id}`, { created: fresh.map((x) => x.code), skipped: [...existing], rolesApplied: canRoles });
    return { created: fresh.length, skipped: existing.size, rolesApplied: canRoles };
  }

  /** ⑤ 加一个人:建账号(7 位编号、临时密码,首次登录须改)、设主岗(角色随岗位带出),可同时设为部门负责人 */
  @Post('person')
  @RequirePerm('system:user:manage')
  async person(@CurrentUser() u: AuthUser, @Body(new ZodPipe(personSchema)) dto: z.infer<typeof personSchema>) {
    const pos = await this.prisma.position.findUnique({ where: { id: dto.positionId } });
    if (!pos || pos.deptId !== dto.deptId) throw new BizException('setup.positionNotInDept', 400);
    const plain = tempPassword();
    const username = await allocateUsername(this.prisma);
    const user = await this.prisma.$transaction(async (tx) => {
      const row = await tx.user.create({
        data: { username, nameZh: dto.nameZh, nameEn: dto.nameEn, email: dto.email || null, deptId: dto.deptId, position: pos.nameZh, passwordHash: await bcrypt.hash(plain, 10), mustChangePwd: true },
      });
      await this.org.setPrimaryPosition(tx, row.id, pos.id);
      if (dto.asLeader) await tx.org.update({ where: { id: dto.deptId }, data: { leaderId: row.id } });
      return row;
    });
    this.dataScope.invalidateOrgs();
    await this.audit.log(u.id, 'setup.person', `user:${user.id}`, { username, deptId: dto.deptId, positionId: dto.positionId, asLeader: dto.asLeader });
    return { id: user.id, username, tempPassword: plain };
  }

  /** ⑤ 部门负责人 */
  @Post('leaders')
  @RequirePerm('system:org:manage')
  async leaders(@CurrentUser() u: AuthUser, @Body(new ZodPipe(leadersSchema)) dto: z.infer<typeof leadersSchema>) {
    for (const i of dto.items) await this.prisma.org.update({ where: { id: i.deptId }, data: { leaderId: i.leaderId || null } });
    this.dataScope.invalidateOrgs();
    await this.audit.log(u.id, 'setup.leaders', undefined, { items: dto.items });
    return true;
  }

  /** ⑤ 一键建三员账号(系统 / 安全 / 审计管理员各一个,已有人担任的跳过);临时密码只返回这一次 */
  @Post('admins')
  @RequirePerm('system:user:manage')
  async admins(@CurrentUser() u: AuthUser) {
    if (!u.permissions.includes('*')) throw new BizException('common.forbidden', 403);
    const co = await this.rootCompany();
    const out: { role: string; username: string; tempPassword: string }[] = [];
    for (const [roleCode, nameZh, nameEn] of [['sysadmin', '系统管理员', 'System Administrator'], ['secadmin', '安全管理员', 'Security Administrator'], ['auditor', '审计管理员', 'Auditor']] as const) {
      const role = await this.prisma.role.findUnique({ where: { code: roleCode } });
      if (!role || await this.prisma.userRole.count({ where: { roleId: role.id, user: { isActive: true } } })) continue;
      const plain = tempPassword();
      const username = await allocateUsername(this.prisma);
      await this.prisma.user.create({
        data: { username, nameZh, nameEn, deptId: co.id, passwordHash: await bcrypt.hash(plain, 10), mustChangePwd: true, roles: { create: [{ roleId: role.id, source: 'manual' }] } },
      });
      out.push({ role: roleCode, username, tempPassword: plain });
    }
    await this.audit.log(u.id, 'setup.admins', undefined, { created: out.map((x) => `${x.role}:${x.username}`) });
    return out;
  }
}

@Module({ imports: [SystemModule, FinanceModule], controllers: [SetupController] })
export class SetupModule {}
