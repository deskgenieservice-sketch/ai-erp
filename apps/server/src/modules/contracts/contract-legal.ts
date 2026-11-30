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
import { DocEngineService } from '../docengine/doc-engine.service';
import { DocAccessService } from '../../core/doc-access';
import { contractBizDocCodes } from './contract-hooks';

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
/** 我的合同台账页签:待修改(制单 / 撤回 / 驳回)· 审批中 · 已完成 · 已推送财务(已完成且涉及金额)· 已停止 */
const LEDGER_TABS = ['todo', 'approving', 'done', 'finance', 'stopped'] as const;
const TAB_OF = (r: { status: string; financePushedAt?: unknown }): (typeof LEDGER_TABS)[number][] => {
  if (['draft', 'withdrawn', 'rejected'].includes(r.status)) return ['todo'];
  if (r.status === 'approving') return ['approving'];
  if (r.status === 'approved') return r.financePushedAt ? ['done', 'finance'] : ['done'];
  if (r.status === 'terminated') return ['stopped'];
  return [];
};
/** 台账里的「收付 / 生成」按钮:生效中按进财务方式;已停止只办理终止结算差额(还欠的按原方向,多收付的反方向退回) */
function pushTargetOf(r: Record<string, unknown>, bizMade: boolean): string | null {
  const normal = r.incomeExpense === 'income' ? 'receipt' : 'payment';
  if (r.status === 'terminated') {
    if (r.financeMode !== 'direct') return null;
    const diff = Number(r.currentAmount ?? 0) - Number(r.settledAmount ?? 0);
    return diff > 0.005 ? normal : diff < -0.005 ? (normal === 'receipt' ? 'payment' : 'receipt') : null;
  }
  if (r.status !== 'approved' || !r.financeMode) return null;
  if (r.financeMode === 'direct') return normal;
  return bizMade ? null : (r.businessDocType as string) ?? null;
}

const mineQuery = z.object({
  tab: z.enum(LEDGER_TABS).default('todo'),
  scope: z.enum(['mine', 'all']).default('mine'),
  keyword: z.string().trim().max(100).optional(),
});

