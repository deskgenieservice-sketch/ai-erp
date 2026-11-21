import { Body, Controller, Delete, Get, Logger, Module, OnModuleDestroy, OnModuleInit, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { BizException, pageQuery, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { Registry } from '../../core/registry';
import { ASSIGNEE_TYPES, DEFAULT_REMINDER, STEP_KINDS, ReminderSettings, WorkflowService } from './workflow.service';

const actSchema = z.object({
  comment: z.string().trim().max(500).optional(),
  /** 经办 / 备案节点提交的办理结果字段 */
  data: z.record(z.string().max(64), z.unknown()).optional(),
});
const transferSchema = z.object({ toUserId: z.string().min(1).max(40), comment: z.string().trim().max(500).optional() });

const addSignSchema = z.object({
  mode: z.enum(['before', 'after']),
  userIds: z.array(z.string().min(1).max(40)).min(1).max(10),
  comment: z.string().trim().max(500).optional(),
});
const reassignSchema = z.object({
  fromUserId: z.string().min(1).max(40),
  toUserId: z.string().min(1).max(40),
  taskIds: z.array(z.string().min(1).max(40)).max(500).optional(),
});
const reminderSchema = z.object({
  enabled: z.boolean(),
  hours: z.number().int().min(1).max(720),
  repeatHours: z.number().int().min(1).max(720),
  maxTimes: z.number().int().min(1).max(20),
});
const REMINDER_KEY = 'workflow:reminder';

/** 读取催办设置,与默认值合并 */
async function loadReminder(prisma: PrismaService): Promise<ReminderSettings> {
  const row = await prisma.setting.findUnique({ where: { key: REMINDER_KEY } });
  return { ...DEFAULT_REMINDER, ...((row?.value as Partial<ReminderSettings> | undefined) ?? {}) };
}

const stepSchema = z.object({
  key: z.string().trim().min(1).max(40),
  timeoutHours: z.number().int().min(1).max(720).nullish(),
  nameZh: z.string().trim().min(1).max(40),
  nameEn: z.string().trim().min(1).max(80),
  assignee: z.object({
    type: z.enum(ASSIGNEE_TYPES),
    value: z.string().max(40).optional(),
    mode: z.enum(['any', 'all']).optional(),
  }).refine((a) => !['role', 'user', 'position', 'deptLeaderOf', 'sealKeeper'].includes(a.type) || !!a.value, { message: 'value required', path: ['value'] }),
  kind: z.enum(STEP_KINDS).optional(),
  stage: z.string().max(40).nullish(),
  actionZh: z.string().trim().max(20).nullish(),
  actionEn: z.string().trim().max(40).nullish(),
  condition: z.object({
    field: z.string().max(40),
    op: z.enum(['>', '>=', '<', '<=', '==', '!=']),
    value: z.union([z.number(), z.string().max(60)]),
  }).nullish(),
});
const definitionSchema = z.object({
  nameZh: z.string().trim().min(1).max(60),
  nameEn: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  steps: z.array(stepSchema).min(1).max(20),
});

/** 「业务发起」的分组与顺序;尚未上线的流程可在 items 里占位展示(上线后由对应模块注册,自动替换) */
const PLANNED_LAUNCH: { code: string; nameZh: string; nameEn: string; color: string; items: { nameZh: string; nameEn: string; phase: string }[] }[] = [
  // 全部流程已上线;保留分组顺序(各模块注册的发起项按分组归入)
  { code: 'finance', nameZh: '财务部', nameEn: 'Finance', color: '#13c2c2', items: [] },
  { code: 'office', nameZh: '综合办公室', nameEn: 'General Office', color: '#722ed1', items: [] },
  { code: 'hr', nameZh: '人力资源部', nameEn: 'Human Resources', color: '#f5222d', items: [] },
  { code: 'market', nameZh: '市场开发部', nameEn: 'Business Development', color: '#fa8c16', items: [] },
  { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff', items: [] },
  { code: 'engineering', nameZh: '海外工程部', nameEn: 'Overseas Engineering', color: '#fa8c16', items: [] },
  { code: 'legal', nameZh: '商法合规部', nameEn: 'Legal & Compliance', color: '#52c41a', items: [] },
];

@Controller('workflow')
class WorkflowController {
  constructor(
    private readonly wf: WorkflowService,
    private readonly prisma: PrismaService,
    private readonly registry: Registry,
    private readonly audit: AuditService,
  ) {}

  /** 流程配置:列出所有单据类型及其流程定义(没有定义的也列出,便于新建) */
  @Get('definitions')
  @RequirePerm('system:workflow')
  async definitions() {
    const defs = await this.prisma.wfDefinition.findMany();
    const fallbackFields = [{ key: 'baseAmount', nameZh: '本位币金额', nameEn: 'Base amount' }];
    // 只列走审批流的单据(暂存稿、个人签名、员工证件、聊天文件等附件挂载类型不列)
    return this.registry.listDocTypes().filter((d) => d.onWorkflowFinished).map((d) => ({
      docType: d.code, typeNameZh: d.nameZh, typeNameEn: d.nameEn,
      conditionFields: d.conditionFields ?? fallbackFields,
      stages: d.stages ?? [],
      definition: defs.find((x) => x.docType === d.code) ?? null,
    }));
  }

  @Put('definitions/:docType')
  @RequirePerm('system:workflow')
  async saveDefinition(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Body(new ZodPipe(definitionSchema)) dto: z.infer<typeof definitionSchema>) {
    const steps = dto.steps as unknown as Prisma.InputJsonValue;
    const row = await this.prisma.wfDefinition.upsert({
      where: { docType },
      create: { docType, nameZh: dto.nameZh, nameEn: dto.nameEn, enabled: dto.enabled, steps },
      update: { nameZh: dto.nameZh, nameEn: dto.nameEn, enabled: dto.enabled, steps },
    });
    await this.audit.log(u.id, 'workflow.definition.update', `wf:${docType}`, dto);
    return row;
  }

  @Post('tasks/:id/transfer')
  transfer(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(transferSchema)) dto: z.infer<typeof transferSchema>) {
    return this.wf.transfer(id, u, dto.toUserId, dto.comment);
  }

  @Post('tasks/:id/add-sign')
  addSign(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(addSignSchema)) dto: z.infer<typeof addSignSchema>) {
    return this.wf.addSign(id, u, dto.mode, dto.userIds, dto.comment);
  }

  /** 某人的在途待办(待处理 + 等待中),供改派页选择 */
  @Get('admin/tasks')
  @RequirePerm('system:workflow')
  async adminTasks(@Query('assigneeId') assigneeId?: string) {
    if (!assigneeId) throw new BizException('validation.failed');
    const tasks = await this.prisma.wfTask.findMany({
      where: { assigneeId, status: { in: ['pending', 'waiting'] }, instance: { status: 'running' } },
      include: { instance: true }, orderBy: { activatedAt: 'asc' }, take: 500,
    });
    const now = Date.now();
    return tasks.map((t) => {
      const dt = this.registry.docType(t.instance.docType);
      return {
        taskId: t.id, docNo: t.instance.docNo, docType: t.instance.docType, docTypeNameZh: dt?.nameZh, docTypeNameEn: dt?.nameEn,
        title: t.instance.title, stepNameZh: t.stepNameZh, stepNameEn: t.stepNameEn, status: t.status, kind: t.kind,
        waitedHours: Math.floor((now - t.activatedAt.getTime()) / 3600e3),
      };
    });
  }

  @Post('admin/reassign')
  @RequirePerm('system:workflow')
  async reassign(@CurrentUser() u: AuthUser, @Body(new ZodPipe(reassignSchema)) dto: z.infer<typeof reassignSchema>) {
    const r = await this.wf.reassign(dto.fromUserId, dto.toUserId, dto.taskIds);
    await this.audit.log(u.id, 'workflow.reassign', `user:${dto.fromUserId}`, {
      from: dto.fromUserId, to: dto.toUserId, count: r.count, docNos: 'docNos' in r ? r.docNos : [],
    });
    return { count: r.count };
  }

  @Get('reminder-settings')
  @RequirePerm('system:workflow')
  reminderSettings() {
    return loadReminder(this.prisma);
  }

  @Put('reminder-settings')
  @RequirePerm('system:workflow')
  async saveReminderSettings(@CurrentUser() u: AuthUser, @Body(new ZodPipe(reminderSchema)) dto: z.infer<typeof reminderSchema>) {
    await this.prisma.setting.upsert({
      where: { key: REMINDER_KEY },
      create: { key: REMINDER_KEY, value: dto as Prisma.InputJsonValue, updatedBy: u.id },
      update: { value: dto as Prisma.InputJsonValue, updatedBy: u.id },
    });
    await this.audit.log(u.id, 'workflow.reminder.update', `setting:${REMINDER_KEY}`, dto);
    return dto;
  }

  /** 立即执行一次超时提醒扫描(运维 / 测试用) */
  @Post('admin/remind-now')
  @RequirePerm('system:workflow')
  async remindNow() {
    return this.wf.remindOverdue(await loadReminder(this.prisma));
  }

  @Get('counts')
  counts(@CurrentUser() u: AuthUser) {
    return this.wf.counts(u.id);
  }

  @Get('todo')
  todo(@CurrentUser() u: AuthUser, @Query(new ZodPipe(pageQuery)) q: z.infer<typeof pageQuery>) {
    return this.wf.todo(u.id, q.page, q.pageSize);
  }

  @Get('done')
  done(@CurrentUser() u: AuthUser, @Query(new ZodPipe(pageQuery)) q: z.infer<typeof pageQuery>) {
    return this.wf.done(u.id, q.page, q.pageSize);
  }

  @Get('mine')
  mine(@CurrentUser() u: AuthUser, @Query(new ZodPipe(pageQuery)) q: z.infer<typeof pageQuery>) {
    return this.wf.mine(u.id, q.page, q.pageSize);
  }

  @Get('cc')
  toRead(@CurrentUser() u: AuthUser, @Query(new ZodPipe(pageQuery)) q: z.infer<typeof pageQuery>) {
    return this.wf.toRead(u.id, q.page, q.pageSize);
  }

  @Get('launch')
  launch() {
    const ready = this.wf.launchGroups();
    const merged = PLANNED_LAUNCH.map((g) => {
      const r = ready.find((x) => x.code === g.code);
      const readyItems = (r?.items ?? []) as { nameZh: string }[];
      return {
        code: g.code, nameZh: g.nameZh, nameEn: g.nameEn, color: g.color,
        items: [...readyItems, ...g.items.filter((p) => !readyItems.some((x) => x.nameZh === p.nameZh)).map((p) => ({ ...p, status: 'planned' }))],
      };
    });
    // 注册了新分组但不在规划表里的,也追加进来
    ready.filter((r) => !PLANNED_LAUNCH.some((g) => g.code === r.code)).forEach((r) => merged.push(r as never));
    return merged;
  }

  @Get('history/:docType/:docId')
  history(@Param('docType') docType: string, @Param('docId') docId: string) {
    return this.wf.history(docType, docId);
  }

  @Post('tasks/:id/approve')
  approve(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(actSchema)) dto: z.infer<typeof actSchema>) {
    return this.wf.approve(id, u, dto.comment, dto.data ?? {});
  }

  @Post('tasks/:id/reject')
  reject(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(actSchema)) dto: z.infer<typeof actSchema>) {
    return this.wf.reject(id, u, dto.comment ?? '');
  }
}


