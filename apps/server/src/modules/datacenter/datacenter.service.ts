// ============================================================
// 数据中心:全公司口径的汇总统计(权限 data:center,给管理层;按三员分立,系统管理员默认没有)
//   - 里程碑统计:某时间段内 提交 / 批复 / 签订 / 付款 / 签认 / 备案 / 完结 了多少单、多少金额(本位币),可按单据类型 / 部门 / 月 / 人分组
//   - 截至某日:那一天时点上「审批中」「批了没签」「批了没付」「办理中」的单据(按里程碑回放,不受之后变化影响)
//   - 审批效率:平均审批时长、各节点 / 各处理人耗时、超时与退回
//   - 人事:在岗人数(部门 / 岗位 / 属地)、编制空缺、期间入离职、证件到期
//   - AI 使用:填表次数、AI 填写后保存的单据数
// 数据来源以 DocEvent(单据里程碑)为主,金额为本位币
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { currentCompanyId } from '../../core/request-context';
import { AuthUser } from '../../common/auth';
import { BizException } from '../../common/http';
import { DataScopeService } from '../../core/datascope';
import { Registry } from '../../core/registry';
import { bizDayEnd, bizTodayDate } from '../../core/biz-date';

export const EVENT_NAMES: Record<string, string> = {
  submitted: '提交', approved: '批复', rejected: '驳回', withdrawn: '撤回', completed: '完结', returned: '退回重办',
  signed: '签订', sealed: '用印', filed: '备案', paid: '付款 / 到账', confirmed: '签认', replied: '批复(行政/业主)', received: '签收',
  inspected: '质检', handled: '办理确认', issued: '发放', resumed: '销假', poa_issued: '出具委托书', trip_ready: '行前办理', trip_closed: '回国销差', bid_result: '开标结果',
};

export interface Range { from: Date; to: Date }
const day = (d: Date) => d.toISOString().slice(0, 10);
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));

@Injectable()
export class DataCenterService {
  constructor(private readonly prisma: PrismaService, private readonly registry: Registry, private readonly dataScope: DataScopeService) {}

  /**
   * 看数范围(部门 id 列表,null = 不限):看的人在「数据中心」上的数据范围 ∩ 公司。
   *   公司 = 指定公司(须是本人可进入的公司;管理员不限)或当前公司;
   *   数据范围取角色设置(资源 data_center,未单独设置时用角色默认范围):部门负责人 = 本部门及下级,公司领导 = 全公司
   */
  async viewerDepts(user: AuthUser, companyId?: string | null): Promise<string[] | null> {
    const isAdmin = user.permissions.includes('*');
    if (companyId && !isAdmin && !user.companyIds.includes(companyId)) throw new BizException('common.forbidden', 403);
    const company = companyId ?? currentCompanyId();
    const companyDepts = company ? await this.dataScope.descendants([company]) : null;
    const scope = await this.dataScope.resolve(user, 'data_center');
    if (scope.all) return companyDepts;
    return companyDepts ? scope.deptIds.filter((d) => companyDepts.includes(d)) : scope.deptIds;
  }

  /** 流程实例限定到看数范围:流程实例不带部门,按单据部门(里程碑上记的)过滤;depts 为 null 不过滤 */
  private async inScope<T extends { docType: string; docId: string }>(insts: T[], depts: string[] | null): Promise<T[]> {
    if (!depts || !insts.length) return depts ? [] : insts;
    const ev = await this.prisma.docEvent.findMany({ where: { docId: { in: insts.map((i) => i.docId) }, deptId: { in: depts } }, select: { docType: true, docId: true }, distinct: ['docType', 'docId'] });
    const ok = new Set(ev.map((e) => `${e.docType}|${e.docId}`));
    return insts.filter((i) => ok.has(`${i.docType}|${i.docId}`));
  }

  /** 范围内的人员 id(按主部门);null = 不限 */
  private async usersIn(depts: string[] | null): Promise<string[] | null> {
    if (!depts) return null;
    return (await this.prisma.user.findMany({ where: { deptId: { in: depts } }, select: { id: true } })).map((u) => u.id);
  }

  private docName(code: string) {
    const d = this.registry.docType(code);
    return { nameZh: d?.nameZh ?? code, nameEn: d?.nameEn ?? code };
  }

  // ---------------- 里程碑统计 ----------------

