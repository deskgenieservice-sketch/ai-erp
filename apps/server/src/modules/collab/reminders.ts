// ============================================================
// 统一提醒规则:各模块注册「提醒来源」(暂存未完成、保存未提交、证件到期、合同到期……),
// 本服务每小时扫描一次,按规则的首次提醒天数 / 重复间隔 / 最多次数发站内提醒,ReminderLog 去重。
// 规则参数存 Setting reminders:rules,可在「提醒规则」页调整或关闭。
// ============================================================
import { Body, Controller, forwardRef, Get, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Put } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { moduleOn } from '../../core/biz-modules';
import { companyOfDept } from '../../core/org';
import { NotifyService } from './collab.module';

export interface RuleSettings {
  enabled: boolean;
  /** 触发天数:未完成类 = 停留多少天后提醒;到期类 = 到期前多少天开始提醒 */
  days: number;
  /** 再次提醒间隔(天) */
  repeatDays: number;
  /** 最多提醒次数 */
  maxTimes: number;
}

export interface ReminderItem {
  /** 去重键(同一事项同一状态唯一;状态变化如暂存稿被修改则换新键重新计数) */
  key: string;
  userIds: string[];
  title: string;
  content?: string;
  docType?: string;
  docId?: string;
  /** 事项所属部门:规则标了 module 时,按该部门所在公司是否开通模块过滤(没开通运输的公司收不到车辆证照提醒) */
  deptId?: string | null;
}

export interface ReminderRule {
  code: string;
  nameZh: string;
  nameEn: string;
  defaults: RuleSettings;
  /** 所属业务模块(见 core/biz-modules):事项带 deptId 时,只发给开通了该模块的公司;不填 = 常开 */
  module?: string;
  /** 按当前参数收集需要提醒的事项 */
  collect: (settings: RuleSettings, now: Date) => Promise<ReminderItem[]>;
}

const SETTING_KEY = 'reminders:rules';
const ruleSchema = z.object({
  enabled: z.boolean(), days: z.number().int().min(0).max(365), repeatDays: z.number().int().min(1).max(365), maxTimes: z.number().int().min(1).max(50),
});

@Injectable()
export class ReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Reminder');
  private readonly rules = new Map<string, ReminderRule>();
  private timer?: NodeJS.Timeout;

  // collab.module 与本文件互相引用,用 forwardRef 延迟取类
  constructor(private readonly prisma: PrismaService, @Inject(forwardRef(() => NotifyService)) private readonly notify: NotifyService) {}

  /** 部门所在公司是否开通某模块(口径同单据拦截 assertModule);cache 为本轮的 公司 → 模块 缓存 */
  private async moduleOnForDept(deptId: string, module: string, cache: Map<string, string[] | null>): Promise<boolean> {
    const companyId = await companyOfDept(this.prisma, deptId);
    if (!companyId) return true;
    if (!cache.has(companyId)) cache.set(companyId, (await this.prisma.org.findUnique({ where: { id: companyId }, select: { modules: true } }))?.modules ?? null);
    const mods = cache.get(companyId);
    return mods == null || moduleOn(module, mods);
  }

  register(rule: ReminderRule) {
    this.rules.set(rule.code, rule);
  }

  onModuleInit() {
    const run = () => this.run().catch((e) => this.logger.warn(`reminder run failed: ${e}`));
    setTimeout(run, 90_000).unref();
    this.timer = setInterval(run, 3600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async settings(): Promise<Record<string, RuleSettings>> {
    const row = await this.prisma.setting.findUnique({ where: { key: SETTING_KEY } });
    const saved = (row?.value ?? {}) as Record<string, Partial<RuleSettings>>;
    return Object.fromEntries([...this.rules.values()].map((r) => [r.code, { ...r.defaults, ...saved[r.code] }]));
  }

  list() {
    return [...this.rules.values()].map((r) => ({ code: r.code, nameZh: r.nameZh, nameEn: r.nameEn, defaults: r.defaults }));
  }

  async saveSettings(value: Record<string, RuleSettings>, userId: string) {
    await this.prisma.setting.upsert({
      where: { key: SETTING_KEY },
      create: { key: SETTING_KEY, value: value as unknown as Prisma.InputJsonValue, updatedBy: userId },
      update: { value: value as unknown as Prisma.InputJsonValue, updatedBy: userId },
    });
  }

  /** 扫描全部规则并发提醒;多实例用 advisory lock 只跑一份。返回各规则发送条数 */
  /** wait = true(手动执行)时等待正在进行的扫描结束;定时扫描抢不到锁直接跳过 */
  async run(now = new Date(), only?: string, wait = false) {
    // 事务级 advisory lock 持有到扫描结束(锁跟随事务连接,不会跨连接错放)
    return this.prisma.$transaction(async (tx) => {
      if (wait) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('reminder-run'))`;
      } else {
        const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('reminder-run')) AS locked`;
        if (!locked) return {};
      }
      const all = await this.settings();
      const sent: Record<string, number> = {};
      for (const rule of this.rules.values()) {
        if (only && rule.code !== only) continue;
        const st = all[rule.code];
        if (!st?.enabled) continue;
        let n = 0;
        // 公司开通的模块缓存(本轮内):部门 → 公司 → Org.modules(空 = 没设行业 = 全部开通,与单据拦截口径一致)
        const companyMods = new Map<string, string[] | null>();
        for (const item of await rule.collect(st, now)) {
          if (rule.module && item.deptId && !(await this.moduleOnForDept(item.deptId, rule.module, companyMods))) continue;
          const key = `${rule.code}:${item.key}`.slice(0, 300);
          const log = await this.prisma.reminderLog.findUnique({ where: { key } });
          if (log && (log.count >= st.maxTimes || now.getTime() - log.sentAt.getTime() < st.repeatDays * 864e5 - 60_000)) continue;
          await this.notify.send({ userIds: item.userIds, kind: 'remind', title: item.title, content: item.content, docType: item.docType, docId: item.docId });
          if (log) await this.prisma.reminderLog.update({ where: { key }, data: { count: { increment: 1 }, sentAt: now } });
          else await this.prisma.reminderLog.create({ data: { key, rule: rule.code, sentAt: now } });
          n++;
        }
        sent[rule.code] = n;
      }
      return sent;
    }, { timeout: 300_000, maxWait: 60_000 });
  }
}

@Controller('reminders')
export class ReminderController {
  constructor(private readonly reminders: ReminderService, private readonly audit: AuditService) {}

  @Get('rules')
  @RequirePerm('system:workflow')
  async rules() {
    const settings = await this.reminders.settings();
    return this.reminders.list().map((r) => ({ ...r, settings: settings[r.code] }));
  }

  @Put('rules')
  @RequirePerm('system:workflow')
  async save(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.record(z.string().max(64), ruleSchema))) dto: Record<string, RuleSettings>) {
    const known = new Set(this.reminders.list().map((r) => r.code));
    const value = Object.fromEntries(Object.entries(dto).filter(([k]) => known.has(k)));
    await this.reminders.saveSettings(value, u.id);
    await this.audit.log(u.id, 'reminders.rules.update', 'setting:reminders', value);
    return true;
  }

  /** 立即扫描一次(测试与手动补发用) */
  @Put('run')
  @RequirePerm('system:workflow')
  run(@Body(new ZodPipe(z.object({ rule: z.string().max(64).optional() }))) dto: { rule?: string }) {
    return this.reminders.run(new Date(), dto.rule, true);
  }
}
