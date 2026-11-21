// ============================================================
// 通用审批流引擎(P0:线性多节点审批)
// - 任何单据通过 docType + docId 挂接,不关心业务表结构
// - 发起时把流程定义快照到实例上,后续改定义不影响在途单据
// - 审批结束时,在同一事务里回调单据注册表的 onWorkflowFinished,保证单据状态与流程一致
// - 已支持:条件节点、会签 / 或签、转办、加签(前加签征询 / 后加签)、超时提醒、管理员批量改派
//   节点流转条件:本节点没有 待处理 / 等待中 的待办(含加签)才进入下一节点;或签时任一正常待办通过即取消其他人
// ponytail: 复杂场景(并行分支、回退到任意节点)可整体替换为 Flowable(BPMN),对外接口(start/approve/reject/withdraw)保持不变
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth';
import { BizException } from '../../common/http';
import { Db, PrismaService } from '../../common/prisma';
import { DocAccessService } from '../../core/doc-access';
import { DomainEvents } from '../../core/events';
import { Registry, WfResult } from '../../core/registry';
import { NotifyService } from '../collab/collab.module';

export interface WfStep {
  key: string;
  nameZh: string;
  nameEn: string;
  /** mode:角色节点有多人时,any = 或签(任一人通过即可),all = 会签(全部通过) */
  assignee: { type: 'deptLeader' | 'role' | 'user'; value?: string; mode?: 'any' | 'all' };
  /** 条件节点:不满足则跳过,如 { field: 'baseAmount', op: '>', value: 500000 } */
  condition?: { field: string; op: '>' | '>=' | '<' | '<=' | '==' | '!='; value: number | string } | null;
  /** 超时提醒小时数(空 = 用全局设置) */
  timeoutHours?: number | null;
}

/** 超时提醒设置(Setting workflow:reminder) */
export interface ReminderSettings {
  enabled: boolean;
  /** 待办停留多少小时提醒 */
  hours: number;
  /** 再次提醒间隔小时 */
  repeatHours: number;
  /** 最多提醒次数 */
  maxTimes: number;
}
export const DEFAULT_REMINDER: ReminderSettings = { enabled: true, hours: 24, repeatHours: 24, maxTimes: 3 };
const ACTIVE = ['pending', 'waiting'];

/** 判断条件节点是否命中(数字按数值比较,其余按字符串比较) */
export function matchCondition(cond: WfStep['condition'], facts: Record<string, unknown>): boolean {
  if (!cond || !cond.field) return true;
  const raw = facts[cond.field];
  const isNum = typeof cond.value === 'number' || !Number.isNaN(Number(cond.value));
  const a = isNum ? Number(raw ?? 0) : String(raw ?? '');
  const b = isNum ? Number(cond.value) : String(cond.value);
  switch (cond.op) {
    case '>': return a > b;
    case '>=': return a >= b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '==': return a === b;
    case '!=': return a !== b;
    default: return true;
  }
}

export interface StartInput {
  docType: string;
  docId: string;
  docNo: string;
  title: string;
  amount?: Prisma.Decimal | number;
  currency?: string;
  initiator: AuthUser;
  /** 发起人所在部门(单据上选的部门,可能与用户主部门不同) */
  deptId: string;
  /** 抄送人:获得查看权并收到「待阅」消息 */
  ccUserIds?: string[];
  /** 条件节点判断用的单据事实,默认含 amount / baseAmount */
  facts?: Record<string, unknown>;
}