  async events(r: Range, opts: { events?: string[]; docTypes?: string[]; groupBy?: 'docType' | 'dept' | 'month' | 'user' | 'event'; depts: string[] | null }) {
    const depts = opts.depts;
    const where: Prisma.DocEventWhereInput = {
      at: { gte: r.from, lte: r.to },
      ...(opts.events?.length ? { event: { in: opts.events } } : {}),
      ...(opts.docTypes?.length ? { docType: { in: opts.docTypes } } : {}),
      ...(depts ? { deptId: { in: depts } } : {}),
    };
    const g = opts.groupBy ?? 'docType';
    const rows = await this.prisma.docEvent.findMany({ where, select: { docType: true, docId: true, event: true, at: true, baseAmount: true, amount: true, currency: true, deptId: true, userId: true }, take: 50_000 });
    // 同一单据同一事件在区间内多次(如退回重办后再次用印)只计最后一次
    const last = new Map<string, (typeof rows)[number]>();
    for (const e of rows) {
      const k = `${e.docType}|${e.docId}|${e.event}`;
      const prev = last.get(k);
      if (!prev || prev.at < e.at) last.set(k, e);
    }
    const keyOf = (e: (typeof rows)[number]) =>
      g === 'docType' ? e.docType : g === 'dept' ? e.deptId ?? '-' : g === 'user' ? e.userId ?? '-' : g === 'event' ? e.event : day(e.at).slice(0, 7);
    const groups = new Map<string, { count: number; baseAmount: Prisma.Decimal }>();
    for (const e of last.values()) {
      const k = keyOf(e);
      const cur = groups.get(k) ?? { count: 0, baseAmount: D(0) };
      cur.count++;
      // 经办里程碑记的是原币结果金额(如签认金额)时没有本位币,这里只汇总本位币
      cur.baseAmount = cur.baseAmount.add(e.baseAmount ?? 0);
      groups.set(k, cur);
    }
    const labels = await this.labels(g, [...groups.keys()]);
    return [...groups.entries()]
      .map(([key, v]) => ({ key, label: labels.get(key) ?? key, count: v.count, baseAmount: v.baseAmount.toFixed(2) }))
      .sort((a, b) => (g === 'month' ? a.key.localeCompare(b.key) : b.count - a.count));
  }

  private async labels(g: string, keys: string[]) {
    const m = new Map<string, string>();
    if (g === 'docType') keys.forEach((k) => m.set(k, this.docName(k).nameZh));
    if (g === 'event') keys.forEach((k) => m.set(k, EVENT_NAMES[k] ?? k));
    if (g === 'dept') (await this.prisma.org.findMany({ where: { id: { in: keys } }, select: { id: true, nameZh: true } })).forEach((o) => m.set(o.id, o.nameZh));
    if (g === 'user') (await this.prisma.user.findMany({ where: { id: { in: keys } }, select: { id: true, nameZh: true } })).forEach((u) => m.set(u.id, u.nameZh));
    return m;
  }

  /** 总览:各里程碑的数量与金额 + 待办积压 */
  async overview(r: Range, depts: string[] | null) {
    const byEvent = await this.events(r, { groupBy: 'event', depts, events: ['submitted', 'approved', 'rejected', 'signed', 'paid', 'confirmed', 'filed', 'completed'] });
    const topApproved = (await this.events(r, { groupBy: 'docType', depts, events: ['approved'] })).slice(0, 10);
    const now = new Date();
    // 积压:进行中的流程按单据部门限定到看数范围(流程实例不带部门,经里程碑上的部门过滤);暂存稿按制单人主部门
    const insts = await this.inScope(await this.prisma.wfInstance.findMany({ where: { status: 'running' }, select: { id: true, docType: true, docId: true, approvedAt: true } }), depts);
    const ids = insts.map((i) => i.id);
    const uids = await this.usersIn(depts);
    const [pendingTasks, overdueTasks, drafts] = await Promise.all([
      this.prisma.wfTask.count({ where: { status: 'pending', instanceId: { in: ids } } }),
      this.prisma.wfTask.count({ where: { status: 'pending', instanceId: { in: ids }, activatedAt: { lt: new Date(now.getTime() - 48 * 3600e3) } } }),
      this.prisma.docDraft.count(uids ? { where: { userId: { in: uids } } } : undefined),
    ]);
    const running = insts.filter((i) => !i.approvedAt).length;
    const handling = insts.length - running;
    return { range: { from: day(r.from), to: day(r.to) }, byEvent, topApproved, backlog: { approving: running, handling, pendingTasks, overdueTasks48h: overdueTasks, drafts } };
  }

