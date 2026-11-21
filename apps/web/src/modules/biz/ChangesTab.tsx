// 修改记录页签:动作、人、时间;有字段变更的展开为「字段:原值 → 新值」小表
import { RobotOutlined } from '@ant-design/icons';
import { Empty, Spin, Table, Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { dateTime, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Change { field: string; label: string; from: unknown; to: unknown }
interface ChangeRow {
  id: string;
  action: string;
  at: string;
  user?: { nameZh: string; nameEn?: string };
  detail?: { changes?: Change[]; source?: 'ai' | 'user' } | null;
}

export function ChangesTab({ docType, docId, refreshKey }: { docType: string; docId: string; refreshKey?: unknown }) {
  const { t } = useTranslation();
  const { data, loading } = useApi(() => api<ChangeRow[]>(`/biz/${docType}/${docId}/changes`), [docType, docId, refreshKey]);
  if (loading && !data) return <Spin />;
  if (!data?.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('p2.chgEmpty')} />;

  const show = (v: unknown) => (v === null || v === undefined || v === '' ? <span className="text-gray-400">{t('p2.chgBlank')}</span> : typeof v === 'object' ? JSON.stringify(v) : String(v));

  return (
    <Table<ChangeRow>
      size="small" rowKey="id" pagination={false} dataSource={data} scroll={{ x: 'max-content' }}
      columns={[
        {
          title: t('common.actions'), width: 170,
          render: (_, r) => (
            <span>
              {t(`p2.chgAct.${r.action}`, { defaultValue: r.action })}
              {r.detail?.source === 'ai' && <Tag color="purple" icon={<RobotOutlined />} className="!ml-2">{t('p2.aiFill')}</Tag>}
            </span>
          ),
        },
        { title: t('common.operator'), width: 120, render: (_, r) => pickName(r.user) },
        { title: t('common.time'), width: 170, render: (_, r) => dateTime(r.at) },
      ]}
      expandable={{
        rowExpandable: (r) => !!r.detail?.changes?.length,
        expandedRowRender: (r) => (
          <Table<Change>
            size="small" bordered rowKey="field" pagination={false} dataSource={r.detail?.changes}
            columns={[
              { title: t('p2.chgField'), dataIndex: 'label', width: 160 },
              { title: t('p2.chgFrom'), render: (_, c) => show(c.from) },
              { title: t('p2.chgTo'), render: (_, c) => show(c.to) },
            ]}
          />
        ),
      }}
    />
  );
}
