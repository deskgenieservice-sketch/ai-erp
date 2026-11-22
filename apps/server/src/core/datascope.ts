// ============================================================
// 数据权限
// 每个角色有默认数据范围,可按资源覆盖;多角色取并集;本人数据永远可见。
// 多公司:按部门范围看到的数据一律限定在「当前公司」(请求头 X-Company,见 common/auth.ts)之内;
//   本人经手的单据(详情)不受公司限制,列表只列当前公司的。
// 「参与项目」(project):可见本人作为成员 / 项目经理的项目下的单据(单据须有项目字段)。
// 用法(列表查询):
//   const scope = await dataScope.resolve(user, 'expense_claim');
//   where: dataScope.where(scope, user, { ownerFields: ['createdById', 'claimantId'], deptField: 'deptId' })
// ============================================================
import { Injectable } from '@nestjs/common';
import { AuthUser, DataScope } from '../common/auth';
import { BizException } from '../common/http';
import { PrismaService } from '../common/prisma';

export interface ResolvedScope {
  all: boolean;
  deptIds: string[]; // 可见部门(已展开下级)
  projectIds: string[]; // 可见项目(数据范围含「参与项目」时为本人参与的项目)
  /** 当前公司下的全部部门;为空表示不按公司限定(未归属任何公司的用户) */
  companyDeptIds?: string[];
}

interface OrgNode {
  id: string;
  parentId: string | null;
  type: string;
}

@Injectable()
export class DataScopeService {
  private orgCache: { at: number; list: OrgNode[] } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** 组织树缓存 30 秒(组织变更时调用 invalidateOrgs 立即失效) */
  private async orgs(): Promise<OrgNode[]> {
    if (this.orgCache && Date.now() - this.orgCache.at < 30_000) return this.orgCache.list;
    const list = await this.prisma.org.findMany({ select: { id: true, parentId: true, type: true } });
    this.orgCache = { at: Date.now(), list };
    return list;
  }

  invalidateOrgs() {
    this.orgCache = null;
  }

  /** 某节点及全部下级的 id */
  async descendants(rootIds: string[]): Promise<string[]> {
    const list = await this.orgs();
    const children = new Map<string, string[]>();
    for (const o of list) {
      if (!o.parentId) continue;
      children.set(o.parentId, [...(children.get(o.parentId) ?? []), o.id]);
    }
    const out = new Set<string>();
    const stack = [...rootIds];
    while (stack.length) {
      const id = stack.pop()!;
      if (out.has(id)) continue;
      out.add(id);
      stack.push(...(children.get(id) ?? []));
    }
    return [...out];
  }

  /** 部门所属公司(向上找第一个 company 节点) */
  async companyOf(deptId: string | null): Promise<string | null> {
    if (!deptId) return null;
    const byId = new Map((await this.orgs()).map((o) => [o.id, o]));
    let cur = byId.get(deptId);
    while (cur && cur.type !== 'company') cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    return cur?.id ?? null;
  }

  /** 计算用户对某资源的有效数据范围 */
  async resolve(user: AuthUser, resource: string): Promise<ResolvedScope> {
    const companyDeptIds = user.companyId ? await this.descendants([user.companyId]) : undefined;
    const depts = new Set<string>();
    let projectIds: string[] = [];
    for (const rs of user.roleScopes) {
      const scope: DataScope = rs.dataScopes[resource] ?? rs.dataScope;
      switch (scope) {
        case 'all':
          return { all: true, deptIds: [], projectIds: [], companyDeptIds };
        case 'project':
          projectIds = await this.projectsOf(user.id);
          break;
        case 'company': {
          // 当前公司;未归属公司时退回 主部门 + 兼职部门各自所属公司的并集
          const companies = new Set<string>(user.companyId ? [user.companyId] : []);
          if (!companies.size) {
            for (const d of user.deptIds) {
              const c = await this.companyOf(d);
              if (c) companies.add(c);
            }
          }
          if (companies.size) (await this.descendants([...companies])).forEach((d) => depts.add(d));
          break;
        }
        case 'deptTree':
          (await this.descendants(user.deptIds)).forEach((d) => depts.add(d));
          break;
        case 'dept':
          user.deptIds.forEach((d) => depts.add(d));
          break;
        case 'custom':
          (await this.descendants(rs.customDeptIds)).forEach((d) => depts.add(d));
          break;
        case 'self':
        default:
          break;
      }
    }
    return { all: false, deptIds: [...depts], projectIds, companyDeptIds };
  }