  // ---------------- 截至某日 ----------------

  /**
   * 截至某日的状态快照:回放每张单据在该日之前的最后一个里程碑
   *   approving 已提交未批复;handling 已批复、流程未完结(还在经办 / 备案);
   *   unsigned / unpaid 已批复、流程含签订 / 付款节点但该日前未签订 / 未付款
   */
  async asOf(date: string, docTypes: string[] | undefined, depts: string[] | null) {
    // 截至业务日 date 当天结束(业务时区)
    const end = bizDayEnd(date);
    const events = await this.prisma.docEvent.findMany({
      where: { at: { lte: end }, ...(docTypes?.length ? { docType: { in: docTypes } } : {}), ...(depts ? { deptId: { in: depts } } : {}) },
      orderBy: { at: 'asc' }, select: { docType: true, docId: true, docNo: true, event: true, at: true, baseAmount: true }, take: 100_000,
    });
    type St = { docType: string; docId: string; docNo: string | null; baseAmount: string; submittedAt?: Date; approvedAt?: Date; events: Set<string>; closed: boolean };
    const docs = new Map<string, St>();
    for (const e of events) {
      const k = `${e.docType}|${e.docId}`;
      const s = docs.get(k) ?? { docType: e.docType, docId: e.docId, docNo: e.docNo, baseAmount: '0', events: new Set<string>(), closed: false };
      if (e.event === 'submitted') {
        // 重新提交:前一轮的批复 / 驳回不再算
        s.submittedAt = e.at;
        s.approvedAt = undefined;
        s.closed = false;
        s.events = new Set(['submitted']);
        if (e.baseAmount) s.baseAmount = e.baseAmount.toString();
      } else {
        s.events.add(e.event);
        if (e.event === 'approved') s.approvedAt = e.at;
        if (['rejected', 'withdrawn', 'completed', 'voided'].includes(e.event)) s.closed = true;
      }
      docs.set(k, s);
    }
    // 流程里是否配置了签订 / 付款节点(取各单据最近一次流程实例的节点)
    const ids = [...docs.values()].filter((s) => s.approvedAt && !s.closed).map((s) => s.docId);
    const insts = ids.length ? await this.prisma.wfInstance.findMany({ where: { docId: { in: ids } }, orderBy: { createdAt: 'desc' }, select: { docId: true, docType: true, steps: true } }) : [];
    const stagesOf = (docType: string, docId: string) => {
      const inst = insts.find((i) => i.docId === docId && i.docType === docType);
      return new Set(((inst?.steps as { list?: { stage?: string | null }[] } | undefined)?.list ?? []).map((x) => x.stage).filter(Boolean) as string[]);
    };
    const pick = (s: St) => ({ docType: s.docType, ...this.docName(s.docType), docId: s.docId, docNo: s.docNo, baseAmount: s.baseAmount, submittedAt: s.submittedAt ?? null, approvedAt: s.approvedAt ?? null });
    const approving: ReturnType<typeof pick>[] = [];
    const handling: ReturnType<typeof pick>[] = [];
    const unsigned: ReturnType<typeof pick>[] = [];
    const unpaid: ReturnType<typeof pick>[] = [];
    for (const s of docs.values()) {
      if (s.closed) continue;
      if (s.submittedAt && !s.approvedAt) approving.push(pick(s));
      else if (s.approvedAt) {
        handling.push(pick(s));
        const st = stagesOf(s.docType, s.docId);
        if (st.has('sign') && !s.events.has('signed')) unsigned.push(pick(s));
        if ((st.has('pay') || st.has('receive_fund')) && !s.events.has('paid')) unpaid.push(pick(s));
      }
    }
    const sum = (l: { baseAmount: string }[]) => l.reduce((a, x) => a.add(x.baseAmount), D(0)).toFixed(2);
    const cut = <T>(l: T[]) => l.slice(0, 300);
    return {
      date,
      approving: { count: approving.length, baseAmount: sum(approving), items: cut(approving) },
      handling: { count: handling.length, baseAmount: sum(handling), items: cut(handling) },
      unsigned: { count: unsigned.length, baseAmount: sum(unsigned), items: cut(unsigned) },
      unpaid: { count: unpaid.length, baseAmount: sum(unpaid), items: cut(unpaid) },
    };
  }

