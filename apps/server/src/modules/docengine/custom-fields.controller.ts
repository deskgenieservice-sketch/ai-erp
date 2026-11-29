// 自定义字段管理接口(设置 → 系统管理 → 自定义字段):/custom-fields
// 规则:key(cf_N)与类型建好不改;不删除只停用(已填的值保留在各单据的 custom 列);改完即时刷新缓存
import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { CF_MAX_PER_DOC, CF_SECTION, CF_TYPES, CustomFieldService } from '../../core/custom-fields';
import type { DocDef } from './doc-def';
import { DocEngineService } from './doc-engine.service';

const label = (max: number) => z.string().trim().min(1).max(max);
/** 下拉选项:去空白、去重,单个 ≤ 40 字,最多 50 个 */
const optionsSchema = z.array(z.string().trim().min(1).max(40)).max(50).transform((a) => [...new Set(a)]);

const createSchema = z.object({
  docType: z.string().max(64),
  labelZh: label(40), labelEn: label(60),
  type: z.enum(CF_TYPES),
  options: optionsSchema.default([]),
  required: z.boolean().default(false),
  showInList: z.boolean().default(false),
  sort: z.number().int().min(0).max(9999).default(0),
  // 布局:区块、排在哪个字段之后(空 = 区块最后)、宽度
  section: z.string().max(40).default(CF_SECTION),
  afterKey: z.string().max(64).nullish().transform((v) => v || null),
  span: z.union([z.literal(6), z.literal(12), z.literal(24)]).default(6),
});
const updateSchema = z.object({
  labelZh: label(40).optional(), labelEn: label(60).optional(),
  options: optionsSchema.optional(),
  required: z.boolean().optional(),
  showInList: z.boolean().optional(),
  sort: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
  section: z.string().max(40).optional(),
  afterKey: z.string().max(64).nullish().transform((v) => (v === undefined ? undefined : v || null)),
  span: z.union([z.literal(6), z.literal(12), z.literal(24)]).optional(),
});

@Controller('custom-fields')
export class CustomFieldController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cf: CustomFieldService,
    private readonly engine: DocEngineService,
    private readonly audit: AuditService,
  ) {}

  /** 可加自定义字段的单据类型(单据表有 custom 列的) */
  @Get('doc-types')
  @RequirePerm('system:customfield')
  docTypes() {
    return this.engine.listDefs().filter((d) => this.cf.supports(d.model)).map((d) => ({ code: d.code, nameZh: d.nameZh, nameEn: d.nameEn }));
  }

  @Get()
  @RequirePerm('system:customfield')
  list(@Query('docType') docType: string) {
    this.assertDocType(docType);
    return this.cf.all(docType);
  }

  /** 选位置用:该单据的区块与各区块现有字段(含已加的自定义字段) */
  @Get('layout')
  @RequirePerm('system:customfield')
  layout(@Query('docType') docType: string) {
    return this.engine.customLayout(this.assertDocType(docType));
  }

  @Post()
  @RequirePerm('system:customfield')
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(createSchema)) dto: z.infer<typeof createSchema>) {
    const def = this.assertDocType(dto.docType);
    if (dto.type === 'select' && !dto.options.length) throw this.bad('options', '下拉字段至少要一个选项');
    this.assertPlace(def, dto.section, dto.afterKey, null);
    const existing = this.cf.all(dto.docType);
    if (existing.filter((f) => f.active).length >= CF_MAX_PER_DOC) throw this.bad('docType', `每种单据最多 ${CF_MAX_PER_DOC} 个启用中的自定义字段`);
    // key 按已用过的最大序号 + 1(停用的也算,保证旧数据不被新字段误认)
    const next = existing.reduce((m, f) => Math.max(m, Number(f.key.slice(3)) || 0), 0) + 1;
    const row = await this.prisma.customField.create({
      data: { ...dto, key: `cf_${next}`, options: dto.type === 'select' ? dto.options : [] },
    });
    await this.audit.log(u.id, 'system.customfield.create', `customfield:${row.id}`, { docType: row.docType, key: row.key, labelZh: row.labelZh, type: row.type });
    await this.cf.reload();
    return row;
  }

  @Put(':id')
  @RequirePerm('system:customfield')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(updateSchema)) dto: z.infer<typeof updateSchema>) {
    const old = await this.prisma.customField.findUnique({ where: { id } });
    if (!old) throw new BizException('common.notFound', 404);
    if (old.type !== 'select' && dto.options?.length) throw this.bad('options', '只有下拉字段有选项');
    if (old.type === 'select' && dto.options && !dto.options.length) throw this.bad('options', '下拉字段至少要一个选项');
    if (dto.active === true && !old.active && this.cf.active(old.docType).length >= CF_MAX_PER_DOC) {
      throw this.bad('active', `每种单据最多 ${CF_MAX_PER_DOC} 个启用中的自定义字段`);
    }
    if (dto.section !== undefined || dto.afterKey !== undefined) {
      // 只改区块时原「排在 X 之后」多半不在新区块了,未一起传则清空(放区块最后)
      const section = dto.section ?? old.section;
      const afterKey = dto.afterKey !== undefined ? dto.afterKey : dto.section !== undefined && dto.section !== old.section ? null : old.afterKey;
      this.assertPlace(this.assertDocType(old.docType), section, afterKey, old.key);
      dto.afterKey = afterKey;
    }
    const row = await this.prisma.customField.update({ where: { id }, data: dto });
    await this.audit.log(u.id, 'system.customfield.update', `customfield:${id}`, { docType: old.docType, key: old.key, changes: dto });
    await this.cf.reload();
    return row;
  }

  private assertDocType(docType: string): DocDef {
    const def = docType ? this.engine.listDefs().find((d) => d.code === docType) : undefined;
    if (!def || !this.cf.supports(def.model)) throw this.bad('docType', '该单据不支持自定义字段');
    return def;
  }

  /** 区块须是单据自带区块或「自定义字段」;「排在 X 之后」的 X 须是同区块现有字段(不能是自己) */
  private assertPlace(def: DocDef, section: string, afterKey: string | null, selfKey: string | null) {
    const { sections, fields } = this.engine.customLayout(def);
    if (!sections.some((s) => s.key === section)) throw this.bad('section', '区块不存在');
    if (afterKey && (afterKey === selfKey || !fields.some((f) => f.key === afterKey && f.section === section))) throw this.bad('afterKey', '要排在其后的字段不在这个区块里');
  }

  private bad(path: string, message: string) {
    return new BizException('validation.failed', 400, undefined, [{ path, message }]);
  }
}
