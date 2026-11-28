// ============================================================
// 岗位权限推荐 + 职责冲突检查 + 个人权限明细(docs/ARCHITECTURE.md §18.4)
//   GET  /iam/perm-recommend/meta         职能 / 职责 / 层级枚举、冲突规则
//   GET  /iam/perm-recommend              全部在用岗位:归类(已保存或建议)、当前角色、推荐角色与理由、差异、冲突
//   POST /iam/perm-recommend/preview      岗位编辑页:按部门 + 名称(+ 已选职责 / 层级)给建议
//   POST /iam/perm-recommend/ai-classify  关键词归不了类的部门 / 岗位交给 AI(一次调用,只能从枚举里选)
//   POST /iam/perm-recommend/apply        人确认后保存归类与岗位默认角色,同步任职人,先过冲突检查
//   GET  /iam/users/:id/effective         某人的最终权限:每个角色从哪来(岗位 / 兼岗 / 直接分配)、权限点、数据范围、字段权限、冲突
// ============================================================
import { Body, Controller, Get, Injectable, Logger, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import type { Db } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { DataScopeService } from '../../core/datascope';
import { activeHoldWhere, OrgService } from '../../core/org';
import { Registry } from '../../core/registry';
import { LlmService, withAiTag } from '../ai/llm.service';
import {
  checkSod, classifyDept, classifyPosition, crossModuleRoles, DEPT_FUNCTIONS, DUTIES, DUTY_KEYS, FUNCTION_KEYS, LEVEL_KEYS, LEVELS, NEVER_RECOMMEND,
  recommendRoles, ROLE_FUNCTIONS, SOD_RULES, SodRule, Source,
} from './perm-recommend';

const label = ({ key, nameZh, nameEn }: { key: string; nameZh: string; nameEn: string }) => ({ key, nameZh, nameEn });
const sodView = (r: SodRule) => ({ key: r.key, level: r.level, nameZh: r.nameZh, nameEn: r.nameEn });

function requireAny(u: AuthUser, perms: string[]) {
  if (!perms.some((p) => hasPerm(u, p))) throw new BizException('common.forbidden', 403);
}

/**
 * 职责冲突检查:模拟改动后的角色,算每个受影响用户的最终权限。
 * 被用户管理(分配角色)、岗位管理(改默认角色)、推荐应用三处共用。
 */
/** 跨模块冲突(block 级):「××角色只能给××部门」 */
function crossModuleRule(role: { code: string; nameZh: string; nameEn: string }): SodRule {
  const fns = (ROLE_FUNCTIONS[role.code] ?? []).map((f) => DEPT_FUNCTIONS.find((x) => x.key === f));
  return {
    key: `cross_module:${role.code}`, level: 'block', groups: [],
    nameZh: `跨模块:「${role.nameZh}」只能给${fns.map((f) => f?.nameZh).join(' / ')}部门的岗位;确需兼任请在该部门安排兼岗或临时授权`,
    nameEn: `Cross-module: "${role.nameEn}" is only for positions in ${fns.map((f) => f?.nameEn).join(' / ')} departments; for a genuine double role, add a part-time or temporary position there`,
  };
}

/** 岗位默认角色与岗位所在部门职能不符时拒绝(岗位还没人任职时 simulate 查不到,这里直接按部门判断) */
export async function assertPositionRolesFit(db: Db, deptId: string, roleCodes: readonly string[], deptFunction?: string | null) {
  const fn = deptFunction !== undefined ? deptFunction : (await db.org.findUnique({ where: { id: deptId }, select: { function: true } }))?.function;
  const bad = crossModuleRoles(roleCodes, [fn]);
  if (!bad.length) return;
  const roles = await db.role.findMany({ where: { code: { in: bad } }, select: { code: true, nameZh: true, nameEn: true } });
  throw new BizException('iam.sodBlocked', 400, { detail: roles.map((r) => crossModuleRule(r).nameZh).join(';') });
}

@Injectable()
export class SodService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * @param userIds 受影响的用户
   * @param override manualRoleIds:替换某人的手工角色;positions:替换岗位默认角色(positionId → roleCodes)
   * @returns 每人命中的冲突(block 级的调用方应拒绝保存)
   */
  async simulate(userIds: string[], override: { manualRoleIds?: Map<string, string[]>; positions?: Map<string, string[]> } = {}, db: Db = this.prisma) {
    const out: { userId: string; name: string; rules: SodRule[] }[] = [];
    for (const userId of [...new Set(userIds)]) {
      const user = await db.user.findUnique({ where: { id: userId }, select: { nameZh: true, username: true } });
      if (!user) continue;
      const current = await db.userRole.findMany({ where: { userId }, select: { roleId: true, source: true } });
      const manual = override.manualRoleIds?.get(userId) ?? current.filter((r) => r.source === 'manual').map((r) => r.roleId);
      const holds = await db.userPosition.findMany({ where: { userId, position: { isActive: true }, ...activeHoldWhere() }, include: { position: { select: { id: true, roleCodes: true, deptId: true } } } });
      const codes = holds.flatMap((h) => override.positions?.get(h.position.id) ?? h.position.roleCodes);
      const roles = await db.role.findMany({ where: { OR: [{ id: { in: manual } }, { code: { in: codes } }] }, select: { code: true, nameZh: true, nameEn: true, permissions: true } });
      const rules = checkSod(roles.flatMap((r) => r.permissions));
      // 跨模块护栏:角色须与本人所在部门(主部门、兼职部门、在任岗位 / 兼岗 / 临时授权所在部门)的职能相符
      const u = await db.user.findUnique({ where: { id: userId }, select: { deptId: true, partTimeDepts: { select: { deptId: true } } } });
      const deptIds = [...new Set([...(u?.deptId ? [u.deptId] : []), ...(u?.partTimeDepts ?? []).map((d) => d.deptId), ...holds.map((h) => h.position.deptId)])];
      const fns = deptIds.length ? (await db.org.findMany({ where: { id: { in: deptIds } }, select: { function: true } })).map((o) => o.function) : [];
      for (const code of crossModuleRoles(roles.map((r) => r.code), fns)) rules.push(crossModuleRule(roles.find((r) => r.code === code)!));
      if (rules.length) out.push({ userId, name: `${user.nameZh} (${user.username})`, rules });
    }
    return out;
  }

  /** block 级冲突直接拒绝;返回 warn 级冲突给前端提示 */
  static assertNoBlock(found: { userId: string; name: string; rules: SodRule[] }[]) {
    const blocked = found.flatMap((f) => f.rules.filter((r) => r.level === 'block').map((r) => `${f.name}:${r.nameZh}`));
    if (blocked.length) throw new BizException('iam.sodBlocked', 400, { detail: blocked.join(';') });
    return found.flatMap((f) => f.rules.filter((r) => r.level === 'warn').map((r) => ({ userId: f.userId, name: f.name, ...sodView(r) })));
  }
}

