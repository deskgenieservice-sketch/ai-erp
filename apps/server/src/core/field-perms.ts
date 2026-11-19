// ============================================================
// 字段权限
// 角色上配置 { "purchase_order.price": "hidden", "partner.bankAccount": "readonly" }
// 合并规则:只看「配置了该字段」的角色,取最宽松的(visible > readonly > hidden);
//           没有任何角色配置的字段默认可见。超级管理员(*)不受限制。
// 用法:const fp = await fieldPerms.forUser(user); fp.isHidden('purchase_order', 'price')
// ============================================================
import { Injectable } from '@nestjs/common';
import { AuthUser } from '../common/auth';
import { PrismaService } from '../common/prisma';

export type FieldAccess = 'visible' | 'readonly' | 'hidden';
const RANK: Record<FieldAccess, number> = { hidden: 0, readonly: 1, visible: 2 };

export class UserFieldPerms {
  constructor(private readonly map: Record<string, FieldAccess>) {}

  access(resource: string, field: string): FieldAccess {
    return this.map[`${resource}.${field}`] ?? 'visible';
  }
  isHidden(resource: string, field: string) {
    return this.access(resource, field) === 'hidden';
  }
  isReadonly(resource: string, field: string) {
    return this.access(resource, field) !== 'visible';
  }
  /** 某资源下受限的字段 { field: access } */
  forResource(resource: string): Record<string, FieldAccess> {
    const prefix = `${resource}.`;
    return Object.fromEntries(Object.entries(this.map).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v]));
  }
  /** 把隐藏字段置空(读接口用) */
  mask<T extends Record<string, unknown>>(resource: string, row: T): T {
    const out: Record<string, unknown> = { ...row };
    for (const [f, a] of Object.entries(this.forResource(resource))) if (a === 'hidden' && f in out) out[f] = null;
    return out as T;
  }
}

@Injectable()
export class FieldPermsService {
  constructor(private readonly prisma: PrismaService) {}

  async forUser(user: AuthUser): Promise<UserFieldPerms> {
    if (user.permissions.includes('*')) return new UserFieldPerms({});
    const roles = await this.prisma.role.findMany({ where: { code: { in: user.roles } }, select: { fieldPerms: true } });
    const merged: Record<string, FieldAccess> = {};
    for (const r of roles) {
      for (const [key, access] of Object.entries((r.fieldPerms ?? {}) as Record<string, FieldAccess>)) {
        if (!(access in RANK)) continue;
        merged[key] = merged[key] === undefined || RANK[access] > RANK[merged[key]] ? access : merged[key];
      }
    }
    return new UserFieldPerms(merged);
  }
}