// ---------------- 审批代理 ----------------

const delegationSchema = z.object({
  /** 不填 = 本人;为他人设置需流程管理权限 */
  fromUserId: z.string().max(40).optional(),
  toUserId: z.string().min(1).max(40),
  startAt: z.coerce.date(),
  endAt: z.coerce.date(),
  docTypes: z.array(z.string().max(64)).max(50).default([]),
  reason: z.string().trim().max(200).nullish(),
}).refine((d) => d.endAt > d.startAt, { message: 'endAt must be after startAt', path: ['endAt'] });

@Controller('workflow/delegations')
class DelegationController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** 我的代理设置(我委托别人的 + 别人委托我的);流程管理员可看全部 */
  @Get()
  async list(@CurrentUser() u: AuthUser, @Query('all') all?: string) {
    const admin = all === '1' && hasPerm(u, 'system:workflow');
    const rows = await this.prisma.delegation.findMany({
      where: admin ? {} : { OR: [{ fromUserId: u.id }, { toUserId: u.id }] },
      orderBy: { startAt: 'desc' }, take: 200,
    });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.fromUserId, r.toUserId]))] } }, select: { id: true, nameZh: true, nameEn: true } });
    const name = (id: string) => users.find((x) => x.id === id) ?? null;
    const now = new Date();
    return rows.map((r) => ({ ...r, from: name(r.fromUserId), to: name(r.toUserId), effective: r.isActive && r.startAt <= now && r.endAt >= now }));
  }

  @Post()
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(delegationSchema)) dto: z.infer<typeof delegationSchema>) {
    const fromUserId = dto.fromUserId ?? u.id;
    if (fromUserId !== u.id && !hasPerm(u, 'system:workflow')) throw new BizException('common.forbidden', 403);
    if (fromUserId === dto.toUserId) throw new BizException('validation.failed', 400, undefined, [{ path: 'toUserId', message: 'cannot delegate to self' }]);
    const to = await this.prisma.user.findFirst({ where: { id: dto.toUserId, isActive: true }, select: { id: true } });
    if (!to) throw new BizException('wf.noAssignee', 400, { step: '-' });
    const row = await this.prisma.delegation.create({
      data: { fromUserId, toUserId: dto.toUserId, startAt: dto.startAt, endAt: dto.endAt, docTypes: dto.docTypes, reason: dto.reason ?? null, createdById: u.id },
    });
    await this.audit.log(u.id, 'workflow.delegation.create', `delegation:${row.id}`, { fromUserId, toUserId: dto.toUserId });
    return row;
  }

  /** 取消代理(只影响之后产生的待办;已转给代理人的待办不收回) */
  @Delete(':id')
  async cancel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const row = await this.prisma.delegation.findUnique({ where: { id } });
    if (!row) throw new BizException('common.notFound', 404);
    if (row.fromUserId !== u.id && !hasPerm(u, 'system:workflow')) throw new BizException('common.forbidden', 403);
    await this.prisma.delegation.update({ where: { id }, data: { isActive: false } });
    await this.audit.log(u.id, 'workflow.delegation.cancel', `delegation:${id}`);
    return true;
  }
}