  // ---------------- 审批效率 ----------------

  async efficiency(r: Range, depts: string[] | null) {
    let insts = await this.prisma.wfInstance.findMany({
      where: { createdAt: { gte: r.from, lte: r.to } },
      select: { id: true, docType: true, docId: true, createdAt: true, approvedAt: true, status: true },
      take: 20_000,
    });
    insts = await this.inScope(insts, depts);
    const tasks = await this.prisma.wfTask.findMany({
      where: { instanceId: { in: insts.map((i) => i.id) } },
      select: { stepNameZh: true, assigneeId: true, status: true, createdAt: true, actedAt: true, remindCount: true, instanceId: true },
    });
    const hours = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3600e3;
    const avg = (l: number[]) => (l.length ? Math.round((l.reduce((s, x) => s + x, 0) / l.length) * 10) / 10 : null);
    const p90 = (l: number[]) => (l.length ? Math.round([...l].sort((a, b) => a - b)[Math.floor(l.length * 0.9)] * 10) / 10 : null);
    const byType = new Map<string, { submitted: number; approved: number; rejected: number; durations: number[] }>();
    for (const i of insts) {
      const s = byType.get(i.docType) ?? { submitted: 0, approved: 0, rejected: 0, durations: [] };
      s.submitted++;
      if (i.approvedAt) {
        s.approved++;
        s.durations.push(hours(i.createdAt, i.approvedAt));
      }
      if (i.status === 'rejected') s.rejected++;
      byType.set(i.docType, s);
    }
    const returned = new Set(tasks.filter((t) => t.status === 'returned').map((t) => t.instanceId));
    const docTypes = [...byType.entries()].map(([docType, s]) => ({
      docType, ...this.docName(docType), submitted: s.submitted, approved: s.approved, rejected: s.rejected,
      returned: insts.filter((i) => i.docType === docType && returned.has(i.id)).length,
      avgHours: avg(s.durations), p90Hours: p90(s.durations),
    })).sort((a, b) => b.submitted - a.submitted);
    const done = tasks.filter((t) => t.actedAt && ['approved', 'rejected', 'returned'].includes(t.status));
    const group = <K extends string>(key: (t: (typeof tasks)[number]) => K) => {
      const m = new Map<K, { n: number; durations: number[]; reminded: number; pending: number }>();
      for (const t of tasks) {
        const k = key(t);
        const s = m.get(k) ?? { n: 0, durations: [], reminded: 0, pending: 0 };
        if (t.actedAt && ['approved', 'rejected', 'returned'].includes(t.status)) {
          s.n++;
          s.durations.push(hours(t.createdAt, t.actedAt));
        }
        if (t.remindCount > 0) s.reminded++;
        if (t.status === 'pending') s.pending++;
        m.set(k, s);
      }
      return m;
    };
    const steps = [...group((t) => t.stepNameZh).entries()].map(([name, s]) => ({ name, handled: s.n, avgHours: avg(s.durations), p90Hours: p90(s.durations), reminded: s.reminded, pending: s.pending }))
      .sort((a, b) => (b.avgHours ?? 0) - (a.avgHours ?? 0));
    const byUser = group((t) => t.assigneeId);
    const users = await this.prisma.user.findMany({ where: { id: { in: [...byUser.keys()] } }, select: { id: true, nameZh: true } });
    const assignees = [...byUser.entries()].map(([id, s]) => ({ userId: id, name: users.find((u) => u.id === id)?.nameZh ?? id, handled: s.n, avgHours: avg(s.durations), reminded: s.reminded, pending: s.pending }))
      .sort((a, b) => (b.avgHours ?? 0) - (a.avgHours ?? 0));
    return { range: { from: day(r.from), to: day(r.to) }, docTypes, steps: steps.slice(0, 50), assignees: assignees.slice(0, 100) };
  }

  // ---------------- 人事 ----------------

