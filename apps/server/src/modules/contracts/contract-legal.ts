// ============================================================
// 合同商法(ARCHITECTURE §20):合同类型清单(下拉用)与合同范本库
//   - 合同类型:基础资料「合同类型」维护(masterdata entities 的 contract-type);这里只出下拉清单
//   - 合同范本:所有登录用户可浏览 / 下载;新建、修改、废止、删除需 legal:template:manage
//     文件走通用附件(docType = contract_template, docId = 范本 id),上传权限在附件接口里单独校验
// ============================================================
import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { AuditService } from '../../core/core.module';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';

export const TEMPLATE_PERM = 'legal:template:manage';
export const TEMPLATE_DOC = 'contract_template';
export const TEMPLATE_STATUSES = ['pending', 'active', 'obsolete'] as const;
export const TEMPLATE_LANGS = ['zh', 'en', 'bilingual', 'other'] as const;

const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const templateSchema = z.object({
  contractTypeCode: z.string().trim().min(1).max(40),
  nameZh: z.string().trim().min(1).max(200),
  nameEn: optStr(200),
  language: z.enum(TEMPLATE_LANGS).default('zh'),
  version: z.string().trim().min(1).max(20).default('v1.0'),
  status: z.enum(TEMPLATE_STATUSES).default('pending'),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => (v ? new Date(`${v}T00:00:00.000Z`) : null)),
  note: optStr(1000),
});
const listQuery = z.object({
  typeCode: z.string().trim().max(40).optional(),
  status: z.enum(TEMPLATE_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
});

@Controller('contracts')
export class ContractLegalController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** 合同类型下拉:全部启用类型(前端按当前公司开通的模块过滤;module 为空的通用类型永远显示) */
  @Get('types')
  types() {
    return this.prisma.contractType.findMany({
      where: { isActive: true },
      select: { code: true, nameZh: true, nameEn: true, category: true, module: true, hasAmount: true, profile: true, businessDocType: true, sort: true },
      orderBy: [{ sort: 'asc' }, { code: 'asc' }],
    });
  }

  /** 范本库列表(所有登录用户):带文件清单与是否可管理 */
  @Get('templates')
  async templates(@CurrentUser() u: AuthUser, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    const rows = await this.prisma.contractTemplate.findMany({
      where: {
        ...(q.typeCode ? { contractTypeCode: q.typeCode } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.q ? { OR: [{ nameZh: { contains: q.q, mode: 'insensitive' as const } }, { nameEn: { contains: q.q, mode: 'insensitive' as const } }, { note: { contains: q.q, mode: 'insensitive' as const } }] } : {}),
      },
      orderBy: [{ contractTypeCode: 'asc' }, { status: 'asc' }, { updatedAt: 'desc' }],
      take: 500,
    });
    const ids = rows.map((r) => r.id);
    const [files, users] = await Promise.all([
      this.prisma.attachment.findMany({ where: { docType: TEMPLATE_DOC, docId: { in: ids } }, select: { id: true, docId: true, fileName: true, size: true, createdAt: true }, orderBy: { createdAt: 'desc' } }),
      this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.createdById, r.updatedById ?? '']).filter(Boolean))] } }, select: { id: true, nameZh: true, nameEn: true } }),
    ]);
    return {
      canManage: hasPerm(u, TEMPLATE_PERM),
      items: rows.map((r) => ({
        ...r,
        files: files.filter((f) => f.docId === r.id).map(({ docId: _d, ...f }) => f),
        updatedBy: users.find((x) => x.id === (r.updatedById ?? r.createdById)) ?? null,
      })),
    };
  }

  /** 合同发起选范本用:某类型(不传则全部)的现行范本,带最新文件 */
  @Get('templates/active')
  async activeTemplates(@Query('typeCode') typeCode?: string) {
    const rows = await this.prisma.contractTemplate.findMany({
      where: { status: 'active', ...(typeCode ? { contractTypeCode: String(typeCode).slice(0, 40) } : {}) },
      select: { id: true, contractTypeCode: true, nameZh: true, nameEn: true, language: true, version: true },
      orderBy: [{ contractTypeCode: 'asc' }, { nameZh: 'asc' }],
    });
    const files = await this.prisma.attachment.findMany({
      where: { docType: TEMPLATE_DOC, docId: { in: rows.map((r) => r.id) } }, select: { id: true, docId: true, fileName: true }, orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({ ...r, file: files.find((f) => f.docId === r.id) ?? null }));
  }

  @Post('templates')
  @RequirePerm(TEMPLATE_PERM)
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(templateSchema)) dto: z.infer<typeof templateSchema>) {
    await this.assertType(dto.contractTypeCode);
    const row = await this.prisma.contractTemplate.create({ data: { ...dto, createdById: u.id } });
    await this.audit.log(u.id, 'contract.template.create', `${TEMPLATE_DOC}:${row.id}`, { nameZh: row.nameZh, version: row.version, status: row.status });
    return row;
  }

  @Put('templates/:id')
  @RequirePerm(TEMPLATE_PERM)
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(templateSchema)) dto: z.infer<typeof templateSchema>) {
    const old = await this.prisma.contractTemplate.findUnique({ where: { id } });
    if (!old) throw new BizException('common.notFound', 404);
    await this.assertType(dto.contractTypeCode);
    const row = await this.prisma.contractTemplate.update({ where: { id }, data: { ...dto, updatedById: u.id } });
    await this.audit.log(u.id, 'contract.template.update', `${TEMPLATE_DOC}:${id}`, { from: { status: old.status, version: old.version }, to: { status: row.status, version: row.version } });
    return row;
  }

  /** 删除:已被合同引用的范本不能删(合同要能追溯所用范本),请改为「已废止」 */
  @Delete('templates/:id')
  @RequirePerm(TEMPLATE_PERM)
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const old = await this.prisma.contractTemplate.findUnique({ where: { id } });
    if (!old) throw new BizException('common.notFound', 404);
    const used = await this.prisma.contractApproval.count({ where: { templateId: id } });
    if (used) throw new BizException('contract.templateInUse', 400, { n: used });
    await this.prisma.$transaction([
      this.prisma.attachment.deleteMany({ where: { docType: TEMPLATE_DOC, docId: id } }),
      this.prisma.contractTemplate.delete({ where: { id } }),
    ]);
    await this.audit.log(u.id, 'contract.template.delete', `${TEMPLATE_DOC}:${id}`, { nameZh: old.nameZh, version: old.version });
    return true;
  }

  private async assertType(code: string) {
    const t = await this.prisma.contractType.findUnique({ where: { code }, select: { isActive: true } });
    if (!t?.isActive) throw new BizException('validation.failed', 400, undefined, [{ path: 'contractTypeCode', message: 'unknown contract type' }]);
  }
}