@Module({ controllers: [WorkflowController, DelegationController], providers: [WorkflowService], exports: [WorkflowService] })
export class WorkflowModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('WorkflowReminder');
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;

  constructor(private readonly registry: Registry, private readonly wf: WorkflowService, private readonly prisma: PrismaService) {}

  /** 超时提醒:每 10 分钟扫一次(启动 1 分钟后先扫一次),异常只记日志 */
  private async tick() {
    try {
      await this.wf.remindOverdue(await loadReminder(this.prisma));
    } catch (e) {
      this.logger.error(`remindOverdue failed: ${e}`);
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.first) clearTimeout(this.first);
  }

  onModuleInit() {
    this.first = setTimeout(() => void this.tick(), 60_000);
    this.timer = setInterval(() => void this.tick(), 10 * 60_000);
    this.first.unref();
    this.timer.unref();
    this.registry.registerModule({
      code: 'workflow',
      nameZh: '流程中心',
      nameEn: 'Workflow Center',
      categories: [{ code: 'workflow', nameZh: '流程中心', nameEn: 'Workflow Center', sort: 10 }],
      permissions: [{ code: 'system:workflow', nameZh: '审批流程配置', nameEn: 'Configure approval workflows' }],
      apps: [
        { code: 'todo', category: 'workflow', nameZh: '我的待办', nameEn: 'My To-Do', icon: 'CheckSquareOutlined', color: '#f5222d', route: '/flow/todo', status: 'ready', sort: 1 },
        { code: 'launch', category: 'workflow', nameZh: '业务发起', nameEn: 'Start a Process', icon: 'SendOutlined', color: '#1677ff', route: '/flow/launch', status: 'ready', sort: 2 },
        { code: 'mine', category: 'workflow', nameZh: '我的申请', nameEn: 'My Requests', icon: 'FileTextOutlined', color: '#fa8c16', route: '/flow/mine', status: 'ready', sort: 3 },
        { code: 'done', category: 'workflow', nameZh: '我的已办', nameEn: 'Handled', icon: 'FileDoneOutlined', color: '#52c41a', route: '/flow/done', status: 'ready', sort: 4 },
        { code: 'cc', category: 'workflow', nameZh: '我的待阅', nameEn: 'CC to Me', icon: 'EyeOutlined', color: '#13c2c2', route: '/flow/cc', status: 'ready', sort: 5 },
        { code: 'messages', category: 'workflow', nameZh: '消息中心', nameEn: 'Messages', icon: 'NotificationOutlined', color: '#722ed1', route: '/messages', status: 'ready', sort: 6 },
      ],
    });
  }
}
