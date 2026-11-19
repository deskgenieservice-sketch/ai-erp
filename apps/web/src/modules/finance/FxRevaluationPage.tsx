// 期末调汇:选择帐套与期间,预览各外币货币性科目的原币余额、期末汇率、账面本位币余额与调整额,确认后生成调汇凭证(待审核)
import { SyncOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Empty, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { money, Named, pickName } from '../../utils/format';
import { refLabel, useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface BookRow extends Named { id: string; code: string; isDefault: boolean }
interface Row {
  accountCode: string; currency: string; projectId: string | null; partnerId: string | null; contractCode: string | null;
  orig: number; rate: number; base: number; target: number; diff: number;
}
interface Preview { existing: { id: string; voucherNo: string; status: string } | null; rows: Row[]; totalDiff: number }

export default function FxRevaluationPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const navigate = useNavigate();
  const md = useMasterdata();
  const books = useApi(() => api<BookRow[]>('/finance/books'), []);
  const [bookId, setBookId] = useState<string>();
  // 默认上个月
  const [period, setPeriod] = useState(dayjs().subtract(1, 'month').format('YYYY-MM'));
  const preview = useApi(
    () => (bookId ? api<Preview>('/finance/fx-revaluation/preview', { query: { bookId, period } }) : Promise.resolve(undefined)),
    [bookId, period],
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!bookId && books.data?.length) setBookId(books.data.find((b) => b.isDefault)?.id ?? books.data[0].id); }, [books.data, bookId]);

  const generate = async () => {
    if (!bookId) return;
    setBusy(true);
    try {
      const r = await api<{ ids: string[] }>('/finance/fx-revaluation', { method: 'POST', body: { bookId, period } });
      message.success(r.ids.length ? t('fx.generated') : t('fx.nothing'));
      await preview.reload();
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };

  const num = (v: number, d = 2) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const columns: ColumnsType<Row> = [
    { title: t('fx.account'), dataIndex: 'accountCode', width: 110 },
    { title: t('fx.currency'), dataIndex: 'currency', width: 80 },
    { title: t('fx.project'), width: 180, ellipsis: true, render: (_, r) => (r.projectId ? refLabel(md, 'project', r.projectId) : '—') },
    { title: t('fx.partner'), width: 180, ellipsis: true, render: (_, r) => (r.partnerId ? refLabel(md, 'partner', r.partnerId) : '—') },
    { title: t('fx.orig'), dataIndex: 'orig', align: 'right', width: 140, render: (v: number) => num(v) },
    { title: t('fx.rate'), dataIndex: 'rate', align: 'right', width: 100, render: (v: number) => num(v, 6) },
    { title: t('fx.base'), dataIndex: 'base', align: 'right', width: 140, render: (v: number) => money(v) },
    { title: t('fx.target'), dataIndex: 'target', align: 'right', width: 140, render: (v: number) => money(v) },
    { title: t('fx.diff'), dataIndex: 'diff', align: 'right', width: 130, render: (v: number) => <span style={{ color: v < 0 ? '#f5222d' : v > 0 ? '#389e0d' : undefined }}>{money(v)}</span> },
  ];

  const ex = preview.data?.existing;
  return (
    <Card size="small" title={<span><SyncOutlined /> {t('menu.fxRevaluation')}</span>}>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('fx.hint')}</Typography.Paragraph>
      <Space wrap className="mb-3">
        <Select style={{ width: 260 }} value={bookId} onChange={setBookId} options={(books.data ?? []).map((b) => ({ value: b.id, label: `${b.code} ${pickName(b)}` }))} />
        <DatePicker picker="month" allowClear={false} value={dayjs(`${period}-01`)} onChange={(d) => d && setPeriod(d.format('YYYY-MM'))} />
        {can('finance:voucher:manage') && (
          <Popconfirm title={t('fx.confirm')} onConfirm={generate} disabled={!!ex || !preview.data?.rows.some((r) => Math.abs(r.diff) >= 0.01)}>
            <Button type="primary" loading={busy} disabled={!!ex || !preview.data?.rows.some((r) => Math.abs(r.diff) >= 0.01)}>{t('fx.generate')}</Button>
          </Popconfirm>
        )}
      </Space>
      {ex && (
        <Alert
          className="mb-3" type="info" showIcon
          title={<span>{t('fx.existing')}<Typography.Link onClick={() => navigate('/finance/vouchers')}> {ex.voucherNo} </Typography.Link><Tag>{t(`vch.${ex.status}`)}</Tag></span>}
        />
      )}
      {!preview.data?.rows.length && !preview.loading ? <Empty description={t('fx.empty')} /> : (
        <Table<Row>
          rowKey={(r) => [r.accountCode, r.currency, r.projectId, r.partnerId, r.contractCode].join('|')} size="small" loading={preview.loading}
          dataSource={preview.data?.rows} columns={columns} pagination={false} scroll={{ x: 1200 }}
          summary={() => (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={8}><b>{t('fx.totalDiff')}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={1} align="right"><b>{money(preview.data?.totalDiff ?? 0)}</b></Table.Summary.Cell>
            </Table.Summary.Row>
          )}
        />
      )}
    </Card>
  );
}
