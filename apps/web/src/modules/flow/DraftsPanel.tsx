// 未完成填报:暂存稿(继续填写 / 删除)+ 已保存未提交的单据(打开)
import { App, Button, Popconfirm, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { DocStatusTag } from '../../components/StatusTag';
import { dateTime, pickName } from '../../utils/format';

export interface DraftRow {
  id: string; docType: string; nameZh: string; nameEn: string; title: string | null; missing: string[]; createdAt: string; updatedAt: string;
}
export interface UnsubmittedRow {
  docType: string; id: string; docNo: string; title: string | null; status: string; updatedAt: string; nameZh: string; nameEn: string;
}
export interface DraftsData { drafts: DraftRow[]; unsubmitted: UnsubmittedRow[] }

const MAX_TAGS = 5;

export default function DraftsPanel({ data, loading, onChanged }: { data?: DraftsData; loading: boolean; onChanged: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { message } = App.useApp();

  const remove = async (id: string) => {
    try {
      await api(`/drafts/${id}`, { method: 'DELETE' });
      message.success(t('common.deleted'));
      onChanged();
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };

  const draftCols: ColumnsType<DraftRow> = [
    { title: t('p2.docType'), width: 150, render: (_, r) => pickName(r) },
    { title: t('p2.title'), ellipsis: true, render: (_, r) => r.title || <span className="text-gray-400">{t('p2.noTitle')}</span> },
    {
      title: t('p2.missing'), width: 320,
      render: (_, r) => (
        <Space size={[0, 4]} wrap>
          {r.missing.slice(0, MAX_TAGS).map((m) => <Tag key={m} color="warning">{m}</Tag>)}
          {r.missing.length > MAX_TAGS && <Typography.Text type="secondary">{t('p2.moreN', { n: r.missing.length - MAX_TAGS })}</Typography.Text>}
        </Space>
      ),
    },
    { title: t('p2.updatedAt'), width: 170, render: (_, r) => dateTime(r.updatedAt) },
    {
      title: t('common.actions'), width: 160,
      render: (_, r) => (
        <Space size={0}>
          <Button type="link" size="small" onClick={() => navigate(`/biz/${r.docType}/new?draft=${r.id}`)}>{t('p2.keepFilling')}</Button>
          <Popconfirm title={t('p2.draftDelConfirm')} onConfirm={() => remove(r.id)}>
            <Button type="link" size="small" danger>{t('common.delete')}</Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const unsubCols: ColumnsType<UnsubmittedRow> = [
    { title: t('p2.docType'), width: 150, render: (_, r) => pickName(r) },
    { title: t('p2.docNo'), dataIndex: 'docNo', width: 160 },
    { title: t('p2.title'), ellipsis: true, render: (_, r) => r.title || <span className="text-gray-400">{t('p2.noTitle')}</span> },
    { title: t('p2.status'), width: 100, render: (_, r) => <DocStatusTag status={r.status} /> },
    { title: t('p2.updatedAt'), width: 170, render: (_, r) => dateTime(r.updatedAt) },
    {
      title: t('common.actions'), width: 100,
      render: (_, r) => <Button type="link" size="small" onClick={() => navigate(`/biz/${r.docType}/${r.id}`)}>{t('p2.open')}</Button>,
    },
  ];

  return (
    <div>
      <div className="font-medium mb-2">{t('p2.blockDrafts')}({data?.drafts.length ?? 0})</div>
      <Table<DraftRow> rowKey="id" size="middle" loading={loading} dataSource={data?.drafts} columns={draftCols} pagination={false} scroll={{ x: 900 }} />
      <div className="font-medium mt-4 mb-2">{t('p2.blockUnsubmitted')}({data?.unsubmitted.length ?? 0})</div>
      <Table<UnsubmittedRow> rowKey={(r) => `${r.docType}:${r.id}`} size="middle" loading={loading} dataSource={data?.unsubmitted} columns={unsubCols} pagination={false} scroll={{ x: 800 }} />
    </div>
  );
}
