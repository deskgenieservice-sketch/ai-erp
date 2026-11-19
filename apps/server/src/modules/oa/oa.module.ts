// 行政 / 人事 / 法务申请模块:注册单据定义、权限点与工作台应用
import { Module, OnModuleInit } from '@nestjs/common';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { OA_DEFS } from './oa.defs';

@Module({})
export class OaModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    OA_DEFS.forEach((d) => this.engine.register(d));
    this.registry.registerModule({
      code: 'oa',
      nameZh: '行政人事',
      nameEn: 'Office & HR',
      categories: [{ code: 'office', nameZh: '行政人事', nameEn: 'Office, HR & Legal', sort: 25 }],
      permissions: OA_DEFS.flatMap((d) => [
        { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
        { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
      ]),
      apps: OA_DEFS.map((d) => ({
        code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
        route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
      })),
    });
  }
}
