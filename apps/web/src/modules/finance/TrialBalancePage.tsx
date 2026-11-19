// 科目余额表:按帐套 + 期间汇总已审核/已推送凭证,公司帐套可归集下级项目帐套
import { DownloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, DatePicker, Select, Space, Switch, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { money, Named, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface BookRow extends Named { id: string; code: string; type: 'company' | 'project'; isDefault: boolean }
interface TbRow extends Named { code: string; direction: 'debit' | 'credit'; category: string; opening: number; debit: number; credit: number; closing: number }
interface TbResult { bookIds: string[]; rows: TbRow[]; total: { debit: number; credit: number } }

const RED = '#ff4d4f';
const amount = (v: number) => <span style={{ color: v < 0 ? RED : undefined }}>{money(v)}</span>;

export default function TrialBalancePage() {
  const { t } = useTranslation();
  const md = useMasterdata();
  const [bookId, setBookId] = useState<string>();
  const [period, setPeriod] = useState(dayjs().format('YYYY-MM'));
  const [includeChildren, setIncludeChildren] = useState(true);
  const [projectId, setProjectId] = useState<string>();

  const books = useApi(() => api<BookRow[]>('/finance/books'), []);
  const book = books.data?.find((b) => b.id === bookId);
  const isCompany = book?.type === 'company';

  // 默认选中默认帐套(没有则第一个)
  useEffect(() => {
    if (!bookId && books.data?.length) setBookId((books.data.find((b) => b.isDefault) ?? books.data[0]).id);
  }, [books.data, bookId]);

  const { data, loading } = useApi(
    () => (bookId
      ? api<TbResult>('/finance/trial-balance', { query: { bookId, period, includeChildren: isCompany && includeChildren ? 1 : 0, projectId } })
      : Promise.resolve(undefined)),
    [bookId, period, includeChildren, projectId, isCompany],
  );

  const dirText = (d: string) => (d === 'debit' ? t('tb.debitDir') : t('tb.creditDir'));

  const columns: ColumnsType<TbRow> = [
    { title: t('tb.code'), dataIndex: 'code', width: 130 },
    {
      title: t('tb.name'), ellipsis: true,
      // 按编码层级缩进:1002 → 0 级,1221.01 → 1 级
      render: (_, r) => <span style={{ paddingLeft: r.code.includes('.') ? 16 : 0 }}>{pickName(r)}</span>,
    },
    { title: t('tb.direction'), width: 70, align: 'center', render: (_, r) => dirText(r.direction) },
    { title: t('tb.opening'), dataIndex: 'opening', width: 150, align: 'right', render: amount },
    { title: t('tb.debit'), dataIndex: 'debit', width: 150, align: 'right', render: amount },
    { title: t('tb.credit'), dataIndex: 'credit', width: 150, align: 'right', render: amount },
    { title: t('tb.closing'), dataIndex: 'closing', width: 150, align: 'right', render: amount },
  ];

  /** 前端按当前数据生成 CSV(带 BOM,Excel 打开中文不乱码) */
  const exportCsv = () => {
    if (!data) return;
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const head = [t('tb.code'), t('tb.name'), t('tb.direction'), t('tb.opening'), t('tb.debit'), t('tb.credit'), t('tb.closing')];
    const lines = [head, ...data.rows.map((r) => [r.code, pickName(r), dirText(r.direction), r.opening, r.debit, r.credit, r.closing]),
      [t('tb.total'), '', '', '', data.total.debit, data.total.credit, '']].map((row) => row.map(esc).join(','));
    const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `科目余额表-${book?.code ?? ''}-${period}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const unbalanced = !!data && Math.abs(data.total.debit - data.total.credit) > 0.005;

  return (
    <Card size="small" title={t('tb.title')} extra={<Button icon={<DownloadOutlined />} disabled={!data} onClick={exportCsv}>{t('tb.exportCsv')}</Button>}>
      <Alert type="info" showIcon className="mb-3" title={t('tb.note')} />
      <Space wrap className="mb-3">
        <Select
          showSearch optionFilterProp="label" style={{ width: 260 }} placeholder={t('tb.book')} value={bookId}
          onChange={setBookId} options={(books.data ?? []).map((b) => ({ value: b.id, label: `${b.code} ${pickName(b)}` }))}
        />
        <DatePicker picker="month" allowClear={false} value={dayjs(period + '-01')} onChange={(d) => d && setPeriod(d.format('YYYY-MM'))} />
        <Space>
          <Switch checked={isCompany && includeChildren} disabled={!isCompany} onChange={setIncludeChildren} />
          <span>{t('tb.includeChildren')}</span>
        </Space>
        <Select
          allowClear showSearch optionFilterProp="label" style={{ width: 280 }} placeholder={t('tb.project')} value={projectId}
          onChange={setProjectId} options={(md?.projects ?? []).map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }))}
        />
      </Space>
      <Table<TbRow>
        rowKey="code" size="middle" bordered loading={loading} dataSource={data?.rows} columns={columns} pagination={false}
        scroll={{ x: 'max-content' }}
        summary={() => data && (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={5}><b>{t('tb.total')}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={1} align="right"><b style={unbalanced ? { color: RED } : undefined}>{money(data.total.debit)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={2} align="right"><b style={unbalanced ? { color: RED } : undefined}>{money(data.total.credit)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={3} align="right">{unbalanced && <span style={{ color: RED }}>{t('tb.unbalanced')}</span>}</Table.Summary.Cell>
          </Table.Summary.Row>
        )}
      />
    </Card>
  );
}
