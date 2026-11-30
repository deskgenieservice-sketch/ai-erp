// 物料清单模块(核心):注册 BOM 单据、权限点(mfg:bom:*)、工作台应用;制造、餐饮、门店日结共用
import { Module, OnModuleInit } from '@nestjs/common';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { BOM_DEFS } from './bom.defs';

@Module({})
export class BomModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    BOM_DEFS.forEach((d) => this.engine.register(d));
    this.registry.registerModule({
      code: 'bom',
      nameZh: '物料清单',
      nameEn: 'Bill of Materials',
      permissions: BOM_DEFS.flatMap((d) => [
        { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
        { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
      ]),
      apps: BOM_DEFS.map((d) => ({
        code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
        route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
      })),
    });
  }
}
