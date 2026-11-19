// ============================================================
// 领域事件总线 + Webhook 外推
// - 模块内订阅:events.on('workflow.finished', handler)
// - 对外集成:系统设置里配置 webhooks,事件会 POST 出去,带 HMAC-SHA256 签名头
//   X-Erp-Event / X-Erp-Signature,接收方用 WEBHOOK_SECRET 验签
// 典型事件:expense_claim.created / .submitted / workflow.task_created / workflow.finished
// ============================================================
import { Injectable, Logger } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PrismaService } from '../common/prisma';

export interface WebhookConfig {
  url: string;
  events: string[]; // ['*'] 表示全部
  enabled: boolean;
}

@Injectable()
export class DomainEvents {
  private readonly logger = new Logger('DomainEvents');
  private readonly bus = new EventEmitter();

  constructor(private readonly prisma: PrismaService) {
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
    void this.dispatchWebhooks(event, payload);
  }

  private async dispatchWebhooks(event: string, payload: Record<string, unknown>) {
    const row = await this.prisma.setting.findUnique({ where: { key: 'webhooks' } });
    const hooks = (row?.value as unknown as WebhookConfig[] | undefined) ?? [];
    const targets = hooks.filter((h) => h.enabled && (h.events.includes('*') || h.events.includes(event)));
    if (!targets.length) return;

    const body = JSON.stringify({ event, payload, ts: new Date().toISOString() });
    const sig = createHmac('sha256', process.env.WEBHOOK_SECRET ?? '').update(body).digest('hex');
    // ponytail: 当前为"尽力投递",失败只记日志;P1 改为落库的发件箱 + 重试队列
    await Promise.allSettled(
      targets.map(async (h) => {
        try {
          const r = await fetch(h.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Erp-Event': event, 'X-Erp-Signature': sig },
            body,
            signal: AbortSignal.timeout(5000),
          });
          if (!r.ok) this.logger.warn(`webhook ${h.url} -> ${r.status}`);
        } catch (e) {
          this.logger.warn(`webhook ${h.url} failed: ${e}`);
        }
      }),
    );
  }
}
