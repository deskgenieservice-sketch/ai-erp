// ============================================================
// 全局检索
// - 单据通过注册表的 indexDoc() 进入统一索引表 SearchIndex
// - 查询用 pg_trgm 模糊匹配(支持中文子串),结果按数据权限过滤:
//   本人(ownerIds)∪ 数据范围内部门 ∪ 审批参与/被抄送/被@
// - 同时检索应用目录与知识库(知识库按可见范围过滤)
// ============================================================
import { Controller, forwardRef, Get, Global, Inject, Injectable, Logger, Module, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { DataScopeService } from '../../core/datascope';
import { DocEngineService } from '../docengine/doc-engine.service';
import { AppEntry, Registry } from '../../core/registry';

@Injectable()
export class SearchService {
  private readonly logger = new Logger('Search');

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: Registry,
    private readonly dataScope: DataScopeService,
  ) {}

  /** 单据变更后调用;失败只记日志,不影响业务 */
  async index(docType: string, docId: string) {
    try {
      const doc = await this.registry.docType(docType)?.indexDoc?.(docId);
      if (!doc) {
        await this.prisma.searchIndex.deleteMany({ where: { docType, docId } });
        return;
      }
      const data = {
        docNo: doc.docNo ?? null, title: doc.title, content: doc.content ?? '',
        amount: doc.amount === undefined || doc.amount === null ? null : new Prisma.Decimal(String(doc.amount)),
        currency: doc.currency ?? null, status: doc.status ?? null, ownerIds: doc.ownerIds,
        deptId: doc.deptId ?? null, docDate: doc.docDate ?? null,
      };
      await this.prisma.searchIndex.upsert({
        where: { docType_docId: { docType, docId } },
        create: { docType, docId, ...data },
        update: data,
      });
    } catch (e) {
      this.logger.warn(`index ${docType}:${docId} failed: ${e}`);
    }
  }

  /** 全量重建(维护台使用);各单据类型需提供 listIds */
  async reindexAll(listIds: Record<string, () => Promise<string[]>>) {
    let count = 0;
    for (const [docType, fn] of Object.entries(listIds)) {
      for (const id of await fn()) {
        await this.index(docType, id);
        count++;
      }
    }
    return count;
  }

  /**
   * 单据可见性条件(检索与「解析单据链接」共用,口径唯一):按数据权限算出每种单据的可见条件。
   * 返回的 Sql 片段针对 "SearchIndex" s,用 OR 连接;空数组 = 没有任何可见单据类型
   */
  async visibleConds(user: AuthUser, docType?: string): Promise<Prisma.Sql[]> {
    const conds: Prisma.Sql[] = [];
    for (const dt of this.registry.listDocTypes()) {
      if (docType && dt.code !== docType) continue;
      // 没有该单据的查看权限不检索(审批人 / 抄送人仍可经下面的参与人条件查到)
      const canView = !dt.perm || hasPerm(user, `${dt.perm}:view`);
      const scope = await this.dataScope.resolve(user, dt.code);
      // 多公司:按数据范围可见的单据限定在当前公司之内(本人经手、审批、抄送的不限)
      const inCompany = scope.companyDeptIds ? (scope.companyDeptIds.length ? Prisma.sql`"deptId" IN (${Prisma.join(scope.companyDeptIds)})` : Prisma.sql`FALSE`) : Prisma.sql`TRUE`;
      const involved = Prisma.sql`${user.id} = ANY("ownerIds")
          OR EXISTS (SELECT 1 FROM "WfTask" t JOIN "WfInstance" i ON i.id = t."instanceId"
                     WHERE i."docType" = s."docType" AND i."docId" = s."docId" AND t."assigneeId" = ${user.id})
          OR EXISTS (SELECT 1 FROM "DocAccess" a WHERE a."docType" = s."docType" AND a."docId" = s."docId" AND a."userId" = ${user.id})`;
      if (!canView) {
        conds.push(Prisma.sql`("docType" = ${dt.code} AND (${involved}))`);
      } else if (scope.all) {
        conds.push(Prisma.sql`("docType" = ${dt.code} AND ((${inCompany}) OR ${involved}))`);
      } else {
        conds.push(Prisma.sql`("docType" = ${dt.code} AND (${user.id} = ANY("ownerIds")
          ${scope.deptIds.length ? Prisma.sql`OR ("deptId" IN (${Prisma.join(scope.deptIds)}) AND ${inCompany})` : Prisma.empty}
          OR EXISTS (SELECT 1 FROM "WfTask" t JOIN "WfInstance" i ON i.id = t."instanceId"
                     WHERE i."docType" = s."docType" AND i."docId" = s."docId" AND t."assigneeId" = ${user.id})
          OR EXISTS (SELECT 1 FROM "DocAccess" a WHERE a."docType" = s."docType" AND a."docId" = s."docId" AND a."userId" = ${user.id})))`);
      }
    }
    return conds;
  }

  /** 单据检索,已套数据权限 */
  async searchDocs(user: AuthUser, q: string, limit: number, docType?: string) {
    const kw = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const conds = await this.visibleConds(user, docType);
    if (!conds.length) return [];
    const rows = await this.prisma.$queryRaw<{ docType: string; docId: string; docNo: string | null; title: string; content: string; amount: Prisma.Decimal | null; currency: string | null; status: string | null; docDate: Date | null; updatedAt: Date }[]>`
      SELECT s."docType", s."docId", s."docNo", s."title", left(s."content", 200) AS content, s."amount", s."currency", s."status", s."docDate", s."updatedAt"
      FROM "SearchIndex" s
      WHERE (coalesce(s."docNo",'') || ' ' || s."title" || ' ' || s."content") ILIKE ${kw}
        AND (${Prisma.join(conds, ' OR ')})
      ORDER BY s."updatedAt" DESC
      LIMIT ${limit}`;
    return rows.map((r) => {
      const def = this.registry.docType(r.docType);
      return { ...r, typeNameZh: def?.nameZh, typeNameEn: def?.nameEn, route: def?.route(r.docId) };
    });
  }

  /** 解析单据链接:仅当该单据对当前用户可见(与检索同一口径)才返回路由,否则 null(不区分不存在与无权) */
  async resolveDoc(user: AuthUser, docType: string, docId: string) {
    const def = this.registry.docType(docType);
    if (!def) return null;
    const conds = await this.visibleConds(user, docType);
    if (!conds.length) return null;
    const rows = await this.prisma.$queryRaw<{ docNo: string | null; title: string }[]>`
      SELECT s."docNo", s."title" FROM "SearchIndex" s
      WHERE s."docType" = ${docType} AND s."docId" = ${docId} AND (${Prisma.join(conds, ' OR ')})
      LIMIT 1`;
    return rows[0] ? { route: def.route(docId), docNo: rows[0].docNo, title: rows[0].title } : null;
  }
}

