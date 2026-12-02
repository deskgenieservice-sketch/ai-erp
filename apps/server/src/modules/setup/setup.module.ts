// ============================================================
// 开通引导(首次使用)
//   推荐开通(默认):POST /setup/quick 只要公司名称 + 国家 + 行业,一次装好公司 / 帐套(本位币按国家、启用期间=本月)/
//     模块 / 推荐部门与岗位(带默认角色);随后 POST /setup/people 粘贴名单批量建人。其余(银行、期初等)用到时再设,
//     全部可在后台改(组织架构、岗位、编码规则、财务设置)。
//   逐项设置(高级):公司信息 → 行业与模块 → 部门 → 岗位与权限 → 人员 → 财务底座,每步可「以后再做」。
//   部门 / 岗位 / 人员:英文名选填(空 = 用中文名)、编码可不填(见 core/auto-naming.ts)。
//   进度按实际数据判断(不靠手工打勾);全部可随时回来继续。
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
import { expandModules, INDUSTRY_KEYS, MODULE_KEYS, modulesForIndustries } from '../../core/biz-modules';
import { fillNameEn, newDeptCode, newPositionCode, optCode, optNameEn } from '../../core/auto-naming';
import { createCompanyWithBook, newCompanyCode } from '../../core/company';
import { bizToday } from '../../core/biz-date';
import { COUNTRY_CURRENCY, currencyOfCountry } from '../../core/country';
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
const name = z.string().trim().min(1).max(100);

function tempPassword() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  return Array.from({ length: 6 }, () => letters[randomInt(letters.length)]).join('') + digits[randomInt(digits.length)] + digits[randomInt(digits.length)];
}

