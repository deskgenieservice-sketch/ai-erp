// ============================================================
// 汇率每日自动抓取
//   来源:RateProvider 接口,目前只有通用来源 erApi(open.er-api.com,免费、按基准币一次返回全部币种)。
//   写入规则(run):只处理「启用的、非折算基准币」币种,写日期汇率表 quoteCurrency='' 的记录;
//     - 当天已有人工记录:跳过,永不覆盖人工;
//     - 当天已有自动记录:更新汇率;
//     - 没有:较上次汇率波动超过阈值(财务设置 fxAlertPct)的插入为停用,待财务确认后启用,并站内通知;否则直接启用。
//   定时:每小时检查一次,到 FX_FETCH_AT(默认 07:00,空串关闭)之后当天还没成功跑过就执行;多实例用 pg advisory lock 只跑一份。
//   核心逻辑 runFxFetch 是普通函数(只依赖 PrismaClient),不依赖 Nest 注入,脚本里可直接调用。
// ============================================================
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { matchPerm } from '../../common/auth';
import { PrismaService } from '../../common/prisma';
import { bizToday } from '../../core/biz-date';
import { pivotCurrency } from '../../core/fx';
import { NotifyService } from '../collab/collab.module';
import { VoucherService } from './voucher.service';

export interface RateProvider {
  code: string;
  /** 1 pivot = rates[X] 单位 X;date 为来源汇率的日期(YYYY-MM-DD) */
  fetch(pivot: string): Promise<{ date: string; rates: Record<string, number> }>;
}

