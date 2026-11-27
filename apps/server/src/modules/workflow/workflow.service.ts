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
import { AuthUser, hasPerm, matchPerm } from '../../common/auth';
import { companyChainOf, companyOfDept } from '../../core/org';
import { BizException } from '../../common/http';
import { Db, PrismaService } from '../../common/prisma';
import { DocAccessService } from '../../core/doc-access';
import { DomainEvents } from '../../core/events';
import { OrgService } from '../../core/org';
import { DocEventService } from '../../core/doc-events';
import { Registry, StageResult, WfResult } from '../../core/registry';
import { allWhere, ccWhere, DONE_RESULTS, DONE_STATUSES, DoneResult, doneWhere, FlowFilter, FlowMode, FlowQuery, mineWhere, StepKindKey, todoWhere } from './flow-query';
import { NotifyService } from '../collab/collab.module';

export interface WfStep {
  key: string;
  nameZh: string;
  nameEn: string;
  /**
   * 处理人:deptLeader 部门负责人 / role 角色 / user 指定人 / position 岗位(value = 岗位编码)/
   *         superior 发起人直属上级(主岗汇报岗位,空缺上溯;找不到时退回部门负责人)/ initiator 发起人本人 /
   *         deptLeaderOf 指定部门的负责人(value = 部门编码,如备案到综合办公室)/ sealKeeper 印章保管人(value = 印章类型,按印章台账的保管岗位)
   * values:可多选的类型(指定人员 / 角色 / 岗位 / 指定部门负责人 / 印章保管人)可选多个对象,如同时由几个办事处的负责人审批;
   *         旧数据只有 value(单个),读取一律经 assigneeValues()
   * mode:多人时 any = 或签(任一人通过即可),all = 会签(全部通过)
   */
  assignee: { type: AssigneeType; value?: string; values?: string[]; mode?: 'any' | 'all' };
  /** 条件节点:不满足则跳过,如 { field: 'baseAmount', op: '>', value: 500000 } */
  condition?: { field: string; op: '>' | '>=' | '<' | '<=' | '==' | '!='; value: number | string } | null;
  /** 超时提醒小时数(空 = 用全局设置) */
  timeoutHours?: number | null;
  /**
   * 节点类型:approve 审批(同意 / 驳回)/ handle 经办(办理并提交结果,如签订、用印、付款)/ file 备案(核查经办结果,可退回重办)。
   * 审批节点全部通过即视为「批复」(单据变为已审批、可下推、按规则记账);经办 / 备案在批复之后继续流转。
   */
  kind?: StepKind;
  /** 经办 / 备案节点的办理阶段(对应单据定义 stages 的 key):决定要填的结果字段、必传附件与记录的里程碑 */
  stage?: string | null;
  /** 按钮文字(如「确认签订」「确认备案」),空则按节点类型默认 */
  actionZh?: string | null;
  actionEn?: string | null;
}

/** 条件:不满足则跳过 / 不选该分支,如 { field: 'baseAmount', op: '>', value: 500000 } */
export type WfCondition = NonNullable<WfStep['condition']>;

/**
 * 条件分支(排他):按顺序取第一条条件全部满足的分支,把它的节点接到主线上;
 * conditions 为空的分支 = 「其他情况」,须排在最后。只支持一层(分支里不能再套分支)。
 * 分支在发起时选定并展开进实例快照,之后的流转、驳回续审、退回重办都按展开后的直线走。
 */
export interface WfBranchGroup {
  kind: 'branch';
  key: string;
  nameZh: string;
  nameEn: string;
  branches: { key: string; nameZh: string; nameEn: string; conditions: WfCondition[]; steps: WfStep[] }[];
}
/** 流程定义里的一项:节点或条件分支 */
export type WfNode = WfStep | WfBranchGroup;
export const isBranch = (n: WfNode): n is WfBranchGroup => n.kind === 'branch';

/** 按单据事实展开流程定义:选中分支、过滤条件节点;返回本单要走的节点与选中的分支(记录用) */
export function flattenSteps(nodes: WfNode[], facts: Record<string, unknown>) {
  const steps: WfStep[] = [];
  const picked: { group: string; branch: string; nameZh: string }[] = [];
  for (const n of nodes) {
    if (isBranch(n)) {
      const b = n.branches.find((br) => br.conditions.every((c) => matchCondition(c, facts)));
      if (!b) continue;
      picked.push({ group: n.key, branch: b.key, nameZh: `${n.nameZh}:${b.nameZh}` });
      steps.push(...b.steps.filter((st) => matchCondition(st.condition, facts)));
    } else if (matchCondition(n.condition, facts)) {
      steps.push(n);
    }
  }
  return { steps, picked };
}

// 节点类型只在 flow-query.ts 定义一处(流程设计器、流转、流程中心筛选共用)
export { STEP_KINDS } from './flow-query';
export type StepKind = StepKindKey;
export const kindOf = (s: WfStep | undefined): StepKind => s?.kind ?? 'approve';

/** 节点的处理对象(多选);兼容旧数据只有 value 的情况 */
export const assigneeValues = (a: WfStep['assignee']): string[] =>
  [...new Set((a.values?.length ? a.values : a.value ? [a.value] : []).filter(Boolean))];

/**
 * 实例快照。carried:驳回后重新提交时沿用上一轮同意结果、本轮不再办理的节点下标
 * (驳回节点之前已走完的节点;流转、判断批复、退回重办时都跳过它们)
 */
