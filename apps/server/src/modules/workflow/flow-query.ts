// ============================================================
// 流程中心列表的筛选条件与各页签的数据范围
//   todo 我的待办 / done 我的已办 / mine 我的申请 / cc 我的待阅 / all 我的事务(以上全部,按流程去重)
// 扩展点(新增后前后端都不用改流程中心本身):
//   - 节点类型:STEP_KINDS 与流程定义 WfStep.kind 一致,前端选项取 p2.kind 词条
//   - 已办处理结果:DONE_RESULTS(任务状态 + 节点类型),前端词条取 p2.act
//   - 单据状态:INSTANCE_STATUSES,前端词条取 flow.st
//   - 流程分类(板块)不在后端:前端按左侧导航 + 公司开通行业归类,后端只按单据类型(docTypes)过滤与计数
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { pageQuery } from '../../common/http';
import type { Db } from '../../common/prisma';

export const FLOW_MODES = ['todo', 'done', 'mine', 'cc', 'all'] as const;
export type FlowMode = (typeof FLOW_MODES)[number];

/** 节点类型(审批 / 经办 / 备案);流程定义未写 kind 的按审批 */
export const STEP_KINDS = ['approve', 'handle', 'file'] as const;
export type StepKindKey = (typeof STEP_KINDS)[number];

/**
 * 我的已办的处理结果:经办 / 备案节点办完后任务状态同样记 approved,要结合节点类型区分「办理」「备案」。
 * 退回重办(returned)目前只出现在备案节点,转办(transferred)是本人把待办转给别人
 */
export const DONE_RESULTS = {
  approved: { status: 'approved', kind: 'approve' },
  handled: { status: 'approved', kind: 'handle' },
  filed: { status: 'approved', kind: 'file' },
  rejected: { status: 'rejected' },
  returned: { status: 'returned' },
  transferred: { status: 'transferred' },
} as const satisfies Record<string, { status: string; kind?: StepKindKey }>;
export type DoneResult = keyof typeof DONE_RESULTS;
/** 算作「已办」的任务状态(cancelled = 会签 / 或签中别人已处理,本人没动过,不算) */
export const DONE_STATUSES = [...new Set(Object.values(DONE_RESULTS).map((r) => r.status))];

/** 单据(流程实例)状态 */
export const INSTANCE_STATUSES = ['running', 'approved', 'rejected', 'withdrawn'] as const;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const flowQuery = pageQuery.extend({
  /** 单据类型,逗号分隔(前端按板块把该板块的单据类型一起传来) */
  docTypes: z.string().max(4000).optional().transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined)),
  /** 关键词:标题 / 单据编号 / 申请人 */
  q: z.string().trim().max(100).optional().transform((v) => v || undefined),
  /** 时间范围(含首尾日):待办按到达时间、已办按处理时间、申请 / 事务按申请时间、待阅按收到时间 */
  from: day.optional(),
  to: day.optional(),
  kind: z.enum(STEP_KINDS).optional(),
  result: z.enum(Object.keys(DONE_RESULTS) as [DoneResult, ...DoneResult[]]).optional(),
  status: z.enum(INSTANCE_STATUSES).optional(),
  read: z.enum(['read', 'unread']).optional(),
});
export type FlowQuery = z.infer<typeof flowQuery>;
/** 只含筛选、不含分页(计数用) */
export type FlowFilter = Partial<Omit<FlowQuery, 'page' | 'pageSize'>>;

/** 时间范围 → Prisma 条件;止日含当天 */
export function dateRange(f: Pick<FlowFilter, 'from' | 'to'>): Prisma.DateTimeFilter | undefined {
  if (!f.from && !f.to) return undefined;
  const r: Prisma.DateTimeFilter = {};
  if (f.from) r.gte = new Date(`${f.from}T00:00:00`);
  if (f.to) { const d = new Date(`${f.to}T00:00:00`); d.setDate(d.getDate() + 1); r.lt = d; }
  return r;
}

/** 关键词 → 流程实例条件:标题、单据编号,或申请人姓名 / 账号 */
export async function keywordWhere(db: Db, q: string | undefined): Promise<Prisma.WfInstanceWhereInput | undefined> {
  if (!q) return undefined;
  const users = await db.user.findMany({
    where: { OR: [{ nameZh: { contains: q, mode: 'insensitive' } }, { nameEn: { contains: q, mode: 'insensitive' } }, { username: { contains: q, mode: 'insensitive' } }] },
    select: { id: true }, take: 200,
  });
  return {
    OR: [
      { title: { contains: q, mode: 'insensitive' } },
      { docNo: { contains: q, mode: 'insensitive' } },
      ...(users.length ? [{ initiatorId: { in: users.map((u) => u.id) } }] : []),
    ],
  };
}

