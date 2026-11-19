// ============================================================
// 数据维护台:数据库概况 / 备份(手动 + 每日定时)/ 下载备份 / 重建索引
// 恢复是高危操作,只提供命令行脚本 scripts/restore.sh,不放在网页上
// ============================================================
import {
  Controller, Get, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit, Param, Post, Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { Registry } from '../../core/registry';
import { uploadDir } from '../collab/collab.module';
import { KbModule } from '../kb/kb.module';
import { KbService } from '../kb/kb.service';
import { SearchService } from '../search/search.module';

const execFileAsync = promisify(execFile);
const ROOT = resolve(__dirname, '../../../../..');
const BACKUP_SCRIPT = join(ROOT, 'scripts/backup.sh');
const BACKUP_FILE_RE = /^(db|files)-\d{8}-\d{6}\.(dump|tar\.gz)$/;

function backupDir() {
  return resolve(process.env.BACKUP_DIR || join(ROOT, 'backups'));
}

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const p = join(dir, e.name);
    total += e.isDirectory() ? await dirSize(p) : (await stat(p)).size;
  }
  return total;
}

@Injectable()
export class BackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Backup');
  private timer?: NodeJS.Timeout;
  private running = false;

  /** 每日定时备份:BACKUP_DAILY_AT=02:00(留空关闭) */
  onModuleInit() {
    const at = process.env.BACKUP_DAILY_AT ?? '02:00';
    if (!/^\d{2}:\d{2}$/.test(at)) return;
    const schedule = () => {
      const [h, m] = at.split(':').map(Number);
      const next = new Date();
      next.setHours(h, m, 0, 0);
      if (next <= new Date()) next.setDate(next.getDate() + 1);
      this.timer = setTimeout(async () => {
        await this.run('scheduler').catch((e) => this.logger.error(`定时备份失败: ${e}`));
        schedule();
      }, next.getTime() - Date.now());
    };
    schedule();
    this.logger.log(`每日 ${at} 自动备份已启用`);
  }

  onModuleDestroy() {
    if (this.timer) clearTimeout(this.timer);
  }

  async run(trigger: string) {
    if (this.running) throw new BizException('maintenance.backupRunning');
    this.running = true;
    const started = Date.now();
    try {
      const { stdout } = await execFileAsync('bash', [BACKUP_SCRIPT], { timeout: 10 * 60_000, env: process.env });
      this.logger.log(`备份完成(${trigger}),耗时 ${Date.now() - started}ms`);
      return { output: stdout.trim(), ms: Date.now() - started };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new BizException('maintenance.backupFailed', 500, { reason: msg.slice(0, 200) });
    } finally {
      this.running = false;
    }
  }

  async list() {
    const dir = backupDir();
    const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => BACKUP_FILE_RE.test(n));
    const files = await Promise.all(names.map(async (name) => {
      const s = await stat(join(dir, name));
      return { name, size: s.size, createdAt: s.mtime, kind: name.startsWith('db-') ? 'db' : 'files' };
    }));
    return files.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
}

@Controller('system/maintenance')
class MaintenanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly backup: BackupService,
    private readonly audit: AuditService,
    private readonly search: SearchService,
    private readonly registry: Registry,
    private readonly kb: KbService,
  ) {}

  @Get('overview')
  @RequirePerm('system:maintenance')
  async overview() {
    const [[db], tables, uploads, backups] = await Promise.all([
      this.prisma.$queryRaw<{ size: bigint }[]>`SELECT pg_database_size(current_database()) AS size`,
      this.prisma.$queryRaw<{ name: string; rows: bigint; size: bigint }[]>`
        SELECT relname AS name, n_live_tup AS rows, pg_total_relation_size(relid) AS size
        FROM pg_stat_user_tables WHERE relname <> '_prisma_migrations' ORDER BY pg_total_relation_size(relid) DESC`,
      dirSize(uploadDir()),
      this.backup.list(),
    ]);
    return {
      dbSize: Number(db.size),
      uploadsSize: uploads,
      tables: tables.map((t) => ({ name: t.name, rows: Number(t.rows), size: Number(t.size) })),
      backups,
      backupDailyAt: process.env.BACKUP_DAILY_AT ?? '02:00',
      backupKeepDays: Number(process.env.BACKUP_KEEP_DAYS ?? 14),
    };
  }

  @Post('backup')
  @RequirePerm('system:maintenance')
  async runBackup(@CurrentUser() u: AuthUser) {
    const r = await this.backup.run(u.username);
    await this.audit.log(u.id, 'maintenance.backup', 'system:backup', { ms: r.ms });
    return r;
  }

  /** 下载备份:文件名严格校验,防止路径穿越;记审计 */
  @Get('backups/:name')
  @RequirePerm('system:maintenance')
  async download(@CurrentUser() u: AuthUser, @Param('name') name: string, @Res({ passthrough: true }) res: Response) {
    if (!BACKUP_FILE_RE.test(name)) throw new BizException('common.notFound', 404);
    const file = join(backupDir(), name);
    await stat(file).catch(() => { throw new BizException('common.notFound', 404); });
    await this.audit.log(u.id, 'maintenance.download_backup', `backup:${name}`);
    res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"` });
    return new StreamableFile(createReadStream(file));
  }

  @Post('reindex-search')
  @RequirePerm('system:maintenance')
  async reindexSearch(@CurrentUser() u: AuthUser) {
    const fns: Record<string, () => Promise<string[]>> = {};
    for (const d of this.registry.listDocTypes()) if (d.listIds) fns[d.code] = d.listIds;
    const count = await this.search.reindexAll(fns);
    await this.audit.log(u.id, 'maintenance.reindex_search', 'system:search', { count });
    return { count };
  }

  @Post('reindex-kb')
  @RequirePerm('system:maintenance')
  async reindexKb(@CurrentUser() u: AuthUser) {
    const r = await this.kb.reindexAll();
    await this.audit.log(u.id, 'maintenance.reindex_kb', 'system:kb', r);
    return r;
  }
}

@Module({ imports: [KbModule], controllers: [MaintenanceController], providers: [BackupService] })
export class MaintenanceModule implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly registry: Registry,
    private readonly prisma: PrismaService,
    private readonly search: SearchService,
  ) {}

  /** 启动自检:检索索引条数与单据数不一致时自动重建(如导入数据、恢复备份之后) */
  async onApplicationBootstrap() {
    const fns: Record<string, () => Promise<string[]>> = {};
    let docs = 0;
    for (const d of this.registry.listDocTypes()) {
      if (!d.listIds) continue;
      fns[d.code] = d.listIds;
      docs += (await d.listIds()).length;
    }
    if ((await this.prisma.searchIndex.count()) === docs) return;
    const count = await this.search.reindexAll(fns);
    new Logger('Search').log(`检索索引已重建:${count} 条`);
  }

  onModuleInit() {
    this.registry.registerModule({
      code: 'maintenance',
      nameZh: '数据维护',
      nameEn: 'Maintenance',
      permissions: [{ code: 'system:maintenance', nameZh: '数据维护与备份', nameEn: 'Maintenance & backup' }],
      apps: [
        { code: 'maintenance', category: 'system', nameZh: '数据维护台', nameEn: 'Maintenance', icon: 'DatabaseOutlined', color: '#13c2c2', route: '/admin/maintenance', status: 'ready', perm: 'system:maintenance', sort: 8 },
      ],
    });
  }
}
