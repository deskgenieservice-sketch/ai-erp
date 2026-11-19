// 通用报销单列表
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, Card, Input, Segmented, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { api, Paged } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { DocStatusTag } from '../../components/StatusTag';
import { dateTime, money } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Row { id: string; docNo: string; docDate: string; reason: string; totalAmount: string; currency: string; status: string; createdAt: string }

const STATUSES = ['draft', 'approving', 'approved', 'rejected', 'withdrawn'];

export default function ExpenseListPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [keyword, setKeyword] = useState(params.get('keyword') ?? '');
  const [query, setQuery] = useState({ page: 1, pageSize: 20, status: '', keyword: params.get('keyword') ?? '', scope: 'mine' });
  const { data, loading } = useApi(() => api<Paged<Row>>('/expense/claims', { query }), [JSON.stringify(query)]);

  const columns: ColumnsType<Row> = [
    { title: t('expense.docNo'), dataIndex: 'docNo', width: 170, render: (v, r) => <Typography.Link onClick={() => navigate(`/expense/claims/${r.id}`)}>{v}</Typography.Link> },
    { title: t('expense.docDate'), dataIndex: 'docDate', width: 110 },
    { title: t('expense.reason'), dataIndex: 'reason', ellipsis: true },
    { title: t('expense.totalAmount'), dataIndex: 'totalAmount', width: 160, align: 'right', render: (v, r) => `${money(v)} ${r.currency}` },
    { title: t('expense.status'), dataIndex: 'status', width: 100, render: (v) => <DocStatusTag status={v} /> },
    { title: t('flow.createdAt'), dataIndex: 'createdAt', width: 170, render: (v) => dateTime(v) },
  ];

  return (
    <Card size="small" title={t('expense.list')} extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/expense/claims/new')}>{t('common.add')}</Button>}>
      <Space wrap className="mb-3">
        {can('expense:view_all') && (
          <Segmented
            value={query.scope}
            options={[{ label: t('expense.scopeMine'), value: 'mine' }, { label: t('expense.scopeAll'), value: 'all' }]}
            onChange={(v) => setQuery({ ...query, scope: String(v), page: 1 })}
          />
        )}
        <Select
          style={{ width: 140 }}
          allowClear
          placeholder={t('expense.status')}
          value={query.status || undefined}
          onChange={(v) => setQuery({ ...query, status: v ?? '', page: 1 })}
          options={STATUSES.map((s) => ({ value: s, label: t(`doc.status.${s}`) }))}
        />
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder={`${t('expense.docNo')} / ${t('expense.reason')}`}
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onPressEnter={() => setQuery({ ...query, keyword, page: 1 })}
          style={{ width: 260 }}
        />
        <Button type="primary" onClick={() => setQuery({ ...query, keyword, page: 1 })}>{t('common.search')}</Button>
      </Space>
      <Table<Row>
        rowKey="id"
        size="middle"
        loading={loading}
        dataSource={data?.items}
        columns={columns}
        scroll={{ x: 800 }}
        onRow={(r) => ({ onDoubleClick: () => navigate(`/expense/claims/${r.id}`) })}
        pagination={{
          current: query.page, pageSize: query.pageSize, total: data?.total, showSizeChanger: true,
          onChange: (page, pageSize) => setQuery({ ...query, page, pageSize }),
          showTotal: (n) => `${t('common.total')} ${n}`,
        }}
      />
    </Card>
  );
}
