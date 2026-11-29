import { Global, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { docRule, generateCode } from './code-rules';
import type { Db } from '../common/prisma';
import { PrismaService } from '../common/prisma';
import { DataScopeService } from './datascope';
import { DocAccessService } from './doc-access';
import { DomainEvents, WebhookOutbox } from './events';
import { FieldPermsService } from './field-perms';
import { OrgService } from './org';
import { DocEventService } from './doc-events';
import { Registry } from './registry';
import { CustomFieldService } from './custom-fields';
import { PackRoleSync } from './pack-roles';

/** 单据编号:默认 前缀 + yyyyMMdd + 4 位流水(如 BX202611190001),规则可在「编码规则」里调整 */
@Injectable()
export class NumberingService {
  next(db: Db, prefix: string, date = new Date()): Promise<string> {
    return generateCode(db, `doc:${prefix}`, date, docRule(prefix));
  }
}

/** 审计日志:关键动作留痕 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}
  async log(userId: string | null, action: string, target?: string, detail?: Record<string, unknown>, db?: Db) {
    await (db ?? this.prisma).auditLog.create({
      data: { userId, action, target, detail: (detail ?? undefined) as Prisma.InputJsonValue | undefined },
    });
  }
}

@Global()
@Module({
  providers: [Registry, WebhookOutbox, DomainEvents, NumberingService, AuditService, DataScopeService, DocAccessService, FieldPermsService, OrgService, DocEventService, CustomFieldService, PackRoleSync],
  exports: [Registry, WebhookOutbox, DomainEvents, NumberingService, AuditService, DataScopeService, DocAccessService, FieldPermsService, OrgService, DocEventService, CustomFieldService, PackRoleSync],
})
export class CoreModule {}