  async hr(r: Range, depts: string[] | null) {
    // 在岗人数:在职、有任职岗位或工资档案的人员;只挂系统管理类角色的账号(超级管理员与三员)不算员工
    const SYSTEM_ROLES = ['super_admin', 'sysadmin', 'secadmin', 'auditor'];
    const users = (await this.prisma.user.findMany({
      where: { isActive: true, OR: [{ employeeProfile: { isNot: null } }, { positions: { some: {} } }], ...(depts ? { deptId: { in: depts } } : {}) },
      select: { id: true, deptId: true, positions: { where: { isPrimary: true }, select: { positionId: true } }, roles: { select: { role: { select: { code: true } } } } },
    })).filter((u) => !u.roles.length || u.roles.some((r) => !SYSTEM_ROLES.includes(r.role.code)));
    const onboards = await this.prisma.hrOnboard.findMany({ where: { createdUserId: { in: users.map((u) => u.id) } }, select: { createdUserId: true, nationality: true } });
    const nat = new Map(onboards.map((o) => [o.createdUserId!, o.nationality]));
    const [orgs, positions] = await Promise.all([
      this.prisma.org.findMany({ select: { id: true, nameZh: true } }),
      this.prisma.position.findMany({ where: { isActive: true, ...(depts ? { deptId: { in: depts } } : {}) }, select: { id: true, nameZh: true, deptId: true, headcount: true, holders: { where: { user: { isActive: true } }, select: { userId: true } } } }),
    ]);
    const count = (key: (u: (typeof users)[number]) => string) => {
      const m = new Map<string, number>();
      for (const u of users) m.set(key(u), (m.get(key(u)) ?? 0) + 1);
      return [...m.entries()].map(([k, n]) => ({ key: k, count: n }));
    };
    const byDept = count((u) => u.deptId ?? '-').map((x) => ({ ...x, label: orgs.find((o) => o.id === x.key)?.nameZh ?? '-' })).sort((a, b) => b.count - a.count);
    const byNationality = count((u) => nat.get(u.id) ?? 'unknown').map((x) => ({ ...x, label: { cn: '中方', expat: '外籍', local: '当地', unknown: '未登记' }[x.key] ?? x.key }));
    const vacancies = positions.filter((p) => p.headcount !== null && p.holders.length < p.headcount!)
      .map((p) => ({ positionId: p.id, name: p.nameZh, dept: orgs.find((o) => o.id === p.deptId)?.nameZh ?? '', headcount: p.headcount, occupied: p.holders.length }));
    const flow = await this.events(r, { docTypes: ['hr_onboard', 'hr_transfer', 'hr_resign'], events: ['completed'], groupBy: 'docType', depts });
    const docUser = { isActive: true, ...(depts ? { deptId: { in: depts } } : {}) };
    const today = bizTodayDate();
    const expiring = await Promise.all([30, 60, 90].map(async (n) => ({
      days: n, count: await this.prisma.employeeDocument.count({ where: { expiresAt: { gte: today, lte: new Date(today.getTime() + n * 864e5) }, user: docUser } }),
    })));
    const expired = await this.prisma.employeeDocument.count({ where: { expiresAt: { lt: today }, user: docUser } });
    return { headcount: users.length, byDept, byNationality, vacancies, flow, documents: { expiring, expired } };
  }

  // ---------------- AI 使用 ----------------

  async ai(r: Range, depts: string[] | null) {
    // 按操作人主部门限定到看数范围
    const uids = await this.usersIn(depts);
    const who = uids ? { userId: { in: uids } } : {};
    const logs = await this.prisma.auditLog.findMany({ where: { createdAt: { gte: r.from, lte: r.to }, action: { in: ['ai.fill', 'ai.voucher_draft'] }, ...who }, select: { action: true, target: true, detail: true } });
    const fills = logs.filter((l) => l.action === 'ai.fill');
    const ms = fills.map((l) => Number((l.detail as { ms?: number } | null)?.ms ?? 0)).filter((x) => x > 0);
    const saved = await this.prisma.auditLog.count({ where: { createdAt: { gte: r.from, lte: r.to }, action: { endsWith: '.create' }, ...who, detail: { path: ['aiFilled'], not: Prisma.AnyNull } } });
    const byType = new Map<string, number>();
    for (const l of fills) {
      const t = String(l.target ?? '').split(':')[0];
      byType.set(t, (byType.get(t) ?? 0) + 1);
    }
    return {
      fills: fills.length, voucherDrafts: logs.length - fills.length, savedWithAi: saved,
      avgSeconds: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length / 100) / 10 : null,
      byDocType: [...byType.entries()].map(([docType, n]) => ({ docType, ...this.docName(docType), count: n })).sort((a, b) => b.count - a.count),
    };
  }
}