interface Snap { deptId: string; list: WfStep[]; carried?: number[] }
const carriedOf = (snap: Snap) => new Set(snap.carried ?? []);
/** 从 from(含)开始找下一个本轮要办理的节点下标;没有则返回 list.length */
const nextOpen = (snap: Snap, from: number) => {
  const carried = carriedOf(snap);
  let i = from;
  while (i < snap.list.length && carried.has(i)) i++;
  return i;
};
/** 从 from(含)往后是否还有本轮要办理的审批节点 */
const approveLeft = (snap: Snap, from: number) => {
  const carried = carriedOf(snap);
  return snap.list.some((st, i) => i >= from && !carried.has(i) && kindOf(st) === 'approve');
};

export const ASSIGNEE_TYPES = ['deptLeader', 'role', 'user', 'position', 'superior', 'initiator', 'deptLeaderOf', 'sealKeeper'] as const;
export type AssigneeType = (typeof ASSIGNEE_TYPES)[number];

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
    private readonly org: OrgService,
    private readonly docEvents: DocEventService,
  ) {}

  /** 在调用方事务里发起流程,返回实例 id;事件由调用方提交后 emitStarted() */
  async start(db: Db, input: StartInput) {
    const def = await db.wfDefinition.findUnique({ where: { docType: input.docType } });
    if (!def || !def.enabled) throw new BizException('wf.noDefinition', 400, { docType: input.docType });
    // 发起时按条件筛出本单要走的节点,并冻结到实例快照
    const facts = { amount: Number(input.amount ?? 0), baseAmount: Number(input.amount ?? 0), ...input.facts };
    const { steps, picked } = flattenSteps(def.steps as unknown as WfNode[], facts);
    if (!steps.length) throw new BizException('wf.noDefinition', 400, { docType: input.docType });
    // 签字版附件:提交时必传已签字版;或批复后(最后一个审批节点之后)退回申请人上传签字版
    if (def.signedCopy === 'onSubmit') {
      const n = await db.attachment.count({ where: { docType: input.docType, docId: input.docId, category: 'signed_copy' } });
      if (!n) throw new BizException('wf.signedCopyRequired');
    } else if (def.signedCopy === 'afterApproval' && !steps.some((st) => st.stage === 'upload_signed')) {
      let at = 0;
      steps.forEach((st, i) => { if (kindOf(st) === 'approve') at = i + 1; });
      steps.splice(at, 0, {
        key: 'upload_signed', nameZh: '申请人上传签字版', nameEn: 'Applicant Uploads Signed Copy', kind: 'handle', stage: 'upload_signed',
        actionZh: '确认已上传', actionEn: 'Uploaded', assignee: { type: 'initiator' },
      } as WfStep);
    }

    // 驳回后重新提交:驳回节点之前已走完的节点沿用上一轮的同意记录,直接从驳回节点继续;撤回后再提交仍从头审批
    const carry = await this.carryFromRejected(db, input.docType, input.docId, steps);
    const snap: Snap = { deptId: input.deptId, list: steps, ...(carry.carried.length ? { carried: carry.carried } : {}) };
    const resumeAt = nextOpen(snap, 0);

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
        currentStep: resumeAt,
        steps: snap as unknown as Prisma.InputJsonValue,
      },
    });
    // 沿用的同意记录复制到本轮(保留原处理人、意见与时间),意见栏 / 打印照常显示
    if (carry.tasks.length) await db.wfTask.createMany({ data: carry.tasks.map((t) => ({ ...t, instanceId: instance.id })) });
    await this.docEvents.record(db, {
      docType: input.docType, docId: input.docId, docNo: input.docNo, event: 'submitted',
      baseAmount: input.amount ?? null, deptId: input.deptId, userId: input.initiator.id,
      data: carry.carried.length || picked.length
        ? { ...(picked.length ? { branches: picked } : {}), ...(carry.carried.length ? { resumeAt: steps[resumeAt].key, resumeAtName: steps[resumeAt].nameZh } : {}) }
        : null,
    });
    // 本轮已没有要办理的审批节点(第一个就是经办 / 备案)时,发起即视为批复
    if (!approveLeft(snap, resumeAt)) {
      await this.markApproved(db, instance);
    }
    await this.createTasks(db, instance.id, steps, resumeAt, input.deptId, input.initiator.id);

    const cc = (input.ccUserIds ?? []).filter((id) => id !== input.initiator.id);
    if (cc.length) {
      await this.access.grant(input.docType, input.docId, cc, 'cc');
      const def = this.registry.docType(input.docType);
      await this.notify.send({
        userIds: cc, kind: 'cc', docType: input.docType, docId: input.docId,
        title: `【抄送】${input.initiator.nameZh} 的${def?.nameZh ?? ''} ${input.docNo}`, content: input.title,
      });
    }
    // 返回最新状态(发起即批复时 approvedAt 已有值,调用方据此不再把单据改回审批中)
    return db.wfInstance.findUniqueOrThrow({ where: { id: instance.id } });
  }

  /**
   * 上一轮流程被驳回时,算出本轮可沿用的节点:驳回节点之前已走完的节点(按节点 key 对应,流程改过也能对上)。
   * 条件变了(如改了金额)新命中的节点不在上一轮里,照常办理;驳回节点本身整个节点重新办理(会签时所有人重审)。
   * 全部节点都能沿用(驳回节点已被删出流程)时没有可继续的地方,按从头审批处理。
   */
  private async carryFromRejected(db: Db, docType: string, docId: string, steps: WfStep[]) {
    const none = { carried: [] as number[], tasks: [] as Omit<Prisma.WfTaskCreateManyInput, 'instanceId'>[] };
    const prev = await db.wfInstance.findFirst({ where: { docType, docId }, orderBy: { createdAt: 'desc' }, include: { tasks: true } });
    if (prev?.status !== 'rejected') return none;
    const rejected = prev.tasks.find((t) => t.status === 'rejected');
    if (!rejected) return none;
    // 顺序流转:驳回节点之前的节点都已走完(含上一轮本身沿用来的)
    const passed = new Map((prev.steps as unknown as Snap).list.slice(0, rejected.stepIndex).map((st, i) => [st.key, i]));
    const out = { carried: [] as number[], tasks: [] as Omit<Prisma.WfTaskCreateManyInput, 'instanceId'>[] };
    steps.forEach((st, i) => {
      const from = passed.get(st.key);
      if (from === undefined) return;
      out.carried.push(i);
      for (const t of prev.tasks) {
        if (t.stepIndex !== from || t.status !== 'approved') continue;
        out.tasks.push({
          stepIndex: i, stepNameZh: t.stepNameZh, stepNameEn: t.stepNameEn, assigneeId: t.assigneeId, status: 'approved',
          kind: t.kind, parentTaskId: null, delegatedFromId: t.delegatedFromId, comment: t.comment,
          actedAt: t.actedAt, createdAt: t.createdAt, activatedAt: t.activatedAt,
        });
      }
    });
    return out.carried.length >= steps.length ? none : out;
  }

  /** 解析节点处理人:部门负责人 / 指定人 / 角色 / 岗位 / 直属上级 / 发起人本人;可多选的类型按每个对象分别解析后合并 */
  private async resolveAssignees(db: Db, step: WfStep, deptId: string, initiatorId: string): Promise<string[]> {
    let ids: string[] = [];
    const deptLeader = async () => {
      // 部门负责人就是发起人、未设置、或已停用 / 不存在时,逐级上溯到上级部门的负责人,避免自己审自己或任务落给停用账号
      const isActive = async (userId: string | null) =>
        Boolean(userId && (await db.user.findFirst({ where: { id: userId, isActive: true }, select: { id: true } })));
      let org = await db.org.findUnique({ where: { id: deptId } });
      while (org && (org.leaderId === initiatorId || !(await isActive(org.leaderId))) && org.parentId) {
        org = await db.org.findUnique({ where: { id: org.parentId } });
      }
      return org?.leaderId && (await isActive(org.leaderId)) ? [org.leaderId] : [];
    };
    const notSelf = (list: string[]) => {
      // 角色 / 岗位审批时排除发起人本人(避免自己审自己);排除后无人则保留原名单
      const others = list.filter((id) => id !== initiatorId);
      return others.length ? others : list;
    };
    const values = assigneeValues(step.assignee);
    // 多个对象逐个解析:会签时任一对象找不到人就报出是哪一个(如某办事处没设负责人);或签时跳过,最后整体无人再报错
    const each = async (resolve: (value: string) => Promise<string[]>) => {
      const out: string[] = [];
      for (const v of values) {
        const got = await resolve(v);
        if (!got.length && step.assignee.mode === 'all') throw new BizException('wf.noAssignee', 400, { step: `${step.nameZh} · ${v}` });
        out.push(...got);
      }
      return out;
    };
    const activeOnly = async (list: string[]) =>
      list.length ? (await db.user.findMany({ where: { id: { in: list }, isActive: true }, select: { id: true } })).map((u) => u.id) : [];
    switch (step.assignee.type) {
      case 'user':
        ids = await each(async (v) => activeOnly([v]));
        break;
      case 'deptLeader':
        ids = await deptLeader();
        break;
      case 'role': {
        // 多公司:只取单据所在公司或其上级集团的人(如贸易公司的单据不派给工程公司的财务);一个都没有时不限
        const chain = await companyChainOf(db, deptId);
        ids = notSelf(await each(async (code) => {
          const rows = await db.userRole.findMany({ where: { role: { code }, user: { isActive: true } }, orderBy: { userId: 'asc' } });
          let candidates = [...new Set(rows.map((r) => r.userId))];
          if (chain.length && candidates.length) {
            const users = await db.user.findMany({ where: { id: { in: candidates } }, select: { id: true, deptId: true } });
            const inScope: string[] = [];
            for (const u of users) if (chain.includes((await companyOfDept(db, u.deptId)) ?? '')) inScope.push(u.id);
            if (inScope.length) candidates = candidates.filter((x) => inScope.includes(x));
          }
          return candidates;
        }));
        break;
      }
      case 'position':
        ids = notSelf(await each((code) => this.org.holdersByCode(db, code)));
        break;
      case 'superior':
        ids = await this.org.superiorsOf(db, initiatorId);
        if (!ids.length) ids = await deptLeader();
        break;
      case 'initiator':
        ids = [initiatorId];
        break;
      case 'deptLeaderOf':
        // 如多个办事处:每个部门取其负责人(在职)
        ids = await each(async (code) => {
          const org = await db.org.findUnique({ where: { code }, select: { leaderId: true } });
          return activeOnly(org?.leaderId ? [org.leaderId] : []);
        });
        break;
      case 'sealKeeper': {
        // 只取单据所在公司(及上级集团)或未指定公司的印章,不把 A 公司的用印派给 B 公司的保管人
        const sealChain = await companyChainOf(db, deptId);
        ids = await each(async (kind) => {
          const seals = await db.seal.findMany({
            where: { kind, isActive: true, keeperPositionId: { not: null }, OR: [{ companyId: null }, { companyId: { in: sealChain } }] },
            select: { keeperPositionId: true },
          });
          const holders = await db.userPosition.findMany({ where: { positionId: { in: seals.map((x) => x.keeperPositionId!) }, user: { isActive: true } }, select: { userId: true } });
          return holders.map((h) => h.userId);
        });
        break;
      }
    }
    if (!ids.length) throw new BizException('wf.noAssignee', 400, { step: step.nameZh });
    return [...new Set(ids)];
  }

  /** 为某个节点创建待办(会签/或签时每人一条)并发消息;处理人设了生效中的代理时,待办直接交给代理人 */
  private async createTasks(db: Db, instanceId: string, steps: WfStep[], index: number, deptId: string, initiatorId: string) {
    const step = steps[index];
    const assignees = await this.resolveAssignees(db, step, deptId, initiatorId);
    const inst = await db.wfInstance.findUniqueOrThrow({ where: { id: instanceId } });
    const tasks = [];
    const notified: string[] = [];
    const delegatedFrom: { from: string; to: string }[] = [];
    for (const original of assignees) {
      // 经办节点(发起人本人办理)不代理
      const delegate = step.assignee.type === 'initiator' ? null : await this.org.delegateOf(db, original, inst.docType, initiatorId);
      const assigneeId = delegate && !assignees.includes(delegate) ? delegate : original;
      if (assigneeId !== original) delegatedFrom.push({ from: original, to: assigneeId });
      tasks.push(await db.wfTask.create({
        data: {
          instanceId, stepIndex: index, stepNameZh: step.nameZh, stepNameEn: step.nameEn, assigneeId, status: 'pending',
          delegatedFromId: assigneeId !== original ? original : null,
        },
      }));
      notified.push(assigneeId);
    }
    const def = this.registry.docType(inst.docType);
    await this.notify.send({
      userIds: notified, kind: 'todo', docType: inst.docType, docId: inst.docId,
      title: `【待办】${def?.nameZh ?? ''} ${inst.docNo} 待您${{ approve: '审批', handle: '办理', file: '备案核查' }[kindOf(step)]}(${step.nameZh})`, content: inst.title,
    });
    for (const d of delegatedFrom) {
      await this.notify.send({
        userIds: [d.from], kind: 'system', docType: inst.docType, docId: inst.docId,
        title: `【代理】${def?.nameZh ?? ''} ${inst.docNo}(${step.nameZh})已按您的代理设置转交代理人处理`, content: inst.title,
      });
    }
    return tasks;
  }

  /** 审批驳回 / 撤回:结束本轮流程,单据回到发起人手上(可修改后重新提交),记录里程碑 */
  private async finish(db: Db, instanceId: string, docType: string, docId: string, result: WfResult, comment?: string) {
    if (result === 'approved') {
      // 只有审批节点、最后一个审批通过:批复 + 完结
      const inst = await db.wfInstance.findUniqueOrThrow({ where: { id: instanceId } });
      if (!inst.approvedAt) await this.markApproved(db, inst, comment);
      await this.complete(db, inst);
      return;
    }
    const inst = await db.wfInstance.update({ where: { id: instanceId }, data: { status: result, finishedAt: new Date() } });
    const def = this.registry.docType(docType);
    await def?.onWorkflowFinished?.(db, docId, result);
    await this.docEvents.record(db, { docType, docId, docNo: inst.docNo, event: result, baseAmount: inst.amount, deptId: this.deptOf(inst), userId: inst.initiatorId, data: comment ? { comment } : null });
    if (result !== 'withdrawn') {
      // 驳回退回发起人:修改后重新提交,已同意的节点沿用,直接回到驳回节点(见 carryFromRejected)
      const rej = await db.wfTask.findFirst({ where: { instanceId, status: 'rejected' }, orderBy: { actedAt: 'desc' } });
      await this.notify.send({
        userIds: [inst.initiatorId], kind: 'result', docType, docId,
        title: `【退回】您的${def?.nameZh ?? ''} ${inst.docNo} 在「${rej?.stepNameZh ?? ''}」被驳回,请修改后重新提交,将直接回到该节点继续审批`, content: comment,
      });
    }
  }

  private deptOf(inst: { steps: unknown }) {
    return (inst.steps as { deptId?: string })?.deptId ?? null;
  }

  /**
   * 批复:审批节点全部通过。单据变为已审批(执行过账等 onApproved 动作)、记录里程碑、通知发起人;
   * 之后若还有经办 / 备案节点,流程继续(实例仍为 running)。
   */
  private async markApproved(db: Db, inst: { id: string; docType: string; docId: string; docNo: string; amount: Prisma.Decimal | null; initiatorId: string; steps: unknown }, comment?: string) {
    await db.wfInstance.update({ where: { id: inst.id }, data: { approvedAt: new Date() } });
    const def = this.registry.docType(inst.docType);
    await def?.onWorkflowFinished?.(db, inst.docId, 'approved');
    await this.docEvents.record(db, { docType: inst.docType, docId: inst.docId, docNo: inst.docNo, event: 'approved', baseAmount: inst.amount, deptId: this.deptOf(inst), userId: inst.initiatorId });
    const list = (inst.steps as { list: WfStep[] }).list;
    const pendingHandle = list.some((st) => kindOf(st) !== 'approve');
    await this.notify.send({
      userIds: [inst.initiatorId], kind: 'result', docType: inst.docType, docId: inst.docId,
      title: `【结果】您的${def?.nameZh ?? ''} ${inst.docNo} 已审批通过${pendingHandle ? ',请按流程继续办理' : ''}`, content: comment,
    });
  }

  /** 全部节点完成:实例结束、记录完结里程碑 */
  private async complete(db: Db, inst: { id: string; docType: string; docId: string; docNo: string; amount: Prisma.Decimal | null; initiatorId: string; steps: unknown }) {
    await db.wfInstance.update({ where: { id: inst.id }, data: { status: 'approved', finishedAt: new Date() } });
    const def = this.registry.docType(inst.docType);
    await def?.onCompleted?.(db, inst.docId);
    await this.docEvents.record(db, { docType: inst.docType, docId: inst.docId, docNo: inst.docNo, event: 'completed', baseAmount: inst.amount, deptId: this.deptOf(inst), userId: inst.initiatorId });
  }

  /**
   * 同意 / 办理:审批节点为同意;经办 / 备案节点为提交办理结果(data = 阶段结果字段),
   * 由单据回调校验字段与必传附件并记录里程碑(如 signed、paid、filed)
   */
  async approve(taskId: string, user: AuthUser, comment?: string, data: Record<string, unknown> = {}) {
    // 本次审批产生的经办里程碑:只在事务提交成功后发出(回滚时丢弃,不能放在服务级共享数组里)
    const milestones: { docType: string; docId: string; event: string }[] = [];
    const out = await this.prisma.$transaction(async (tx) => {
      const task = await this.lockPendingTask(tx, taskId, user);
      const inst = task.instance;
      const snap = inst.steps as unknown as Snap;
      const stepDef = snap.list[task.stepIndex];
      const kind = kindOf(stepDef);
      if (kind !== 'approve' && task.kind === 'normal') {
        const def = this.registry.docType(inst.docType);
        const r: StageResult = def?.onStage
          ? await def.onStage(tx, inst.docId, { stage: stepDef.stage ?? null, kind, data, user, taskId })
          : { event: kind === 'file' ? 'filed' : stepDef.stage || 'handled' };
        type Num = Prisma.Decimal | number | string | null;
        await this.docEvents.record(tx, {
          docType: inst.docType, docId: inst.docId, docNo: inst.docNo, event: r.event,
          amount: (r.amount ?? null) as Num, baseAmount: (r.baseAmount ?? (r.amount === undefined ? inst.amount : null)) as Num, currency: r.currency ?? null,
          deptId: snap.deptId, userId: user.id, data: { ...(r.data ?? {}), step: stepDef.key, ...(comment ? { comment } : {}) },
        });
        milestones.push({ docType: inst.docType, docId: inst.docId, event: r.event });
      }
      await tx.wfTask.update({ where: { id: taskId }, data: { status: 'approved', comment, actedAt: new Date() } });

      // 前加签(征询)通过:同一来源待办的征询都处理完,则恢复来源待办,不流转节点
      if (task.kind === 'addsign_before') {
        const left = task.parentTaskId
          ? await tx.wfTask.count({ where: { parentTaskId: task.parentTaskId, kind: 'addsign_before', status: 'pending' } })
          : 1;
        const resumed = left === 0
          ? await tx.wfTask.update({ where: { id: task.parentTaskId! }, data: { status: 'pending', activatedAt: new Date(), remindedAt: null, remindCount: 0 } })
          : null;
        return { inst, finished: false, advanced: false, approvedNow: false, resumed };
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
    }, { timeout: 120_000 });
    // 经办里程碑事件在事务提交后发出(如付款里程碑触发生成凭证)
    for (const m of milestones) this.events.emit('workflow.milestone', m);
    if (out.resumed) {
      const def = this.registry.docType(out.inst.docType);
      await this.notify.send({
        userIds: [out.resumed.assigneeId], kind: 'todo', docType: out.inst.docType, docId: out.inst.docId,
        title: `【待办】${def?.nameZh ?? ''} ${out.inst.docNo} 征询意见已返回,请继续审批`, content: out.inst.title,
      });
    }
    if (out.advanced) {
      // 批复(审批环节全部通过)时发 workflow.finished(凭证、报销回写等沿用);之后的经办节点只发 task_created
      if (out.approvedNow) this.events.emit('workflow.finished', { instanceId: out.inst.id, docType: out.inst.docType, docId: out.inst.docId, result: 'approved' });
      if (!out.finished) this.events.emit('workflow.task_created', { instanceId: out.inst.id, docType: out.inst.docType, docId: out.inst.docId });
      else this.events.emit('workflow.completed', { instanceId: out.inst.id, docType: out.inst.docType, docId: out.inst.docId });
    }
    return { finished: out.finished, approved: out.approvedNow || undefined };
  }

  /** 本节点没有待处理 / 等待中的待办(含加签)时进入下一节点或结束流程;审批节点全部走完的那一刻为「批复」 */
  private async tryAdvance(
    tx: Prisma.TransactionClient, inst: { id: string; docType: string; docId: string; docNo: string; amount: Prisma.Decimal | null; initiatorId: string; steps: unknown; approvedAt: Date | null },
    snap: Snap, stepIndex: number, comment?: string,
  ) {
    const left = await tx.wfTask.count({ where: { instanceId: inst.id, stepIndex, status: { in: ACTIVE } } });
    if (left > 0) return { inst, finished: false, advanced: false, approvedNow: false };
    const nextIndex = nextOpen(snap, stepIndex + 1);
    let approvedNow = false;
    if (!inst.approvedAt && !approveLeft(snap, nextIndex)) {
      await this.markApproved(tx, inst, comment);
      approvedNow = true;
    }
    if (nextIndex < snap.list.length) {
      await tx.wfInstance.update({ where: { id: inst.id }, data: { currentStep: nextIndex } });
      await this.createTasks(tx, inst.id, snap.list, nextIndex, snap.deptId, inst.initiatorId);
      return { inst, finished: false, advanced: true, approvedNow };
    }
    await this.complete(tx, inst);
    return { inst, finished: true, advanced: true, approvedNow };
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
      if (ids.includes(task.instance.initiatorId)) throw new BizException('wf.toInitiator');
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
    // 批复之后的节点(经办 / 备案)不能驳回整单,只能退回上一个经办节点重办
    const probe = await this.prisma.wfTask.findUnique({ where: { id: taskId }, include: { instance: true } });
    if (probe?.instance.approvedAt) return this.sendBack(taskId, user, comment);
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

  /**
   * 退回重办(批复之后的备案 / 经办节点):退回到之前最近的经办节点,重新生成待办;
   * 本节点其他待办取消,记录 returned 里程碑。没有可退回的经办节点时报错。
   */
  async sendBack(taskId: string, user: AuthUser, comment: string) {
    const inst = await this.prisma.$transaction(async (tx) => {
      const task = await this.lockPendingTask(tx, taskId, user);
      const snap = task.instance.steps as unknown as Snap;
      const carried = carriedOf(snap);
      let back = -1;
      for (let i = task.stepIndex - 1; i >= 0; i--) if (kindOf(snap.list[i]) === 'handle' && !carried.has(i)) { back = i; break; }
      if (back < 0) throw new BizException('wf.noHandleToReturn');
      await tx.wfTask.update({ where: { id: taskId }, data: { status: 'returned', comment, actedAt: new Date() } });
      await tx.wfTask.updateMany({ where: { instanceId: task.instanceId, status: { in: ACTIVE } }, data: { status: 'cancelled', actedAt: new Date() } });
      await tx.wfInstance.update({ where: { id: task.instanceId }, data: { currentStep: back } });
      await this.docEvents.record(tx, {
        docType: task.instance.docType, docId: task.instance.docId, docNo: task.instance.docNo, event: 'returned',
        deptId: snap.deptId, userId: user.id, data: { from: snap.list[task.stepIndex].key, to: snap.list[back].key, comment },
      });
      await this.createTasks(tx, task.instanceId, snap.list, back, snap.deptId, task.instance.initiatorId);
      return task.instance;
    });
    this.events.emit('workflow.task_created', { instanceId: inst.id, docType: inst.docType, docId: inst.docId });
    return true;
  }

  /** 转办:把自己的待办转给他人,原待办标记为已转办(留痕) */
  async transfer(taskId: string, user: AuthUser, toUserId: string, comment?: string) {
    if (toUserId === user.id) throw new BizException('validation.failed');
    const target = await this.prisma.user.findFirst({ where: { id: toUserId, isActive: true } });
    if (!target) throw new BizException('wf.noAssignee', 400, { step: '-' });
    const inst = await this.prisma.$transaction(async (tx) => {
      const task = await this.lockPendingTask(tx, taskId, user);
      if (toUserId === task.instance.initiatorId) throw new BizException('wf.toInitiator');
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
    const found = await db.wfInstance.findFirst({ where: { docType, docId, status: 'running' }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (!found) throw new BizException('wf.notRunning');
    // 锁流程实例后重读:防止与最后一个审批同时发生(已批复却被撤回、单据被重新编辑后二次过账)
    await db.$queryRaw`SELECT id FROM "WfInstance" WHERE id = ${found.id} FOR UPDATE`;
    const inst = await db.wfInstance.findUniqueOrThrow({ where: { id: found.id } });
    if (inst.status !== 'running') throw new BizException('wf.notRunning');
    if (inst.initiatorId !== user.id) throw new BizException('doc.notOwner', 403);
    if (inst.approvedAt) throw new BizException('wf.notRunning');
    await db.wfTask.updateMany({ where: { instanceId: inst.id, status: { in: ACTIVE } }, data: { status: 'cancelled', actedAt: new Date() } });
    await this.finish(db, inst.id, docType, docId, 'withdrawn');
    return inst;
  }

  private async lockPendingTask(tx: Prisma.TransactionClient, taskId: string, user: AuthUser) {
    // 先锁流程实例再锁待办(统一顺序避免死锁):同一流程的审批、会签、撤回串行执行;行锁防止同一待办被处理两次
    const head = await tx.wfTask.findUnique({ where: { id: taskId }, select: { instanceId: true } });
    if (!head) throw new BizException('common.notFound', 404);
    await tx.$queryRaw`SELECT id FROM "WfInstance" WHERE id = ${head.instanceId} FOR UPDATE`;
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

  // ——— 流程中心列表(筛选条件与数据范围见 flow-query.ts)———

  async todo(userId: string, q: FlowQuery) {
    const where = await todoWhere(this.prisma, userId, q);
    const [total, tasks] = await Promise.all([
      this.prisma.wfTask.count({ where }),
      this.prisma.wfTask.findMany({
        where, include: { instance: true }, orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      }),
    ]);
    const users = await this.userMap(tasks.map((t) => t.instance.initiatorId));
    return {
      total,
      items: tasks.map((t) => ({
        taskId: t.id, stepNameZh: t.stepNameZh, stepNameEn: t.stepNameEn, receivedAt: t.createdAt, stepKind: this.stepKindOf(t),
        ...this.instanceView(t.instance, users),
      })),
    };
  }

  async done(userId: string, q: FlowQuery) {
    const where = await doneWhere(this.prisma, userId, q);
    const [total, tasks] = await Promise.all([
      this.prisma.wfTask.count({ where }),
      this.prisma.wfTask.findMany({
        where, include: { instance: true }, orderBy: { actedAt: 'desc' },
        skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      }),
    ]);
    const users = await this.userMap(tasks.map((t) => t.instance.initiatorId));
    return {
      total,
      items: tasks.map((t) => {
        const stepKind = this.stepKindOf(t);
        // 处理结果:经办 / 备案节点通过记为「办理」「备案」
        const result = (Object.entries(DONE_RESULTS) as [DoneResult, { status: string; kind?: string }][])
          .find(([, r]) => r.status === t.status && (!r.kind || r.kind === stepKind))?.[0] ?? t.status;
        return {
          taskId: t.id, stepNameZh: t.stepNameZh, stepNameEn: t.stepNameEn, stepKind, action: result, actedAt: t.actedAt,
          ...this.instanceView(t.instance, users),
        };
      }),
    };
  }

  async mine(userId: string, q: Pick<FlowQuery, 'page' | 'pageSize'> & FlowFilter) {
    return this.instanceList(await mineWhere(this.prisma, userId, q), q);
  }

  /** 我的事务:本人发起、处理过或正在处理、抄送给本人的流程(按流程去重) */
  async all(userId: string, q: FlowQuery) {
    return this.instanceList(await allWhere(this.prisma, userId, q), q);
  }

  /** 流程实例列表(带当前环节与处理人) */
  private async instanceList(where: Prisma.WfInstanceWhereInput, q: { page: number; pageSize: number }) {
    const [total, list] = await Promise.all([
      this.prisma.wfInstance.count({ where }),
      this.prisma.wfInstance.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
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
  async toRead(userId: string, q: FlowQuery) {
    const where = await ccWhere(this.prisma, userId, q);
    const [total, notes] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    const keys = notes.filter((n) => n.docType && n.docId).map((n) => ({ docType: n.docType!, docId: n.docId! }));
    const insts = keys.length ? await this.prisma.wfInstance.findMany({ where: { OR: keys }, orderBy: { createdAt: 'desc' } }) : [];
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

  /**
   * 各单据类型的条数(流程中心按板块分类的页签角标用;板块归类在前端按导航 + 行业做)。
   * 筛选条件同列表,但不按单据类型过滤。
   * ponytail: 待办 / 已办按任务逐条取单据类型再计数,一个人的已办上万条时可改 SQL GROUP BY
   */
  async typeCounts(userId: string, mode: FlowMode, f: FlowFilter) {
    const filter = { ...f, docTypes: undefined };
    let counts: Map<string, number>;
    if (mode === 'todo' || mode === 'done') {
      const where = mode === 'todo' ? await todoWhere(this.prisma, userId, filter) : await doneWhere(this.prisma, userId, filter);
      const rows = await this.prisma.wfTask.findMany({ where, select: { instance: { select: { docType: true } } } });
      counts = new Map();
      for (const r of rows) counts.set(r.instance.docType, (counts.get(r.instance.docType) ?? 0) + 1);
    } else if (mode === 'cc') {
      const rows = await this.prisma.notification.groupBy({ by: ['docType'], where: await ccWhere(this.prisma, userId, filter), _count: { _all: true } });
      counts = new Map(rows.filter((r) => r.docType).map((r) => [r.docType!, r._count._all]));
    } else {
      const where = mode === 'mine' ? await mineWhere(this.prisma, userId, filter) : await allWhere(this.prisma, userId, filter);
      const rows = await this.prisma.wfInstance.groupBy({ by: ['docType'], where, _count: { _all: true } });
      counts = new Map(rows.map((r) => [r.docType, r._count._all]));
    }
    return [...counts].map(([docType, count]) => {
      const dt = this.registry.docType(docType);
      return { docType, nameZh: dt?.nameZh ?? docType, nameEn: dt?.nameEn ?? docType, count };
    });
  }

  async counts(userId: string) {
    const [todo, done, mine, running, toRead, all] = await Promise.all([
      this.prisma.wfTask.count({ where: { assigneeId: userId, status: 'pending' } }),
      this.prisma.wfTask.count({ where: { assigneeId: userId, status: { in: DONE_STATUSES } } }),
      this.prisma.wfInstance.count({ where: { initiatorId: userId } }),
      this.prisma.wfInstance.count({ where: { initiatorId: userId, status: 'running' } }),
      this.prisma.notification.count({ where: { userId, kind: 'cc', isRead: false } }),
      allWhere(this.prisma, userId, {}).then((where) => this.prisma.wfInstance.count({ where })),
    ]);
    return { todo, done, mine, running, toRead, all };
  }

  /** 任务所在节点的类型(取发起时冻结的流程定义快照) */
  private stepKindOf(t: { stepIndex: number; instance: { steps: Prisma.JsonValue } }) {
    return kindOf((t.instance.steps as unknown as { list: WfStep[] }).list[t.stepIndex]);
  }

  /** 单据的审批轨迹:已处理节点 + 当前节点 + 未到达节点 */
  async history(docType: string, docId: string) {
    const inst = await this.prisma.wfInstance.findFirst({
      where: { docType, docId }, orderBy: { createdAt: 'desc' },
      include: { tasks: { orderBy: { createdAt: 'asc' } } },
    });
    if (!inst) return null;
    const users = await this.userMap([inst.initiatorId, ...inst.tasks.map((t) => t.assigneeId)]);
    const snap = inst.steps as unknown as Snap;
    return {
      instanceId: inst.id,
      /** 驳回后重新提交时沿用上一轮结果的节点下标(意见栏标「沿用上轮」) */
      carried: snap.carried ?? [],
      status: inst.status,
      createdAt: inst.createdAt,
      finishedAt: inst.finishedAt,
      initiator: users.get(inst.initiatorId),
      approvedAt: inst.approvedAt,
      currentStep: inst.currentStep,
      steps: snap.list.map((s, idx) => ({
        index: idx, key: s.key, nameZh: s.nameZh, nameEn: s.nameEn, kind: kindOf(s), stage: s.stage ?? null,
        actionZh: s.actionZh ?? null, actionEn: s.actionEn ?? null, assigneeType: s.assignee.type,
      })),
      tasks: inst.tasks.map((t) => ({
        id: t.id, stepIndex: t.stepIndex, stepNameZh: t.stepNameZh, stepNameEn: t.stepNameEn,
        kind: t.kind, parentTaskId: t.parentTaskId, delegatedFromId: t.delegatedFromId,
        status: t.status, comment: t.comment, actedAt: t.actedAt, createdAt: t.createdAt,
        assignee: users.get(t.assigneeId),
      })),
    };
  }

  /**
   * 单据当前办理状态(详情页用):审批中 / 批复后办理中(当前节点名称、类型、办理阶段)/ 已完结,
   * 以及当前用户在该单据上的待办(节点类型与阶段决定页面上可填的结果字段)
   */
  async docProgress(docType: string, docId: string, userId: string) {
    const inst = await this.prisma.wfInstance.findFirst({ where: { docType, docId }, orderBy: { createdAt: 'desc' } });
    if (!inst) return null;
    const snapP = inst.steps as unknown as Snap;
    const list = snapP.list;
    const carriedP = carriedOf(snapP);
    const cur = inst.status === 'running' ? list[inst.currentStep] : undefined;
    const task = inst.status === 'running'
      ? await this.prisma.wfTask.findFirst({ where: { instanceId: inst.id, assigneeId: userId, status: 'pending' } })
      : null;
    const taskStep = task ? list[task.stepIndex] : undefined;
    return {
      instanceStatus: inst.status,
      approvedAt: inst.approvedAt,
      handling: inst.status === 'running' && inst.approvedAt && cur ? { nameZh: cur.nameZh, nameEn: cur.nameEn, kind: kindOf(cur), stage: cur.stage ?? null } : null,
      myTask: task && taskStep ? {
        id: task.id, kind: task.kind === 'normal' ? kindOf(taskStep) : 'approve', stage: task.kind === 'normal' ? taskStep.stage ?? null : null,
        nameZh: taskStep.nameZh, nameEn: taskStep.nameEn, actionZh: taskStep.actionZh ?? null, actionEn: taskStep.actionEn ?? null,
        canSendBack: Boolean(inst.approvedAt) && list.slice(0, task.stepIndex).some((st, i) => kindOf(st) === 'handle' && !carriedP.has(i)),
      } : null,
    };
  }

  /** 某用户在某单据上的待办(用于从单据页直接审批) */
  pendingTaskFor(docType: string, docId: string, userId: string) {
    return this.prisma.wfTask.findFirst({
      where: { assigneeId: userId, status: 'pending', instance: { docType, docId, status: 'running' } },
    });
  }


  /**
   * 可发起的单据:按注册的单据类型分组,只列本人有权新建的。
   * personalPerms(普通员工角色的权限):传了就只留普通员工也能新建的单据,即「个人申请」
   */
  launchGroups(user: AuthUser, personalPerms?: string[]) {
    const groups = new Map<string, { code: string; nameZh: string; nameEn: string; color: string; items: unknown[] }>();
    for (const d of this.registry.listDocTypes()) {
      if (!d.launchGroup || !d.createRoute) continue;
      if (d.createPerm && !hasPerm(user, d.createPerm)) continue;
      if (personalPerms && d.createPerm && !personalPerms.some((p) => matchPerm(p, d.createPerm!))) continue;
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