/** 通用来源:ExchangeRate-API 开放接口(使用条款要求署名,见财务设置页) */
export const erApi: RateProvider = {
  code: 'erApi',
  async fetch(pivot) {
    const base = process.env.FX_FETCH_URL ?? 'https://open.er-api.com/v6/latest';
    const res = await fetch(`${base}/${encodeURIComponent(pivot)}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`fx source http ${res.status}`);
    const body = (await res.json()) as { result?: string; 'error-type'?: string; time_last_update_unix?: number; rates?: Record<string, number> };
    if (body.result !== 'success' || !body.rates || !body.time_last_update_unix) throw new Error(`fx source failed: ${body['error-type'] ?? body.result ?? 'bad response'}`);
    return { date: new Date(body.time_last_update_unix * 1000).toISOString().slice(0, 10), rates: body.rates };
  },
};
// ponytail: 官方来源(各国央行,如人民银行中间价、尼日利亚央行)以后按国家包实现 RateProvider,写入时 source='official',优先级高于 auto

export interface FxFetchResult {
  date: string;
  inserted: number;
  updated: number;
  skippedManual: number;
  /** 波动异常、已插入为停用待确认的币种 */
  pending: string[];
  /** 来源里没有的启用币种 */
  missing: string[];
}

/** 汇率列 Decimal(18,10) 的整数部分上限,超出视为来源数据异常 */
const RATE_MAX = new Prisma.Decimal(1e7);

/**
 * 抓取并写入汇率。拿不到锁返回 null(定时触发跳过);manual = true 时等锁。
 * 持有事务级 advisory lock 直到写完,锁跟随事务连接,不会跨连接错放。
 */
export async function runFxFetch(prisma: PrismaClient, opts: { manual: boolean; alertPct: number; provider?: RateProvider }): Promise<FxFetchResult | null> {
  const provider = opts.provider ?? erApi;
  return prisma.$transaction(async (tx) => {
    if (opts.manual) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('fx-fetch'))`;
    } else {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('fx-fetch')) AS locked`;
      if (!locked) return null;
    }
    const pivot = await pivotCurrency(tx);
    const src = await provider.fetch(pivot);
    const day = new Date(`${src.date}T00:00:00.000Z`);
    const result: FxFetchResult = { date: src.date, inserted: 0, updated: 0, skippedManual: 0, pending: [], missing: [] };

    const currencies = await tx.currency.findMany({ where: { isActive: true, isBase: false, code: { not: pivot } }, orderBy: { code: 'asc' } });
    for (const cur of currencies) {
      const r = src.rates[cur.code];
      const newRate = typeof r === 'number' && r > 0 ? new Prisma.Decimal(1).div(r).toDecimalPlaces(10) : null;
      if (!newRate || newRate.lte(0) || newRate.gte(RATE_MAX)) {
        result.missing.push(cur.code);
        continue;
      }
      const exist = await tx.exchangeRate.findUnique({ where: { currency_quoteCurrency_effectiveDate: { currency: cur.code, quoteCurrency: '', effectiveDate: day } } });
      // 人工(及预留的官方)记录永不覆盖
      if (exist && exist.source !== 'auto') {
        result.skippedManual++;
        continue;
      }
      if (exist) {
        await tx.exchangeRate.update({ where: { id: exist.id }, data: { rate: newRate } });
        result.updated++;
        // 停用的是待确认的异常汇率,不进默认汇率
        if (exist.isActive) await tx.currency.update({ where: { code: cur.code }, data: { rateToBase: newRate } });
        continue;
      }
      // 上次汇率:只认日期汇率表里生效日早于本次的最近一条启用汇率。
      // 不拿币种默认汇率比:默认汇率常是建币种时的占位数,首次抓取会被误判为异常波动
      const last = await tx.exchangeRate.findFirst({
        where: { currency: cur.code, quoteCurrency: { in: ['', pivot] }, isActive: true, effectiveDate: { lt: day } },
        orderBy: { effectiveDate: 'desc' },
      });
      const prev = last?.rate ?? null;
      const pct = prev ? newRate.div(prev).sub(1).abs().mul(100) : null;
      const abnormal = !!pct && pct.gt(opts.alertPct);
      await tx.exchangeRate.create({
        data: {
          currency: cur.code, quoteCurrency: '', effectiveDate: day, rate: newRate, source: 'auto', isActive: !abnormal,
          remark: abnormal ? `自动抓取:较上次波动 ${pct!.toDecimalPlaces(1).toString()}%,待财务确认后启用` : null,
        },
      });
      result.inserted++;
      if (abnormal) result.pending.push(cur.code);
      // 默认汇率为 0(从没有过汇率)或本次非异常时,同步更新,让回退汇率保持新鲜
      if (!abnormal || cur.rateToBase.lte(0)) await tx.currency.update({ where: { code: cur.code }, data: { rateToBase: newRate } });
    }
    return result;
  }, { timeout: 120_000, maxWait: 60_000 });
}

/** 币种存在但停用时设为启用(帐套本位币必须是启用币种);返回是否真的改了 */
export async function activateCurrency(db: Prisma.TransactionClient | PrismaClient, code: string | null | undefined): Promise<boolean> {
  if (!code) return false;
  const { count } = await db.currency.updateMany({ where: { code, isActive: false }, data: { isActive: true } });
  return count > 0;
}

const STATE_KEY = 'fx-fetch:state';
interface FetchState { okDate?: string; failNotifiedDate?: string }

/** 有 finance:settings 权限的在职用户(角色权限含通配符,逐角色用 matchPerm 判断);汇率待确认通知与财务预警共用 */
export async function financeAdmins(prisma: PrismaClient | PrismaService): Promise<string[]> {
  const roles = await prisma.role.findMany({ select: { id: true, permissions: true } });
  const ids = roles.filter((r) => r.permissions.some((p) => matchPerm(p, 'finance:settings'))).map((r) => r.id);
  if (!ids.length) return [];
  const rows = await prisma.userRole.findMany({ where: { roleId: { in: ids }, user: { isActive: true } }, select: { userId: true } });
  return [...new Set(rows.map((r) => r.userId))];
}

@Injectable()
export class FxFetchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('FxFetch');
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;
  private checking = false;

  constructor(private readonly prisma: PrismaService, private readonly vouchers: VoucherService, private readonly notify: NotifyService) {}

  /** 每小时检查一次:FX_FETCH_AT(默认 07:00,留空关闭)之后、当天还没成功跑过就抓一次 */
  onModuleInit() {
    const at = process.env.FX_FETCH_AT ?? '07:00';
    if (!/^\d{2}:\d{2}$/.test(at)) return;
    this.timer = setInterval(() => void this.tick(at), 3600_000);
    this.timer.unref();
    // 启动后稍等再查一次:当天 07:00 之后才重启的实例不必等到下个整点
    this.first = setTimeout(() => void this.tick(at), 60_000);
    this.first.unref();
    this.logger.log(`每日 ${at} 之后自动抓取汇率已启用`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.first) clearTimeout(this.first);
  }

  private async state(): Promise<FetchState> {
    return ((await this.prisma.setting.findUnique({ where: { key: STATE_KEY } }))?.value ?? {}) as FetchState;
  }

  private async saveState(patch: FetchState) {
    const value = { ...(await this.state()), ...patch } as unknown as Prisma.InputJsonValue;
    await this.prisma.setting.upsert({ where: { key: STATE_KEY }, create: { key: STATE_KEY, value }, update: { value } });
  }

  async tick(at: string, now = new Date()) {
    if (this.checking) return;
    this.checking = true;
    try {
      const [h, m] = at.split(':').map(Number);
      if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return;
      const today = bizToday(now);
      if ((await this.state()).okDate === today) return;
      if (!(await this.vouchers.settings()).fxAutoFetch) return;
      const res = await this.run(false);
      if (res) await this.saveState({ okDate: today });
    } catch (e) {
      this.logger.warn(`汇率自动抓取失败: ${e instanceof Error ? e.message : e}`);
      // 同一天只通知一次
      try {
        const today = bizToday(now);
        if ((await this.state()).failNotifiedDate !== today) {
          await this.saveState({ failNotifiedDate: today });
          await this.notifyFinance('【汇率抓取失败】今日汇率自动抓取失败', `原因:${e instanceof Error ? e.message : e}。系统每小时重试一次,也可在「财务设置」里点「立即抓取」,或手工录入日期汇率。`);
        }
      } catch (e2) {
        this.logger.warn(`汇率抓取失败通知发送失败: ${e2 instanceof Error ? e2.message : e2}`);
      }
    } finally {
      this.checking = false;
    }
  }

  /** 抓取一次;拿不到锁:定时触发(manual = false)返回 null,手动触发等锁 */
  async run(manual = false): Promise<FxFetchResult | null> {
    const alertPct = (await this.vouchers.settings()).fxAlertPct;
    const res = await runFxFetch(this.prisma, { manual, alertPct });
    if (res?.pending.length) {
      await this.notifyFinance(
        `【汇率待确认】${res.pending.length} 个币种汇率波动超过 ${alertPct}%`,
        `${res.date} 自动抓取的汇率较上次波动过大,已存为停用状态:${res.pending.join('、')}。请在「日期汇率」里核对后启用(或改为人工录入)。`,
      ).catch((e) => this.logger.warn(`待确认通知发送失败: ${e instanceof Error ? e.message : e}`));
    }
    return res;
  }

  /** 事务提交后异步触发一次抓取(新公司 / 帐套启用了新币种);失败只记日志 */
  triggerAsync(reason: string) {
    void this.run(true).catch((e) => this.logger.warn(`${reason}: 汇率抓取失败: ${e instanceof Error ? e.message : e}`));
  }

  /** 有 finance:settings 权限的在职用户 */
  financeAdmins(): Promise<string[]> {
    return financeAdmins(this.prisma);
  }

  private async notifyFinance(title: string, content: string) {
    await this.notify.send({ userIds: await this.financeAdmins(), kind: 'system', title, content });
  }
}
