// 通用报销单:单据引擎的第一个实现,后续单据(差旅报销/采购订单/计量单)照此模式写
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, hasPerm } from '../../common/auth';
import { BizException } from '../../common/http';
import { assertAccountProject } from '../finance/reimburse-account';
import { Db, PrismaService } from '../../common/prisma';
import { AuditService, NumberingService } from '../../core/core.module';
import { DataScopeService } from '../../core/datascope';
import { DocAccessService } from '../../core/doc-access';
import { DomainEvents } from '../../core/events';
import { ratesOn } from '../../core/fx';
import { deptCurrency } from '../../core/books';
import { Registry, SearchDoc, WfResult } from '../../core/registry';
import { SearchService } from '../search/search.module';
import { WorkflowService } from '../workflow/workflow.service';
import { findDuplicate } from '../ai/invoice';
import { bizToday } from '../../core/biz-date';
import { BankCardService } from '../account/personal';

export const DOC_TYPE = 'expense_claim';
const EDITABLE = ['draft', 'rejected', 'withdrawn'];

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const lineSchema = z.object({
  /** 费用科目 = 可报销的会计科目编码 */
  accountCode: z.string().trim().min(1).max(40),
  projectId: z.string().min(1).nullish(),
  costDeptId: z.string().min(1).nullish(),
  occurDate: dateStr.nullish(),
  currency: z.string().length(3),
  amount: z.number().positive().max(1e12),
  description: z.string().trim().max(200).nullish(),
  invoiceNo: z.string().trim().max(40).nullish().transform((v) => v || null),
});

export const claimSchema = z.object({
  docDate: dateStr,
  deptId: z.string().min(1),
  claimantId: z.string().min(1),
  attachmentCount: z.number().int().min(0).max(999),
  reason: z.string().trim().min(1).max(100),
  remark: z.string().trim().max(400).nullish(),
  payeeName: z.string().trim().max(100).nullish(),
  payeeBank: z.string().trim().max(100).nullish(),
  payeeAccount: z.string().trim().max(64).nullish(),
  /** 选了员工银行卡时,服务端按卡覆盖上面三个快照字段 */
  payeeCardId: z.string().max(40).nullish().transform((v) => v || null),
  lines: z.array(lineSchema).max(500),
});
export type ClaimInput = z.infer<typeof claimSchema>;

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  status: z.string().optional(),
  keyword: z.string().trim().max(100).optional(),
  // mine = 我的;all = 我的数据权限范围内的全部
  scope: z.enum(['mine', 'all']).default('mine'),
});

// 请求体可省略(不抄送)
export const submitSchema = z.object({ ccUserIds: z.array(z.string().max(40)).max(20).default([]) }).default({ ccUserIds: [] });

