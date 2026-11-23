// ============================================================
// 待办邮件提醒:服务器配置了 SMTP(MAIL_TRANSPORT=smtp)时,把待办、催办、到期提醒、审批结果同时发到员工邮箱,
// 邮件带单据链接(APP_URL + 页面路径)。员工没填邮箱的跳过;发送失败只记日志,不影响业务。
// 关闭:NOTIFY_EMAIL=off。MAIL_TRANSPORT=file 时写到 logs/mail(测试用)。
// ============================================================
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { DomainEvents } from '../../core/events';

interface Outbound {
  kind: string; title: string; content: string | null; link: string | null;
  recipients: { userId: string; name: string; email: string | null; locale: string | null; mailOff?: boolean }[];
}

const KIND_ZH: Record<string, string> = { todo: '待办', remind: '提醒', result: '审批结果', mention: '提及' };

@Injectable()
export class NotifyMailService implements OnModuleInit {
  private readonly logger = new Logger('NotifyMail');
  constructor(private readonly events: DomainEvents) {}

  onModuleInit() {
    this.events.on('notification.outbound', (p) => this.send(p as unknown as Outbound));
  }

  private enabled() {
    if (process.env.NOTIFY_EMAIL === 'off') return false;
    return process.env.MAIL_TRANSPORT === 'file' ? process.env.NOTIFY_EMAIL === 'on' : process.env.MAIL_TRANSPORT === 'smtp' && !!process.env.SMTP_HOST;
  }

  private async send(p: Outbound) {
    if (!this.enabled() || !['todo', 'remind', 'result'].includes(p.kind)) return;
    const to = p.recipients.filter((r) => r.email && !r.mailOff);
    if (!to.length) return;
    const base = (process.env.APP_URL || '').replace(/\/+$/, '');
    const url = p.link && base ? `${base}${p.link}` : null;
    const from = process.env.MAIL_FROM || 'erp@localhost';
    for (const r of to) {
      const en = r.locale === 'en-US';
      const message = {
        from, to: r.email!, subject: `[ERP] ${p.title}`,
        text: [
          en ? `Hello ${r.name},` : `${r.name},您好:`, '',
          p.title, p.content ?? '', '',
          url ? (en ? `Open: ${url}` : `打开处理:${url}`) : (en ? 'Please log in to the ERP to handle it.' : '请登录 ERP 系统处理。'),
          '', en ? '— This is an automatic message from the ERP system.' : `—— ERP 系统自动发送(${KIND_ZH[p.kind] ?? p.kind}),请勿直接回复`,
        ].join('\n'),
      };
      try {
        if (process.env.MAIL_TRANSPORT === 'file') {
          const info = await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' }).sendMail(message);
          const dir = resolve(process.env.MAIL_FILE_DIR ?? join(process.cwd(), '../../logs/mail'));
          await mkdir(dir, { recursive: true });
          await writeFile(join(dir, `notify-${new Date().toISOString().replace(/[:.]/g, '')}-${randomBytes(3).toString('hex')}.eml`), info.message as Buffer);
        } else {
          const port = Number(process.env.SMTP_PORT ?? 465);
          await nodemailer.createTransport({
            host: process.env.SMTP_HOST, port, secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
            auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } : undefined,
            connectionTimeout: 20_000,
          }).sendMail(message);
        }
      } catch (e) {
        this.logger.warn(`待办邮件发送失败 ${r.email}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
}
