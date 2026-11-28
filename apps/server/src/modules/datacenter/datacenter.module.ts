// 数据中心:接口、保存的报表与订阅推送(每周一 / 每月 1 日把报表摘要发到站内消息)
import { Body, Controller, Delete, Get, Module, OnModuleInit, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm, loadAuthUser, RequirePerm } from '../../common/auth';
import { DataScopeService } from '../../core/datascope';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { Registry } from '../../core/registry';
import { ReminderService } from '../collab/reminders';
import { DataCenterService, EVENT_NAMES, Range } from './datacenter.service';
import { bizDayEnd, bizDayStart, bizToday } from '../../core/biz-date';

const PERM = 'data:center';
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rangeQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  companyId: z.string().max(40).optional(),
});
const eventsQuery = rangeQuery.extend({
  events: z.string().max(300).optional(),
  docTypes: z.string().max(1000).optional(),
  groupBy: z.enum(['docType', 'dept', 'month', 'user', 'event']).default('docType'),
});
const asOfQuery = z.object({ date: isoDate, docTypes: z.string().max(1000).optional(), companyId: z.string().max(40).optional() });

/** 默认区间:本年 1 月 1 日到今天 */
function range(q: { from?: string; to?: string }): Range {
  const today = bizToday();
  // 按业务时区的日期起止换算成时刻(里程碑是时间戳)
  return { from: bizDayStart(q.from ?? `${today.slice(0, 4)}-01-01`), to: bizDayEnd(q.to ?? today) };
}
const list = (s?: string) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : undefined);

const reportSchema = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(['events', 'asof', 'efficiency', 'hr', 'ai', 'ledger', 'ask']),
  config: z.record(z.string().max(40), z.unknown()),
  shared: z.boolean().default(false),
  schedule: z.enum(['none', 'weekly', 'monthly']).default('none'),
});

@Controller('data-center')
class DataCenterController {
  constructor(private readonly svc: DataCenterService, private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get('meta')
  @RequirePerm(PERM)
  meta() {
    return { events: Object.entries(EVENT_NAMES).map(([code, nameZh]) => ({ code, nameZh })) };
  }

  @Get('overview')
  @RequirePerm(PERM)
  async overview(@CurrentUser() u: AuthUser, @Query(new ZodPipe(rangeQuery)) q: z.infer<typeof rangeQuery>) {
    return this.svc.overview(range(q), await this.svc.viewerDepts(u, q.companyId));
  }

  @Get('events')
  @RequirePerm(PERM)
  async events(@CurrentUser() u: AuthUser, @Query(new ZodPipe(eventsQuery)) q: z.infer<typeof eventsQuery>) {
    return this.svc.events(range(q), { events: list(q.events), docTypes: list(q.docTypes), groupBy: q.groupBy, depts: await this.svc.viewerDepts(u, q.companyId) });
  }

  @Get('as-of')
  @RequirePerm(PERM)
  async asOf(@CurrentUser() u: AuthUser, @Query(new ZodPipe(asOfQuery)) q: z.infer<typeof asOfQuery>) {
    return this.svc.asOf(q.date, list(q.docTypes), await this.svc.viewerDepts(u, q.companyId));
  }

  @Get('efficiency')
  @RequirePerm(PERM)
  async efficiency(@CurrentUser() u: AuthUser, @Query(new ZodPipe(rangeQuery)) q: z.infer<typeof rangeQuery>) {
    return this.svc.efficiency(range(q), await this.svc.viewerDepts(u, q.companyId));
  }

  @Get('hr')
  @RequirePerm(PERM)
  async hr(@CurrentUser() u: AuthUser, @Query(new ZodPipe(rangeQuery)) q: z.infer<typeof rangeQuery>) {
    return this.svc.hr(range(q), await this.svc.viewerDepts(u, q.companyId));
  }

  @Get('ai')
  @RequirePerm(PERM)
  async ai(@CurrentUser() u: AuthUser, @Query(new ZodPipe(rangeQuery)) q: z.infer<typeof rangeQuery>) {
    return this.svc.ai(range(q), await this.svc.viewerDepts(u, q.companyId));
  }

  // ---------------- 保存的报表 ----------------

  @Get('reports')
  @RequirePerm(PERM)
  reports(@CurrentUser() u: AuthUser) {
    return this.prisma.savedReport.findMany({ where: { OR: [{ ownerId: u.id }, { shared: true }] }, orderBy: { updatedAt: 'desc' } });
  }

  @Post('reports')
  @RequirePerm(PERM)
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(reportSchema)) dto: z.infer<typeof reportSchema>) {
    const row = await this.prisma.savedReport.create({ data: { ...dto, config: dto.config as Prisma.InputJsonValue, ownerId: u.id } });
    await this.audit.log(u.id, 'datacenter.report.create', `report:${row.id}`, { name: dto.name, kind: dto.kind, schedule: dto.schedule });
    return row;
  }

  @Put('reports/:id')
  @RequirePerm(PERM)
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(reportSchema)) dto: z.infer<typeof reportSchema>) {
    const row = await this.prisma.savedReport.findUnique({ where: { id } });
    if (!row || row.ownerId !== u.id) throw new BizException('common.notFound', 404);
    return this.prisma.savedReport.update({ where: { id }, data: { ...dto, config: dto.config as Prisma.InputJsonValue } });
  }

  @Delete('reports/:id')
  @RequirePerm(PERM)
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const row = await this.prisma.savedReport.findUnique({ where: { id } });
    if (!row || row.ownerId !== u.id) throw new BizException('common.notFound', 404);
    await this.prisma.savedReport.delete({ where: { id } });
    return true;
  }
}

