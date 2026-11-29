import { DocAccessService } from '../../core/doc-access';
import { Body, Controller, Delete, Get, Logger, Module, OnModuleDestroy, OnModuleInit, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { Registry } from '../../core/registry';
import { CF_CONDITION_TYPES, CustomFieldService } from '../../core/custom-fields';
import { FLOW_MODES, FlowMode, flowQuery, FlowQuery } from './flow-query';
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

const conditionSchema = z.object({
  field: z.string().max(40),
  op: z.enum(['>', '>=', '<', '<=', '==', '!=']),
  value: z.union([z.number(), z.string().max(60)]),
});
const stepSchema = z.object({
  key: z.string().trim().min(1).max(40),
  timeoutHours: z.number().int().min(1).max(720).nullish(),
  nameZh: z.string().trim().min(1).max(40),
  nameEn: z.string().trim().min(1).max(80),
  // values:可多选的类型选多个对象(如几个办事处的负责人);旧接口只传 value 也接受。存库统一为 values,并保留 value = 第一个(兼容旧读取)
  assignee: z.object({
    type: z.enum(ASSIGNEE_TYPES),
    value: z.string().max(40).optional(),
    values: z.array(z.string().trim().min(1).max(40)).max(50).optional(),
    mode: z.enum(['any', 'all']).optional(),
  })
    .transform((a) => {
      const values = [...new Set(a.values?.length ? a.values : a.value ? [a.value] : [])];
      return values.length ? { ...a, values, value: values[0] } : { type: a.type, ...(a.mode ? { mode: a.mode } : {}) };
    })
    .refine((a) => !['role', 'user', 'position', 'deptLeaderOf', 'sealKeeper'].includes(a.type) || ('values' in a && a.values.length > 0), { message: 'value required', path: ['values'] }),
  kind: z.enum(STEP_KINDS).optional(),
  stage: z.string().max(40).nullish(),
  actionZh: z.string().trim().max(20).nullish(),
  actionEn: z.string().trim().max(40).nullish(),
  condition: conditionSchema.nullish(),
});
// 条件分支:按顺序取第一条条件全部满足的分支;conditions 为空 = 「其他情况」,只能有一条且排最后;分支里不能再套分支
const branchGroupSchema = z.object({
  kind: z.literal('branch'),
  key: z.string().trim().min(1).max(40),
  nameZh: z.string().trim().min(1).max(40),
  nameEn: z.string().trim().min(1).max(80),
  branches: z.array(z.object({
    key: z.string().trim().min(1).max(40),
    nameZh: z.string().trim().min(1).max(40),
    nameEn: z.string().trim().min(1).max(80),
    conditions: z.array(conditionSchema).max(5).default([]),
    steps: z.array(stepSchema).max(20),
  })).min(2).max(6),
}).refine((g) => g.branches.every((b, i) => b.conditions.length > 0 || i === g.branches.length - 1), { message: 'default branch must be last', path: ['branches'] });
const definitionSchema = z.object({
  nameZh: z.string().trim().min(1).max(60),
  nameEn: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  steps: z.array(z.union([branchGroupSchema, stepSchema])).min(1).max(20),
  signedCopy: z.enum(['none', 'onSubmit', 'afterApproval']).default('none'),
}).superRefine((d, ctx) => {
  // 节点 / 分支的 key 全局唯一(驳回续审、退回重办按 key 对应节点)
  const keys: string[] = [];
  let total = 0;
  for (const n of d.steps) {
    keys.push(n.key);
    if (n.kind === 'branch') for (const b of n.branches) { keys.push(b.key, ...b.steps.map((st) => st.key)); total += b.steps.length; }
    else total++;
  }
  if (new Set(keys).size !== keys.length) ctx.addIssue({ code: 'custom', message: 'duplicate key', path: ['steps'] });
  if (!total) ctx.addIssue({ code: 'custom', message: 'no step', path: ['steps'] });
  if (total > 40) ctx.addIssue({ code: 'custom', message: 'too many steps', path: ['steps'] });
});

@Controller('workflow')
class WorkflowController {
  constructor(
    private readonly wf: WorkflowService,
    private readonly prisma: PrismaService,
    private readonly registry: Registry,
    private readonly audit: AuditService,
    private readonly access: DocAccessService,
    private readonly cf: CustomFieldService,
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
      // 数字 / 金额 / 下拉 / 是否 类的自定义字段也可作条件(值在审批事实里按 cf_ 键展开)
      conditionFields: [...(d.conditionFields ?? fallbackFields), ...this.cf.active(d.code).filter((f) => CF_CONDITION_TYPES.includes(f.type)).map((f) => ({ key: f.key, nameZh: f.labelZh, nameEn: f.labelEn }))],
      stages: d.stages ?? [],
      definition: defs.find((x) => x.docType === d.code) ?? null,
    }));
  }

  @Put('definitions/:docType')
  @RequirePerm('system:workflow')
  async saveDefinition(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Body(new ZodPipe(definitionSchema)) dto: z.infer<typeof definitionSchema>) {
    // 审批节点必须全部排在经办 / 备案节点之前:「批复」= 审批节点走完,之后才办理(付款、签订、备案),否则会先过账后审批。
    // 有分支时每条路径都要满足:逐项走,分支里各条分支分别检查;只要有一条分支出现过经办,之后就不能再有审批(保守判断)
    const isApprove = (st: { kind?: string }) => !st.kind || st.kind === 'approve';
    let handled = false;
    for (const n of dto.steps) {
      if (n.kind === 'branch') {
        let anyHandle = false;
        for (const b of n.branches) {
          let h: boolean = handled;
          for (const st of b.steps) {
            if (isApprove(st) && h) throw new BizException('wf.approveAfterHandle');
            if (!isApprove(st)) h = true;
          }
          anyHandle ||= h;
        }
        handled = anyHandle;
      } else {
        if (isApprove(n) && handled) throw new BizException('wf.approveAfterHandle');
        if (!isApprove(n)) handled = true;
      }
    }
    const steps = dto.steps as unknown as Prisma.InputJsonValue;
    const row = await this.prisma.wfDefinition.upsert({
      where: { docType },
      create: { docType, nameZh: dto.nameZh, nameEn: dto.nameEn, enabled: dto.enabled, steps, signedCopy: dto.signedCopy },
      update: { nameZh: dto.nameZh, nameEn: dto.nameEn, enabled: dto.enabled, steps, signedCopy: dto.signedCopy },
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
        // 激活时间由数据库时钟写入,与本进程时钟可能差几毫秒,刚激活的待办不能出现 -1
        waitedHours: Math.max(0, Math.floor((now - t.activatedAt.getTime()) / 3600e3)),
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

  // 流程中心列表:筛选参数见 flow-query.ts(单据类型 / 关键词 / 时间 / 节点类型 / 处理结果 / 单据状态 / 已读)
  @Get('todo')
  todo(@CurrentUser() u: AuthUser, @Query(new ZodPipe(flowQuery)) q: FlowQuery) {
    return this.wf.todo(u.id, q);
  }

  @Get('done')
  done(@CurrentUser() u: AuthUser, @Query(new ZodPipe(flowQuery)) q: FlowQuery) {
    return this.wf.done(u.id, q);
  }

  @Get('mine')
  mine(@CurrentUser() u: AuthUser, @Query(new ZodPipe(flowQuery)) q: FlowQuery) {
    return this.wf.mine(u.id, q);
  }

  @Get('cc')
  toRead(@CurrentUser() u: AuthUser, @Query(new ZodPipe(flowQuery)) q: FlowQuery) {
    return this.wf.toRead(u.id, q);
  }

  /** 我的事务:本人发起、处理过或正在处理、抄送给本人的流程 */
  @Get('all')
  all(@CurrentUser() u: AuthUser, @Query(new ZodPipe(flowQuery)) q: FlowQuery) {
    return this.wf.all(u.id, q);
  }

  /** 各单据类型条数(流程中心板块页签角标);mode 同列表 */
  @Get('type-counts')
  typeCounts(@CurrentUser() u: AuthUser, @Query(new ZodPipe(flowQuery.extend({ mode: z.enum(FLOW_MODES) }))) q: FlowQuery & { mode: FlowMode }) {
    return this.wf.typeCounts(u.id, q.mode, q);
  }

  /**
   * 可发起的单据(只列本人有权新建的)。scope = personal:只列「个人申请」——普通员工角色能发起的单据
   * (报销、借款、请假、出差、用印、权限申请等),工作台「发起申请」用;业务单据(合同、采购、发货…)从「业务」各板块新建。
   * 不带 scope = 全部(审批代理等按单据类型选择时用)
   */
  @Get('launch')
  async launch(@CurrentUser() u: AuthUser, @Query('scope') scope?: string) {
    if (scope !== 'personal') return this.wf.launchGroups(u);
    const emp = await this.prisma.role.findUnique({ where: { code: 'employee' }, select: { permissions: true } });
    return this.wf.launchGroups(u, emp?.permissions);
  }

  @Get('history/:docType/:docId')
  async history(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('docId') docId: string) {
    // 审批意见与处理人属于单据内容:能看单据才能看流程
    await this.access.assertCanView(u, docType, docId);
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
        { code: 'launch', category: 'workflow', nameZh: '发起申请', nameEn: 'New Request', icon: 'SendOutlined', color: '#1677ff', route: '/flow/launch', status: 'ready', sort: 2 },
        { code: 'mine', category: 'workflow', nameZh: '我的申请', nameEn: 'My Requests', icon: 'FileTextOutlined', color: '#fa8c16', route: '/flow/mine', status: 'ready', sort: 3 },
        { code: 'done', category: 'workflow', nameZh: '我的已办', nameEn: 'Handled', icon: 'FileDoneOutlined', color: '#52c41a', route: '/flow/done', status: 'ready', sort: 4 },
        { code: 'cc', category: 'workflow', nameZh: '我的待阅', nameEn: 'CC to Me', icon: 'EyeOutlined', color: '#13c2c2', route: '/flow/cc', status: 'ready', sort: 5 },
        { code: 'messages', category: 'workflow', nameZh: '消息中心', nameEn: 'Messages', icon: 'NotificationOutlined', color: '#722ed1', route: '/messages', status: 'ready', sort: 6 },
      ],
    });
  }
}