const previewSchema = z.object({
  deptId: z.string().min(1).max(40),
  nameZh: z.string().trim().max(100).default(''),
  nameEn: z.string().trim().max(200).default(''),
  duty: z.enum(DUTY_KEYS as [string, ...string[]]).nullish(),
  level: z.enum(LEVEL_KEYS as [string, ...string[]]).nullish(),
  deptFunction: z.enum(FUNCTION_KEYS as [string, ...string[]]).nullish(),
});

const aiSchema = z.object({
  deptIds: z.array(z.string().max(40)).max(200).default([]),
  positionIds: z.array(z.string().max(40)).max(300).default([]),
});

const applySchema = z.object({
  items: z.array(z.object({
    positionId: z.string().min(1).max(40),
    deptFunction: z.enum(FUNCTION_KEYS as [string, ...string[]]).nullish(),
    duty: z.enum(DUTY_KEYS as [string, ...string[]]).nullish(),
    level: z.enum(LEVEL_KEYS as [string, ...string[]]).nullish(),
    roleCodes: z.array(z.string().max(40)).max(30),
  })).min(1).max(300),
});

@Controller('iam/perm-recommend')
export class PermRecommendController {
  private readonly logger = new Logger('PermRecommend');
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly org: OrgService,
    private readonly dataScope: DataScopeService,
    private readonly llm: LlmService,
    private readonly sod: SodService,
  ) {}

  @Get('meta')
  meta(@CurrentUser() u: AuthUser) {
    requireAny(u, ['system:role:assign', 'system:role:manage', 'system:org:manage', 'system:user:manage']);
    return {
      functions: DEPT_FUNCTIONS.map(label), duties: DUTIES.map(label), levels: LEVELS.map(label),
      sodRules: SOD_RULES.map(sodView), neverRecommend: NEVER_RECOMMEND,
    };
  }

  /** 公司开通的模块(按部门所属公司);找不到公司 = 不限制 */
  private async modulesOfDept(deptId: string, cache: Map<string, string[] | null>) {
    const companyId = await this.dataScope.companyOf(deptId);
    if (!companyId) return null;
    if (!cache.has(companyId)) cache.set(companyId, (await this.prisma.org.findUnique({ where: { id: companyId }, select: { modules: true } }))?.modules ?? null);
    return cache.get(companyId)!;
  }

  private async rolePerms() {
    return new Map((await this.prisma.role.findMany({ select: { code: true, permissions: true } })).map((r) => [r.code, r.permissions]));
  }

  @Get()
  async list(@CurrentUser() u: AuthUser) {
    requireAny(u, ['system:role:assign']);
    const [positions, permsOf] = await Promise.all([
      this.prisma.position.findMany({
        where: { isActive: true }, orderBy: [{ sort: 'asc' }, { code: 'asc' }],
        include: {
          dept: { select: { id: true, nameZh: true, nameEn: true, function: true, type: true } },
          holders: { select: { user: { select: { roles: { select: { role: { select: { code: true } } } } } } } },
        },
      }),
      this.rolePerms(),
    ]);
    const cache = new Map<string, string[] | null>();
    const companyName = new Map<string, string>();
    const rows = [];
    for (const p of positions) {
      const fn = p.dept.function ? { value: p.dept.function, source: 'saved' as Source } : (() => { const k = classifyDept(p.dept.nameZh, p.dept.nameEn); return k ? { value: k, source: 'keyword' as Source } : null; })();
      const guess = classifyPosition(p.nameZh, p.nameEn, fn?.value);
      const duty = p.duty ? { value: p.duty, source: 'saved' as Source } : guess.duty ? { value: guess.duty, source: guess.dutySource! } : null;
      const level = p.level ? { value: p.level, source: 'saved' as Source } : { value: guess.level, source: 'keyword' as Source };
      const modules = await this.modulesOfDept(p.deptId, cache);
      // 任职人里有三员 / 超级管理员的岗位不做推荐(推荐结果 = 现状),避免把业务角色加给管理员账号
      const adminPost = p.holders.some((h) => h.user.roles.some((r) => NEVER_RECOMMEND.includes(r.role.code)));
      const rec = adminPost
        ? { roles: p.roleCodes, reasons: [], notes: [{ zh: '任职人含系统 / 安全 / 审计管理员,该岗位不做推荐,请手工维护', en: 'Held by an administrator account; maintain this position manually' }] }
        : recommendRoles({ fn: fn?.value, duty: duty?.value, level: level.value }, permsOf, modules);
      const companyId = await this.dataScope.companyOf(p.deptId);
      if (companyId && !companyName.has(companyId)) companyName.set(companyId, (await this.prisma.org.findUnique({ where: { id: companyId }, select: { nameZh: true } }))?.nameZh ?? '');
      rows.push({
        positionId: p.id, code: p.code, nameZh: p.nameZh, nameEn: p.nameEn, holders: p.holders.length, adminPost,
        dept: { id: p.dept.id, nameZh: p.dept.nameZh, nameEn: p.dept.nameEn }, companyId, companyName: companyId ? companyName.get(companyId) : null,
        deptFunction: fn, duty, level,
        currentRoles: p.roleCodes, recommended: rec,
        add: rec.roles.filter((r) => !p.roleCodes.includes(r)),
        remove: p.roleCodes.filter((r) => !rec.roles.includes(r)),
        conflicts: checkSod(rec.roles.flatMap((r) => permsOf.get(r) ?? [])).map(sodView),
      });
    }
    return rows;
  }

  @Post('preview')
  async preview(@CurrentUser() u: AuthUser, @Body(new ZodPipe(previewSchema)) dto: z.infer<typeof previewSchema>) {
    requireAny(u, ['system:role:assign', 'system:org:manage']);
    const dept = await this.prisma.org.findUnique({ where: { id: dto.deptId }, select: { nameZh: true, nameEn: true, function: true } });
    if (!dept) throw new BizException('common.notFound', 404);
    const fnKey = dto.deptFunction ?? dept.function ?? classifyDept(dept.nameZh, dept.nameEn) ?? null;
    const fnSource: Source | null = dto.deptFunction || dept.function ? 'saved' : fnKey ? 'keyword' : null;
    const guess = classifyPosition(dto.nameZh, dto.nameEn, fnKey);
    const duty = dto.duty ?? guess.duty ?? null;
    const level = dto.level ?? guess.level;
    const modules = await this.modulesOfDept(dto.deptId, new Map());
    const perms = await this.rolePerms();
    const rec = recommendRoles({ fn: fnKey, duty, level }, perms, modules);
    return {
      deptFunction: fnKey ? { value: fnKey, source: fnSource } : null,
      duty: duty ? { value: duty, source: dto.duty ? 'saved' : guess.dutySource } : null,
      level: { value: level, source: dto.level ? 'saved' : 'keyword' },
      recommended: rec,
      conflicts: checkSod(rec.roles.flatMap((r) => perms.get(r) ?? [])).map(sodView),
    };
  }

  /**
   * 关键词归不了类的,交给 AI:一次调用,列表进、列表出;只接受枚举里的 key,其他丢弃。
   * 结果只是建议(source = ai),不保存;人在界面确认后随 apply 一起保存。
   */
  @Post('ai-classify')
  async aiClassify(@CurrentUser() u: AuthUser, @Body(new ZodPipe(aiSchema)) dto: z.infer<typeof aiSchema>) {
    requireAny(u, ['system:role:assign']);
    if (!(await this.llm.status()).configured) throw new BizException('iam.aiNotConfigured', 400);
    const [depts, positions] = await Promise.all([
      dto.deptIds.length ? this.prisma.org.findMany({ where: { id: { in: dto.deptIds }, type: 'dept' }, select: { id: true, nameZh: true, nameEn: true } }) : [],
      dto.positionIds.length ? this.prisma.position.findMany({ where: { id: { in: dto.positionIds } }, select: { id: true, nameZh: true, nameEn: true, dept: { select: { nameZh: true } } } }) : [],
    ]);
    if (!depts.length && !positions.length) return { depts: [], positions: [] };
    const prompt = [
      '你是企业组织架构归类助手。把下面的部门归到「部门职能」,把岗位归到「岗位职责」和「层级」。只能从给定的 key 里选,实在判断不了就用 other / staff。',
      `部门职能 key:${DEPT_FUNCTIONS.map((f) => `${f.key}=${f.nameZh}`).join(',')}`,
      `岗位职责 key:${DUTIES.map((d) => `${d.key}=${d.nameZh}`).join(',')}`,
      `层级 key:${LEVELS.map((l) => `${l.key}=${l.nameZh}`).join(',')}`,
      '只输出 JSON:{"depts":[{"id":"…","function":"…"}],"positions":[{"id":"…","duty":"…","level":"…"}]}',
      `部门:${JSON.stringify(depts.map((d) => ({ id: d.id, name: `${d.nameZh} / ${d.nameEn}` })))}`,
      `岗位:${JSON.stringify(positions.map((p) => ({ id: p.id, name: `${p.nameZh} / ${p.nameEn}`, dept: p.dept.nameZh })))}`,
    ].join('\n');
    const text = await withAiTag({ kind: 'perm_classify' }, () => this.llm.chat([{ role: 'user', content: prompt }], { json: true, temperature: 0 }));
    let parsed: { depts?: { id?: string; function?: string }[]; positions?: { id?: string; duty?: string; level?: string }[] } = {};
    try {
      parsed = JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim());
    } catch {
      this.logger.warn(`AI 归类返回不是 JSON:${text.slice(0, 200)}`);
      throw new BizException('iam.aiClassifyFailed', 502);
    }
    const deptIds = new Set(depts.map((d) => d.id));
    const posIds = new Set(positions.map((p) => p.id));
    return {
      depts: (parsed.depts ?? []).filter((d) => d.id && deptIds.has(d.id) && FUNCTION_KEYS.includes(d.function ?? ''))
        .map((d) => ({ id: d.id!, function: d.function! })),
      positions: (parsed.positions ?? []).filter((p) => p.id && posIds.has(p.id) && DUTY_KEYS.includes(p.duty ?? ''))
        .map((p) => ({ id: p.id!, duty: p.duty!, level: LEVEL_KEYS.includes(p.level ?? '') ? p.level! : 'staff' })),
    };
  }

  @Post('apply')
  async apply(@CurrentUser() u: AuthUser, @Body(new ZodPipe(applySchema)) dto: z.infer<typeof applySchema>) {
    requireAny(u, ['system:role:assign']);
    const isSuper = u.permissions.includes('*');
    const positions = await this.prisma.position.findMany({ where: { id: { in: dto.items.map((i) => i.positionId) } }, select: { id: true, deptId: true, roleCodes: true, nameZh: true } });
    const byId = new Map(positions.map((p) => [p.id, p]));
    if (positions.length !== new Set(dto.items.map((i) => i.positionId)).size) throw new BizException('common.notFound', 404);

    // 角色必须存在;含 * 的角色只有超级管理员能给(与分配角色同口径)
    const codes = [...new Set(dto.items.flatMap((i) => i.roleCodes))];
    const roles = await this.prisma.role.findMany({ where: { code: { in: codes } }, select: { code: true, permissions: true } });
    if (roles.length !== codes.length) throw new BizException('iam.roleNotFound', 400, { codes: codes.filter((c) => !roles.some((r) => r.code === c)).join(', ') });
    if (!isSuper && roles.some((r) => r.permissions.includes('*'))) throw new BizException('common.forbidden', 403);

    // 不能改自己任职岗位的角色(防止给自己授权)
    const changed = dto.items.filter((i) => [...i.roleCodes].sort().join() !== [...byId.get(i.positionId)!.roleCodes].sort().join());
    if (!isSuper && changed.length) {
      const mine = await this.prisma.userPosition.findFirst({ where: { userId: u.id, positionId: { in: changed.map((i) => i.positionId) } }, include: { position: { select: { nameZh: true } } } });
      if (mine) throw new BizException('iam.selfGrant', 403, { position: mine.position.nameZh });
    }

    // 跨模块:岗位角色须与部门职能相符(按本次一并保存的职能判断)
    for (const i of dto.items) await assertPositionRolesFit(this.prisma, byId.get(i.positionId)!.deptId, i.roleCodes, i.deptFunction);
    // 冲突检查:按改动后的岗位角色模拟全部任职人
    const override = new Map(changed.map((i) => [i.positionId, i.roleCodes]));
    const holders = changed.length ? await this.prisma.userPosition.findMany({ where: { positionId: { in: changed.map((i) => i.positionId) } }, select: { userId: true } }) : [];
    const warnings = SodService.assertNoBlock(await this.sod.simulate(holders.map((h) => h.userId), { positions: override }));

    const synced = await this.prisma.$transaction(async (tx) => {
      let n = 0;
      for (const i of dto.items) {
        const p = byId.get(i.positionId)!;
        if (i.deptFunction !== undefined) await tx.org.update({ where: { id: p.deptId }, data: { function: i.deptFunction ?? null } });
        await tx.position.update({ where: { id: p.id }, data: { duty: i.duty ?? null, level: i.level ?? null, roleCodes: i.roleCodes } });
        if (override.has(p.id)) n += await this.org.syncPositionHolders(tx, p.id);
      }
      return n;
    }, { timeout: 60_000 });
    await this.audit.log(u.id, 'iam.perm_recommend.apply', undefined, {
      items: dto.items.map((i) => ({ ...i, before: byId.get(i.positionId)!.roleCodes })), syncedUsers: synced, warnings: warnings.map((w) => `${w.name}:${w.key}`),
    });
    return { updated: dto.items.length, rolesChanged: changed.length, synced, warnings };
  }
}

