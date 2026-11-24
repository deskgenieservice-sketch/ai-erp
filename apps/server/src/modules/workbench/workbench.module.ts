// 工作台:应用目录(来自模块注册表)+ 个人收藏 + 待办概览
import { Body, Controller, Get, Module, Put } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { Registry } from '../../core/registry';
import { WorkflowModule } from '../workflow/workflow.module';
import { WorkflowService } from '../workflow/workflow.service';

const favSchema = z.object({ codes: z.array(z.string().max(64)).max(30) });
const DEFAULT_FAVS = ['expense-claim', 'todo', 'launch', 'mine', 'theme'];

/**
 * 敏感功能:没权限时连入口都不显示(不出现在「全部应用」的上锁列表里)。
 * ponytail: 写死的前缀清单;需要按公司调整时改为系统设置项
 */
const SENSITIVE_PERMS = ['system:', 'payroll:', 'hr:payroll', 'hr:employee', 'finance:voucher', 'finance:settings', 'finance:cashier', 'data:center'];

@Controller('workbench')
class WorkbenchController {
  constructor(
    private readonly registry: Registry,
    private readonly prisma: PrismaService,
    private readonly wf: WorkflowService,
  ) {}

  @Get('catalog')
  async catalog(@CurrentUser() u: AuthUser) {
    const { categories, apps } = this.registry.catalog();
    const visible = apps.filter((a) => !a.perm || hasPerm(u, a.perm));
    // 未开通的功能也列出(灰显上锁,可在工作台申请开通);敏感功能没权限就完全不显示
    const locked = apps
      .filter((a) => a.status === 'ready' && a.perm && !hasPerm(u, a.perm) && !SENSITIVE_PERMS.some((p) => a.perm!.startsWith(p)))
      .map((a) => ({ ...a, locked: true }));
    const pref = await this.prisma.userPref.findUnique({ where: { userId_key: { userId: u.id, key: 'favorites' } } });
    const favorites = ((pref?.value as string[] | undefined) ?? DEFAULT_FAVS).filter((c) => visible.some((a) => a.code === c));
    return {
      favorites,
      categories: categories
        .map((c) => ({ ...c, apps: [...visible, ...locked].filter((a) => a.category === c.code) }))
        .filter((c) => c.apps.length),
    };
  }

  @Put('favorites')
  async saveFavorites(@CurrentUser() u: AuthUser, @Body(new ZodPipe(favSchema)) dto: z.infer<typeof favSchema>) {
    await this.prisma.userPref.upsert({
      where: { userId_key: { userId: u.id, key: 'favorites' } },
      create: { userId: u.id, key: 'favorites', value: dto.codes },
      update: { value: dto.codes },
    });
    return dto.codes;
  }

  @Get('summary')
  async summary(@CurrentUser() u: AuthUser) {
    const [counts, recent] = await Promise.all([this.wf.counts(u.id), this.wf.mine(u.id, { page: 1, pageSize: 6 })]);
    return { counts, recent: recent.items };
  }
}

@Module({ imports: [WorkflowModule], controllers: [WorkbenchController] })
export class WorkbenchModule {}
