// 知识库与帮助中心接口
//  - /kb/*     知识库(制度、规范、FAQ 等),需要 kb:view / kb:manage
//  - /help/*   帮助中心(系统使用说明),所有登录用户可用
import {
  Body, Controller, Delete, Get, Headers, Logger, Module, OnApplicationBootstrap, OnModuleInit, Param, Post, Put, Query, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import { extname } from 'node:path';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { langFromHeader } from '../../common/i18n';
import { BizException, pageQuery, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { Registry } from '../../core/registry';
import { CHAT_SOURCES, KbService } from './kb.service';

const CATEGORIES = ['manual', 'policy', 'spec', 'faq'] as const;

const docSchema = z.object({
  title: z.string().trim().min(1).max(200),
  category: z.enum(CATEGORIES),
  lang: z.enum(['zh-CN', 'en-US']).default('zh-CN'),
  content: z.string().max(200_000),
  sort: z.number().int().min(0).max(9999).default(0),
  visibility: z.enum(['all', 'roles', 'depts']).default('all'),
  visibleRoles: z.array(z.string().max(40)).max(50).default([]),
  visibleDepts: z.array(z.string().max(40)).max(200).default([]),
});

const listQuery = pageQuery.extend({
  category: z.enum(CATEGORIES).optional(),
  lang: z.enum(['zh-CN', 'en-US']).optional(),
  keyword: z.string().trim().max(100).optional(),
});

const askSchema = z.object({ question: z.string().trim().min(1).max(1000) });

@Controller('kb')
class KbController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kb: KbService,
    private readonly audit: AuditService,
  ) {}

  @Get('status')
  @RequirePerm('kb:view')
  async status() {
    const [docs, chunks, embedded] = await Promise.all([
      this.prisma.kbDoc.count(),
      this.prisma.kbChunk.count(),
      this.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "KbChunk" WHERE embedding IS NOT NULL`,
    ]);
    return { docs, chunks, embedded: Number(embedded[0].n), embeddingEnabled: this.kb.embeddingEnabled() };
  }

  @Get('docs')
  @RequirePerm('kb:view')
  async list(@CurrentUser() u: AuthUser, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    const where: Prisma.KbDocWhereInput = {
      AND: [
        this.kb.visibleWhere(u),
        ...(q.category ? [{ category: q.category }] : []),
        ...(q.lang ? [{ lang: q.lang }] : []),
        ...(q.keyword ? [{ OR: [{ title: { contains: q.keyword, mode: 'insensitive' as const } }, { content: { contains: q.keyword, mode: 'insensitive' as const } }] }] : []),
      ],
    };
    const [total, items] = await Promise.all([
      this.prisma.kbDoc.count({ where }),
      this.prisma.kbDoc.findMany({
        where, orderBy: [{ category: 'asc' }, { sort: 'asc' }, { updatedAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize, take: q.pageSize,
        select: { id: true, title: true, category: true, lang: true, sort: true, visibility: true, visibleRoles: true, visibleDepts: true, slug: true, updatedAt: true, _count: { select: { chunks: true } } },
      }),
    ]);
    return { total, items };
  }

  @Get('docs/:id')
  @RequirePerm('kb:view')
  async get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const doc = await this.prisma.kbDoc.findFirst({ where: { AND: [{ id }, this.kb.visibleWhere(u)] } });
    if (!doc) throw new BizException('common.notFound', 404);
    return doc;
  }

  @Post('docs')
  @RequirePerm('kb:manage')
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(docSchema)) dto: z.infer<typeof docSchema>) {
    const doc = await this.prisma.kbDoc.create({ data: { ...dto, createdById: u.id, updatedById: u.id } });
    const idx = await this.kb.indexDoc(doc.id);
    await this.audit.log(u.id, 'kb.create', `kb:${doc.id}`, { title: dto.title });
    return { id: doc.id, ...idx };
  }

  @Put('docs/:id')
  @RequirePerm('kb:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(docSchema)) dto: z.infer<typeof docSchema>) {
    await this.prisma.kbDoc.update({ where: { id }, data: { ...dto, updatedById: u.id } });
    const idx = await this.kb.indexDoc(id);
    await this.audit.log(u.id, 'kb.update', `kb:${id}`, { title: dto.title });
    return { id, ...idx };
  }

  @Delete('docs/:id')
  @RequirePerm('kb:manage')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const doc = await this.prisma.kbDoc.delete({ where: { id } });
    await this.audit.log(u.id, 'kb.delete', `kb:${id}`, { title: doc.title });
    return true;
  }

  /** 上传 Markdown / 纯文本作为知识库文档(PDF/Word 解析规划在 P2) */
  @Post('upload')
  @RequirePerm('kb:manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  async upload(
    @CurrentUser() u: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { category?: string; lang?: string },
  ) {
    if (!file) throw new BizException('validation.failed');
    const fileName = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const ext = extname(fileName).toLowerCase();
    if (!['.md', '.txt', '.markdown'].includes(ext)) throw new BizException('file.typeNotAllowed', 400, { ext });
    const dto = docSchema.parse({
      title: fileName.replace(/\.[^.]+$/, '').slice(0, 200),
      category: CATEGORIES.includes(body.category as never) ? body.category : 'policy',
      lang: body.lang === 'en-US' ? 'en-US' : 'zh-CN',
      content: file.buffer.toString('utf8'),
    });
    return this.create(u, dto);
  }

  @Post('ask')
  @RequirePerm('kb:view')
  ask(@CurrentUser() u: AuthUser, @Headers('accept-language') al: string, @Body(new ZodPipe(askSchema)) dto: z.infer<typeof askSchema>) {
    // 只从当前界面语言的文档里找答案,避免中英两份手册重复命中
    const lang = langFromHeader(al);
    return this.kb.ask(u, dto.question, lang, { lang });
  }

  /**
   * 检索诊断(知识库管理员):看一句提问切出了哪些关键词、AI 助手会拿到哪几段(relevant)、排在前面的候选及得分(top)。
   * 不调大模型;scripts/kb-retrieval-test.py 用它回归口语题库、标定门槛
   */
  @Post('search')
  @RequirePerm('kb:manage')
  async search(@CurrentUser() u: AuthUser, @Headers('accept-language') al: string, @Body(new ZodPipe(askSchema)) dto: z.infer<typeof askSchema>) {
    const opts = { manualLang: langFromHeader(al) };
    const [relevant, top] = await Promise.all([this.kb.relevant(u, dto.question, CHAT_SOURCES, opts), this.kb.retrieve(u, dto.question, 8, opts)]);
    const brief = (s: { heading: string; score: number; snippet: string }) => ({ heading: s.heading, score: s.score, snippet: s.snippet });
    return { terms: this.kb.terms(dto.question), relevant: relevant.map(brief), top: top.map(brief) };
  }

  @Post('import-manual')
  @RequirePerm('kb:manage')
  async importManual(@CurrentUser() u: AuthUser) {
    const r = await this.kb.importManual(u.id);
    await this.audit.log(u.id, 'kb.import_manual', 'kb:manual', r);
    return r;
  }
}

/** 帮助中心:系统使用说明,对所有登录用户开放 */
@Controller('help')
class HelpController {
  constructor(private readonly prisma: PrismaService, private readonly kb: KbService) {}

  @Get('docs')
  list(@Query('lang') lang?: string) {
    return this.prisma.kbDoc.findMany({
      where: { category: 'manual', visibility: 'all', lang: lang === 'en-US' ? 'en-US' : 'zh-CN' },
      orderBy: { sort: 'asc' },
      select: { id: true, title: true, sort: true, slug: true, updatedAt: true },
    });
  }

  @Get('docs/:id')
  async get(@Param('id') id: string) {
    const doc = await this.prisma.kbDoc.findFirst({ where: { id, category: 'manual', visibility: 'all' } });
    if (!doc) throw new BizException('common.notFound', 404);
    return doc;
  }

  /** 只在使用说明范围内检索作答 */
  @Post('ask')
  ask(@CurrentUser() u: AuthUser, @Headers('accept-language') al: string, @Body(new ZodPipe(askSchema)) dto: z.infer<typeof askSchema>) {
    const lang = langFromHeader(al);
    return this.kb.ask(u, dto.question, lang, { category: 'manual', lang });
  }
}

@Module({ controllers: [KbController, HelpController], providers: [KbService], exports: [KbService] })
export class KbModule implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly registry: Registry,
    private readonly kb: KbService,
    private readonly prisma: PrismaService,
  ) {}

  /** 首次启动时自动导入系统使用说明(之后由管理员在知识库页面手动「重新导入」) */
  async onApplicationBootstrap() {
    if (await this.prisma.kbDoc.count({ where: { category: 'manual' } })) return;
    const r = await this.kb.importManual().catch((e) => ({ error: String(e) }));
    new Logger('KB').log(`已导入系统使用说明:${JSON.stringify(r)}`);
  }

  onModuleInit() {
    this.registry.registerModule({
      code: 'kb',
      nameZh: '知识库',
      nameEn: 'Knowledge Base',
      categories: [{ code: 'knowledge', nameZh: '知识与分析', nameEn: 'Knowledge & Analytics', sort: 50 }],
      permissions: [
        { code: 'kb:view', nameZh: '查阅知识库与问答', nameEn: 'Read & ask knowledge base' },
        { code: 'kb:manage', nameZh: '维护知识库文档', nameEn: 'Manage knowledge base' },
      ],
      apps: [
        { code: 'kb', category: 'knowledge', nameZh: '知识库', nameEn: 'Knowledge Base', icon: 'ReadOutlined', color: '#2f54eb', route: '/kb', status: 'ready', perm: 'kb:view', sort: 1 },
        { code: 'help', category: 'knowledge', nameZh: '帮助中心', nameEn: 'Help Center', icon: 'QuestionCircleOutlined', color: '#13c2c2', route: '/help', status: 'ready', sort: 3 },
      ],
    });
  }
}
