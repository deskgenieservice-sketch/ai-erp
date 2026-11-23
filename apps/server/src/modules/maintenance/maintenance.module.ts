// ============================================================
// 数据维护台:数据库概况 / 备份(手动 + 每日定时)/ 下载备份 / 重建索引 / 清理孤立附件
// 恢复是高危操作,只提供命令行脚本 scripts/restore.sh,不放在网页上
// ============================================================
import {
  Controller, Get, Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit, Param, Post, Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readdir, stat, unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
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
import { LlmService } from '../ai/llm.service';
import { goLiveChecks } from './golive-check';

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

// ---------------- 孤立附件 ----------------
// 附件上传时必须挂在已存在的单据上(collab.module.ts),所以孤立只有两种:
//   record:附件记录指向的单据已不存在(单据被删而记录残留);
//   file:  uploads 下的文件没有任何附件记录(草稿单据删除时只删了记录,文件留在磁盘)。
// 磁盘文件只认上传逻辑生成的 年/月/uuid.扩展名 结构,且修改时间超过 24 小时(避开刚写盘、记录尚未入库的瞬间)。
const ORPHAN_FILE_RE = /^\d{4}[\\/]\d{2}[\\/][0-9a-f-]{36}\.[a-z0-9]{1,8}$/i;
const ORPHAN_MIN_AGE_MS = 24 * 3600_000;
const ORPHAN_PREVIEW = 100;

interface OrphanItem { kind: 'record' | 'file'; id: string | null; docType: string | null; docId: string | null; fileName: string | null; path: string; size: number; createdAt: Date }

/** 把相对路径解析到 uploads 根目录内;越界(路径穿越)返回 null */
function safeUploadPath(rel: string): string | null {
  const root = resolve(uploadDir());
  const abs = resolve(root, rel);
  return abs.startsWith(root + sep) ? abs : null;
}

async function walkFiles(root: string, dir: string, out: { rel: string; size: number; mtime: Date }[]) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const abs = join(dir, e.name);
    if (e.isDirectory()) await walkFiles(root, abs, out);
    else if (e.isFile()) {
      const st = await stat(abs);
      out.push({ rel: abs.slice(root.length + 1), size: st.size, mtime: st.mtime });
    }
  }
}

@Injectable()
export class OrphanAttachmentService {
  constructor(private readonly prisma: PrismaService, private readonly registry: Registry) {}

  /** 找出全部孤立附件(记录 + 磁盘文件) */
  async scan(): Promise<OrphanItem[]> {
    const items: OrphanItem[] = [];
    const rows = await this.prisma.attachment.findMany({ select: { id: true, docType: true, docId: true, fileName: true, storagePath: true, size: true, createdAt: true } });
    // 1) 记录指向的单据已不存在;单据类型未注册或没有 listIds 时无法判断,保守视为有效
    const idSets = new Map<string, Set<string> | null>();
    for (const t of new Set(rows.map((r) => r.docType))) {
      const list = this.registry.docType(t)?.listIds;
      idSets.set(t, list ? new Set(await list()) : null);
    }
    for (const r of rows) {
      const ids = idSets.get(r.docType);
      if (ids && !ids.has(r.docId)) {
        items.push({ kind: 'record', id: r.id, docType: r.docType, docId: r.docId, fileName: r.fileName, path: r.storagePath, size: r.size, createdAt: r.createdAt });
      }
    }
    // 2) 磁盘上没有任何记录引用的文件
    const known = new Set(rows.map((r) => r.storagePath.replaceAll('\\', '/')));
    const root = resolve(uploadDir());
    const files: { rel: string; size: number; mtime: Date }[] = [];
    await walkFiles(root, root, files);
    const now = Date.now();
    for (const f of files) {
      if (!ORPHAN_FILE_RE.test(f.rel) || known.has(f.rel.replaceAll('\\', '/')) || now - f.mtime.getTime() < ORPHAN_MIN_AGE_MS) continue;
      items.push({ kind: 'file', id: null, docType: null, docId: null, fileName: null, path: f.rel, size: f.size, createdAt: f.mtime });
    }
    return items;
  }

  async list() {
    const items = await this.scan();
    return {
      count: items.length,
      totalBytes: items.reduce((a, i) => a + i.size, 0),
      items: items.sort((a, b) => b.size - a.size).slice(0, ORPHAN_PREVIEW),
    };
  }

  /** 删除孤立附件的记录与磁盘文件;返回处理条数与释放字节数 */
  async purge() {
    const items = await this.scan();
    const recordIds = items.filter((i) => i.kind === 'record').map((i) => i.id!);
    if (recordIds.length) await this.prisma.attachment.deleteMany({ where: { id: { in: recordIds } } });
    let files = 0;
    let bytes = 0;
    for (const i of items) {
      const abs = safeUploadPath(i.path);
      if (!abs) continue; // 路径越界:不碰
      const ok = await unlink(abs).then(() => true, () => false);
      if (ok) { files += 1; bytes += i.size; }
    }
    return { records: recordIds.length, files, bytes };
  }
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
    private readonly orphans: OrphanAttachmentService,
    private readonly llm: LlmService,
  ) {}

  /** 上线体检:逐项检查是否具备正式启用条件(只读) */
  @Get('golive-check')
  @RequirePerm('system:maintenance')
  async goLive() {
    const docTypes = this.registry.listDocTypes().filter((d) => d.onWorkflowFinished).map((d) => d.code);
    return goLiveChecks(this.prisma, this.llm, await this.backup.list(), docTypes);
  }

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

  /** 孤立附件:数量、总字节与前 100 条(按大小倒序) */
  @Get('orphan-attachments')
  @RequirePerm('system:maintenance')
  orphanAttachments() {
    return this.orphans.list();
  }

  @Post('orphan-attachments/purge')
  @RequirePerm('system:maintenance')
  async purgeOrphanAttachments(@CurrentUser() u: AuthUser) {
    const r = await this.orphans.purge();
    await this.audit.log(u.id, 'maintenance.purge_orphan_attachments', 'system:attachments', r);
    return r;
  }

  @Post('reindex-kb')
  @RequirePerm('system:maintenance')
  async reindexKb(@CurrentUser() u: AuthUser) {
    const r = await this.kb.reindexAll();
    await this.audit.log(u.id, 'maintenance.reindex_kb', 'system:kb', r);
    return r;
  }
}

@Module({ imports: [KbModule], controllers: [MaintenanceController], providers: [BackupService, OrphanAttachmentService] })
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
