// 行政 / 人事 / 法务申请模块:注册单据定义、权限点与工作台应用;人事单据到期生效的定时任务
import { Controller, Logger, Module, OnModuleDestroy, OnModuleInit, Post } from '@nestjs/common';
import { RequirePerm } from '../../common/auth';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { withExtras } from '../trade/trade-hooks';
import { buildHrDefs } from './hr.defs';
import { HrService } from './hr.service';
import { OA_DEFS } from './oa.defs';

/** 人事:立即执行已到生效日的调岗 / 离职(平时由每小时的定时任务执行) */
@Controller('hr')
class HrController {
  constructor(private readonly hr: HrService) {}

  @Post('apply-due')
  @RequirePerm('hr:employee:manage')
  applyDue() {
    return this.hr.applyDue();
  }
}

@Module({ controllers: [HrController], providers: [HrService], exports: [HrService] })
export class OaModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('OA');
  private timer?: NodeJS.Timeout;

  constructor(private readonly engine: DocEngineService, private readonly registry: Registry, private readonly hr: HrService) {}

  onModuleInit() {
    const defs = [...OA_DEFS, ...buildHrDefs(this.hr)];
    defs.forEach((d) => this.engine.register(withExtras(d)));
    this.registry.registerModule({
      code: 'oa',
      nameZh: '行政人事',
      nameEn: 'Office & HR',
      categories: [{ code: 'office', nameZh: '行政人事', nameEn: 'Office, HR & Legal', sort: 25 }],
      permissions: defs.flatMap((d) => [
        { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
        { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
      ]),
      apps: defs.map((d) => ({
        code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
        route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
      })),
    });
    // 调岗 / 离职到生效日自动执行:启动后 1 分钟跑一次,之后每小时一次
    const run = () => this.hr.applyDue().catch((e) => this.logger.warn(`hr applyDue failed: ${e}`));
    setTimeout(run, 60_000).unref();
    this.timer = setInterval(run, 3600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}