@Controller('iam/users')
export class PermInsightController {
  constructor(private readonly prisma: PrismaService, private readonly registry: Registry, private readonly dataScope: DataScopeService) {}

  /** 某人的最终权限与来源 */
  @Get(':id/effective')
  async effective(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    requireAny(u, ['system:role:assign', 'system:role:manage', 'system:user:manage', 'system:audit']);
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, username: true, nameZh: true, nameEn: true, deptId: true, roles: { include: { role: true } } },
    });
    if (!user) throw new BizException('common.notFound', 404);
    const holds = await this.prisma.userPosition.findMany({
      where: { userId: id, position: { isActive: true }, ...activeHoldWhere() },
      include: { position: { select: { id: true, nameZh: true, nameEn: true, roleCodes: true } } },
    });
    const roles = user.roles.map(({ role, source }) => ({
      id: role.id, code: role.code, nameZh: role.nameZh, nameEn: role.nameEn,
      dataScope: role.dataScope, dataScopes: role.dataScopes, fieldPerms: role.fieldPerms, superAdmin: role.permissions.includes('*'),
      sources: source === 'manual'
        ? [{ type: 'manual' as const }]
        : holds.filter((h) => h.position.roleCodes.includes(role.code)).map((h) => ({
          type: 'position' as const, positionId: h.position.id, nameZh: h.position.nameZh, nameEn: h.position.nameEn, isPrimary: h.isPrimary, endDate: h.endDate,
        })),
    }));
    // 权限点名称来自各模块注册的权限目录;按模块分组
    const catalog = new Map<string, { nameZh: string; nameEn: string; moduleZh: string; moduleEn: string }>();
    for (const m of this.registry.listModules()) for (const p of m.permissions ?? []) catalog.set(p.code, { nameZh: p.nameZh, nameEn: p.nameEn, moduleZh: m.nameZh, moduleEn: m.nameEn });
    const permRoles = new Map<string, string[]>();
    for (const r of user.roles) for (const p of r.role.permissions) permRoles.set(p, [...(permRoles.get(p) ?? []), r.role.code]);
    const permissions = [...permRoles.entries()].map(([code, from]) => ({ code, roles: from, ...(catalog.get(code) ?? { nameZh: code, nameEn: code, moduleZh: '', moduleEn: '' }) }))
      .sort((a, b) => a.moduleZh.localeCompare(b.moduleZh) || a.code.localeCompare(b.code));
    const companyId = await this.dataScope.companyOf(user.deptId);
    const company = companyId ? await this.prisma.org.findUnique({ where: { id: companyId }, select: { id: true, nameZh: true, nameEn: true, modules: true } }) : null;
    const all = user.roles.flatMap((r) => r.role.permissions);
    return {
      user: { id: user.id, username: user.username, nameZh: user.nameZh, nameEn: user.nameEn },
      company, roles, permissions, permissionCodes: [...new Set(all)],
      conflicts: checkSod(all).map(sodView),
    };
  }
}
