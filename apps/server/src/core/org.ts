// ============================================================
// 组织底座服务:岗位任职、岗位角色同步、直属上级、审批代理
// 被 IAM(岗位维护)、审批流(处理人解析)、人事单据(入职/调岗/离职)共用
// ============================================================
import { Injectable } from '@nestjs/common';
import type { Db } from '../common/prisma';
import { bizTodayDate } from './biz-date';

/** 在任条件:已开始、未到截止日(截止日当天仍在任) */
export function activeHoldWhere(today = bizTodayDate()) {
  return { startDate: { lte: today }, OR: [{ endDate: null }, { endDate: { gte: today } }] };
}

@Injectable()
export class OrgService {
  /**
   * 按任职岗位同步「岗位带出」的角色(UserRole.source = 'position'):
   * 增加岗位要求但尚未拥有的角色、删除不再需要的岗位角色;手工分配的角色不动(手工优先)。
   * 只算在任的岗位(兼岗 / 临时授权未开始或已过截止日的不带出角色)。
   */
  async syncPositionRoles(db: Db, userId: string) {
    const holds = await db.userPosition.findMany({ where: { userId, position: { isActive: true }, ...activeHoldWhere() }, include: { position: { select: { roleCodes: true } } } });
    const codes = [...new Set(holds.flatMap((h) => h.position.roleCodes))];
    const wanted = codes.length ? await db.role.findMany({ where: { code: { in: codes } }, select: { id: true } }) : [];
    const wantedIds = new Set(wanted.map((r) => r.id));
    const current = await db.userRole.findMany({ where: { userId } });
    const stale = current.filter((r) => r.source === 'position' && !wantedIds.has(r.roleId)).map((r) => r.roleId);
    if (stale.length) await db.userRole.deleteMany({ where: { userId, roleId: { in: stale }, source: 'position' } });
    const have = new Set(current.map((r) => r.roleId));
    const add = [...wantedIds].filter((id) => !have.has(id));
    if (add.length) await db.userRole.createMany({ data: add.map((roleId) => ({ userId, roleId, source: 'position' })), skipDuplicates: true });
    return { added: add.length, removed: stale.length };
  }

  /** 岗位角色配置变化后,同步该岗位全部任职人 */
  async syncPositionHolders(db: Db, positionId: string) {
    const holders = await db.userPosition.findMany({ where: { positionId }, select: { userId: true } });
    for (const h of holders) await this.syncPositionRoles(db, h.userId);
    return holders.length;
  }

  /**
   * 设为主岗:原主岗降为兼岗(replace = true 时直接解除原主岗),回写 User.position 文本,同步角色。
   * 调岗用 replace,入职 / 增加兼岗不用。
   */
  async setPrimaryPosition(db: Db, userId: string, positionId: string, opts: { replace?: boolean; startDate?: Date } = {}) {
    const pos = await db.position.findUniqueOrThrow({ where: { id: positionId } });
    const oldPrimary = await db.userPosition.findFirst({ where: { userId, isPrimary: true } });
    if (oldPrimary && oldPrimary.positionId !== positionId) {
      if (opts.replace) await db.userPosition.delete({ where: { userId_positionId: { userId, positionId: oldPrimary.positionId } } });
      else await db.userPosition.update({ where: { userId_positionId: { userId, positionId: oldPrimary.positionId } }, data: { isPrimary: false } });
    }
    await db.userPosition.upsert({
      where: { userId_positionId: { userId, positionId } },
      create: { userId, positionId, isPrimary: true, ...(opts.startDate ? { startDate: opts.startDate } : {}) },
      update: { isPrimary: true },
    });
    await db.user.update({ where: { id: userId }, data: { position: pos.nameZh } });
    await this.syncPositionRoles(db, userId);
  }

