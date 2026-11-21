// 数据中心 - 我的报表:已保存的报表列表;打开 = 带着保存的筛选进入对应页签
import { DeleteOutlined, FolderOpenOutlined } from '@ant-design/icons';
import { App, Button, Popconfirm, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { dateTime } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import type { ReportKind } from './shared';

export interface Report { id: string; ownerId: string; name: string; kind: ReportKind; config: Record<string, unknown>; shared: boolean; schedule: 'none' | 'weekly' | 'monthly'; updatedAt: string }

export default function ReportsTab({ onOpen }: { onOpen: (r: Report) => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { me } = useAuth();
  const { data, loading, reload } = useApi(() => api<Report[]>('/data-center/reports').catch((e) => { message.error(e.message); return [] as Report[]; }), []);

  const remove = async (id: string) => {
    try {
      await api(`/data-center/reports/${id}`, { method: 'DELETE' });
      message.success(t('p6.deleted'));
      void reload();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const columns: ColumnsType<Report> = [
    { title: t('p6.rptName'), dataIndex: 'name', ellipsis: true },
    { title: t('p6.rptKind'), dataIndex: 'kind', width: 130, render: (v: string) => t(`p6.kind.${v}`) },
    { title: t('p6.rptSchedule'), dataIndex: 'schedule', width: 110, render: (v: string) => t(`p6.sched.${v}`) },
    { title: t('p6.rptShared'), dataIndex: 'shared', width: 90, render: (v: boolean) => (v ? <Tag color="blue" className="!m-0">{t('p6.shared')}</Tag> : '-') },
    { title: t('p6.updatedAt'), dataIndex: 'updatedAt', width: 170, render: (v) => dateTime(v) },
    {
      title: '', width: 130, fixed: 'right',
      render: (_, r) => (
        <span className="whitespace-nowrap">
          <Button type="link" size="small" icon={<FolderOpenOutlined />} onClick={() => onOpen(r)}>{t('p6.open')}</Button>
          {r.ownerId === me?.id && (
            <Popconfirm title={t('p6.confirmDelete')} onConfirm={() => remove(r.id)}>
              <Button type="link" size="small" danger icon={<DeleteOutlined />} aria-label={t('p6.delete')} />
            </Popconfirm>
          )}
        </span>
      ),
    },
  ];

  return <Table size="small" rowKey="id" loading={loading} dataSource={data ?? []} columns={columns} pagination={{ pageSize: 15, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} />;
}