const listQuery = z.object({
  typeCode: z.string().trim().max(40).optional(),
  status: z.enum(TEMPLATE_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
});

@Controller('contracts')
export class ContractLegalController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly engine: DocEngineService, private readonly access: DocAccessService) {}

  /** 合同的补充 / 停止记录(版本历史):能看这份合同的人可看;按时间先后 */
  @Get('history/:id')
  async history(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.access.assertCanView(u, 'contract_approval', id);
    const [sups, stops] = await Promise.all([
      this.prisma.contractSupplement.findMany({ where: { originalId: id }, orderBy: { createdAt: 'asc' }, select: { id: true, docNo: true, status: true, changeType: true, totalAmount: true, currency: true, origAmount: true, newAmount: true, origEndDate: true, newEndDate: true, reason: true, termChanges: true, createdAt: true } }),
      this.prisma.contractTermination.findMany({ where: { originalId: id }, orderBy: { createdAt: 'asc' }, select: { id: true, docNo: true, status: true, totalAmount: true, currency: true, origSettled: true, stopDate: true, reason: true, diffNote: true, createdAt: true } }),
    ]);
    const ids = [...sups.map((x) => x.id), ...stops.map((x) => x.id)];
    const ev = ids.length ? await this.prisma.docEvent.findMany({ where: { docId: { in: ids }, event: 'approved' }, select: { docId: true, at: true } }) : [];
    const at = (docId: string) => ev.find((e) => e.docId === docId)?.at ?? null;
    return [
      ...sups.map((x) => ({ kind: 'supplement' as const, docType: 'contract_supplement', ...x, approvedAt: at(x.id) })),
      ...stops.map((x) => ({ kind: 'termination' as const, docType: 'contract_termination', ...x, approvedAt: at(x.id) })),
    ].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  /**
   * 我的合同台账:默认本人发起 / 承办的合同(scope=all 时按数据权限看全部);各页签计数一并返回。
   * 审批中的带当前节点、处理人、停留天数;操作权限(撤回 / 删除)与单据页同口径
   * ponytail: 一次最多取 500 份合同在内存里分页签;单人合同上千后改为按状态 SQL 分页
   */
  @Get('mine')
  async mine(@CurrentUser() u: AuthUser, @Query(new ZodPipe(mineQuery)) q: z.infer<typeof mineQuery>) {
    const def = this.engine.def('contract_approval');
    const { items, refNames } = await this.engine.list(def, u, { page: 1, pageSize: 500, scope: q.scope, keyword: q.keyword });
    const counts = Object.fromEntries(LEDGER_TABS.map((t) => [t, 0])) as Record<(typeof LEDGER_TABS)[number], number>;
    for (const r of items) for (const t of TAB_OF(r as { status: string })) counts[t]++;
    const rows = items.filter((r) => TAB_OF(r as { status: string }).includes(q.tab));
    const ids = rows.map((r) => String(r.id));
    // 审批中:当前待办(节点、处理人、到达时间);已完成:批复 / 签订里程碑
    const [tasks, insts, events] = await Promise.all([
      q.tab === 'approving' && ids.length
        ? this.prisma.wfTask.findMany({ where: { status: { in: ['pending', 'waiting'] }, instance: { docType: def.code, docId: { in: ids }, status: 'running' } }, select: { assigneeId: true, stepNameZh: true, stepNameEn: true, activatedAt: true, instance: { select: { docId: true } } } })
        : Promise.resolve([]),
      ids.length ? this.prisma.wfInstance.findMany({ where: { docType: def.code, docId: { in: ids } }, orderBy: { createdAt: 'desc' }, select: { docId: true, initiatorId: true, approvedAt: true, status: true } }) : Promise.resolve([]),
      ['done', 'finance'].includes(q.tab) && ids.length
        ? this.prisma.docEvent.findMany({ where: { docType: def.code, docId: { in: ids }, event: { in: ['approved', 'signed'] } }, select: { docId: true, event: true, at: true } })
        : Promise.resolve([]),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(tasks.map((t) => t.assigneeId))] } }, select: { id: true, nameZh: true, nameEn: true } });
    // 已推送财务:经业务单进财务的,带出已生成的业务执行单(主合同 / 分包合同 / 销售合同 / 采购订单)
    const links = ['finance', 'done', 'stopped'].includes(q.tab) && ids.length ? await this.prisma.docLink.findMany({ where: { fromType: def.code, fromId: { in: ids }, relation: 'push' }, select: { fromId: true, toType: true, toId: true } }) : [];
    const bizDocs = new Map<string, { docType: string; id: string; docNo: string; status: string }>();
    for (const t of [...new Set(links.map((l) => l.toType))]) {
      const td = this.engine.listDefs().find((x) => x.code === t);
      if (!td || !contractBizDocCodes().includes(t)) continue;
      const rows2 = await (this.prisma as unknown as Record<string, { findMany(a: object): Promise<{ id: string; docNo: string; status: string }[]> }>)[td.model].findMany({ where: { id: { in: links.filter((l) => l.toType === t).map((l) => l.toId) } }, select: { id: true, docNo: true, status: true } });
      for (const b of rows2) bizDocs.set(b.id, { docType: t, ...b });
    }
    // 生效中的合同:是否有审批中的补充 / 停止单(有则不再给补充 / 停止按钮)
    const busyIds = new Set(ids.length && q.tab === 'done' ? [
      ...(await this.prisma.contractSupplement.findMany({ where: { originalId: { in: ids }, status: 'approving' }, select: { originalId: true } })).map((x) => x.originalId),
      ...(await this.prisma.contractTermination.findMany({ where: { originalId: { in: ids }, status: 'approving' }, select: { originalId: true } })).map((x) => x.originalId),
    ] : []);
    const now = Date.now();
    return {
      counts,
      refNames,
      items: rows.map((r) => {
        const id = String(r.id);
        const mine = tasks.filter((t) => t.instance.docId === id);
        const inst = insts.find((i) => i.docId === id);
        const arrived = mine.length ? Math.min(...mine.map((t) => t.activatedAt.getTime())) : null;
        const isOwner = r.createdById === u.id;
        return {
          id, docNo: r.docNo, docDate: r.docDate, status: r.status, contractName: r.contractName, contractTypeCode: r.contractTypeCode,
          counterpartyId: r.counterpartyId, hasAmount: r.hasAmount, incomeExpense: r.incomeExpense, currency: r.currency, totalAmount: r.totalAmount,
          endDate: r.endDate, signedDate: r.signedDate, createdById: r.createdById, updatedAt: r.updatedAt,
          // 推送财务:现行合同额、已收付、超收(收入合同收款超额照收,超出部分待处理)
          financeMode: r.financeMode ?? null, businessDocType: r.businessDocType ?? null, financePushedAt: r.financePushedAt ?? null,
          currentAmount: r.currentAmount, settledAmount: r.settledAmount,
          overAmount: Math.max(0, Number(r.settledAmount ?? 0) - Number(r.currentAmount ?? 0)),
          businessDoc: links.filter((l) => l.fromId === id).map((l) => bizDocs.get(l.toId)).find(Boolean) ?? null,
          // 审批中:当前节点(会签可能多人)、处理人、停留天数
          currentStep: mine[0] ? { nameZh: mine[0].stepNameZh, nameEn: mine[0].stepNameEn } : null,
          assignees: mine.map((t) => users.find((x) => x.id === t.assigneeId)).filter(Boolean),
          stayDays: arrived ? Math.floor((now - arrived) / 864e5) : null,
          approvedAt: events.filter((e) => e.docId === id && e.event === 'approved').map((e) => e.at).pop() ?? null,
          signedAt: events.filter((e) => e.docId === id && e.event === 'signed').map((e) => e.at).pop() ?? null,
          actions: {
            // 与单据页同口径:制单人可删「从未审批通过」的;发起人在批复前可撤回
            delete: isOwner && (def.deletableStatuses ?? ['draft']).includes(String(r.status) as 'draft'),
            withdraw: r.status === 'approving' && inst?.status === 'running' && inst.initiatorId === u.id && !inst.approvedAt,
            edit: isOwner && ['draft', 'withdrawn', 'rejected'].includes(String(r.status)),
            // 可生成的后续单据:直进财务 → 登记收款 / 付款;经业务单 → 生成对应业务单(只生成一次)
            pushTarget: pushTargetOf(r, links.some((l) => l.fromId === id && l.toType === r.businessDocType)),
            // 生效中的合同可发起补充合同 / 停止合同(没有审批中的补充 / 停止单时)
            supplement: r.status === 'approved' && !busyIds.has(id),
            stop: r.status === 'approved' && !busyIds.has(id),
          },
        };
      }),
    };
  }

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
