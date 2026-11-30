// 工程项目模块:注册单据定义、权限点、工作台应用;提供项目看板(收入 / 产值 / 成本 / 毛利 / 进度)与项目成员维护
import './eng.entities';
import './eng.analytics';
import './eng.posting';
import './eng.fund-sources';
import { Body, Controller, Get, Module, OnModuleInit, Param, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { mspdiToPlan, planToExcel, planToMspdi } from './gantt-io';
import { batchesOf, setPlanned } from '../trade/stock-batches';
import { Prisma } from '@prisma/client';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { z } from 'zod';
import { ZodPipe } from '../../common/http';
import { AuditService } from '../../core/core.module';
import { DocAccessService } from '../../core/doc-access';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { ENG_REVIEW } from './eng.review';
import { ENG_DEFS, plannedPct } from './eng.defs';
import { CLOSE_KINDS, CloseKind, COST_ITEMS, partnerOf, retentionPositions } from './closeout.defs';
import { bizTodayDate } from '../../core/biz-date';
import { ReminderService } from '../collab/reminders';
import { POSTED } from '../finance/pl-closing';
import './eng.hints';

const membersSchema = z.object({
  members: z.array(z.object({ userId: z.string().min(1).max(40), role: z.enum(['manager', 'member']).default('member') })).max(500),
});

const num = (v: unknown) => Number(v ?? 0);

/** 质保金状态:cleared 已退清 / none 质保期未确定(合同未竣工结算)/ notDue 未到期 / soon 30 天内到期 / overdue 已到期未退 */
export type WarrantyStatus = 'cleared' | 'none' | 'notDue' | 'soon' | 'overdue';
export function warrantyStatus(balance: Prisma.Decimal, end: Date | null, today: Date): { status: WarrantyStatus; daysLeft: number | null } {
  if (balance.lte(0)) return { status: 'cleared', daysLeft: end ? Math.round((end.getTime() - today.getTime()) / 864e5) : null };
  if (!end) return { status: 'none', daysLeft: null };
  const daysLeft = Math.round((end.getTime() - today.getTime()) / 864e5);
  return { status: daysLeft < 0 ? 'overdue' : daysLeft <= 30 ? 'soon' : 'notDue', daysLeft };
}

interface LedgerContract {
  id: string; docNo: string; contractCode: string | null; contractNo: string | null; projectId: string; currency: string; rate: Prisma.Decimal;
  retentionRate: Prisma.Decimal; retentionReleased: Prisma.Decimal; warrantyEndDate: Date | null; finalSettledAt: Date | null; ownerId: string; createdById: string;
  clientId?: string; subcontractorId?: string;
}

@Controller('eng')
class EngController {
  constructor(
    private readonly prisma: PrismaService, private readonly engine: DocEngineService, private readonly access: DocAccessService,
    private readonly audit: AuditService,
  ) {}

  // ---------------- 项目成员 ----------------

  /** 可维护成员:有「项目成员管理」权限,或本项目的项目经理 */
  private async canManageMembers(u: AuthUser, projectId: string) {
    if (hasPerm(u, 'eng:member:manage')) return true;
    const [p, m] = await Promise.all([
      this.prisma.project.findUnique({ where: { id: projectId }, select: { managerId: true } }),
      this.prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: u.id } } }),
    ]);
    return p?.managerId === u.id || m?.role === 'manager';
  }

  @Get('projects/:id/members')
  async members(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const project = await this.prisma.project.findUnique({ where: { id } });
    if (!project) throw new BizException('common.notFound', 404);
    const rows = await this.prisma.projectMember.findMany({
      where: { projectId: id }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      include: { user: { select: { id: true, username: true, nameZh: true, nameEn: true, position: true } } },
    });
    const isMember = rows.some((r) => r.userId === u.id) || project.managerId === u.id;
    if (!isMember && !['eng:dashboard:view', 'eng:member:manage', 'masterdata:view'].some((p) => hasPerm(u, p))) throw new BizException('common.forbidden', 403);
    return {
      canManage: await this.canManageMembers(u, id),
      members: rows.map((r) => ({ userId: r.userId, role: r.role, user: r.user, createdAt: r.createdAt })),
    };
  }

  /** 整体替换成员名单(留痕);项目经理(档案上的 managerId)始终保留 */
  @Put('projects/:id/members')
  async saveMembers(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(membersSchema)) dto: z.infer<typeof membersSchema>) {
    const project = await this.prisma.project.findUnique({ where: { id } });
    if (!project) throw new BizException('common.notFound', 404);
    if (!(await this.canManageMembers(u, id))) throw new BizException('eng.memberManage', 403);
    const wanted = new Map(dto.members.map((m) => [m.userId, m.role]));
    if (project.managerId) wanted.set(project.managerId, 'manager');
    const users = await this.prisma.user.count({ where: { id: { in: [...wanted.keys()] } } });
    if (users !== wanted.size) throw new BizException('validation.failed', 400);
    const before = await this.prisma.projectMember.findMany({ where: { projectId: id }, select: { userId: true, role: true } });
    await this.prisma.$transaction([
      this.prisma.projectMember.deleteMany({ where: { projectId: id, userId: { notIn: [...wanted.keys()] } } }),
      ...[...wanted].map(([userId, role]) => this.prisma.projectMember.upsert({
        where: { projectId_userId: { projectId: id, userId } }, create: { projectId: id, userId, role }, update: { role },
      })),
    ]);
    await this.audit.log(u.id, 'eng.project.members', `project:${id}`, { before, after: [...wanted].map(([userId, role]) => ({ userId, role })) });
    return true;
  }

  /** 项目全景:PJ → 合同 CT → 后续单据(按来源关系展开),附报销单 */
  @Get('projects/:id/relations')
  async relations(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    if (!['eng:dashboard:view', 'masterdata:view'].some((p) => hasPerm(u, p))) throw new BizException('common.forbidden', 403);
    const project = await this.prisma.project.findUnique({ where: { id } });
    if (!project) throw new BizException('common.notFound', 404);
    const claims = await this.prisma.expenseClaim.findMany({
      where: { lines: { some: { projectId: id } } }, select: { id: true, docNo: true, reason: true, status: true, totalAmount: true }, orderBy: { docDate: 'asc' },
    });
    return {
      project: { id: project.id, code: project.code, nameZh: project.nameZh, nameEn: project.nameEn, kind: project.kind },
      tree: await this.engine.projectTree(u, id),
      // 报销单同样按单据访问权限过滤
      expenseClaims: (await Promise.all(claims.map(async (c) => ((await this.access.canView(u, 'expense_claim', c.id)) ? c : null))))
        .filter((c): c is (typeof claims)[number] => c !== null)
        .map((c) => ({ ...c, totalAmount: c.totalAmount.toString() })),
    };
  }

  /**
   * 项目看板:按项目汇总(本位币)。
   * 收入口径 = 业主计量产值;成本口径 = 对下结算 + 工程领料(材料实际耗用)+ 报销费用
   * 采购订单只作「已下单」参考,不计成本:采购入库进库存,领用到项目时才转成本(与凭证口径一致,避免重复计算)
   * 进度:当前执行计划的计划完成 %(截至今天)与实际完成 %
   * ponytail: 当前按项目全量汇总,项目上百后改为物化视图
   */
  @Get('projects')
  @RequirePerm('eng:dashboard:view')
  async projects() {
    const projects = await this.prisma.project.findMany({ where: { kind: 'engineering' }, orderBy: { code: 'asc' } });
    const ids = projects.map((p) => p.id);
    const approved = { status: 'approved', projectId: { in: ids } };

    const [mc, om, ss, po, expense, omRows, ssRows, mi, plans, mr] = await Promise.all([
      // 合同额只算经营合同(框架协议的上限金额、意向书不计入)
      this.prisma.mainContract.groupBy({ by: ['projectId'], where: { ...approved, contractNature: 'business' }, _sum: { baseAmount: true } }),
      this.prisma.ownerMeasurement.groupBy({ by: ['projectId'], where: approved, _sum: { baseAmount: true } }),
      this.prisma.subSettlement.groupBy({ by: ['projectId'], where: approved, _sum: { baseAmount: true } }),
      this.prisma.purchaseOrder.groupBy({ by: ['projectId'], where: approved, _sum: { baseAmount: true } }),
      this.prisma.expenseClaimLine.groupBy({ by: ['projectId'], where: { projectId: { in: ids }, claim: { status: 'approved' } }, _sum: { baseAmount: true } }),
      this.prisma.ownerMeasurement.findMany({ where: approved, select: { id: true, projectId: true } }),
      this.prisma.subSettlement.findMany({ where: approved, select: { id: true, projectId: true } }),
      this.prisma.materialIssue.groupBy({ by: ['projectId'], where: approved, _sum: { baseAmount: true } }),
      this.prisma.schedulePlan.findMany({ where: { projectId: { in: ids }, isActive: true }, include: { lines: true } }),
      this.prisma.materialReturn.groupBy({ by: ['projectId'], where: approved, _sum: { baseAmount: true } }),
    ]);
    // 劳务用工(本位币)与租赁设备费(只算租赁部分:自有设备不出凭证,口径与总账一致)
    const [labor, rentRows] = await Promise.all([
      this.prisma.laborTimesheet.groupBy({ by: ['projectId'], where: approved, _sum: { baseAmount: true } }),
      this.prisma.equipmentUsage.findMany({ where: approved, select: { projectId: true, rentAmount: true, rate: true } }),
    ]);
    const rentOf = (id: string) => rentRows.filter((r) => r.projectId === id).reduce((t, r) => t + num(r.rentAmount) * num(r.rate), 0);
    // 收付款通过来源单据归到项目
    const [receipts, payments] = await Promise.all([
      this.prisma.fundBill.findMany({ where: { docType: 'receipt', status: 'approved', sourceType: 'owner_measurement', sourceId: { in: omRows.map((r) => r.id) } }, select: { sourceId: true, baseAmount: true } }),
      this.prisma.fundBill.findMany({ where: { docType: 'payment', status: 'approved', sourceType: 'sub_settlement', sourceId: { in: ssRows.map((r) => r.id) } }, select: { sourceId: true, baseAmount: true } }),
    ]);
    const sumBy = (rows: { projectId: string | null; _sum: { baseAmount: Prisma.Decimal | null } }[], id: string) => num(rows.find((r) => r.projectId === id)?._sum.baseAmount);
    const sumFund = (bills: { sourceId: string | null; baseAmount: Prisma.Decimal }[], srcRows: { id: string; projectId: string }[], id: string) => {
      const srcIds = new Set(srcRows.filter((r) => r.projectId === id).map((r) => r.id));
      return bills.filter((b) => b.sourceId && srcIds.has(b.sourceId)).reduce((s, b) => s + num(b.baseAmount), 0);
    };

    return projects.map((p) => {
      const contract = sumBy(mc, p.id);
      const measured = sumBy(om, p.id);
      const subSettled = sumBy(ss, p.id);
      const purchase = sumBy(po, p.id);
      // 材料成本 = 领料 − 退料
      const material = sumBy(mi, p.id) - sumBy(mr, p.id);
      const exp = sumBy(expense, p.id);
      const laborCost = sumBy(labor, p.id);
      const equipmentCost = Math.round(rentOf(p.id) * 100) / 100;
      const cost = subSettled + material + exp + laborCost + equipmentCost;
      const plan = plans.find((x) => x.projectId === p.id);
      return {
        id: p.id, code: p.code, nameZh: p.nameZh, nameEn: p.nameEn, country: p.country, status: p.status,
        contract, measured, received: sumFund(receipts, omRows, p.id),
        subSettled, subPaid: sumFund(payments, ssRows, p.id), purchase, material, expense: exp, labor: laborCost, equipment: equipmentCost, cost,
        schedule: plan ? { planId: plan.id, planned: plannedPct(plan.lines, new Date()), actual: num(plan.actualPct), planEnd: plan.planEnd } : null,
        targetCost: p.targetCost === null ? null : num(p.targetCost),
        margin: measured - cost,
        marginRate: measured ? (measured - cost) / measured : null,
        progress: contract ? measured / contract : null,
      };
    });
  }

  /** 甘特图:项目当前执行的进度计划(任务计划起止 / 实际起止 / 完成 %);按单据访问权限控制 */
  @Get('projects/:id/schedule')
  async schedule(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const plan = await this.prisma.schedulePlan.findFirst({ where: { projectId: id, isActive: true }, include: { lines: { orderBy: { seq: 'asc' } } } });
    if (!plan) return null;
    if (!(await this.access.canView(u, 'schedule_plan', plan.id))) throw new BizException('common.forbidden', 403);
    const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    return {
      planId: plan.id, docNo: plan.docNo, version: plan.version, planStart: iso(plan.planStart), planEnd: iso(plan.planEnd),
      planned: plannedPct(plan.lines, new Date()), actual: num(plan.actualPct),
      tasks: plan.lines.map((l) => ({
        id: l.id, wbsCode: l.wbsCode, name: l.name, planStart: iso(l.planStart), planEnd: iso(l.planEnd), weight: num(l.weight),
        actualPct: num(l.actualPct), actualStart: iso(l.actualStart), actualEnd: iso(l.actualEnd),
        // 截至今天这项任务按计划应完成的 %
        plannedPct: Math.round(plannedPct([{ ...l, weight: 100 }], new Date()) * 100) / 100,
      })),
    };
  }

  /** 甘特图:项目的全部进度计划版本(草稿、审批中、已批复;当前执行的排在最前),只列有权查看的 */
  @Get('projects/:id/plans')
  async plans(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const rows = await this.prisma.schedulePlan.findMany({
      where: { projectId: id, status: { not: 'cancelled' } }, orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
      select: { id: true, docNo: true, version: true, status: true, isActive: true, planStart: true, planEnd: true, createdById: true, createdAt: true },
    });
    const out = [];
    for (const r of rows) if (await this.access.canView(u, 'schedule_plan', r.id)) out.push({ ...r, planStart: r.planStart?.toISOString().slice(0, 10) ?? null, planEnd: r.planEnd?.toISOString().slice(0, 10) ?? null, mine: r.createdById === u.id });
    return out;
  }

  /** 甘特图导出:format = xlsx(任务表 + 横道)/ xml(MS Project);任何状态的计划版本都可导出 */
  @Get('schedule-plans/:id/export')
  async exportPlan(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('format') format: string, @Res({ passthrough: true }) res: Response) {
    if (!(await this.access.canView(u, 'schedule_plan', id))) throw new BizException('common.forbidden', 403);
    const plan = await this.prisma.schedulePlan.findUnique({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } }, } });
    if (!plan || !plan.lines.length) throw new BizException('common.notFound', 404);
    const project = await this.prisma.project.findUnique({ where: { id: plan.projectId }, select: { code: true, nameZh: true } });
    const title = `${project?.nameZh ?? ''} 进度计划 ${plan.version ?? plan.docNo}`.trim();
    const tasks = plan.lines.map((l) => ({ ...l, weight: num(l.weight), actualPct: num(l.actualPct) }));
    const name = encodeURIComponent(`${title}.${format === 'xml' ? 'xml' : 'xlsx'}`);
    if (format === 'xml') {
      res.set({ 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename*=UTF-8''${name}` });
      return new StreamableFile(Buffer.from(planToMspdi(title, tasks), 'utf8'));
    }
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename*=UTF-8''${name}` });
    return new StreamableFile(await planToExcel(title, tasks, new Date()));
  }

  /** 导入 MS Project 另存为的 XML:只解析返回任务(不写库),前端放进甘特图编辑后保存为进度计划草稿 */
  @Post('schedule-plans/import')
  @RequirePerm('eng:sp:create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  importPlan(@UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new BizException('validation.failed');
    return mspdiToPlan(file.buffer.toString('utf8').replace(/^\uFEFF/, ''));
  }

  // ---------------- 物资追溯 ----------------

  /** 材料需用计划全貌:每行 计划量 / 已入库(本计划)/ 已领用 / 已退料 / 结余,以及相关的采购申请、采购订单、入库单、领料单、退料单 */
  @Get('material-plans/:id/overview')
  async planOverview(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    if (!(await this.access.canView(u, 'material_plan', id))) throw new BizException('common.forbidden', 403);
    const plan = await this.prisma.materialPlan.findUnique({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } } } });
    if (!plan) throw new BizException('common.notFound', 404);
    const reqs = await this.prisma.purchaseRequisition.findMany({ where: { sourceId: id }, select: { id: true, docNo: true, status: true, docDate: true } });
    const links = reqs.length ? await this.prisma.docLink.findMany({ where: { fromType: 'purchase_requisition', fromId: { in: reqs.map((r) => r.id) }, toType: { in: ['purchase_order', 'purchase_inquiry'] } } }) : [];
    const rqIds = links.filter((l) => l.toType === 'purchase_inquiry').map((l) => l.toId);
    const rqLinks = rqIds.length ? await this.prisma.docLink.findMany({ where: { fromType: 'purchase_inquiry', fromId: { in: rqIds }, toType: 'purchase_order' } }) : [];
    const poIds = [...links.filter((l) => l.toType === 'purchase_order').map((l) => l.toId), ...rqLinks.map((l) => l.toId)];
    const pos = poIds.length ? await this.prisma.purchaseOrder.findMany({ where: { id: { in: poIds } }, select: { id: true, docNo: true, status: true, docDate: true } }) : [];
    const grs = await this.prisma.goodsReceipt.findMany({ where: { materialPlanId: id }, select: { id: true, docNo: true, status: true, docDate: true, lines: { select: { itemId: true, qty: true } } } });
    const issues = await this.prisma.materialIssue.findMany({ where: { projectId: plan.projectId }, select: { id: true, docNo: true, status: true, docDate: true, lines: { select: { id: true, itemId: true, part: true, qty: true, returnedQty: true } } } });
    const itemIds = new Set(plan.lines.map((l) => l.itemId));
    const part = (v: string | null) => String(v ?? '').trim();
    const relIssues = issues.filter((x) => x.lines.some((l) => itemIds.has(l.itemId)));
    const returns = relIssues.length ? await this.prisma.materialReturn.findMany({ where: { issueId: { in: relIssues.map((x) => x.id) } }, select: { id: true, docNo: true, status: true, docDate: true } }) : [];
    const items = await this.prisma.item.findMany({ where: { id: { in: [...itemIds] } }, select: { id: true, code: true, nameZh: true, nameEn: true, uom: true } });
    const lines = plan.lines.map((l) => {
      const received = grs.filter((g) => g.status === 'approved').flatMap((g) => g.lines).filter((x) => x.itemId === l.itemId).reduce((s, x) => s + num(x.qty), 0);
      const iss = issues.filter((x) => x.status === 'approved').flatMap((x) => x.lines).filter((x) => x.itemId === l.itemId && (!part(l.part) || part(x.part) === part(l.part)));
      const issued = iss.reduce((s, x) => s + num(x.qty), 0);
      const returned = iss.reduce((s, x) => s + num(x.returnedQty), 0);
      return {
        id: l.id, item: items.find((i) => i.id === l.itemId), part: l.part, planned: num(l.qty), received, issued, returned,
        net: issued - returned, left: num(l.qty) - (issued - returned),
      };
    });
    const brief = (type: string, rows: { id: string; docNo: string; status: string; docDate: Date }[]) => rows.map((r) => ({ type, id: r.id, docNo: r.docNo, status: r.status, docDate: r.docDate.toISOString().slice(0, 10) }));
    return {
      lines,
      docs: [...brief('purchase_requisition', reqs), ...brief('purchase_order', pos), ...brief('goods_receipt', grs), ...brief('material_issue', relIssues), ...brief('material_return', returns)],
    };
  }

  /** 某仓库某物料的可用批次(先进先出顺序) */
  @Get('batches')
  @RequirePerm('trade:stock:view')
  async batches(@Query('warehouseId') warehouseId: string, @Query('itemId') itemId: string) {
    if (!warehouseId || !itemId) throw new BizException('validation.failed');
    const rows = await this.prisma.$transaction((tx) => batchesOf(tx, warehouseId, itemId));
    return rows.map((b) => ({ ...b, qty: num(b.qty), used: num(b.used), remaining: num(b.remaining), receiptDate: b.receiptDate.toISOString().slice(0, 10) }));
  }

  /** 领料单的批次:已审批显示实际分配;草稿显示手工指定(没有则显示先进先出预分配)与可用批次 */
  @Get('material-issues/:id/batches')
  async issueBatches(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    if (!(await this.access.canView(u, 'material_issue', id))) throw new BizException('common.forbidden', 403);
    const doc = await this.prisma.materialIssue.findUnique({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } } } });
    if (!doc) throw new BizException('common.notFound', 404);
    const allocs = await this.prisma.stockBatchAlloc.findMany({ where: { outDocType: 'material_issue', outDocId: id }, orderBy: { receiptNo: 'asc' } });
    const items = await this.itemNames(doc.lines.map((l) => l.itemId));
    const out = [];
    for (const l of doc.lines) {
      const mine = allocs.filter((a) => a.outLineId === l.id);
      const avail = doc.status === 'approved' ? [] : await this.prisma.$transaction((tx) => batchesOf(tx, doc.warehouseId, l.itemId));
      // 草稿未指定时按先进先出预览
      let preview: { receiptLineId: string; receiptId: string; receiptNo: string; qty: number }[] = [];
      if (doc.status !== 'approved' && !mine.length) {
        let left = num(l.qty);
        for (const b of avail) { if (left <= 0) break; const q = Math.min(left, num(b.remaining)); if (q > 0) { preview.push({ receiptLineId: b.receiptLineId, receiptId: b.receiptId, receiptNo: b.receiptNo, qty: q }); left -= q; } }
      }
      out.push({
        lineId: l.id, itemId: l.itemId, itemName: items.get(l.itemId) ?? l.itemId, qty: num(l.qty), approved: doc.status === 'approved', manual: mine.some((a) => a.planned),
        allocs: mine.length ? mine.map((a) => ({ receiptLineId: a.receiptLineId, receiptId: a.receiptId, receiptNo: a.receiptNo, qty: num(a.qty), returnedQty: num(a.returnedQty) })) : preview,
        available: avail.map((b) => ({ receiptLineId: b.receiptLineId, receiptId: b.receiptId, receiptNo: b.receiptNo, receiptDate: b.receiptDate.toISOString().slice(0, 10), remaining: num(b.remaining) })),
      });
    }
    return out;
  }

  /** 领料单草稿手工指定批次(每行数量合计须等于领料数量;传空数组恢复先进先出) */
  @Put('material-issues/:id/batches')
  async setIssueBatches(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(z.object({
    lines: z.array(z.object({ lineId: z.string().max(40), picks: z.array(z.object({ receiptLineId: z.string().max(40), qty: z.coerce.number().min(0).max(1e9) })).max(50) })).max(500),
  }))) dto: { lines: { lineId: string; picks: { receiptLineId: string; qty: number }[] }[] }) {
    const doc = await this.prisma.materialIssue.findUnique({ where: { id }, include: { lines: true } });
    if (!doc) throw new BizException('common.notFound', 404);
    if (doc.createdById !== u.id) throw new BizException('doc.notOwner', 403);
    if (!['draft', 'rejected', 'returned', 'withdrawn'].includes(doc.status)) throw new BizException('doc.notEditable');
    await this.prisma.$transaction(async (tx) => {
      for (const x of dto.lines) {
        const l = doc.lines.find((y) => y.id === x.lineId);
        if (!l) continue;
        await setPlanned(tx, { warehouseId: doc.warehouseId, itemId: l.itemId, qty: l.qty, outDocType: 'material_issue', outDocId: doc.id, outDocNo: doc.docNo, outLineId: l.id, picks: x.picks });
      }
    });
    return true;
  }

  /** 入库单各批次的去向:入库量 / 已领 / 剩余,以及领用它的领料单、发货单 */
  @Get('goods-receipts/:id/batches')
  async receiptBatches(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    if (!(await this.access.canView(u, 'goods_receipt', id))) throw new BizException('common.forbidden', 403);
    const doc = await this.prisma.goodsReceipt.findUnique({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } } } });
    if (!doc) throw new BizException('common.notFound', 404);
    if (doc.status === 'approved') for (const l of doc.lines) await this.prisma.$transaction((tx) => batchesOf(tx, doc.warehouseId, l.itemId));
    const allocs = await this.prisma.stockBatchAlloc.findMany({ where: { receiptId: id, planned: false }, orderBy: { createdAt: 'asc' } });
    const items = await this.itemNames(doc.lines.map((l) => l.itemId));
    return doc.lines.map((l) => {
      const mine = allocs.filter((a) => a.receiptLineId === l.id);
      const used = mine.reduce((s, a) => s + num(a.qty) - num(a.returnedQty), 0);
      return {
        lineId: l.id, itemId: l.itemId, itemName: items.get(l.itemId) ?? l.itemId, batch: `${doc.docNo}#${l.seq}`, qty: num(l.qty), used, remaining: Math.max(0, num(l.qty) - used),
        consumers: mine.map((a) => ({ type: a.outDocType, id: a.outDocId, docNo: a.outDocNo, qty: num(a.qty), returnedQty: num(a.returnedQty) })),
      };
    });
  }

  /** 物料编码 + 名称(含已停用的物料) */
  private async itemNames(ids: string[]) {
    const rows = await this.prisma.item.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, code: true, nameZh: true } });
    return new Map(rows.map((r) => [r.id, `${r.code} ${r.nameZh}`]));
  }

  // ---------------- 经营计划执行 ----------------

  /** 当前经营计划 vs 实际(按月):产值 = 业主计量,营业额 = 销项开票,收款 = 收款单,付款 = 付款单;均为本位币、已审批 */
  @Get('projects/:id/plan-execution')
  async planExecution(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    // 经营数据(产值、收付款):需要经营计划或项目看板查看权限;有当前计划时还须能看这份计划
    if (!hasPerm(u, 'eng:bp:view') && !hasPerm(u, 'eng:dashboard:view')) throw new BizException('common.forbidden', 403);
    const plan = await this.prisma.businessPlan.findFirst({ where: { projectId: id, isActive: true }, include: { lines: { orderBy: { month: 'asc' } } } });
    if (plan && !(await this.access.canView(u, 'business_plan', plan.id))) throw new BizException('common.forbidden', 403);
    const approved = { status: 'approved', projectId: id };
    const [om, mc, sc, ss, po, salesC] = await Promise.all([
      this.prisma.ownerMeasurement.findMany({ where: approved, select: { id: true, docDate: true, baseAmount: true, rate: true, confirmedAmount: true, confirmedDate: true } }),
      this.prisma.mainContract.findMany({ where: { projectId: id }, select: { id: true } }),
      this.prisma.subContract.findMany({ where: { projectId: id }, select: { id: true } }),
      this.prisma.subSettlement.findMany({ where: { projectId: id }, select: { id: true } }),
      this.prisma.purchaseOrder.findMany({ where: { projectId: id }, select: { id: true } }),
      this.prisma.salesContract.findMany({ where: { projectId: id }, select: { id: true } }),
    ]);
    const dn = salesC.length ? await this.prisma.deliveryNote.findMany({ where: { contractId: { in: salesC.map((x) => x.id) } }, select: { id: true } }) : [];
    const incomeSrc = [...om.map((x) => x.id), ...mc.map((x) => x.id), ...salesC.map((x) => x.id), ...dn.map((x) => x.id)];
    const costSrc = [...sc.map((x) => x.id), ...ss.map((x) => x.id), ...po.map((x) => x.id)];
    const [inv, rec, pay] = await Promise.all([
      this.prisma.invoice.findMany({ where: { status: 'approved', direction: 'out', sourceId: { in: incomeSrc } }, select: { docDate: true, invoiceDate: true, baseAmount: true } }),
      this.prisma.fundBill.findMany({ where: { status: 'approved', docType: 'receipt', sourceId: { in: incomeSrc } }, select: { id: true, docDate: true, baseAmount: true } }),
      this.prisma.fundBill.findMany({ where: { status: 'approved', docType: 'payment', sourceId: { in: costSrc } }, select: { id: true, docDate: true, baseAmount: true } }),
    ]);
    // 收付款以出纳实际到账 / 付款日期为准(流程里有出纳节点时的 paid 里程碑),没有则按单据日期
    const paidAt = new Map((await this.prisma.docEvent.findMany({
      where: { docType: { in: ['receipt', 'payment'] }, docId: { in: [...rec, ...pay].map((x) => x.id) }, event: 'paid' }, select: { docId: true, at: true },
    })).map((e) => [e.docId, e.at]));
    const months = new Map<string, { plan: Record<string, number>; actual: Record<string, number>; remark?: string | null }>();
    const slot = (m: string) => {
      if (!months.has(m)) months.set(m, { plan: { output: 0, revenue: 0, receipt: 0, payment: 0 }, actual: { output: 0, revenue: 0, receipt: 0, payment: 0 } });
      return months.get(m)!;
    };
    const rate = num(plan?.rate ?? 1);
    for (const l of plan?.lines ?? []) {
      const s = slot(l.month);
      s.plan = { output: num(l.output) * rate, revenue: num(l.revenue) * rate, receipt: num(l.receipt) * rate, payment: num(l.payment) * rate };
      s.remark = l.remark;
    }
    const add = (d: Date, k: string, v: unknown) => { slot(d.toISOString().slice(0, 7)).actual[k] += num(v); };
    om.forEach((x) => add(x.docDate, 'output', x.baseAmount));
    // 营业额:贸易按销项开票;工程按收入确认口径 = 业主签认金额(签认日期),未签认的按计量金额
    inv.forEach((x) => add(x.invoiceDate ?? x.docDate, 'revenue', x.baseAmount));
    om.forEach((x) => (x.confirmedAmount !== null
      ? add(x.confirmedDate ?? x.docDate, 'revenue', num(x.confirmedAmount) * num(x.rate))
      : add(x.docDate, 'revenue', x.baseAmount)));
    rec.forEach((x) => add(paidAt.get(x.id) ?? x.docDate, 'receipt', x.baseAmount));
    pay.forEach((x) => add(paidAt.get(x.id) ?? x.docDate, 'payment', x.baseAmount));
    return {
      plan: plan ? { id: plan.id, docNo: plan.docNo, version: plan.version, currency: plan.currency } : null,
      months: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, ...v })),
    };
  }

  // ---------------- 质保金台账 / 成本预算执行 ----------------

  /**
   * 质保金台账:按合同列出对上 / 对下的 累计扣留、结算调整、已退还、余额、质保期满日与状态;只列当前用户能看到的合同
   * ponytail: 按合同逐个校验数据范围(canView),合同上千后改为按范围一次过滤
   */
  @Get('retention-ledger')
  async retentionLedger(@CurrentUser() u: AuthUser) {
    if (!['eng:dashboard:view', 'eng:rr:view', 'eng:srr:view'].some((p) => hasPerm(u, p))) throw new BizException('common.forbidden', 403);
    const today = bizTodayDate();
    const db = this.prisma as unknown as Prisma.TransactionClient;
    const items = [];
    for (const kind of ['main', 'sub'] as CloseKind[]) {
      const k = CLOSE_KINDS[kind];
      const rows = await (this.prisma[k.model] as unknown as { findMany(a: object): Promise<LedgerContract[]> }).findMany({ where: { status: 'approved', contractNature: 'business' }, orderBy: { docNo: 'asc' } });
      const pos = await retentionPositions(db, kind, rows);
      for (const c of rows) {
        const p = pos.get(c.id)!;
        // 没有任何质保金发生过的合同不列
        if (p.held.isZero() && p.adjust.isZero() && p.released.isZero()) continue;
        if (!(await this.access.canView(u, k.docType, c.id))) continue;
        const w = warrantyStatus(p.balance, c.warrantyEndDate, today);
        items.push({
          kind, contractId: c.id, docNo: c.docNo, contractCode: c.contractCode, contractNo: c.contractNo, projectId: c.projectId, partnerId: partnerOf(kind, c as never),
          currency: c.currency, retentionRate: num(c.retentionRate), held: num(p.held), adjust: num(p.adjust), released: num(p.released), balance: num(p.balance),
          warrantyEndDate: c.warrantyEndDate?.toISOString().slice(0, 10) ?? null, finalSettled: !!c.finalSettledAt, status: w.status, daysLeft: w.daysLeft,
        });
      }
    }
    return items;
  }

  /**
   * 设备台账(按月):每台设备一行——自有 / 租赁、当前项目、状态、本期使用量(按计价单位)、本期费用(本位币,含自有设备内部核算)、
   * 使用天数(有使用记录的日期数)与闲置天数(本期天数 − 使用天数)。只统计已审批的使用记录;停用的设备仅在本期有使用时列出
   */
  @Get('equipment-ledger')
  async equipmentLedger(@CurrentUser() u: AuthUser, @Query(new ZodPipe(z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }))) q: { period: string }) {
    if (!hasPerm(u, 'masterdata:view') && !hasPerm(u, 'eng:tb:view')) throw new BizException('common.forbidden', 403);
    const [y, m] = q.period.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1, 1));
    const end = new Date(Date.UTC(y, m, 1));
    const days = Math.round((end.getTime() - start.getTime()) / 864e5);
    const lines = await this.prisma.equipmentUsageLine.findMany({
      where: { useDate: { gte: start, lt: end }, doc: { status: 'approved' } },
      select: { equipmentId: true, useDate: true, qty: true, amount: true, doc: { select: { rate: true } } },
    });
    const used = new Map<string, { qty: number; amount: number; dates: Set<string> }>();
    for (const l of lines) {
      const x = used.get(l.equipmentId) ?? { qty: 0, amount: 0, dates: new Set<string>() };
      x.qty += num(l.qty);
      x.amount += num(l.amount) * num(l.doc.rate);
      x.dates.add(l.useDate.toISOString().slice(0, 10));
      used.set(l.equipmentId, x);
    }
    const equipments = await this.prisma.equipment.findMany({ where: { OR: [{ isActive: true }, { id: { in: [...used.keys()] } }] }, orderBy: { code: 'asc' } });
    const round = (v: number) => Math.round(v * 100) / 100;
    const rows = equipments.map((e) => {
      const x = used.get(e.id);
      const usedDays = x?.dates.size ?? 0;
      return {
        id: e.id, code: e.code, nameZh: e.nameZh, nameEn: e.nameEn, model: e.model, ownership: e.ownership, projectId: e.projectId, status: e.status, isActive: e.isActive,
        rateUnit: e.rateUnit, qty: Math.round((x?.qty ?? 0) * 1000) / 1000, amount: round(x?.amount ?? 0), usedDays, idleDays: days - usedDays,
      };
    });
    return { period: q.period, days, rows, totals: { amount: round(rows.reduce((s, r) => s + r.amount, 0)), usedDays: rows.reduce((s, r) => s + r.usedDays, 0), idleDays: rows.reduce((s, r) => s + r.idleDays, 0) } };
  }

  /**
   * 成本预算执行:项目当前预算(已审批、isActive)按成本项对比总账实际(项目维度,已审核 / 已过账凭证,借 − 贷,本位币)
   * 「已承诺未发生」参考列只对 5401.01 分包成本:已审批分包合同额 − 已审批对下结算(本位币,不小于 0)
   */
  @Get('projects/:id/cost-budget')
  async costBudgetExecution(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    if (!hasPerm(u, 'eng:cb:view') && !hasPerm(u, 'eng:dashboard:view')) throw new BizException('common.forbidden', 403);
    const project = await this.prisma.project.findUnique({ where: { id } });
    if (!project) throw new BizException('common.notFound', 404);
    const budget = await this.prisma.costBudget.findFirst({ where: { projectId: id, isActive: true, status: 'approved' }, include: { lines: { orderBy: { seq: 'asc' } } } });
    if (budget && !(await this.access.canView(u, 'cost_budget', budget.id))) throw new BizException('common.forbidden', 403);
    const [ledger, sc, ss] = await Promise.all([
      this.prisma.voucherLine.groupBy({
        by: ['accountCode'], where: { projectId: id, accountCode: { startsWith: '5401' }, voucher: { status: { in: POSTED } } }, _sum: { debit: true, credit: true },
      }),
      this.prisma.subContract.aggregate({ where: { projectId: id, status: 'approved', contractNature: 'business' }, _sum: { baseAmount: true } }),
      this.prisma.subSettlement.aggregate({ where: { projectId: id, status: 'approved' }, _sum: { baseAmount: true } }),
    ]);
    const rate = num(budget?.rate ?? 1);
    const actualOf = (item: string) => ledger.filter((r) => r.accountCode === item || r.accountCode.startsWith(`${item}.`)).reduce((s, r) => s + num(r._sum.debit) - num(r._sum.credit), 0);
    const committed = Math.max(0, num(sc._sum.baseAmount) - num(ss._sum.baseAmount));
    const rows = COST_ITEMS.map((c) => {
      const line = budget?.lines.find((l) => l.costItem === c.code);
      const planned = line ? Math.round(num(line.budgetAmount) * rate * 100) / 100 : 0;
      const actual = Math.round(actualOf(c.code) * 100) / 100;
      return {
        costItem: c.code, nameZh: c.zh, nameEn: c.en, budget: planned, actual, diff: Math.round((planned - actual) * 100) / 100,
        rate: planned > 0 ? Math.round((actual / planned) * 1000) / 10 : null, over: actual > planned, hasBudget: !!line,
        committed: c.code === '5401.01' ? committed : null,
      };
    }).filter((r) => r.hasBudget || r.actual !== 0 || (r.committed ?? 0) > 0);
    const sum = (k: 'budget' | 'actual') => Math.round(rows.reduce((s, r) => s + r[k], 0) * 100) / 100;
    const totals = { budget: sum('budget'), actual: sum('actual'), diff: Math.round((sum('budget') - sum('actual')) * 100) / 100, rate: sum('budget') > 0 ? Math.round((sum('actual') / sum('budget')) * 1000) / 10 : null, committed };
    return { budget: budget ? { id: budget.id, docNo: budget.docNo, version: budget.version, currency: budget.currency, rate } : null, rows, totals };
  }

  /** 单个项目:月度产值与成本趋势 */
  @Get('projects/:id/trend')
  @RequirePerm('eng:dashboard:view')
  async trend(@Param('id') id: string) {
    const project = await this.prisma.project.findUnique({ where: { id } });
    if (!project) throw new BizException('common.notFound', 404);
    const approved = { status: 'approved', projectId: id };
    const [om, ss, mi, claims, mr] = await Promise.all([
      this.prisma.ownerMeasurement.findMany({ where: approved, select: { docDate: true, baseAmount: true } }),
      this.prisma.subSettlement.findMany({ where: approved, select: { docDate: true, baseAmount: true } }),
      this.prisma.materialIssue.findMany({ where: approved, select: { docDate: true, baseAmount: true } }),
      this.prisma.expenseClaimLine.findMany({ where: { projectId: id, claim: { status: 'approved' } }, select: { baseAmount: true, claim: { select: { docDate: true } } } }),
      this.prisma.materialReturn.findMany({ where: approved, select: { docDate: true, baseAmount: true } }),
    ]);
    const [labor, rent] = await Promise.all([
      this.prisma.laborTimesheet.findMany({ where: approved, select: { docDate: true, baseAmount: true } }),
      this.prisma.equipmentUsage.findMany({ where: approved, select: { docDate: true, rentAmount: true, rate: true } }),
    ]);
    const months = new Map<string, { measured: number; cost: number }>();
    const add = (d: Date, field: 'measured' | 'cost', v: Prisma.Decimal) => {
      const m = d.toISOString().slice(0, 7);
      const cur = months.get(m) ?? { measured: 0, cost: 0 };
      cur[field] += num(v);
      months.set(m, cur);
    };
    om.forEach((r) => add(r.docDate, 'measured', r.baseAmount));
    [...ss, ...mi].forEach((r) => add(r.docDate, 'cost', r.baseAmount));
    claims.forEach((r) => add(r.claim.docDate, 'cost', r.baseAmount));
    mr.forEach((r) => add(r.docDate, 'cost', r.baseAmount.neg()));
    labor.forEach((r) => add(r.docDate, 'cost', r.baseAmount));
    rent.forEach((r) => add(r.docDate, 'cost', r.rentAmount.mul(r.rate).toDecimalPlaces(2)));
    return [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, ...v }));
  }
}