@Injectable()
export class WorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: Registry,
    private readonly events: DomainEvents,
    private readonly notify: NotifyService,
    private readonly access: DocAccessService,
  ) {}

  /** 在调用方事务里发起流程,返回实例 id;事件由调用方提交后 emitStarted() */
  async start(db: Db, input: StartInput) {
    const def = await db.wfDefinition.findUnique({ where: { docType: input.docType } });
    if (!def || !def.enabled) throw new BizException('wf.noDefinition', 400, { docType: input.docType });
    // 发起时按条件筛出本单要走的节点,并冻结到实例快照
    const facts = { amount: Number(input.amount ?? 0), baseAmount: Number(input.amount ?? 0), ...input.facts };
    const steps = (def.steps as unknown as WfStep[]).filter((st) => matchCondition(st.condition, facts));
    if (!steps.length) throw new BizException('wf.noDefinition', 400, { docType: input.docType });

    const instance = await db.wfInstance.create({
      data: {
        docType: input.docType,
        docId: input.docId,
        docNo: input.docNo,
        title: input.title,
        amount: input.amount,
        currency: input.currency,
        initiatorId: input.initiator.id,
        status: 'running',
        currentStep: 0,
        steps: { deptId: input.deptId, list: steps } as unknown as Prisma.InputJsonValue,
      },
    });
    await this.createTasks(db, instance.id, steps, 0, input.deptId, input.initiator.id);

    const cc = (input.ccUserIds ?? []).filter((id) => id !== input.initiator.id);
    if (cc.length) {
      await this.access.grant(input.docType, input.docId, cc, 'cc');
      const def = this.registry.docType(input.docType);
      await this.notify.send({
        userIds: cc, kind: 'cc', docType: input.docType, docId: input.docId,
        title: `【抄送】${input.initiator.nameZh} 的${def?.nameZh ?? ''} ${input.docNo}`, content: input.title,
      });
    }
    return instance;
  }

  /** 解析节点审批人:部门负责人 / 指定人 / 角色(角色下所有在职人员) */
  private async resolveAssignees(db: Db, step: WfStep, deptId: string, initiatorId: string): Promise<string[]> {
    let ids: string[] = [];
    if (step.assignee.type === 'user' && step.assignee.value) {
      ids = [step.assignee.value];
    } else if (step.assignee.type === 'deptLeader') {
      // 部门负责人就是发起人、未设置、或已停用 / 不存在时,逐级上溯到上级部门的负责人,避免自己审自己或任务落给停用账号
      const isActive = async (userId: string | null) =>
        Boolean(userId && (await db.user.findFirst({ where: { id: userId, isActive: true }, select: { id: true } })));
      let org = await db.org.findUnique({ where: { id: deptId } });
      while (org && (org.leaderId === initiatorId || !(await isActive(org.leaderId))) && org.parentId) {
        org = await db.org.findUnique({ where: { id: org.parentId } });
      }
      if (org?.leaderId && (await isActive(org.leaderId))) ids = [org.leaderId];
    } else if (step.assignee.type === 'role') {
      const rows = await db.userRole.findMany({
        where: { role: { code: step.assignee.value }, user: { isActive: true } },
        orderBy: { userId: 'asc' },
      });
      ids = rows.map((r) => r.userId);
      // 角色审批时排除发起人本人(避免自己审自己);排除后无人则保留原名单
      const others = ids.filter((id) => id !== initiatorId);
      if (others.length) ids = others;
    }
    if (!ids.length) throw new BizException('wf.noAssignee', 400, { step: step.nameZh });
    return [...new Set(ids)];
  }

  /** 为某个节点创建待办(会签/或签时每人一条)并发消息 */
  private async createTasks(db: Db, instanceId: string, steps: WfStep[], index: number, deptId: string, initiatorId: string) {
    const step = steps[index];
    const assignees = await this.resolveAssignees(db, step, deptId, initiatorId);
    const inst = await db.wfInstance.findUniqueOrThrow({ where: { id: instanceId } });
    const tasks = [];
    for (const assigneeId of assignees) {
      tasks.push(await db.wfTask.create({
        data: { instanceId, stepIndex: index, stepNameZh: step.nameZh, stepNameEn: step.nameEn, assigneeId, status: 'pending' },
      }));
    }
    const def = this.registry.docType(inst.docType);
    await this.notify.send({
      userIds: assignees, kind: 'todo', docType: inst.docType, docId: inst.docId,
      title: `【待办】${def?.nameZh ?? ''} ${inst.docNo} 待您审批(${step.nameZh})`, content: inst.title,
    });
    return tasks;
  }

  private async finish(db: Db, instanceId: string, docType: string, docId: string, result: WfResult, comment?: string) {
    const inst = await db.wfInstance.update({ where: { id: instanceId }, data: { status: result, finishedAt: new Date() } });
    const def = this.registry.docType(docType);
    await def?.onWorkflowFinished?.(db, docId, result);
    if (result !== 'withdrawn') {
      const label = result === 'approved' ? '已审批通过' : '被驳回';
      await this.notify.send({
        userIds: [inst.initiatorId], kind: 'result', docType, docId,
        title: `【结果】您的${def?.nameZh ?? ''} ${inst.docNo} ${label}`, content: comment,
      });
    }
  }

  async approve(taskId: string, user: AuthUser, comment?: string) {
    const out = await this.prisma.$transaction(async (tx) => {
      const task = await this.lockPendingTask(tx, taskId, user);
      await tx.wfTask.update({ where: { id: taskId }, data: { status: 'approved', comment, actedAt: new Date() } });
      const inst = task.instance;
      const snap = inst.steps as unknown as { deptId: string; list: WfStep[] };

      // 前加签(征询)通过:同一来源待办的征询都处理完,则恢复来源待办,不流转节点
      if (task.kind === 'addsign_before') {
        const left = task.parentTaskId
          ? await tx.wfTask.count({ where: { parentTaskId: task.parentTaskId, kind: 'addsign_before', status: 'pending' } })
          : 1;
        const resumed = left === 0
          ? await tx.wfTask.update({ where: { id: task.parentTaskId! }, data: { status: 'pending', activatedAt: new Date(), remindedAt: null, remindCount: 0 } })
          : null;
        return { inst, finished: false, advanced: false, resumed };
      }

      // 或签:正常待办任一通过即取消本节点其他人的正常待办(含征询中的)及其征询
      const step = snap.list[task.stepIndex];
      if (task.kind === 'normal' && step?.assignee.mode !== 'all') {
        const others = await tx.wfTask.findMany({
          where: { instanceId: inst.id, stepIndex: task.stepIndex, kind: 'normal', status: { in: ACTIVE }, id: { not: task.id } },
          select: { id: true },
        });
        const ids = others.map((o) => o.id);
        if (ids.length) {
          await tx.wfTask.updateMany({ where: { OR: [{ id: { in: ids } }, { parentTaskId: { in: ids }, status: { in: ACTIVE } }] }, data: { status: 'cancelled', actedAt: new Date() } });
        }
      }
      return { ...(await this.tryAdvance(tx, inst, snap, task.stepIndex, comment)), resumed: null };
    });
    if (out.resumed) {
      const def = this.registry.docType(out.inst.docType);
      await this.notify.send({
        userIds: [out.resumed.assigneeId], kind: 'todo', docType: out.inst.docType, docId: out.inst.docId,
        title: `【待办】${def?.nameZh ?? ''} ${out.inst.docNo} 征询意见已返回,请继续审批`, content: out.inst.title,
      });
    }
    if (out.advanced) {
      this.events.emit(out.finished ? 'workflow.finished' : 'workflow.task_created', {
        instanceId: out.inst.id, docType: out.inst.docType, docId: out.inst.docId, result: out.finished ? 'approved' : undefined,
      });
    }
    return { finished: out.finished };
  }

  /** 本节点没有待处理 / 等待中的待办(含加签)时进入下一节点或结束流程 */
  private async tryAdvance(
    tx: Prisma.TransactionClient, inst: { id: string; docType: string; docId: string; initiatorId: string },
    snap: { deptId: string; list: WfStep[] }, stepIndex: number, comment?: string,
  ) {
    const left = await tx.wfTask.count({ where: { instanceId: inst.id, stepIndex, status: { in: ACTIVE } } });
    if (left > 0) return { inst, finished: false, advanced: false };
    const nextIndex = stepIndex + 1;
    if (nextIndex < snap.list.length) {
      await tx.wfInstance.update({ where: { id: inst.id }, data: { currentStep: nextIndex } });
      await this.createTasks(tx, inst.id, snap.list, nextIndex, snap.deptId, inst.initiatorId);
      return { inst, finished: false, advanced: true };
    }
    await this.finish(tx, inst.id, inst.docType, inst.docId, 'approved', comment);
    return { inst, finished: true, advanced: true };
  }

  /**
   * 加签:
   *   before 前加签(征询):自己的待办转为「等待中」,被加签人全部通过后恢复给自己继续审批;任一人驳回则整单驳回
   *   after  后加签:自己先通过,本节点须被加签人也全部通过才流转
   */
  async addSign(taskId: string, user: AuthUser, mode: 'before' | 'after', userIds: string[], comment?: string) {
    const ids = [...new Set(userIds)].filter((id) => id !== user.id);
    if (!ids.length || ids.length > 10) throw new BizException('validation.failed');
    const users = await this.prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, nameZh: true } });
    if (users.length !== ids.length) throw new BizException('wf.noAssignee', 400, { step: '-' });
    const inst = await this.prisma.$transaction(async (tx) => {
      const task = await this.lockPendingTask(tx, taskId, user);
      const busy = await tx.wfTask.findFirst({ where: { instanceId: task.instanceId, stepIndex: task.stepIndex, assigneeId: { in: ids }, status: { in: ACTIVE } } });
      if (busy) throw new BizException('wf.alreadyAssigned');
      const names = users.map((u) => u.nameZh).join('、');
      await tx.wfTask.update({
        where: { id: taskId },
        data: mode === 'before'
          ? { status: 'waiting', comment: `征询 ${names}${comment ? `:${comment}` : ''}` }
          : { status: 'approved', comment: `${comment ?? ''}(后加签 ${names})`.trim(), actedAt: new Date() },
      });
      await tx.wfTask.createMany({
        data: ids.map((assigneeId) => ({
          instanceId: task.instanceId, stepIndex: task.stepIndex, stepNameZh: task.stepNameZh, stepNameEn: task.stepNameEn,
          assigneeId, status: 'pending', kind: mode === 'before' ? 'addsign_before' : 'addsign_after', parentTaskId: task.id,
        })),
      });
      return task.instance;
    });
    const def = this.registry.docType(inst.docType);
    await this.notify.send({
      userIds: ids, kind: 'todo', docType: inst.docType, docId: inst.docId,
      title: `【加签】${user.nameZh} 请您${mode === 'before' ? '先提出意见' : '会签'}:${def?.nameZh ?? ''} ${inst.docNo}`, content: comment,
    });
    this.events.emit('workflow.task_created', { instanceId: inst.id, docType: inst.docType, docId: inst.docId });
    return true;
  }

  /** 管理员批量改派:把某人所有 待处理 / 等待中 的待办改给另一人(人员离职、调岗) */
  async reassign(fromUserId: string, toUserId: string, taskIds?: string[]) {
    if (fromUserId === toUserId) throw new BizException('validation.failed');
    const target = await this.prisma.user.findFirst({ where: { id: toUserId, isActive: true }, select: { id: true, nameZh: true } });
    if (!target) throw new BizException('wf.noAssignee', 400, { step: '-' });
    const where = { assigneeId: fromUserId, status: { in: ACTIVE }, instance: { status: 'running' }, ...(taskIds?.length ? { id: { in: taskIds } } : {}) };
    const tasks = await this.prisma.wfTask.findMany({ where, include: { instance: { select: { docType: true, docId: true, docNo: true } } } });
    if (!tasks.length) return { count: 0 };
    // 原地改派(保留 id,前加签的父子关系不断);留痕在审计日志与待办备注
    await this.prisma.wfTask.updateMany({ where: { id: { in: tasks.map((t) => t.id) } }, data: { assigneeId: toUserId, activatedAt: new Date(), remindedAt: null, remindCount: 0 } });
    await this.notify.send({
      userIds: [toUserId], kind: 'todo', docType: tasks[0].instance.docType, docId: tasks[0].instance.docId,
      title: `【改派】管理员将 ${tasks.length} 条待办改派给您`, content: tasks.slice(0, 20).map((t) => t.instance.docNo).join('、'),
    });
    return { count: tasks.length, docNos: tasks.map((t) => t.instance.docNo) };
  }

  /**
   * 超时提醒:待办停留超过节点 timeoutHours(未设用全局 hours)则提醒处理人,之后每 repeatHours 再提醒,最多 maxTimes 次;
   * 首次提醒同时告知发起人。多实例部署用事务级 advisory lock 保证同一时刻只有一个实例在扫。
   */
  async remindOverdue(settings: ReminderSettings, now = new Date()) {
    if (!settings.enabled) return { reminded: 0 };
    return this.prisma.$transaction(async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('wf-remind')) AS locked`;
      if (!locked) return { reminded: 0 };
      const minHours = Math.min(settings.hours, 1);
      const tasks = await tx.wfTask.findMany({
        where: { status: 'pending', remindCount: { lt: settings.maxTimes }, activatedAt: { lt: new Date(now.getTime() - minHours * 3600e3) }, instance: { status: 'running' } },
        include: { instance: true }, take: 500, orderBy: { activatedAt: 'asc' },
      });
      let reminded = 0;
      for (const t of tasks) {
        const snap = t.instance.steps as unknown as { list: WfStep[] };
        const hours = snap.list[t.stepIndex]?.timeoutHours ?? settings.hours;
        const waited = (now.getTime() - t.activatedAt.getTime()) / 3600e3;
        if (waited < hours) continue;
        if (t.remindedAt && (now.getTime() - t.remindedAt.getTime()) / 3600e3 < settings.repeatHours) continue;
        await tx.wfTask.update({ where: { id: t.id }, data: { remindedAt: now, remindCount: { increment: 1 } } });
        const def = this.registry.docType(t.instance.docType);
        const h = Math.floor(waited);
        await this.notify.send({
          userIds: [t.assigneeId], kind: 'remind', docType: t.instance.docType, docId: t.instance.docId,
          title: `【催办】${def?.nameZh ?? ''} ${t.instance.docNo} 已等待您审批 ${h} 小时`, content: t.instance.title,
        });
        if (t.remindCount === 0 && t.instance.initiatorId !== t.assigneeId) {
          await this.notify.send({
            userIds: [t.instance.initiatorId], kind: 'remind', docType: t.instance.docType, docId: t.instance.docId,
            title: `【进度】您的${def?.nameZh ?? ''} ${t.instance.docNo} 在「${t.stepNameZh}」已停留 ${h} 小时,系统已催办`,
          });
        }
        reminded++;
      }
      return { reminded };
    });
  }

  async reject(taskId: string, user: AuthUser, comment: string) {
    if (!comment?.trim()) throw new BizException('wf.rejectNeedComment');
    const inst = await this.prisma.$transaction(async (tx) => {
      const task = await this.lockPendingTask(tx, taskId, user);
      await tx.wfTask.update({ where: { id: taskId }, data: { status: 'rejected', comment, actedAt: new Date() } });
      // 任一人驳回即结束流程,同节点其他待办取消
      await tx.wfTask.updateMany({ where: { instanceId: task.instanceId, status: { in: ACTIVE } }, data: { status: 'cancelled', actedAt: new Date() } });
      await this.finish(tx, task.instance.id, task.instance.docType, task.instance.docId, 'rejected', comment);
      return task.instance;
    });
    this.events.emit('workflow.finished', { instanceId: inst.id, docType: inst.docType, docId: inst.docId, result: 'rejected' });
    return true;
  }

  /** 转办:把自己的待办转给他人,原待办标记为已转办(留痕) */
  async transfer(taskId: string, user: AuthUser, toUserId: string, comment?: string) {
    if (toUserId === user.id) throw new BizException('validation.failed');
    const target = await this.prisma.user.findFirst({ where: { id: toUserId, isActive: true } });
    if (!target) throw new BizException('wf.noAssignee', 400, { step: '-' });
    const inst = await this.prisma.$transaction(async (tx) => {
      const task = await this.lockPendingTask(tx, taskId, user);
      await tx.wfTask.update({
        where: { id: taskId },
        data: { status: 'transferred', comment: `→ ${target.nameZh}${comment ? `:${comment}` : ''}`, actedAt: new Date() },
      });
      await tx.wfTask.create({
        data: {
          instanceId: task.instanceId, stepIndex: task.stepIndex, stepNameZh: task.stepNameZh, stepNameEn: task.stepNameEn,
          assigneeId: toUserId, status: 'pending', kind: task.kind, parentTaskId: task.parentTaskId,
        },
      });
      return task.instance;
    });
    const def = this.registry.docType(inst.docType);
    await this.notify.send({
      userIds: [toUserId], kind: 'todo', docType: inst.docType, docId: inst.docId,
      title: `【转办】${user.nameZh} 将${def?.nameZh ?? ''} ${inst.docNo} 转给您审批`, content: comment,
    });
    return true;
  }

  /** 发起人撤回(在调用方事务里执行) */
  async withdraw(db: Db, docType: string, docId: string, user: AuthUser) {
    const inst = await db.wfInstance.findFirst({ where: { docType, docId, status: 'running' }, orderBy: { createdAt: 'desc' } });
    if (!inst) throw new BizException('wf.notRunning');
    if (inst.initiatorId !== user.id) throw new BizException('doc.notOwner', 403);
    await db.wfTask.updateMany({ where: { instanceId: inst.id, status: { in: ACTIVE } }, data: { status: 'cancelled', actedAt: new Date() } });
    await this.finish(db, inst.id, docType, docId, 'withdrawn');
    return inst;
  }

  private async lockPendingTask(tx: Prisma.TransactionClient, taskId: string, user: AuthUser) {
    // 行锁防止同一待办被并发处理两次
    await tx.$queryRaw`SELECT id FROM "WfTask" WHERE id = ${taskId} FOR UPDATE`;
    const task = await tx.wfTask.findUnique({ where: { id: taskId }, include: { instance: true } });
    if (!task) throw new BizException('common.notFound', 404);
    if (task.assigneeId !== user.id) throw new BizException('wf.notAssignee', 403);
    if (task.status !== 'pending' || task.instance.status !== 'running') throw new BizException('wf.taskNotPending');
    return task;
  }

  // ============ 查询 ============

  private async userMap(ids: string[]) {
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, nameZh: true, nameEn: true },
    });
    return new Map(users.map((u) => [u.id, u]));
  }

  async todo(userId: string, page: number, pageSize: number) {
    const where = { assigneeId: userId, status: 'pending' };
    const [total, tasks] = await Promise.all([
      this.prisma.wfTask.count({ where }),
      this.prisma.wfTask.findMany({
        where, include: { instance: true }, orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize, take: pageSize,
      }),
    ]);
    const users = await this.userMap(tasks.map((t) => t.instance.initiatorId));
    return {
      total,
      items: tasks.map((t) => ({
        taskId: t.id, stepNameZh: t.stepNameZh, stepNameEn: t.stepNameEn, receivedAt: t.createdAt,
        ...this.instanceView(t.instance, users),
      })),
    };
  }

  async done(userId: string, page: number, pageSize: number) {
    const where = { assigneeId: userId, status: { in: ['approved', 'rejected'] } };
    const [total, tasks] = await Promise.all([
      this.prisma.wfTask.count({ where }),
      this.prisma.wfTask.findMany({
        where, include: { instance: true }, orderBy: { actedAt: 'desc' },
        skip: (page - 1) * pageSize, take: pageSize,
      }),
    ]);
    const users = await this.userMap(tasks.map((t) => t.instance.initiatorId));
    return {
      total,
      items: tasks.map((t) => ({
        taskId: t.id, stepNameZh: t.stepNameZh, stepNameEn: t.stepNameEn, action: t.status, actedAt: t.actedAt,
        ...this.instanceView(t.instance, users),
      })),
    };
  }

  async mine(userId: string, page: number, pageSize: number) {
    const where = { initiatorId: userId };
    const [total, list] = await Promise.all([
      this.prisma.wfInstance.count({ where }),
      this.prisma.wfInstance.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize,
        include: { tasks: { where: { status: { in: ['pending', 'waiting'] } } } },
      }),
    ]);
    const users = await this.userMap([...list.map((i) => i.initiatorId), ...list.flatMap((i) => i.tasks.map((t) => t.assigneeId))]);
    return {
      total,
      items: list.map((i) => {
        const pending = i.tasks[0];
        return {
          ...this.instanceView(i, users),
          currentStepZh: pending?.stepNameZh, currentStepEn: pending?.stepNameEn,
          currentAssignee: pending ? users.get(pending.assigneeId) : null,
        };
      }),
    };
  }

  /** 我的待阅:抄送给我的单据 */
  async toRead(userId: string, page: number, pageSize: number) {
    const where = { userId, kind: 'cc' };
    const [total, notes] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    const insts = await this.prisma.wfInstance.findMany({
      where: { OR: notes.filter((n) => n.docType && n.docId).map((n) => ({ docType: n.docType!, docId: n.docId! })) },
      orderBy: { createdAt: 'desc' },
    });
    const users = await this.userMap(insts.map((i) => i.initiatorId));
    return {
      total,
      items: notes.map((n) => {
        const inst = insts.find((i) => i.docType === n.docType && i.docId === n.docId);
        return inst
          ? { notificationId: n.id, isRead: n.isRead, receivedAt: n.createdAt, ...this.instanceView(inst, users) }
          : { notificationId: n.id, isRead: n.isRead, receivedAt: n.createdAt, docType: n.docType, docId: n.docId, title: n.title };
      }),
    };
  }

  async counts(userId: string) {
    const [todo, done, mine, running, toRead] = await Promise.all([
      this.prisma.wfTask.count({ where: { assigneeId: userId, status: 'pending' } }),
      this.prisma.wfTask.count({ where: { assigneeId: userId, status: { in: ['approved', 'rejected'] } } }),
      this.prisma.wfInstance.count({ where: { initiatorId: userId } }),
      this.prisma.wfInstance.count({ where: { initiatorId: userId, status: 'running' } }),
      this.prisma.notification.count({ where: { userId, kind: 'cc', isRead: false } }),
    ]);
    return { todo, done, mine, running, toRead };
  }

  /** 单据的审批轨迹:已处理节点 + 当前节点 + 未到达节点 */
  async history(docType: string, docId: string) {
    const inst = await this.prisma.wfInstance.findFirst({
      where: { docType, docId }, orderBy: { createdAt: 'desc' },
      include: { tasks: { orderBy: { createdAt: 'asc' } } },
    });
    if (!inst) return null;
    const users = await this.userMap([inst.initiatorId, ...inst.tasks.map((t) => t.assigneeId)]);
    const snap = inst.steps as unknown as { list: WfStep[] };
    return {
      instanceId: inst.id,
      status: inst.status,
      createdAt: inst.createdAt,
      finishedAt: inst.finishedAt,
      initiator: users.get(inst.initiatorId),
      steps: snap.list.map((s, idx) => ({ index: idx, nameZh: s.nameZh, nameEn: s.nameEn })),
      tasks: inst.tasks.map((t) => ({
        id: t.id, stepIndex: t.stepIndex, stepNameZh: t.stepNameZh, stepNameEn: t.stepNameEn,
        kind: t.kind, parentTaskId: t.parentTaskId,
        status: t.status, comment: t.comment, actedAt: t.actedAt, createdAt: t.createdAt,
        assignee: users.get(t.assigneeId),
      })),
    };
  }

  /** 某用户在某单据上的待办(用于从单据页直接审批) */
  pendingTaskFor(docType: string, docId: string, userId: string) {
    return this.prisma.wfTask.findFirst({
      where: { assigneeId: userId, status: 'pending', instance: { docType, docId, status: 'running' } },
    });
  }


  /** 流程中心「业务发起」:按注册的单据类型分组 */
  launchGroups() {
    const groups = new Map<string, { code: string; nameZh: string; nameEn: string; color: string; items: unknown[] }>();
    for (const d of this.registry.listDocTypes()) {
      if (!d.launchGroup || !d.createRoute) continue;
      const g = groups.get(d.launchGroup.code) ?? { ...d.launchGroup, items: [] };
      g.items.push({ docType: d.code, nameZh: d.nameZh, nameEn: d.nameEn, route: d.createRoute, status: 'ready' });
      groups.set(d.launchGroup.code, g);
    }
    return [...groups.values()];
  }

  private instanceView(i: { id: string; docType: string; docId: string; docNo: string; title: string; amount: Prisma.Decimal | null; currency: string | null; status: string; createdAt: Date; initiatorId: string }, users: Map<string, { id: string; nameZh: string; nameEn: string }>) {
    const dt = this.registry.docType(i.docType);
    return {
      instanceId: i.id, docType: i.docType, docTypeNameZh: dt?.nameZh, docTypeNameEn: dt?.nameEn,
      docId: i.docId, docNo: i.docNo, title: i.title, amount: i.amount, currency: i.currency,
      status: i.status, createdAt: i.createdAt, initiator: users.get(i.initiatorId),
    };
  }
}