const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/);
const industries = z.array(z.enum(INDUSTRY_KEYS as [string, ...string[]])).max(INDUSTRY_KEYS.length);
/** 英文名、编码选填;本位币不填按国家带出,启用期间不填 = 本月 */
const companySchema = z.object({
  nameZh: name, nameEn: optNameEn(200), code: optCode,
  country,
  baseCurrency: z.union([z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/), z.literal('')]).optional().default(''),
  startPeriod: z.union([z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), z.literal('')]).optional().default(''),
});
/** 下属公司(一次建好集团):各自独立帐套,编码不填 = 国家代码 + 序号(NG01) */
const subsidiarySchema = z.object({ nameZh: name, nameEn: optNameEn(200), code: optCode, country, industries: industries.min(1) });
/** 推荐开通:公司名称 + 国家 + 行业,其余全按推荐;可同时列出下属公司 */
const quickSchema = z.object({
  nameZh: name, nameEn: optNameEn(200), country, industries: industries.min(1),
  subsidiaries: z.array(subsidiarySchema).max(20).default([]),
});
const companyTplSchema = z.object({ companyId: z.string().min(1).max(40) });
const modulesSchema = z.object({
  industries,
  modules: z.array(z.enum(MODULE_KEYS as [string, ...string[]])).max(MODULE_KEYS.length),
});
const deptsSchema = z.object({
  depts: z.array(z.object({ code: optCode, nameZh: name, nameEn: optNameEn(200), function: z.enum(FUNCTION_KEYS as [string, ...string[]]).nullish() })).min(1).max(100),
});
const positionsSchema = z.object({
  positions: z.array(z.object({
    deptId: z.string().min(1).max(40), code: optCode, nameZh: name, nameEn: optNameEn(200),
    duty: z.enum(DUTY_KEYS as [string, ...string[]]).nullish(), level: z.enum(LEVEL_KEYS as [string, ...string[]]).nullish(),
  })).min(1).max(300),
});
const leadersSchema = z.object({ items: z.array(z.object({ deptId: z.string().min(1).max(40), leaderId: z.string().max(40).nullish() })).min(1).max(200) });
const personSchema = z.object({
  nameZh: name, nameEn: optNameEn(200),
  email: z.union([z.email(), z.literal('')]).nullish(),
  /** 岗位不选 = 部门里的第一个普通岗位(没有就取第一个岗位) */
  deptId: z.string().min(1).max(40), positionId: z.string().max(40).nullish(),
  /** 同时设为本部门负责人;不勾时选了负责人级岗位且部门还没负责人,也自动设上 */
  asLeader: z.boolean().default(false),
});
/** 批量加人(粘贴名单) */
const peopleSchema = z.object({ items: z.array(personSchema).min(1).max(200) });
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
      // 负责人、银行账户不再卡完成:缺的在后台提示,用到时再设
      people: people > 0,
      finance: !!book?.baseCurrency,
    };
    const skipped = st.skipped ?? [];
    const steps = STEP_KEYS.map((key) => ({ key, done: done[key], skipped: !done[key] && skipped.includes(key) }));
    // 下属公司(直属顶级公司的公司):各自帐套本位币与部门数,推荐开通完成页展示
    const subRows = await this.prisma.org.findMany({ where: { type: 'company', parentId: co.id }, orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
    const subsidiaries = await Promise.all(subRows.map(async (s) => {
      const [b, ds] = await Promise.all([this.rootBook(s.id), this.deptsOf(s.id)]);
      return { id: s.id, code: s.code, nameZh: s.nameZh, nameEn: s.nameEn, country: s.country, baseCurrency: b?.baseCurrency ?? null, depts: ds.length };
    }));
    return {
      needed: st.state === 'pending', state: st.state ?? 'done', mode: st.mode ?? null,
      doneCount: steps.filter((s) => s.done).length, total: steps.length, steps,
      company: { id: co.id, code: co.code, nameZh: co.nameZh, nameEn: co.nameEn, country: co.country, industries: co.industries, modules: co.modules },
      book: book ? { id: book.id, code: book.code, baseCurrency: book.baseCurrency, startPeriod: book.startPeriod } : null,
      subsidiaries,
      /** 推荐开通的国家下拉:收录了默认本位币的国家 */
      countries: Object.entries(COUNTRY_CURRENCY).map(([code, currency]) => ({ code, currency })),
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

  // ---------------- 推荐开通 ----------------

  /**
   * 推荐开通:公司名称 + 国家 + 行业 → 公司 / 帐套 / 模块 / 推荐部门与岗位(带默认角色)一次装好;重复调用只补没建的。
   * 下属公司(一次建好集团):挂在顶级公司下,各建独立帐套(本位币按各自国家),部门岗位按各自行业推荐,编码加公司编码前缀。
   */
  @Post('quick')
  @RequirePerm('system:org:manage')
  async quick(@CurrentUser() u: AuthUser, @Body(new ZodPipe(quickSchema)) dto: z.infer<typeof quickSchema>) {
    // 下属公司编码先查重(手填的不能和别的组织 / 本批重复),全部通过再动库
    const given = dto.subsidiaries.map((s) => s.code.toUpperCase()).filter(Boolean);
    if (new Set(given).size !== given.length) throw new BizException('iam.codeTaken', 400);
    await this.applyCompany(u, { nameZh: dto.nameZh, nameEn: dto.nameEn, code: '', country: dto.country, baseCurrency: '', startPeriod: '' });
    const co = await this.rootCompany();
    const modules = expandModules(modulesForIndustries(dto.industries));
    await this.prisma.org.update({ where: { id: co.id }, data: { industries: dto.industries, modules } });
    await this.saveState({ mode: 'recommended', modulesConfirmed: true }, u.id);
    const r = await this.installTemplates(u, co.id, modules, '');
    const subs = [];
    for (const s of dto.subsidiaries) subs.push(await this.ensureSubsidiary(u, co.id, s));
    const book = await this.rootBook(co.id);
    await this.audit.log(u.id, 'setup.quick', `org:${co.id}`, { ...dto, modules, depts: r.depts, positions: r.positions, subsidiaries: subs.map((x) => ({ code: x.code, created: x.created, depts: x.depts, positions: x.positions })) });
    return { modules, depts: r.depts, positions: r.positions, rolesApplied: r.rolesApplied, baseCurrency: book?.baseCurrency ?? null, startPeriod: book?.startPeriod ?? null, subsidiaries: subs };
  }

  /**
   * 按推荐给某家公司建部门与岗位(已建的编码跳过,默认角色按职能 / 职责 / 层级推荐)。
   * prefix:下属公司用自己的编码做前缀(NG01-FIN、NG01-FIN-MGR),避免和母公司的 FIN / FIN-MGR 撞号;顶级公司不加。
   */
  private async installTemplates(u: AuthUser, companyId: string, modules: string[], prefix: string) {
    const code = (c: string) => (prefix ? `${prefix}-${c}` : c);
    const tpl = deptTemplates(modules).map((t) => ({ ...t, code: code(t.code), positions: t.positions.map((x) => ({ ...x, code: code(x.code) })) }));
    const d = await this.createDepts(companyId, tpl.map(({ code: c, nameZh, nameEn, function: fn }) => ({ code: c, nameZh, nameEn, function: fn })));
    const byCode = new Map((await this.deptsOf(companyId)).map((x) => [x.code, x.id]));
    const pos = tpl.flatMap((t) => (byCode.has(t.code) ? t.positions.map((x) => ({ deptId: byCode.get(t.code)!, code: x.code, nameZh: x.nameZh, nameEn: x.nameEn, duty: x.duty, level: x.level })) : []));
    const p = pos.length ? await this.createPositions(u, companyId, pos) : { created: 0, skipped: 0, rolesApplied: hasPerm(u, 'system:role:assign') };
    return { depts: d.created, positions: p.created, rolesApplied: p.rolesApplied };
  }

  /** 下属公司:已有(同一上级下编码相同,或没填编码时中文名相同)就沿用只补部门岗位,没有就建公司 + 独立帐套 */
  private async ensureSubsidiary(u: AuthUser, parentId: string, s: z.infer<typeof subsidiarySchema>) {
    const modules = expandModules(modulesForIndustries(s.industries));
    const want = s.code.toUpperCase();
    let co = await this.prisma.org.findFirst({ where: { type: 'company', parentId, ...(want ? { code: want } : { nameZh: s.nameZh }) } });
    const created = !co;
    if (!co) {
      if (want && await this.prisma.org.findUnique({ where: { code: want } })) throw new BizException('iam.codeTaken', 400);
      const code = want || await newCompanyCode(this.prisma, s.country);
      const sort = (await this.prisma.org.count({ where: { parentId, type: 'company' } }) + 1) * 10;
      const r = await this.prisma.$transaction((tx) => createCompanyWithBook(tx, {
        ...fillNameEn({ nameZh: s.nameZh, nameEn: s.nameEn }), code, country: s.country, industries: s.industries, modules, parentId, sort,
      }));
      if (r.activated) this.fx.triggerAsync(`setup ${code}`);
      this.dataScope.invalidateOrgs();
      co = r.org;
    }
    const t = await this.installTemplates(u, co.id, co.modules, co.code);
    const book = await this.rootBook(co.id);
    return { id: co.id, code: co.code, nameZh: co.nameZh, created, baseCurrency: book?.baseCurrency ?? null, ...t };
  }

  /** 新增公司向导「同时按推荐建部门与岗位」:顶级公司不加前缀,下属公司用公司编码做前缀 */
  @Post('company-templates')
  @RequirePerm('system:org:manage')
  async companyTemplates(@CurrentUser() u: AuthUser, @Body(new ZodPipe(companyTplSchema)) dto: z.infer<typeof companyTplSchema>) {
    const co = await this.prisma.org.findFirst({ where: { id: dto.companyId, type: 'company' } });
    if (!co) throw new BizException('common.notFound', 404);
    const r = await this.installTemplates(u, co.id, co.modules, co.parentId ? co.code : '');
    await this.audit.log(u.id, 'setup.companyTemplates', `org:${co.id}`, r);
    return r;
  }

  // ---------------- 逐项设置 ----------------

  /** ① 公司信息:名称、国家、本位币、启用期间;本位币与启用期间同步到公司默认帐套 */
  @Post('company')
  @RequirePerm('system:org:manage')
  async company(@CurrentUser() u: AuthUser, @Body(new ZodPipe(companySchema)) dto: z.infer<typeof companySchema>) {
    await this.applyCompany(u, dto);
    return true;
  }

  /** 写公司信息与默认帐套;英文名空 = 中文名,编码空 = 不变,本位币空 = 按国家,启用期间空 = 帐套原值或本月 */
  private async applyCompany(u: AuthUser, raw: z.infer<typeof companySchema>) {
    const co = await this.rootCompany();
    const book = await this.rootBook(co.id);
    const baseCurrency = raw.baseCurrency || currencyOfCountry(raw.country) || '';
    if (!baseCurrency) throw new BizException('validation.failed', 400, undefined, [{ path: 'baseCurrency', message: 'required' }]);
    const dto = fillNameEn({ ...raw, code: raw.code || co.code, baseCurrency, startPeriod: raw.startPeriod || book?.startPeriod || bizToday().slice(0, 7) });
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

  /** ③ 建部门(挂在公司下;编码已存在的跳过,编码空的按编码规则生成) */
  @Post('depts')
  @RequirePerm('system:org:manage')
  async depts(@CurrentUser() u: AuthUser, @Body(new ZodPipe(deptsSchema)) dto: z.infer<typeof deptsSchema>) {
    const co = await this.rootCompany();
    const r = await this.createDepts(co.id, dto.depts);
    await this.audit.log(u.id, 'setup.depts', `org:${co.id}`, r.log);
    return { created: r.created, skipped: r.skipped };
  }

  private async createDepts(companyId: string, list: z.infer<typeof deptsSchema>['depts']) {
    const given = list.map((d) => d.code).filter(Boolean);
    const existing = new Set((await this.prisma.org.findMany({ where: { code: { in: given } }, select: { code: true } })).map((o) => o.code));
    const fresh = list.filter((d) => !d.code || !existing.has(d.code));
    // 编码空的先取号(取号本身不在事务里,失败只会跳号,不影响数据)
    const rows = [];
    for (const d of fresh) rows.push(fillNameEn({ ...d, code: d.code || await newDeptCode(this.prisma) }));
    const base = await this.prisma.org.count({ where: { parentId: companyId, type: 'dept' } });
    await this.prisma.$transaction(rows.map((d, i) => this.prisma.org.create({
      data: { code: d.code, nameZh: d.nameZh, nameEn: d.nameEn, type: 'dept', parentId: companyId, function: d.function ?? null, sort: (base + i + 1) * 10 },
    })));
    this.dataScope.invalidateOrgs();
    return { created: rows.length, skipped: existing.size, log: { created: rows.map((d) => d.code), skipped: [...existing] } };
  }

  /** ④ 建岗位:默认角色按「部门职能 + 职责 + 层级」推荐(有分配角色权限才写入,三员分立) */
  @Post('positions')
  @RequirePerm('system:org:manage')
  async positions(@CurrentUser() u: AuthUser, @Body(new ZodPipe(positionsSchema)) dto: z.infer<typeof positionsSchema>) {
    const co = await this.rootCompany();
    return this.createPositions(u, co.id, dto.positions);
  }

  private async createPositions(u: AuthUser, companyId: string, list: z.infer<typeof positionsSchema>['positions']) {
    const co = await this.prisma.org.findUniqueOrThrow({ where: { id: companyId } });
    const allowed = new Set((await this.deptsOf(co.id)).map((d) => d.id));
    if (list.some((x) => !allowed.has(x.deptId))) throw new BizException('setup.deptNotInCompany', 400);
    const deptRows = await this.prisma.org.findMany({ where: { id: { in: [...new Set(list.map((x) => x.deptId))] } }, select: { id: true, code: true, function: true } });
    const fnOf = new Map(deptRows.map((d) => [d.id, d.function]));
    const codeOf = new Map(deptRows.map((d) => [d.id, d.code]));
    const rolePerms = new Map((await this.prisma.role.findMany({ select: { code: true, permissions: true } })).map((r) => [r.code, r.permissions]));
    const canRoles = hasPerm(u, 'system:role:assign');
    const given = list.map((x) => x.code).filter(Boolean);
    const existing = new Set((await this.prisma.position.findMany({ where: { code: { in: given } }, select: { code: true } })).map((x) => x.code));
    const taken = new Set(given);
    const fresh = [];
    for (const x of list) {
      if (x.code && existing.has(x.code)) continue;
      fresh.push(fillNameEn({ ...x, code: x.code || await newPositionCode(this.prisma, codeOf.get(x.deptId)!, taken) }));
    }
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

  // ---------------- 人员 ----------------

  /** ⑤ 加一个人:建账号(7 位编号、临时密码,首次登录须改)、设主岗(角色随岗位带出),可同时设为部门负责人 */
  @Post('person')
  @RequirePerm('system:user:manage')
  async person(@CurrentUser() u: AuthUser, @Body(new ZodPipe(personSchema)) dto: z.infer<typeof personSchema>) {
    const [r] = await this.createPeople(u, [dto]);
    return { id: r.id, username: r.username, tempPassword: r.tempPassword };
  }

  /** 批量加人(推荐开通的「粘贴名单」):每人建账号与临时密码;临时密码只返回这一次 */
  @Post('people')
  @RequirePerm('system:user:manage')
  async people(@CurrentUser() u: AuthUser, @Body(new ZodPipe(peopleSchema)) dto: z.infer<typeof peopleSchema>) {
    return this.createPeople(u, dto.items);
  }

  /**
   * 先整批校验(部门属于本公司、岗位属于该部门),全部通过才逐个建账号。
   * 岗位没选:取部门里第一个非负责人岗位,没有就取第一个岗位,部门一个岗位都没有则只挂部门(无默认角色)。
   * 负责人:勾了 asLeader,或岗位是负责人级且该部门还没负责人(同批里先到先得)。
   */
  private async createPeople(u: AuthUser, items: z.infer<typeof personSchema>[]) {
    const co = await this.rootCompany();
    const depts = new Map((await this.deptsOf(co.id)).map((d) => [d.id, d]));
    const positions = await this.prisma.position.findMany({ where: { deptId: { in: [...depts.keys()] }, isActive: true }, orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
    const plan = items.map((it, i) => {
      const dept = depts.get(it.deptId);
      if (!dept) throw new BizException('setup.deptNotInCompany', 400, { row: i + 1 });
      const mine = positions.filter((p) => p.deptId === it.deptId);
      const pos = it.positionId ? mine.find((p) => p.id === it.positionId) : (mine.find((p) => p.level !== 'head') ?? mine[0]);
      if (it.positionId && !pos) throw new BizException('setup.positionNotInDept', 400, { row: i + 1 });
      return { ...fillNameEn(it), dept, pos: pos ?? null };
    });
    const hasLeader = new Set([...depts.values()].filter((d) => d.leaderId).map((d) => d.id));
    const out: { id: string; username: string; tempPassword: string; nameZh: string; deptId: string; positionId: string | null; leader: boolean }[] = [];
    for (const x of plan) {
      const plain = tempPassword();
      const username = await allocateUsername(this.prisma);
      const leader = x.asLeader || (x.pos?.level === 'head' && !hasLeader.has(x.dept.id));
      const hash = await bcrypt.hash(plain, 10);
      const user = await this.prisma.$transaction(async (tx) => {
        const row = await tx.user.create({
          data: { username, nameZh: x.nameZh, nameEn: x.nameEn, email: x.email || null, deptId: x.dept.id, position: x.pos?.nameZh ?? null, passwordHash: hash, mustChangePwd: true },
        });
        if (x.pos) await this.org.setPrimaryPosition(tx, row.id, x.pos.id);
        if (leader) await tx.org.update({ where: { id: x.dept.id }, data: { leaderId: row.id } });
        return row;
      });
      if (leader) hasLeader.add(x.dept.id);
      out.push({ id: user.id, username, tempPassword: plain, nameZh: x.nameZh, deptId: x.dept.id, positionId: x.pos?.id ?? null, leader });
    }
    this.dataScope.invalidateOrgs();
    await this.audit.log(u.id, 'setup.people', undefined, { created: out.map((x) => ({ username: x.username, deptId: x.deptId, positionId: x.positionId, leader: x.leader })) });
    return out;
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
