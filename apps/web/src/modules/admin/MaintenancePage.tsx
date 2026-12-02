// 数据维护台:库/附件概览、备份与下载、还原 / 清空到出厂(超级管理员)、索引重建、数据表占用
import { CloudDownloadOutlined, DatabaseOutlined, DeleteOutlined, ReloadOutlined, RollbackOutlined } from '@ant-design/icons';
import { App, Button, Card, Col, Popconfirm, Row, Space, Statistic, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, download } from '../../api/client';
import { dateTime } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { GoLiveCheck } from './GoLiveCheck';
import { DangerModal, DangerZone, pairedFiles } from './RestorePanel';
import { useAuth } from '../../auth/AuthProvider';

interface TableStat { name: string; rows: number; size: number }
interface Backup { name: string; size: number; createdAt: string; kind: 'db' | 'files' }
interface OrphanItem { kind: 'record' | 'file'; id: string | null; docType: string | null; docId: string | null; fileName: string | null; path: string; size: number; createdAt: string }
interface OrphanResult { count: number; totalBytes: number; items: OrphanItem[] }
interface Overview { dbSize: number; uploadsSize: number; tables: TableStat[]; backups: Backup[]; backupDailyAt: string; backupKeepDays: number }

/** 字节格式化为 B/KB/MB/GB */
function bytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

