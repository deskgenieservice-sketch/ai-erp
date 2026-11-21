// ============================================================
// 领域事件总线 + Webhook 外推
// - 模块内订阅:events.on('workflow.finished', handler)
// - 对外集成:系统设置里配置 webhooks,事件先写入发件箱(WebhookDelivery)再 POST 出去,失败按指数退避重试,
//   带 HMAC-SHA256 签名头 X-Erp-Event / X-Erp-Signature,接收方用 WEBHOOK_SECRET 验签;
//   X-Erp-Delivery 为投递记录 id,接收方可据此幂等
// 典型事件:expense_claim.created / .submitted / workflow.task_created / workflow.finished
// ============================================================
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PrismaService } from '../common/prisma';

export interface WebhookConfig {
  url: string;
  events: string[]; // ['*'] 表示全部
  enabled: boolean;
}

const BATCH = 20;
const MAX_ATTEMPTS = 8;
const LEASE_MS = 2 * 60 * 1000;

/** Webhook 发件箱:定时领取到期记录投递,失败指数退避(30s × 2^次数,封顶 6 小时),满 8 次转 dead */
@Injectable()
export class WebhookOutbox implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('WebhookOutbox');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.deliverDue(), 30_000);
    this.timer.unref();
    void this.deliverDue();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** 投递一批到期记录,返回本次处理条数 */
  async deliverDue(): Promise<number> {
    if (this.running) return 0; // 本进程内不重入;多实例靠 SKIP LOCKED + 租约
    this.running = true;
    try {
      // 先领取:行锁内把 nextAttemptAt 推后 2 分钟作为租约并提交,网络请求放在事务外
      const rows = await this.prisma.$transaction(async (tx) => {
        const due = await tx.$queryRaw<{ id: string; event: string; url: string; body: string; signature: string; attempts: number }[]>`
          SELECT id, event, url, body, signature, attempts FROM "WebhookDelivery"
          WHERE status = 'pending' AND "nextAttemptAt" <= now()
          ORDER BY "nextAttemptAt" LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`;
        if (due.length) {
          await tx.webhookDelivery.updateMany({ where: { id: { in: due.map((d) => d.id) } }, data: { nextAttemptAt: new Date(Date.now() + LEASE_MS) } });
        }
        return due;
      });
      await Promise.allSettled(rows.map((r) => this.deliverOne(r)));
      return rows.length;
    } catch (e) {
      this.logger.error(`deliverDue failed: ${e}`);
      return 0;
    } finally {
      this.running = false;
    }
  }

  private async deliverOne(r: { id: string; event: string; url: string; body: string; signature: string; attempts: number }) {
    let lastStatus: number | null = null;
    let lastError: string | null = null;
    try {
      const res = await fetch(r.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Erp-Event': r.event, 'X-Erp-Signature': r.signature, 'X-Erp-Delivery': r.id },
        body: r.body,
        signal: AbortSignal.timeout(5000),
      });
      lastStatus = res.status;
      if (res.ok) {
        await this.prisma.webhookDelivery.update({ where: { id: r.id }, data: { status: 'sent', sentAt: new Date(), attempts: { increment: 1 }, lastStatus, lastError: null } });
        return;
      }
      lastError = `HTTP ${res.status}`;
    } catch (e) {
      lastError = String(e).slice(0, 500);
    }
    const attempts = r.attempts + 1;
    const delay = Math.min(30_000 * 2 ** attempts, 6 * 3600_000);
    this.logger.warn(`webhook ${r.url} failed (${attempts}/${MAX_ATTEMPTS}): ${lastError}`);
    await this.prisma.webhookDelivery.update({
      where: { id: r.id },
      data: { attempts, lastStatus, lastError, status: attempts >= MAX_ATTEMPTS ? 'dead' : 'pending', nextAttemptAt: new Date(Date.now() + delay) },
    });
  }
}

@Injectable()
export class DomainEvents {
  private readonly logger = new Logger('DomainEvents');
  private readonly bus = new EventEmitter();

  constructor(private readonly prisma: PrismaService, private readonly outbox: WebhookOutbox) {
    this.bus.setMaxListeners(100);
  }

  on(event: string, handler: (payload: Record<string, unknown>) => void | Promise<void>) {
    this.bus.on(event, (p) => {
      Promise.resolve(handler(p)).catch((e) => this.logger.error(`listener ${event} failed: ${e}`));
    });
  }

  /** 事务提交后再调用,避免外部系统收到回滚掉的数据 */
  emit(event: string, payload: Record<string, unknown>) {
    this.bus.emit(event, payload);
    this.bus.emit('*', { event, ...payload });
    this.dispatchWebhooks(event, payload).catch((e) => this.logger.error(`webhook enqueue failed: ${e}`));
  }

  private async dispatchWebhooks(event: string, payload: Record<string, unknown>) {
    const row = await this.prisma.setting.findUnique({ where: { key: 'webhooks' } });
    const hooks = (row?.value as unknown as WebhookConfig[] | undefined) ?? [];
    // notification.* 带收件人联系方式(用于接 WhatsApp / 企业微信等外部通道),只投给明确订阅的地址,通配 * 不包含
    const explicitOnly = event.startsWith('notification.');
    const targets = hooks.filter((h) => h.enabled && ((!explicitOnly && h.events.includes('*')) || h.events.includes(event)));
    if (!targets.length) return;

    const body = JSON.stringify({ event, payload, ts: new Date().toISOString() });
    const signature = createHmac('sha256', process.env.WEBHOOK_SECRET ?? '').update(body).digest('hex');
    // ponytail: emit 在业务事务提交后调用,入队与业务不在同一事务,进程在两者之间崩溃会丢事件;
    // 要严格一致需把入队放进业务事务(事务性发件箱)
    await this.prisma.webhookDelivery.createMany({ data: targets.map((h) => ({ event, url: h.url, body, signature })) });
    void this.outbox.deliverDue();
  }
}
