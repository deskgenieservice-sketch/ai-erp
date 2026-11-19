// 单据访问判断(所有单据共用)
// 可见 = 数据权限(本人/数据范围) ∪ 审批流参与人 ∪ 被抄送/被 @ 授权
import { Injectable } from '@nestjs/common';
import { AuthUser } from '../common/auth';
import { BizException } from '../common/http';
import { PrismaService } from '../common/prisma';
import { Registry } from './registry';

@Injectable()
export class DocAccessService {
  constructor(private readonly prisma: PrismaService, private readonly registry: Registry) {}

  async canView(user: AuthUser, docType: string, docId: string): Promise<boolean> {
    const def = this.registry.docType(docType);
    if (!def) return false;
    if (await def.canViewByScope(user, docId)) return true;
    const [tasks, grants] = await Promise.all([
      this.prisma.wfTask.count({ where: { assigneeId: user.id, instance: { docType, docId } } }),
      this.prisma.docAccess.count({ where: { docType, docId, userId: user.id } }),
    ]);
    return tasks > 0 || grants > 0;
  }

  async assertCanView(user: AuthUser, docType: string, docId: string) {
    if (!(await this.canView(user, docType, docId))) throw new BizException('common.forbidden', 403);
  }

  /** 授予查看权(抄送、@提及) */
  async grant(docType: string, docId: string, userIds: string[], reason: 'cc' | 'mention') {
    if (!userIds.length) return;
    await this.prisma.docAccess.createMany({
      data: userIds.map((userId) => ({ docType, docId, userId, reason })),
      skipDuplicates: true,
    });
  }
}