  /** 用户可切换的公司:主部门、兼职部门、在任岗位所在部门各自所属的公司 */
  async companiesOf(deptIds: string[]): Promise<string[]> {
    const out = new Set<string>();
    for (const d of deptIds) {
      const c = await this.companyOf(d);
      if (c) out.add(c);
    }
    return [...out];
  }

  /** 某公司及其下属各级公司的 id */
  async companiesUnder(companyId: string): Promise<string[]> {
    const ids = new Set(await this.descendants([companyId]));
    return (await this.orgs()).filter((o) => o.type === 'company' && ids.has(o.id)).map((o) => o.id);
  }

  /** 全部公司 id(按组织排序) */
  async allCompanies(): Promise<string[]> {
    return (await this.orgs()).filter((o) => o.type === 'company').map((o) => o.id);
  }

  /**
   * 单据部门校验:只能以本人所属部门(含兼职)或有权管理的部门提交单据。
   * 调用方只在新建 / 部门变更时调用,历史单据部门未变时不应校验
   */
  async assertDeptAllowed(user: AuthUser, deptId: string, resource: string) {
    // 单据只能挂在当前公司的部门下(切换公司后以该公司的部门提交)
    if (user.companyId && !(await this.descendants([user.companyId])).includes(deptId)) throw new BizException('doc.deptNotAllowed', 403);
    if (user.deptIds.includes(deptId)) return;
    const scope = await this.resolve(user, resource);
    if (scope.all || scope.deptIds.includes(deptId)) return;
    throw new BizException('doc.deptNotAllowed', 403);
  }

  /** 本人参与的项目:项目成员 + 项目经理 */
  async projectsOf(userId: string): Promise<string[]> {
    const [members, managed] = await Promise.all([
      this.prisma.projectMember.findMany({ where: { userId }, select: { projectId: true } }),
      this.prisma.project.findMany({ where: { managerId: userId }, select: { id: true } }),
    ]);
    return [...new Set([...members.map((m) => m.projectId), ...managed.map((p) => p.id)])];
  }

  /**
   * 生成 Prisma where 片段。
   * ownerFields:标量字段(如 createdById),值等于当前用户即可见
   * ownerArrayField:数组字段(如 ownerIds),包含当前用户即可见
   */
  where(
    scope: ResolvedScope,
    user: AuthUser,
    opts: { ownerFields?: string[]; ownerArrayField?: string; deptField?: string; projectField?: string },
  ): Record<string, unknown> {
    // 列表只列当前公司的数据(含本人在本公司的单据)
    const company = opts.deptField && scope.companyDeptIds ? { [opts.deptField]: { in: scope.companyDeptIds } } : null;
    if (scope.all) return company ?? {};
    const or: Record<string, unknown>[] = [];
    for (const f of opts.ownerFields ?? []) or.push({ [f]: user.id });
    if (opts.ownerArrayField) or.push({ [opts.ownerArrayField]: { has: user.id } });
    if (opts.deptField && scope.deptIds.length) or.push({ [opts.deptField]: { in: scope.deptIds } });
    if (opts.projectField && scope.projectIds.length) or.push({ [opts.projectField]: { in: scope.projectIds } });
    return company ? { AND: [company, { OR: or }] } : { OR: or };
  }

  /** 单条记录判断(详情页用) */
  canSee(scope: ResolvedScope, user: AuthUser, row: { ownerIds: (string | null | undefined)[]; deptId?: string | null; projectId?: string | null }) {
    // 本人经手、参与项目:不受公司限制;按部门范围(含「全部」)只看当前公司
    if (row.ownerIds.includes(user.id)) return true;
    if (row.projectId && scope.projectIds.includes(row.projectId)) return true;
    const inCompany = !scope.companyDeptIds || !row.deptId || scope.companyDeptIds.includes(row.deptId);
    if (scope.all) return inCompany;
    return Boolean(row.deptId && scope.deptIds.includes(row.deptId) && inCompany);
  }
}
