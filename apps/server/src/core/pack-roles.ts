// 行业包内置角色的启动同步(设计决策 D):取代「每加一个行业角色写一条迁移」。
//   - 行业包声明的角色:库里没有就建(isSystem);已有只补缺的权限点,不删、不改名称 / 范围(尊重管理员的调整)
//   - 行业包给核心角色追加的权限(grants)、数据范围(grantScopes)、字段权限(grantFieldPerms):同样只补不删 / 不覆盖;核心角色不存在(如未 seed 的空库)就跳过
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../common/prisma';
import { packGrantFieldPerms, packGrants, packGrantScopes, packRoles } from './packs';

@Injectable()
export class PackRoleSync implements OnModuleInit {
  private readonly logger = new Logger('PackRoles');

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    let created = 0;
    let patched = 0;
    const addPerms = async (code: string, perms: string[]) => {
      const role = await this.prisma.role.findUnique({ where: { code }, select: { permissions: true } });
      if (!role) return false;
      const missing = perms.filter((p) => !role.permissions.includes(p));
      if (missing.length) {
        await this.prisma.role.update({ where: { code }, data: { permissions: [...role.permissions, ...missing] } });
        patched++;
      }
      return true;
    };
    // 数据范围 / 字段权限:只补缺的键,不覆盖管理员已有的设置
    const addJson = async (field: 'dataScopes' | 'fieldPerms', code: string, add: Record<string, string>) => {
      const role = await this.prisma.role.findUnique({ where: { code }, select: { dataScopes: true, fieldPerms: true } });
      if (!role) return;
      const cur = (role[field] ?? {}) as Record<string, string>;
      const missing = Object.entries(add).filter(([k]) => !(k in cur));
      if (missing.length) {
        await this.prisma.role.update({ where: { code }, data: { [field]: { ...cur, ...Object.fromEntries(missing) } } });
        patched++;
      }
    };
    for (const { module: _m, functions: _f, ...r } of packRoles()) {
      if (await addPerms(r.code, r.permissions)) continue;
      await this.prisma.role.create({ data: { dataScopes: {}, fieldPerms: {}, ...r, isSystem: true } });
      created++;
    }
    for (const [code, perms] of Object.entries(packGrants())) await addPerms(code, perms);
    for (const [code, m] of Object.entries(packGrantScopes())) await addJson('dataScopes', code, m);
    for (const [code, m] of Object.entries(packGrantFieldPerms())) await addJson('fieldPerms', code, m);
    if (created || patched) this.logger.log(`行业包角色同步:新建 ${created} 个,补权限 ${patched} 个`);
  }
}