  /**
   * 兼岗 / 临时授权按日期生效与到期(定时任务每小时调用):
   * 截止日已过的任职解除(主岗不受影响,主岗变动走人事单据);今天开始的任职带出角色。
   */
  async applyHoldDates(db: Db) {
    const today = bizTodayDate();
    const expired = await db.userPosition.findMany({ where: { isPrimary: false, endDate: { lt: today } }, select: { userId: true, positionId: true } });
    if (expired.length) await db.userPosition.deleteMany({ where: { isPrimary: false, endDate: { lt: today } } });
    // 近 2 天开始的任职也补一次同步(防止某次定时任务没跑到)
    const started = await db.userPosition.findMany({ where: { startDate: { gte: new Date(today.getTime() - 2 * 864e5), lte: today } }, select: { userId: true } });
    const users = [...new Set([...expired.map((e) => e.userId), ...started.map((s) => s.userId)])];
    for (const u of users) await this.syncPositionRoles(db, u);
    return { expired, synced: users.length };
  }

  /** 解除全部任职(离职) */
  async clearPositions(db: Db, userId: string) {
    await db.userPosition.deleteMany({ where: { userId } });
    await this.syncPositionRoles(db, userId);
  }

  /** 岗位在编人数(在职任职人) */
  occupied(db: Db, positionId: string) {
    return db.userPosition.count({ where: { positionId, user: { isActive: true } } });
  }

  /** 岗位(按编码)的在职任职人 */
  async holdersByCode(db: Db, code: string) {
    const rows = await db.userPosition.findMany({ where: { position: { code, isActive: true }, user: { isActive: true } }, select: { userId: true }, orderBy: { userId: 'asc' } });
    return rows.map((r) => r.userId);
  }

  /** 直属上级:主岗(没有主岗取任一岗)的汇报岗位在职任职人;汇报岗位空缺则继续向上找 */
  async superiorsOf(db: Db, userId: string) {
    const hold = (await db.userPosition.findFirst({ where: { userId, isPrimary: true }, include: { position: true } }))
      ?? (await db.userPosition.findFirst({ where: { userId }, include: { position: true } }));
    let posId = hold?.position.reportsToId ?? null;
    for (let depth = 0; posId && depth < 10; depth++) {
      const holders = await db.userPosition.findMany({ where: { positionId: posId, user: { isActive: true } }, select: { userId: true } });
      const ids = holders.map((h) => h.userId).filter((id) => id !== userId);
      if (ids.length) return ids;
      posId = (await db.position.findUnique({ where: { id: posId }, select: { reportsToId: true } }))?.reportsToId ?? null;
    }
    return [];
  }

  /**
   * 代理人:fromUser 在 now 时刻对该单据类型有生效的代理,返回代理人(只代理一层,不连环转);
   * 代理人已停用或代理给了发起人本人(会变成自己审自己)时不代理。
   */
  async delegateOf(db: Db, fromUserId: string, docType: string, initiatorId: string, now = new Date()) {
    const rows = await db.delegation.findMany({
      where: { fromUserId, isActive: true, startAt: { lte: now }, endAt: { gte: now } },
      orderBy: { createdAt: 'desc' },
    });
    for (const d of rows) {
      if (d.docTypes.length && !d.docTypes.includes(docType)) continue;
      if (d.toUserId === initiatorId) continue;
      const ok = await db.user.findFirst({ where: { id: d.toUserId, isActive: true }, select: { id: true } });
      if (ok) return d.toUserId;
    }
    return null;
  }
}

/** 部门所属公司(沿上级找第一个 type=company 的组织);在事务内也可用 */
export async function companyOfDept(db: Db, deptId: string | null): Promise<string | null> {
  let id = deptId;
  for (let i = 0; id && i < 20; i++) {
    const o = await db.org.findUnique({ where: { id }, select: { id: true, type: true, parentId: true } });
    if (!o) return null;
    if (o.type === 'company') return o.id;
    id = o.parentId;
  }
  return null;
}

/** 部门所在公司及其各级上级公司(由近到远);用于审批人只在本公司或上级集团里找 */
export async function companyChainOf(db: Db, deptId: string | null): Promise<string[]> {
  const out: string[] = [];
  let id = deptId;
  for (let i = 0; id && i < 30; i++) {
    const o = await db.org.findUnique({ where: { id }, select: { id: true, type: true, parentId: true } });
    if (!o) break;
    if (o.type === 'company') out.push(o.id);
    id = o.parentId;
  }
  return out;
}