export default function MaintenancePage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { data, loading, reload } = useApi(() => api<Overview>('/system/maintenance/overview'), []);
  const orphans = useApi(() => api<OrphanResult>('/system/maintenance/orphan-attachments'), []);
  const [busy, setBusy] = useState<string | null>(null);
  // 还原 / 清空只给超级管理员(后端同样校验)
  const { me } = useAuth();
  const isSuper = !!me?.permissions.includes('*');
  const [restoring, setRestoring] = useState<Backup | null>(null);

  /** 统一执行维护动作:按钮 loading + 错误提示 */
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  const backupNow = () => run('backup', async () => {
    const r = await api<{ output: string; ms: number }>('/system/maintenance/backup', { method: 'POST' });
    message.success(t('maint.backupDone', { sec: (r.ms / 1000).toFixed(1) }));
    await reload();
  });

  const reindexSearch = () => run('search', async () => {
    const r = await api<{ count: number }>('/system/maintenance/reindex-search', { method: 'POST' });
    message.success(t('maint.reindexSearchDone', { count: r.count }));
  });

  const reindexKb = () => run('kb', async () => {
    const r = await api<{ docs: number; chunks: number; embedded: number }>('/system/maintenance/reindex-kb', { method: 'POST' });
    message.success(t('maint.reindexKbDone', r));
  });

  const purgeOrphans = () => run('orphan', async () => {
    const r = await api<{ records: number; files: number; bytes: number }>('/system/maintenance/orphan-attachments/purge', { method: 'POST' });
    message.success(t('maint.orphanDone', { records: r.records, files: r.files, size: bytes(r.bytes) }));
    await Promise.all([orphans.reload(), reload()]);
  });

  const downloadBackup = (name: string) => run(`dl:${name}`, () => download(`/system/maintenance/backups/${encodeURIComponent(name)}`, name));

  const backupColumns: ColumnsType<Backup> = [
    { title: t('maint.fileName'), dataIndex: 'name', ellipsis: true },
    {
      title: t('maint.kind'), dataIndex: 'kind', width: 100,
      render: (v: Backup['kind']) => <Tag color={v === 'db' ? 'blue' : 'green'}>{v === 'db' ? t('maint.kindDb') : t('maint.kindFiles')}</Tag>,
    },
    { title: t('maint.size'), dataIndex: 'size', width: 120, align: 'right', render: (v) => bytes(v) },
    { title: t('maint.createdAt'), dataIndex: 'createdAt', width: 170, render: (v) => dateTime(v) },
    {
      title: t('common.actions'), width: isSuper ? 170 : 100,
      render: (_, r) => (
        <Space size={12}>
          <Typography.Link disabled={busy === `dl:${r.name}`} onClick={() => downloadBackup(r.name)}>
            <CloudDownloadOutlined /> {t('maint.download')}
          </Typography.Link>
          {isSuper && r.kind === 'db' && (
            <Typography.Link type="danger" onClick={() => setRestoring(r)}><RollbackOutlined /> {t('maint.restore')}</Typography.Link>
          )}
        </Space>
      ),
    },
  ];

  const tableColumns: ColumnsType<TableStat> = [
    { title: t('maint.tableName'), dataIndex: 'name' },
    { title: t('maint.rows'), dataIndex: 'rows', width: 140, align: 'right', render: (v: number) => v.toLocaleString('en-US') },
    { title: t('maint.tableSize'), dataIndex: 'size', width: 140, align: 'right', render: (v) => bytes(v) },
  ];

  // 数据表按占用空间倒序
  const tables = [...(data?.tables ?? [])].sort((a, b) => b.size - a.size);

  return (
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
      <GoLiveCheck />
      <Row gutter={12}>
        <Col xs={12} xl={6}><Card size="small" loading={loading}><Statistic title={t('maint.dbSize')} value={bytes(data?.dbSize ?? 0)} prefix={<DatabaseOutlined />} /></Card></Col>
        <Col xs={12} xl={6}><Card size="small" loading={loading}><Statistic title={t('maint.uploadsSize')} value={bytes(data?.uploadsSize ?? 0)} /></Card></Col>
        <Col xs={12} xl={6}><Card size="small" loading={loading}><Statistic title={t('maint.backupCount')} value={data?.backups.length ?? 0} /></Card></Col>
        <Col xs={12} xl={6}>
          <Card size="small" loading={loading}>
            <Statistic
              title={t('maint.autoBackup')}
              value={t('maint.autoBackupValue', { time: data?.backupDailyAt ?? '-', days: data?.backupKeepDays ?? '-' })}
              styles={{ content: { fontSize: 16 } }}
            />
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title={t('maint.backup')}
        extra={<Button type="primary" icon={<DatabaseOutlined />} loading={busy === 'backup'} onClick={backupNow}>{t('maint.backupNow')}</Button>}
      >
        <Table<Backup> rowKey="name" size="middle" loading={loading} dataSource={data?.backups} columns={backupColumns} scroll={{ x: 600 }} pagination={{ pageSize: 10, showTotal: (n) => `${t('common.total')} ${n}` }} />
      </Card>

      <Card size="small" title={t('maint.reindex')}>
        <Space wrap>
          <Button icon={<ReloadOutlined />} loading={busy === 'search'} onClick={reindexSearch}>{t('maint.reindexSearch')}</Button>
          <Button icon={<ReloadOutlined />} loading={busy === 'kb'} onClick={reindexKb}>{t('maint.reindexKb')}</Button>
        </Space>
      </Card>

      <Card
        size="small"
        title={t('maint.orphan')}
        extra={(
          <Popconfirm
            title={t('maint.orphanConfirm', { count: orphans.data?.count ?? 0, size: bytes(orphans.data?.totalBytes ?? 0) })}
            okButtonProps={{ danger: true }} onConfirm={purgeOrphans} disabled={!orphans.data?.count}
          >
            <Button danger icon={<DeleteOutlined />} loading={busy === 'orphan'} disabled={!orphans.data?.count}>{t('maint.orphanPurge')}</Button>
          </Popconfirm>
        )}
      >
        <Typography.Paragraph type="secondary">{t('maint.orphanDesc')}</Typography.Paragraph>
        <Row gutter={12}>
          <Col xs={12} xl={6}><Statistic title={t('maint.orphanCount')} value={orphans.data?.count ?? 0} /></Col>
          <Col xs={12} xl={6}><Statistic title={t('maint.orphanSize')} value={bytes(orphans.data?.totalBytes ?? 0)} /></Col>
        </Row>
      </Card>

      <Card size="small" title={t('maint.tables')}>
        <Table<TableStat> rowKey="name" size="middle" loading={loading} dataSource={tables} columns={tableColumns} pagination={{ pageSize: 20, showTotal: (n) => `${t('common.total')} ${n}` }} />
      </Card>

      {isSuper && <DangerZone />}
      {restoring && <DangerModal kind="restore" backup={restoring} files={pairedFiles(restoring.name, data?.backups ?? [])} onClose={() => setRestoring(null)} />}
    </Space>
  );
}
