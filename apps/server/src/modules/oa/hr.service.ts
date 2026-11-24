// ============================================================
// 人事单据的业务动作:入职开户、调岗、离职(含到期生效的定时执行)
// ============================================================
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { BizException } from '../../common/http';
import { allocateUsername, isVipCode, VIP_MAX, VIP_MIN } from '../iam/username';
import { PrismaService } from '../../common/prisma';
import { AuditService, NumberingService } from '../../core/core.module';
import { DataScopeService } from '../../core/datascope';
import { OrgService } from '../../core/org';
import { NotifyService } from '../collab/collab.module';
import type { DocRecord } from '../docengine/doc-def';
import { bizTodayDate } from '../../core/biz-date';

type Tx = Prisma.TransactionClient;
const ACTIVE_TASK = ['pending', 'waiting'];
const today = () => bizTodayDate();

@Injectable()
export class HrService {
  private readonly logger = new Logger('HR');
  /** 人员姓名缓存(单据标题是同步函数;提交前的校验会刷新涉及的人员) */
  private readonly names = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly org: OrgService,
    private readonly numbering: NumberingService,
    private readonly notify: NotifyService,
    private readonly audit: AuditService,
    private readonly dataScope: DataScopeService,
  ) {}

  userName(id: unknown) {
    return this.names.get(String(id)) ?? '';
  }

  async assertActiveUser(db: Tx, userId: string) {
    const u = await db.user.findUnique({ where: { id: userId }, select: { nameZh: true, isActive: true } });
    if (!u) throw new BizException('validation.failed', 400, undefined, [{ path: 'employeeId', message: 'not found' }]);
    this.names.set(userId, u.nameZh);
    if (!u.isActive) throw new BizException('hr.notEmployee');
    return u;
  }

  /** 岗位须属于所选部门、启用,且编制未满(excludeUserId:调岗时本人已在该岗不重复占编) */
  private async assertPosition(db: Tx, positionId: string, deptId: string, excludeUserId?: string) {
    const pos = await db.position.findUnique({ where: { id: positionId } });
    if (!pos || !pos.isActive) throw new BizException('validation.failed', 400, undefined, [{ path: 'positionId', message: 'position not found' }]);
    if (pos.deptId !== deptId) throw new BizException('hr.positionDept');
    if (pos.headcount !== null) {
      const used = await db.userPosition.count({ where: { positionId, user: { isActive: true }, ...(excludeUserId ? { userId: { not: excludeUserId } } : {}) } });
      if (used >= pos.headcount) throw new BizException('hr.headcountFull', 400, { name: pos.nameZh, headcount: pos.headcount });
    }
    return pos;
  }

  // ---------------- 入职 ----------------

  async validateOnboard(db: Tx, d: DocRecord) {
    // 已开通账号的单据(审批通过后重复回调)不再校验账号占用
    if (d.createdUserId) return;
    // 填了账号:只能是 VIP 号段内且未占用;留空到开通时再生成
    if (d.username) {
      if (!isVipCode(String(d.username))) throw new BizException('iam.usernameNotVip', 400, { min: String(VIP_MIN), max: String(VIP_MAX) });
      const taken = await db.user.findUnique({ where: { username: String(d.username) }, select: { id: true } });
      if (taken) throw new BizException('hr.usernameTaken', 400, { username: d.username });
    }
    await this.assertPosition(db, String(d.positionId), String(d.targetDeptId));
  }

  /** 开通账号(随机密码 + 首次登录强制改密,由人事在用户管理里重置得到临时密码)、建员工档案、任职 */
  async applyOnboard(db: Tx, d: DocRecord) {
    if (d.createdUserId) return;
    const hireDate = d.hireDate as Date;
    const username = await allocateUsername(db, d.username ? String(d.username) : null);
    const user = await db.user.create({
      data: {
        username, nameZh: String(d.nameZh), nameEn: String(d.nameEn),
        phone: (d.phone as string) ?? null, email: (d.email as string) ?? null, deptId: String(d.targetDeptId),
        passwordHash: await bcrypt.hash(randomBytes(24).toString('base64url'), 10), mustChangePwd: true,
      },
    });
    await this.org.setPrimaryPosition(db, user.id, String(d.positionId), { startDate: hireDate });
    const empNo = await this.numbering.next(db, 'EMP', hireDate);
    await db.employeeProfile.create({
      data: {
        userId: user.id, empNo, joinDate: hireDate,
        // 中方员工默认按中国个税,其余按尼日利亚 PAYE;工资档案里可再调整
        taxScheme: d.nationality === 'cn' ? 'CN_IIT' : 'NG_PAYE', payCurrency: d.nationality === 'cn' ? 'CNY' : 'NGN',
      },
    });
    // 生成的账号回写到入职单上,人事在单据里就能看到发给员工的账号
    await db.hrOnboard.update({ where: { id: d.id }, data: { createdUserId: user.id, username } });
    await this.audit.log(null, 'hr.onboard.apply', `user:${user.id}`, { docNo: d.docNo, username: user.username }, db);
    this.dataScope.invalidateOrgs();
    await this.notify.send({
      userIds: [String(d.createdById)], kind: 'system', docType: 'hr_onboard', docId: d.id,
      title: `【入职】${user.nameZh} 的账号 ${user.username} 已开通`, content: '请在「用户管理」中重置密码,把临时密码告知本人;首次登录须修改密码。',
    });
  }

  // ---------------- 调岗 ----------------

  /** 调岗单表头:原部门、原主岗(保存时按人员当前任职带出) */
  async transferFrom(db: Tx, employeeId: string) {
    const u = await db.user.findUnique({ where: { id: employeeId }, select: { deptId: true, nameZh: true } });
    if (u) this.names.set(employeeId, u.nameZh);
    const p = await db.userPosition.findFirst({ where: { userId: employeeId, isPrimary: true }, select: { positionId: true } });
    return { fromDeptId: u?.deptId ?? null, fromPositionId: p?.positionId ?? null };
  }

  async validateTransfer(db: Tx, d: DocRecord) {
    await this.assertActiveUser(db, String(d.employeeId));
    if (d.appliedAt) return;
    await this.assertPosition(db, String(d.toPositionId), String(d.toDeptId), String(d.employeeId));
    if (d.handoverId && d.handoverId === d.employeeId) throw new BizException('validation.failed', 400, undefined, [{ path: 'handoverId', message: 'cannot hand over to self' }]);
  }

  async applyTransferIfDue(db: Tx, d: DocRecord) {
    if (!d.appliedAt && (d.effectiveDate as Date) <= today()) await this.applyTransfer(db, d);
  }

  private async applyTransfer(db: Tx, d: DocRecord) {
    const userId = String(d.employeeId);
    await db.user.update({ where: { id: userId }, data: { deptId: String(d.toDeptId) } });
    await db.userPartTimeDept.deleteMany({ where: { userId, deptId: String(d.toDeptId) } });
    await this.org.setPrimaryPosition(db, userId, String(d.toPositionId), { replace: true, startDate: d.effectiveDate as Date });
    const moved = d.handoverId ? await this.handOverTasks(db, userId, String(d.handoverId)) : 0;
    await db.hrTransfer.update({ where: { id: d.id }, data: { appliedAt: new Date() } });
    await this.audit.log(null, 'hr.transfer.apply', `user:${userId}`, { docNo: d.docNo, toPositionId: d.toPositionId, movedTasks: moved }, db);
    this.dataScope.invalidateOrgs();
  }

  // ---------------- 离职 ----------------

  /** 未清借款(本位币):已审批借款 - 已核销 */
  async outstandingLoan(db: Tx, employeeId: string) {
    const loans = await db.loanBill.findMany({ where: { ownerId: employeeId, status: 'approved' }, select: { totalAmount: true, offsetAmount: true, rate: true } });
    return loans.reduce((s, l) => s.add(l.totalAmount.sub(l.offsetAmount).mul(l.rate)), new Prisma.Decimal(0)).toDecimalPlaces(2);
  }

  async applyResignIfDue(db: Tx, d: DocRecord) {
    if (!d.appliedAt && (d.lastDay as Date) < today()) await this.applyResign(db, d);
  }

  /** 最后工作日之后执行:待办移交、解除任职与代理、停用账号(令牌立即失效)、员工档案标记离职 */
  private async applyResign(db: Tx, d: DocRecord) {
    const userId = String(d.employeeId);
    const moved = await this.handOverTasks(db, userId, String(d.handoverId));
    await this.org.clearPositions(db, userId);
    await db.delegation.updateMany({ where: { OR: [{ fromUserId: userId }, { toUserId: userId }], isActive: true }, data: { isActive: false } });
    await db.user.update({ where: { id: userId }, data: { isActive: false, tokenVersion: { increment: 1 } } });
    await db.employeeProfile.updateMany({ where: { userId }, data: { leaveDate: d.lastDay as Date, isActive: false } });
    await db.hrResign.update({ where: { id: d.id }, data: { appliedAt: new Date() } });
    await this.audit.log(null, 'hr.resign.apply', `user:${userId}`, { docNo: d.docNo, movedTasks: moved }, db);
    const leaderOf = await db.org.findMany({ where: { leaderId: userId }, select: { nameZh: true } });
    if (leaderOf.length) {
      await this.notify.send({
        userIds: [String(d.createdById)], kind: 'system', docType: 'hr_resign', docId: d.id,
        title: `【离职】${this.userName(userId)} 是 ${leaderOf.map((o) => o.nameZh).join('、')} 的负责人,请尽快指定新负责人`,
        content: '在此之前,该部门的审批会自动上溯到上级部门负责人。',
      });
    }
  }

  /** 把某人的在途待办原地移交给交接人(保留加签关系),返回移交条数 */
  private async handOverTasks(db: Tx, fromUserId: string, toUserId: string) {
    const tasks = await db.wfTask.findMany({ where: { assigneeId: fromUserId, status: { in: ACTIVE_TASK }, instance: { status: 'running' } }, select: { id: true } });
    if (!tasks.length) return 0;
    await db.wfTask.updateMany({ where: { id: { in: tasks.map((t) => t.id) } }, data: { assigneeId: toUserId, activatedAt: new Date(), remindedAt: null, remindCount: 0 } });
    await this.notify.send({ userIds: [toUserId], kind: 'todo', title: `【交接】${this.userName(fromUserId)} 的 ${tasks.length} 条待办已移交给您` });
    return tasks.length;
  }

  // ---------------- 到期生效 ----------------

  /** 定时执行:已审批、未执行、生效日已到的调岗与离职(多实例用 advisory lock 保证只跑一份) */
  async applyDue() {
    // 外层事务只持有 advisory lock(多实例只跑一份);每张单据各自一个事务,一张出错(如目标岗位已被删)只记日志跳过,不拖累其他单
    return this.prisma.$transaction(async (lockTx) => {
      const [{ locked }] = await lockTx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('hr-apply-due')) AS locked`;
      if (!locked) return { transfers: 0, resigns: 0, failed: 0, expiredHolds: 0 };
      const now = today();
      let transfers = 0;
      let resigns = 0;
      let failed = 0;
      for (const t of await this.prisma.hrTransfer.findMany({ where: { status: 'approved', appliedAt: null, effectiveDate: { lte: now } } })) {
        try {
          await this.prisma.$transaction((tx) => this.applyTransfer(tx, t as unknown as DocRecord));
          transfers++;
        } catch (e) {
          failed++;
          this.logger.warn(`transfer ${t.docNo} not applied: ${e instanceof Error ? e.message.split('\n').pop() : e}`);
        }
      }
      for (const r of await this.prisma.hrResign.findMany({ where: { status: 'approved', appliedAt: null, lastDay: { lt: now } } })) {
        try {
          this.names.set(r.employeeId, (await this.prisma.user.findUnique({ where: { id: r.employeeId }, select: { nameZh: true } }))?.nameZh ?? '');
          await this.prisma.$transaction((tx) => this.applyResign(tx, r as unknown as DocRecord));
          resigns++;
        } catch (e) {
          failed++;
          this.logger.warn(`resignation ${r.docNo} not applied: ${e instanceof Error ? e.message.split('\n').pop() : e}`);
        }
      }
      // 兼岗 / 临时授权:到期卸任、到开始日带出角色
      let expiredHolds = 0;
      try {
        const r = await this.prisma.$transaction((tx) => this.org.applyHoldDates(tx));
        expiredHolds = r.expired.length;
        for (const e of r.expired) await this.audit.log(null, 'iam.position.expire', `user:${e.userId}`, { positionId: e.positionId });
      } catch (e) {
        failed++;
        this.logger.warn(`position hold dates not applied: ${e instanceof Error ? e.message.split('\n').pop() : e}`);
      }
      if (transfers || resigns || failed || expiredHolds) this.logger.log(`applied ${transfers} transfers, ${resigns} resignations, ${expiredHolds} expired holds, ${failed} failed`);
      return { transfers, resigns, failed, expiredHolds };
    }, { timeout: 120_000 });
  }
}
