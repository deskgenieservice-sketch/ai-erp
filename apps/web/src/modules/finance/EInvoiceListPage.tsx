// 电子发票清单(财务·税务):各状态计数 + 销项发票清单(需要电子发票的,或已有状态的);点发票号进详情面板处理
import { Alert, Card, DatePicker, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { DocStatusTag } from '../../components/StatusTag';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { EINV_COLOR, EInvStatus } from './EInvoicePanel';

interface Row {
  invoiceId: string; invoiceNo: string; docNo: string; status: string; einvStatus: EInvStatus; einvIrn: string | null; einvB2c: boolean; einvMessage: string | null;
  required: boolean; invoiceDate: string; partnerNameZh: string | null; partnerNameEn: string | null; totalAmount: number; currency: string; companyId: string | null;
}
interface ListResult { list: Row[]; counts: Record<EInvStatus, number> }
const STATUSES: EInvStatus[] = ['none', 'pending', 'rejected', 'validated', 'reported'];

export default function EInvoiceListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [status, setStatus] = useState<string>();
  const [range, setRange] = useState<[string, string] | null>(null);
  const q = useApi(() => api<ListResult>('/finance/einvoice', { query: { status, from: range?.[0], to: range?.[1] } }), [status, range]);
  const counts = q.data?.counts;

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card size="small" title={t('ngpack.einvList')} extra={
        <Space wrap>
          <DatePicker.RangePicker aria-label={t('ngpack.einvDateRange')} onChange={(v) => setRange(v && v[0] && v[1] ? [v[0].format('YYYY-MM-DD'), v[1].format('YYYY-MM-DD')] : null)} value={range ? [dayjs(range[0]), dayjs(range[1])] : null} />
          <Select
            allowClear style={{ width: 150 }} placeholder={t('ngpack.einvStatus')} value={status} onChange={setStatus}
            options={STATUSES.map((s) => ({ value: s, label: `${t(`ngpack.st_${s}`)}${counts ? ` (${counts[s] ?? 0})` : ''}` }))}
          />
        </Space>
      }>
        <Alert type="info" showIcon title={t('ngpack.einvTip')} className="mb-2" />
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('ngpack.einvListTip')}</Typography.Paragraph>
        <Table<Row>
          rowKey="invoiceId" size="small" bordered loading={q.loading} dataSource={q.data?.list ?? []} pagination={{ pageSize: 30, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
          columns={[
            { title: t('ngpack.einvInvoiceNo'), dataIndex: 'invoiceNo', render: (v: string, r) => <Typography.Link onClick={() => navigate(`/biz/sales_invoice/${r.invoiceId}`)}>{v}</Typography.Link> },
            { title: t('ngpack.einvInvoiceDate'), dataIndex: 'invoiceDate', width: 110 },
            { title: t('ngpack.einvCustomer'), render: (_, r) => pickName({ nameZh: r.partnerNameZh ?? '', nameEn: r.partnerNameEn ?? '' }) },
            { title: t('ngpack.einvAmount'), dataIndex: 'totalAmount', align: 'right', width: 140, render: (v: number, r) => `${money(v)} ${r.currency}` },
            { title: '', width: 90, render: (_, r) => <Tag color="geekblue">{r.einvB2c ? t('ngpack.einvB2c') : t('ngpack.einvB2b')}</Tag> },
            { title: t('ngpack.einvStatus'), dataIndex: 'einvStatus', width: 110, render: (v: EInvStatus, r) => <Tag color={EINV_COLOR[v]} title={r.einvMessage ?? undefined}>{t(`ngpack.st_${v}`)}</Tag> },
            { title: t('ngpack.einvIrn'), dataIndex: 'einvIrn', render: (v: string | null) => v ?? '-' },
            { title: t('ngpack.einvDocStatus'), dataIndex: 'status', width: 100, render: (v: string) => <DocStatusTag status={v} /> },
          ]}
        />
      </Card>
    </Space>
  );
}