/** 流程实例上的公共条件:单据类型 + 关键词 */
export async function instanceWhere(db: Db, f: FlowFilter): Promise<Prisma.WfInstanceWhereInput> {
  const and: Prisma.WfInstanceWhereInput[] = [];
  if (f.docTypes?.length) and.push({ docType: { in: f.docTypes } });
  const kw = await keywordWhere(db, f.q);
  if (kw) and.push(kw);
  return and.length ? { AND: and } : {};
}

/**
 * 本人的任务里,所在节点为指定类型的任务 id。节点类型存在流程实例的定义快照里(JSON),Prisma 查不了,走 SQL。
 * ponytail: 返回 id 列表再 in 过滤,一个人的已办上万条时可改成整段列表查询走 SQL
 */
export async function taskIdsOfKind(db: Db, userId: string, statuses: string[], kind: StepKindKey): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT t.id FROM "WfTask" t JOIN "WfInstance" i ON i.id = t."instanceId"
    WHERE t."assigneeId" = ${userId} AND t.status = ANY(${statuses})
      AND COALESCE(i.steps->'list'->t."stepIndex"->>'kind', 'approve') = ${kind}`;
  return rows.map((r) => r.id);
}

/** 待办任务条件 */
export async function todoWhere(db: Db, userId: string, f: FlowFilter): Promise<Prisma.WfTaskWhereInput> {
  const where: Prisma.WfTaskWhereInput = { assigneeId: userId, status: 'pending', instance: await instanceWhere(db, f) };
  const range = dateRange(f);
  if (range) where.createdAt = range;
  if (f.kind) where.id = { in: await taskIdsOfKind(db, userId, ['pending'], f.kind) };
  return where;
}

/** 已办任务条件 */
export async function doneWhere(db: Db, userId: string, f: FlowFilter): Promise<Prisma.WfTaskWhereInput> {
  const where: Prisma.WfTaskWhereInput = { assigneeId: userId, status: { in: DONE_STATUSES }, instance: await instanceWhere(db, f) };
  const range = dateRange(f);
  if (range) where.actedAt = range;
  if (f.result) {
    const r: { status: string; kind?: StepKindKey } = DONE_RESULTS[f.result];
    where.status = r.status;
    if (r.kind) where.id = { in: await taskIdsOfKind(db, userId, [r.status], r.kind) };
  }
  return where;
}

/** 我的申请条件 */
export async function mineWhere(db: Db, userId: string, f: FlowFilter): Promise<Prisma.WfInstanceWhereInput> {
  return { AND: [{ initiatorId: userId }, await instanceWhere(db, f), statusAndDate(f)] };
}

/** 抄送给本人的流程实例 id(我的事务要把待阅也算进来) */
async function ccInstanceIds(db: Db, userId: string): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT i.id FROM "Notification" n JOIN "WfInstance" i ON i."docType" = n."docType" AND i."docId" = n."docId"
    WHERE n."userId" = ${userId} AND n.kind = 'cc'`;
  return rows.map((r) => r.id);
}

/** 我的事务:本人发起、处理过或正在处理、抄送给本人的流程(按流程去重) */
export async function allWhere(db: Db, userId: string, f: FlowFilter): Promise<Prisma.WfInstanceWhereInput> {
  const cc = await ccInstanceIds(db, userId);
  const mineOrInvolved: Prisma.WfInstanceWhereInput = {
    OR: [
      { initiatorId: userId },
      { tasks: { some: { assigneeId: userId, status: { not: 'cancelled' } } } },
      ...(cc.length ? [{ id: { in: cc } }] : []),
    ],
  };
  return { AND: [mineOrInvolved, await instanceWhere(db, f), statusAndDate(f)] };
}

function statusAndDate(f: FlowFilter): Prisma.WfInstanceWhereInput {
  const w: Prisma.WfInstanceWhereInput = {};
  if (f.status) w.status = f.status;
  const range = dateRange(f);
  if (range) w.createdAt = range;
  return w;
}

/** 待阅(抄送通知)条件;关键词同时匹配通知标题与对应流程的标题 / 单据编号 / 申请人 */
export async function ccWhere(db: Db, userId: string, f: FlowFilter): Promise<Prisma.NotificationWhereInput> {
  const where: Prisma.NotificationWhereInput = { userId, kind: 'cc' };
  if (f.docTypes?.length) where.docType = { in: f.docTypes };
  if (f.read) where.isRead = f.read === 'read';
  const range = dateRange(f);
  if (range) where.createdAt = range;
  const kw = await keywordWhere(db, f.q);
  if (kw && f.q) {
    // ponytail: 关键词很短时匹配到的流程可能很多,只取前 2000 个单据参与匹配
    const docs = await db.wfInstance.findMany({ where: kw, select: { docId: true }, take: 2000 });
    where.OR = [{ title: { contains: f.q, mode: 'insensitive' } }, ...(docs.length ? [{ docId: { in: docs.map((d) => d.docId) } }] : [])];
  }
  return where;
}