@Module({ controllers: [EngController] })
export class EngineeringModule implements OnModuleInit {
  constructor(
    private readonly engine: DocEngineService, private readonly registry: Registry, private readonly reminders: ReminderService, private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    ENG_DEFS.forEach((d) => this.engine.register({ ...d, reviewFacts: d.reviewFacts ?? ENG_REVIEW[d.code] }));
    // 质保期到期提醒:质保期满前 N 天内及已到期、质保金余额 > 0 的合同,每天提醒合同经办人一次(去重键含日期)
    this.reminders.register({
      code: 'retention_due', nameZh: '质保金到期提醒', nameEn: 'Retention due',
      defaults: { enabled: true, days: 30, repeatDays: 1, maxTimes: 1 },
      collect: async (st, now) => {
        const today = bizTodayDate(now);
        const until = new Date(today.getTime() + st.days * 864e5);
        const db = this.prisma as unknown as Prisma.TransactionClient;
        const items = [];
        for (const kind of ['main', 'sub'] as CloseKind[]) {
          const k = CLOSE_KINDS[kind];
          const rows = await (this.prisma[k.model] as unknown as { findMany(a: object): Promise<LedgerContract[]> }).findMany({
            where: { status: 'approved', finalSettledAt: { not: null }, warrantyEndDate: { not: null, lte: until } }, take: 2000,
          });
          const pos = await retentionPositions(db, kind, rows);
          for (const c of rows) {
            const p = pos.get(c.id)!;
            if (!p.balance.gt(0) || !c.warrantyEndDate) continue;
            const left = Math.round((c.warrantyEndDate.getTime() - today.getTime()) / 864e5);
            const end = c.warrantyEndDate.toISOString().slice(0, 10);
            items.push({
              key: `${k.docType}:${c.id}:${today.toISOString().slice(0, 10)}`, userIds: [...new Set([c.ownerId, c.createdById])], docType: k.docType, docId: c.id,
              title: `【质保金到期】${kind === 'main' ? '主合同' : '分包合同'} ${c.docNo} 质保期${left >= 0 ? `将于 ${left} 天后` : `已于 ${-left} 天前`}(${end}),质保金余额 ${p.balance.toString()} ${c.currency},请办理${kind === 'main' ? '收回' : '退还'}`,
            });
          }
        }
        return items;
      },
    });
    this.registry.registerModule({
      code: 'engineering',
      nameZh: '工程项目',
      nameEn: 'Engineering',
      permissions: [
        ...ENG_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'eng:dashboard:view', nameZh: '项目看板', nameEn: 'Project dashboard' },
        { code: 'eng:member:manage', nameZh: '项目成员管理(全部项目)', nameEn: 'Manage project members (all projects)' },
        { code: 'eng:settings', nameZh: '工程设置(劳务班组、机械设备)', nameEn: 'Engineering settings (labour teams, equipment)' },
      ],
      apps: [
        ...ENG_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'eng-dashboard', category: 'engineering', nameZh: '项目看板', nameEn: 'Project Dashboard', icon: 'FundOutlined', color: '#52c41a', route: '/eng/dashboard', status: 'ready', perm: 'eng:dashboard:view', module: 'eng_project', sort: 7 },
      ],
    });
  }
}
