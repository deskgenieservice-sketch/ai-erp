// 通用单据列表(按引擎 meta 渲染):筛选 / 新建 / 导出 Excel
import { DownloadOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { App, Button, Card, Input, Segmented, Select, Space, Spin, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { api, ApiError, download, Paged } from '../../api/client';
import { DocStatusTag } from '../../components/StatusTag';
import { useTabTitle } from '../../layout/tabs';
import { dateTime, money, pickName } from '../../utils/format';
import { RefName, rememberRefNames, useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { FieldText } from './BizField';
import type { DocMeta } from './types';

const STATUSES = ['draft', 'approving', 'approved', 'rejected', 'withdrawn'];
type Row = Record<string, unknown> & { id: string };

export default function BizListPage() {
  const { t } = useTranslation();
  const { docType = '' } = useParams();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const md = useMasterdata();
  const [keyword, setKeyword] = useState('');
  const [query, setQuery] = useState({ page: 1, pageSize: 20, status: '', keyword: '', scope: 'all' });
  const meta = useApi(() => api<DocMeta>(`/biz/${docType}/meta`), [docType]);
  const list = useApi(() => api<Paged<Row> & { refNames?: Record<string, RefName> }>(`/biz/${docType}`, { query }).then((r) => { rememberRefNames(r.refNames); return r; }), [docType, JSON.stringify(query)]);
  useTabTitle(meta.data ? pickName(meta.data) : undefined);

  // 切换单据类型时重置筛选
  useEffect(() => { setQuery({ page: 1, pageSize: 20, status: '', keyword: '', scope: 'all' }); setKeyword(''); }, [docType]);

  if (!meta.data) return <Card><Spin /></Card>;
  const m = meta.data;
  const open = (id: string) => navigate(`/biz/${docType}/${id}`);

  const columns: ColumnsType<Row> = [
    { title: t('biz.docNo'), dataIndex: 'docNo', width: 170, fixed: 'left', render: (v, r) => <Typography.Link onClick={() => open(r.id)}>{String(v)}</Typography.Link> },
    { title: t('biz.docDate'), dataIndex: 'docDate', width: 110 },
    ...m.fields.filter((f) => f.list).map((f) => ({
      title: pickName({ nameZh: f.labelZh, nameEn: f.labelEn }), key: f.key, width: f.width ?? 160, ellipsis: true,
      render: (_: unknown, r: Row) => <FieldText f={f} value={r[f.key]} md={md} />,
    })),
    { title: t('biz.currency'), dataIndex: 'currency', width: 70 },
    { title: t('biz.totalAmount'), dataIndex: 'totalAmount', width: 140, align: 'right', render: (v) => (v === null ? '—' : money(v)) },
    { title: t('biz.status'), dataIndex: 'status', width: 90, render: (v) => <DocStatusTag status={String(v)} /> },
    { title: t('flow.createdAt'), dataIndex: 'createdAt', width: 160, render: (v) => dateTime(String(v)) },
  ];

  const exportExcel = () => download(
    `/biz/${docType}/export?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '').map(([k, v]) => [k, String(v)]))}`,
    `${pickName(m)}.xlsx`,
  ).catch((e: ApiError) => message.error(e.message));

  return (
    <Card
      size="small" title={pickName(m)}
      extra={
        <Space>
          <Button icon={<DownloadOutlined />} onClick={exportExcel}>{t('biz.export')}</Button>
          {m.canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate(`/biz/${docType}/new`)}>{t('common.add')}</Button>}
        </Space>
      }
    >
      <Space wrap className="mb-3">
        <Segmented value={query.scope} onChange={(v) => setQuery({ ...query, scope: String(v), page: 1 })}
          options={[{ value: 'all', label: t('biz.scopeAll') }, { value: 'mine', label: t('biz.scopeMine') }]} />
        <Select allowClear placeholder={t('biz.status')} style={{ width: 130 }} value={query.status || undefined}
          onChange={(v) => setQuery({ ...query, status: v ?? '', page: 1 })} options={STATUSES.map((s) => ({ value: s, label: t(`doc.status.${s}`) }))} />
        <Input allowClear prefix={<SearchOutlined />} placeholder={t('common.keyword')} value={keyword} style={{ width: 240 }}
          onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => setQuery({ ...query, keyword, page: 1 })} />
        <Button type="primary" onClick={() => setQuery({ ...query, keyword, page: 1 })}>{t('common.search')}</Button>
      </Space>
      <Table<Row>
        rowKey="id" size="middle" loading={list.loading} dataSource={list.data?.items} columns={columns} scroll={{ x: 1100 }}
        onRow={(r) => ({ onDoubleClick: () => open(r.id) })}
        pagination={{ current: query.page, pageSize: query.pageSize, total: list.data?.total, showSizeChanger: true, onChange: (page, pageSize) => setQuery({ ...query, page, pageSize }), showTotal: (n) => `${t('common.total')} ${n}` }}
      />
    </Card>
  );
}
