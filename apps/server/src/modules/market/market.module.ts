// 市场运营模块:注册商机、市场活动、客服工单的单据定义、权限点与工作台应用
import { Module, OnModuleInit } from '@nestjs/common';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { MARKET_DEFS } from './market.defs';

@Module({})
export class MarketModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    MARKET_DEFS.forEach((d) => this.engine.register({ ...d, module: 'market' }));
    this.registry.registerModule({
      code: 'market',
      nameZh: '市场运营',
      nameEn: 'Marketing & Sales',
      categories: [{ code: 'market', nameZh: '市场运营', nameEn: 'Marketing & Sales', sort: 15 }],
      permissions: MARKET_DEFS.flatMap((d) => [
        { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
        { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
      ]),
      apps: MARKET_DEFS.map((d) => ({
        code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
        route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
      })),
    });
  }
}