@Injectable()
export class ExpenseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: NumberingService,
    private readonly wf: WorkflowService,
    private readonly events: DomainEvents,
    private readonly audit: AuditService,
    private readonly dataScope: DataScopeService,
    private readonly access: DocAccessService,
    private readonly search: SearchService,
    private readonly cards: BankCardService,
    private readonly registry: Registry,
  ) {}

  /**
   * 员工收款账户(选收款人时带出):本人、财务人员、人员管理员可见;其他人只返回姓名,银行信息手填。
   */
  async payeeBank(user: AuthUser, userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, nameZh: true, nameEn: true } });
    if (!u) throw new BizException('common.notFound', 404);
    // 员工收款卡(可多张,按币种默认):卡号只有本人 / 财务 / 人事看得到完整的,其他人看尾号
    const cards = await this.cards.list(user, userId);
    return { nameZh: u.nameZh, nameEn: u.nameEn, cards, visible: this.cards.canSeeFull(user, userId) };
  }

  /** 选了员工银行卡:按卡覆盖收款快照;卡已删除(停用)则保留原快照,不让已提交单据报错 */
  private async applyPayeeCard<T extends { payeeCardId?: string | null; payeeName?: string | null; payeeBank?: string | null; payeeAccount?: string | null }>(db: Db, h: T): Promise<T> {
    if (!h.payeeCardId) return h;
    const c = await db.userBankCard.findUnique({ where: { id: h.payeeCardId } });
    if (!c) return { ...h, payeeCardId: null };
    if (!c.isActive) return h;
    return { ...h, payeeName: c.accountName, payeeBank: [c.bankName, c.bankCode].filter(Boolean).join(' / '), payeeAccount: c.accountNo };
  }

  /** 新建页默认值 */
  async defaults(user: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    // 币种默认取报销人所属公司本位币;收款人默认是报销人本人,带出本人该币种默认卡(没有就取任一默认卡)
    const currency = await deptCurrency(this.prisma, u.deptId);
    const card = await this.cards.defaultCard(this.prisma, u.id, currency);
    return {
      payeeName: card?.accountName ?? u.nameZh,
      payeeBank: card ? [card.bankName, card.bankCode].filter(Boolean).join(' / ') : null,
      payeeAccount: card?.accountNo ?? null,
      payeeCardId: card?.id ?? null,
      docDate: bizToday(),
      companyId: await this.dataScope.companyOf(u.deptId),
      deptId: u.deptId,
      myDeptIds: user.deptIds,
      claimantId: u.id,
      handlerId: u.id,
      currency,
      status: 'draft',
      sourceSystem: 'manual',
      attachmentCount: 0,
      lines: [],
    };
  }

  /** 金额在服务端重算:汇率按报销日期取日期汇率表,本位币(报销部门所属公司)金额 = 原币 × 汇率;引用的主数据必须存在且启用 */
  private async buildLines(db: Db, lines: ClaimInput['lines'], docDate: string, deptId: string) {
    const [fx, accounts, projects] = await Promise.all([
      ratesOn(db, docDate, await deptCurrency(db, deptId)),
      db.account.findMany({ where: { reimbursable: true, isLeaf: true, isActive: true }, select: { code: true } }),
      db.project.findMany({ where: { status: 'active' }, select: { id: true } }),
    ]);
    const accountCodes = new Set(accounts.map((x) => x.code));
    const projectIds = new Set(projects.map((x) => x.id));
    lines.forEach((l, i) => {
      if (!accountCodes.has(l.accountCode)) throw new BizException('validation.failed', 400, undefined, [{ path: `lines.${i}.accountCode`, message: 'not a reimbursable account' }]);
      if (l.projectId && !projectIds.has(l.projectId)) throw new BizException('validation.failed', 400, undefined, [{ path: `lines.${i}.projectId`, message: 'invalid project' }]);
    });
    let total = new Prisma.Decimal(0);
    const rows = lines.map((l, i) => {
      const r = fx.get(l.currency)?.rate;
      if (!r) throw new BizException('validation.failed', 400, undefined, [{ path: `lines.${i}.currency`, message: 'unknown currency' }]);
      const amount = new Prisma.Decimal(l.amount).toDecimalPlaces(2);
      const baseAmount = amount.mul(r).toDecimalPlaces(2);
      total = total.add(baseAmount);
      return {
        seq: i + 1,
        accountCode: l.accountCode,
        projectId: l.projectId ?? null,
        costDeptId: l.costDeptId ?? null,
        occurDate: l.occurDate ? new Date(l.occurDate) : null,
        currency: l.currency,
        rate: r,
        amount,
        baseAmount,
        description: l.description ?? null,
        invoiceNo: l.invoiceNo ?? null,
      };
    });
    return { rows, total };
  }

  private async companyOf(db: Db, deptId: string) {
    const dept = await db.org.findUnique({ where: { id: deptId } });
    if (!dept) throw new BizException('validation.failed', 400, undefined, [{ path: 'deptId', message: 'dept not found' }]);
    // 向上找 type=company 的节点(与数据权限口径一致)
    const company = await this.dataScope.companyOf(deptId);
    if (!company) throw new BizException('validation.failed', 400, undefined, [{ path: 'deptId', message: 'dept has no company' }]);
    return company;
  }

  async create(dto: ClaimInput, user: AuthUser) {
    await this.dataScope.assertDeptAllowed(user, dto.deptId, DOC_TYPE);
    const claim = await this.prisma.$transaction(async (tx) => {
      const { rows, total } = await this.buildLines(tx, dto.lines, dto.docDate, dto.deptId);
      const docNo = await this.numbering.next(tx, 'BX', new Date(dto.docDate));
      const { lines: _l, ...raw } = dto;
      const header = await this.applyPayeeCard(tx, raw);
      return tx.expenseClaim.create({
        data: {
          ...header,
          docNo,
          docDate: new Date(dto.docDate),
          companyId: await this.companyOf(tx, dto.deptId),
          handlerId: user.id,
          createdById: user.id,
          totalAmount: total,
          payAmount: total,
          lines: { create: rows },
        },
      });
    });
    await this.audit.log(user.id, `${DOC_TYPE}.create`, `${DOC_TYPE}:${claim.id}`);
    await this.search.index(DOC_TYPE, claim.id);
    this.events.emit(`${DOC_TYPE}.created`, { id: claim.id, docNo: claim.docNo });
    return { id: claim.id, docNo: claim.docNo };
  }

  async update(id: string, dto: ClaimInput, user: AuthUser) {
    const old = await this.mustGet(id);
    if (old.createdById !== user.id) throw new BizException('doc.notOwner', 403);
    if (!EDITABLE.includes(old.status)) throw new BizException('doc.notEditable');
    // 部门变更才校验,避免人员调岗后无法修改历史单据
    if (dto.deptId !== old.deptId) await this.dataScope.assertDeptAllowed(user, dto.deptId, DOC_TYPE);
    await this.prisma.$transaction(async (tx) => {
      const { rows, total } = await this.buildLines(tx, dto.lines, dto.docDate, dto.deptId);
      const { lines: _l, ...raw } = dto;
      const header = await this.applyPayeeCard(tx, raw);
      await tx.expenseClaimLine.deleteMany({ where: { claimId: id } });
      await tx.expenseClaim.update({
        where: { id },
        data: {
          ...header,
          docDate: new Date(dto.docDate),
          companyId: await this.companyOf(tx, dto.deptId),
          totalAmount: total,
          payAmount: total.sub(old.loanOffset),
          lines: { create: rows },
        },
      });
    });
    await this.audit.log(user.id, `${DOC_TYPE}.update`, `${DOC_TYPE}:${id}`);
    await this.search.index(DOC_TYPE, id);
    return { id };
  }

  async remove(id: string, user: AuthUser) {
    const old = await this.mustGet(id);
    if (old.createdById !== user.id) throw new BizException('doc.notOwner', 403);
    if (old.status !== 'draft') throw new BizException('doc.notDeletable');
    await this.prisma.$transaction([
      this.prisma.expenseClaim.delete({ where: { id } }),
      this.prisma.docComment.deleteMany({ where: { docType: DOC_TYPE, docId: id } }),
      // 附件文件本身留在磁盘,由维护台「孤立附件」清理统一回收(system/maintenance/orphan-attachments)
      this.prisma.attachment.deleteMany({ where: { docType: DOC_TYPE, docId: id } }),
    ]);
    await this.search.index(DOC_TYPE, id);
    await this.audit.log(user.id, `${DOC_TYPE}.delete`, `${DOC_TYPE}:${id}`, { docNo: old.docNo });
    return true;
  }

  async submit(id: string, user: AuthUser, ccUserIds: string[] = []) {
    let warnings: string[] = [];
    const inst = await this.prisma.$transaction(async (tx) => {
      const c = await tx.expenseClaim.findUnique({ where: { id }, include: { lines: true } });
      if (!c) throw new BizException('common.notFound', 404);
      if (c.createdById !== user.id) throw new BizException('doc.notOwner', 403);
      if (!EDITABLE.includes(c.status)) throw new BizException('doc.notEditable');
      if (!c.lines.length) throw new BizException('doc.noLines');
      // 科目要求挂项目(如合同履约成本各明细)的行必须选项目,否则凭证审核时会因辅助核算不全退回
      for (const [i, l] of c.lines.entries()) await assertAccountProject(tx, l.accountCode, l.projectId, i + 1);
      // 重复报销:同一发票号在本单出现多次,或已在其他审批中 / 已审批的报销单使用
      const seen = new Set<string>();
      for (const l of c.lines) {
        if (!l.invoiceNo) continue;
        if (seen.has(l.invoiceNo)) throw new BizException('expense.dupInvoice', 400, { invoiceNo: l.invoiceNo, docNo: c.docNo });
        seen.add(l.invoiceNo);
        const dup = await findDuplicate(tx, l.invoiceNo, c.id);
        if (dup) throw new BizException('expense.dupInvoice', 400, { invoiceNo: l.invoiceNo, docNo: dup.docNo });
      }
      // 跨模块提交前检查(如预算控制)
      warnings = await this.registry.runSubmitGuards(tx, DOC_TYPE, c.id);
      const instance = await this.wf.start(tx, {
        docType: DOC_TYPE, docId: c.id, docNo: c.docNo, title: c.reason,
        amount: c.totalAmount, currency: c.currency, initiator: user, deptId: c.deptId, ccUserIds,
      });
      // 流程没有审批节点时发起即批复,状态已由批复回调更新
      await tx.expenseClaim.update({ where: { id }, data: instance.approvedAt ? { wfInstanceId: instance.id } : { status: 'approving', wfInstanceId: instance.id } });
      return instance;
    });
    await this.audit.log(user.id, `${DOC_TYPE}.submit`, `${DOC_TYPE}:${id}`, { ccUserIds });
    await this.search.index(DOC_TYPE, id);
    this.events.emit(`${DOC_TYPE}.submitted`, { id, instanceId: inst.id });
    this.events.emit('workflow.task_created', { instanceId: inst.id, docType: DOC_TYPE, docId: id });
    if (inst.approvedAt) this.events.emit('workflow.finished', { instanceId: inst.id, docType: DOC_TYPE, docId: id, result: 'approved' });
    return { instanceId: inst.id, ...(warnings.length ? { warnings } : {}) };
  }

  async withdraw(id: string, user: AuthUser) {
    await this.prisma.$transaction((tx) => this.wf.withdraw(tx, DOC_TYPE, id, user));
    await this.audit.log(user.id, `${DOC_TYPE}.withdraw`, `${DOC_TYPE}:${id}`);
    await this.search.index(DOC_TYPE, id);
    this.events.emit('workflow.finished', { docType: DOC_TYPE, docId: id, result: 'withdrawn' });
    return true;
  }

  /** 审批流回调:在审批流事务里更新单据状态 */
  async onWorkflowFinished(db: Db, docId: string, result: WfResult) {
    const status = result === 'approved' ? 'approved' : result === 'rejected' ? 'rejected' : 'withdrawn';
    await db.expenseClaim.update({ where: { id: docId }, data: { status } });
  }

  private async mustGet(id: string) {
    const c = await this.prisma.expenseClaim.findUnique({ where: { id } });
    if (!c) throw new BizException('common.notFound', 404);
    return c;
  }

  /** 数据权限判断:本人(制单人/报销人)或单据部门在数据范围内 */
  async canViewByScope(user: AuthUser, id: string) {
    const c = await this.prisma.expenseClaim.findUnique({ where: { id }, select: { createdById: true, claimantId: true, deptId: true } });
    if (!c) return false;
    const scope = await this.dataScope.resolve(user, DOC_TYPE);
    return this.dataScope.canSee(scope, user, { ownerIds: [c.createdById, c.claimantId], deptId: c.deptId });
  }

  /** 检索索引内容 */
  async indexDoc(id: string): Promise<SearchDoc | null> {
    const c = await this.prisma.expenseClaim.findUnique({ where: { id }, include: { lines: true } });
    if (!c) return null;
    return {
      docNo: c.docNo, title: c.reason,
      content: [c.remark, c.payeeName, ...c.lines.map((l) => l.description)].filter(Boolean).join(' '),
      amount: c.totalAmount, currency: c.currency, status: c.status,
      ownerIds: [...new Set([c.createdById, c.claimantId])], deptId: c.deptId, docDate: c.docDate,
    };
  }

  async allIds() {
    return (await this.prisma.expenseClaim.findMany({ select: { id: true } })).map((x) => x.id);
  }

  async detail(id: string, user: AuthUser) {
    const c = await this.prisma.expenseClaim.findUnique({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } } } });
    if (!c) throw new BizException('common.notFound', 404);
    await this.access.assertCanView(user, DOC_TYPE, id);
    const pendingTask = await this.wf.pendingTaskFor(DOC_TYPE, id, user.id);
    const isOwner = c.createdById === user.id;
    return {
      ...c,
      docDate: c.docDate.toISOString().slice(0, 10),
      lines: c.lines.map((l) => ({ ...l, occurDate: l.occurDate?.toISOString().slice(0, 10) ?? null })),
      // 按钮权限由后端计算,前端只负责显示,避免两边规则不一致
      actions: {
        edit: isOwner && EDITABLE.includes(c.status),
        submit: isOwner && EDITABLE.includes(c.status),
        delete: isOwner && c.status === 'draft',
        withdraw: isOwner && c.status === 'approving',
        approveTaskId: pendingTask?.id ?? null,
      },
    };
  }

  async list(q: z.infer<typeof listQuery>, user: AuthUser) {
    const scopeWhere = q.scope === 'all'
      ? this.dataScope.where(await this.dataScope.resolve(user, DOC_TYPE), user, { ownerFields: ['createdById', 'claimantId'], deptField: 'deptId' })
      : { OR: [{ createdById: user.id }, { claimantId: user.id }] };
    const where: Prisma.ExpenseClaimWhereInput = {
      ...scopeWhere,
      ...(q.status ? { status: q.status } : {}),
      ...(q.keyword ? { AND: [{ OR: [{ docNo: { contains: q.keyword } }, { reason: { contains: q.keyword, mode: 'insensitive' } }] }] } : {}),
    };
    const [total, items] = await Promise.all([
      this.prisma.expenseClaim.count({ where }),
      this.prisma.expenseClaim.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      }),
    ]);
    return { total, items: items.map((c) => ({ ...c, docDate: c.docDate.toISOString().slice(0, 10) })) };
  }

  /** 给 AI 审批助手的单据描述 */
  async describeForAi(id: string, lang: 'zh-CN' | 'en-US') {
    const c = await this.prisma.expenseClaim.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } } } });
    const [accounts, projects, users, depts] = await Promise.all([
      this.prisma.account.findMany({ where: { code: { in: c.lines.map((l) => l.accountCode) } } }), this.prisma.project.findMany(),
      this.prisma.user.findMany({ where: { id: { in: [c.claimantId] } } }), this.prisma.org.findMany(),
    ]);
    const n = (o?: { nameZh: string; nameEn: string } | null) => (o ? (lang === 'en-US' ? o.nameEn : o.nameZh) : '-');
    const lines = c.lines.map((l) =>
      `#${l.seq} ${l.accountCode} ${n(accounts.find((a) => a.code === l.accountCode))} | ${n(projects.find((p) => p.id === l.projectId))} | ${l.occurDate?.toISOString().slice(0, 10) ?? '-'} | ${l.amount} ${l.currency} × ${l.rate} = ${l.baseAmount} CNY | ${l.description ?? ''}`,
    ).join('\n');
    return [
      `单据/Doc: 通用报销单 ${c.docNo}`,
      `报销人/Claimant: ${n(users[0])}  部门/Dept: ${n(depts.find((d) => d.id === c.deptId))}`,
      `日期/Date: ${c.docDate.toISOString().slice(0, 10)}  附件/Attachments: ${c.attachmentCount}`,
      `事由/Reason: ${c.reason}`,
      `备注/Remark: ${c.remark ?? '-'}`,
      `合计/Total: ${c.totalAmount} CNY`,
      `明细/Lines:\n${lines}`,
    ].join('\n');
  }
}