@Module({ controllers: [DataCenterController], providers: [DataCenterService], exports: [DataCenterService] })
export class DataCenterModule implements OnModuleInit {
  constructor(
    private readonly registry: Registry,
    private readonly reminders: ReminderService,
    private readonly prisma: PrismaService,
    private readonly svc: DataCenterService,
    private readonly dataScope: DataScopeService,
  ) {}

  onModuleInit() {
    this.registry.registerModule({
      code: 'datacenter', nameZh: '数据中心', nameEn: 'Data Center',
      categories: [{ code: 'data', nameZh: '数据中心', nameEn: 'Data Center', sort: 5 }],
      permissions: [{ code: PERM, nameZh: '数据中心(按本人数据范围汇总统计,管理层)', nameEn: 'Data center (statistics within your data scope)' }],
      apps: [{ code: 'data-center', category: 'data', nameZh: '数据中心', nameEn: 'Data Center', icon: 'DashboardOutlined', color: '#1677ff', route: '/data-center', status: 'ready', perm: PERM, sort: 1 }],
    });
    // 报表订阅:每周一 / 每月 1 日推送摘要到站内(去重键按周期,一个周期只发一次)
    this.reminders.register({
      code: 'report_subscription', nameZh: '报表订阅推送', nameEn: 'Report subscriptions',
      defaults: { enabled: true, days: 0, repeatDays: 1, maxTimes: 1 },
      collect: async (_st, now) => {
        const isMonday = now.getUTCDay() === 1;
        const isFirst = now.getUTCDate() === 1;
        const subs = await this.prisma.savedReport.findMany({ where: { schedule: { in: [...(isMonday ? ['weekly'] : []), ...(isFirst ? ['monthly'] : [])] } } });
        const items = [];
        for (const r of subs) {
          const period = r.schedule === 'weekly' ? new Date(now.getTime() - 7 * 864e5) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
          const to = new Date(now.getTime() - 864e5);
          // 按订阅人此刻的权限与数据范围统计:已没有数据中心权限(或账号停用)的不再推送
          const owner = await loadAuthUser(this.prisma, this.dataScope, r.ownerId);
          if (!owner || !hasPerm(owner.user, PERM)) continue;
          const depts = await this.svc.viewerDepts(owner.user, owner.user.companyId).catch(() => [] as string[]);
          const text = await this.summary(r.kind, { from: period, to }, r.config as Record<string, unknown>, depts).catch(() => '');
          if (!text) continue;
          items.push({
            key: `${r.id}:${now.toISOString().slice(0, 10)}`, userIds: [r.ownerId],
            title: `【报表】${r.name}(${period.toISOString().slice(0, 10)} ~ ${to.toISOString().slice(0, 10)})`, content: text,
          });
        }
        return items;
      },
    });
  }

  /** 报表摘要文字(推送用) */
  private async summary(kind: string, r: Range, config: Record<string, unknown>, depts: string[] | null) {
    if (kind === 'events') {
      const rows = await this.svc.events(r, { events: config.events as string[] | undefined, docTypes: config.docTypes as string[] | undefined, groupBy: 'event', depts });
      return rows.map((x) => `${x.label} ${x.count} 单 / ${x.baseAmount}`).join(';');
    }
    if (kind === 'efficiency') {
      const e = await this.svc.efficiency(r, depts);
      return e.docTypes.slice(0, 5).map((d) => `${d.nameZh}:提交 ${d.submitted}、批复 ${d.approved}、平均 ${d.avgHours ?? '-'} 小时`).join(';');
    }
    if (kind === 'asof') {
      const a = await this.svc.asOf(bizToday(new Date(r.to.getTime())), config.docTypes as string[] | undefined, depts);
      return `审批中 ${a.approving.count}、办理中 ${a.handling.count}、批了未签 ${a.unsigned.count}、批了未付 ${a.unpaid.count}`;
    }
    if (kind === 'hr') {
      const h = await this.svc.hr(r, depts);
      return `在岗 ${h.headcount} 人;编制空缺 ${h.vacancies.length} 个岗位;30 天内到期证件 ${h.documents.expiring[0].count} 份,已过期 ${h.documents.expired} 份`;
    }
    return '';
  }
}