const searchQuery = z.object({
  q: z.string().trim().min(1).max(100),
  scope: z.enum(['all', 'docs', 'apps', 'kb']).default('all'),
  docType: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

const resolveDocQuery = z.object({
  docType: z.string().regex(/^[\w.:-]{1,64}$/),
  docId: z.string().min(1).max(64),
});

@Controller('search')
class SearchController {
  constructor(
    private readonly search: SearchService,
    private readonly registry: Registry,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    // 与单据引擎互相引用(引擎调用检索索引),用 forwardRef 避开循环导入
    @Inject(forwardRef(() => DocEngineService)) private readonly engine: DocEngineService,
  ) {}

  /** 当前公司开通的行业;null = 不限制(未选公司,或公司未设置行业,与前端 nav.tsx industryOn 一致) */
  private async companyIndustries(u: AuthUser): Promise<string[] | null> {
    if (!u.companyId) return null;
    const org = await this.prisma.org.findUnique({ where: { id: u.companyId }, select: { industries: true } });
    return org?.industries.length ? org.industries : null;
  }

  /** AI 助手回答里的单据链接校验:可见返回 {route, docNo, title},不可见或不存在一律 404 */
  @Get('resolve-doc')
  async resolveDoc(@CurrentUser() u: AuthUser, @Query(new ZodPipe(resolveDocQuery)) q: z.infer<typeof resolveDocQuery>) {
    const r = await this.search.resolveDoc(u, q.docType, q.docId);
    if (!r) throw new BizException('common.notFound', 404);
    return r;
  }

  @Get()
  async query(@CurrentUser() u: AuthUser, @Query(new ZodPipe(searchQuery)) q: z.infer<typeof searchQuery>) {
    const lower = q.q.toLowerCase();
    const wants = (s: string) => q.scope === 'all' || q.scope === s;

    const docs = wants('docs') ? await this.search.searchDocs(u, q.q, q.limit, q.docType) : [];

    // 应用目录按当前公司开通的行业过滤:单据应用取单据定义的 industry,其余应用取目录里标的 industry
    const industries = wants('apps') ? await this.companyIndustries(u) : null;
    const docIndustry = new Map(this.engine.listDefs().map((d) => [d.code, d.industry]));
    const industryOn = (a: AppEntry) => {
      const industry = a.industry ?? (a.route?.startsWith('/biz/') ? docIndustry.get(a.route.slice(5)) : undefined);
      return !industry || !industries || (Array.isArray(industry) ? industry : [industry]).some((x) => industries.includes(x));
    };
    const apps = wants('apps')
      ? this.registry.catalog().apps
        .filter((a) => (!a.perm || hasPerm(u, a.perm)) && industryOn(a) && (a.nameZh.includes(q.q) || a.nameEn.toLowerCase().includes(lower)))
        .slice(0, q.limit)
      : [];

    let kb: { id: string; title: string; category: string; snippet: string }[] = [];
    if (wants('kb') && hasPerm(u, 'kb:view')) {
      const kw = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      kb = await this.prisma.$queryRaw`
        SELECT d.id, d.title, d.category, left(coalesce(c.content, d.content), 160) AS snippet
        FROM "KbDoc" d
        LEFT JOIN LATERAL (SELECT content FROM "KbChunk" c WHERE c."docId" = d.id AND c.content ILIKE ${kw} LIMIT 1) c ON true
        WHERE (d.title ILIKE ${kw} OR c.content IS NOT NULL)
          AND (d.visibility = 'all'
               OR (d.visibility = 'roles' AND d."visibleRoles" && ${u.roles}::text[])
               OR (d.visibility = 'depts' AND d."visibleDepts" && ${u.deptIds}::text[]))
        ORDER BY (d.title ILIKE ${kw}) DESC, d."updatedAt" DESC
        LIMIT ${q.limit}`;
    }
    return { docs, apps, kb };
  }
}

@Global()
@Module({ controllers: [SearchController], providers: [SearchService], exports: [SearchService] })
export class SearchModule {}

