// 账簿查询:科目汇总表(期间范围,含上级科目汇总)/ 明细账(逐笔余额、本月合计、本年累计)/ 辅助余额表(按往来 / 项目 / 部门 / 员工 / 合同)
// 科目汇总表点末级科目进入明细账;明细账点凭证号打开凭证管理
import { Button, Card, DatePicker, Empty, Select, Space, Switch, Table, Tabs, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { CatalogPicker } from '../../components/CatalogPicker';
import { money, pickName } from '../../utils/format';
import { refLabel, useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { AuxKey, BookSelect, useAccounts, useBooks } from './glShared';

interface SumRow { code: string; nameZh: string; nameEn: string; direction: string; isLeaf: boolean; level: number; opening: number; debit: number; credit: number; closing: number }
interface DetailRow { kind: 'opening' | 'line' | 'month' | 'ytd'; period: string; date?: string; voucherNo?: string; summary: string; debit?: number; credit?: number; balance: number; currency?: string; origAmount?: number }
interface AuxRow { key: string | null; opening: number; debit: number; credit: number; closing: number }

const RED = '#ff4d4f';
const amt = (v?: number) => (v === undefined || v === null ? '' : <span style={{ color: v < 0 ? RED : undefined }}>{money(v)}</span>);
const DIMS: { key: AuxKey; ref: 'partner' | 'project' | 'dept' | 'user' | null }[] = [
  { key: 'partnerId', ref: 'partner' }, { key: 'projectId', ref: 'project' }, { key: 'deptId', ref: 'dept' }, { key: 'employeeId', ref: 'user' }, { key: 'contractCode', ref: null },
];

export default function LedgerPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const md = useMasterdata();
  const acc = useAccounts();
  const [bookId, setBookId] = useState<string>();
  const books = useBooks((id) => setBookId((v) => v ?? id));
  const book = books.data?.find((b) => b.id === bookId);
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('year'), dayjs()]);
  const [children, setChildren] = useState(false);
  const [tab, setTab] = useState('summary');
  const [account, setAccount] = useState<string>();
  const [dim, setDim] = useState<AuxKey>('partnerId');
  const q = bookId ? { bookId, from: range[0].format('YYYY-MM'), to: range[1].format('YYYY-MM'), includeChildren: book?.type === 'company' && children ? 1 : 0 } : null;
  const key = JSON.stringify(q);

  const summary = useApi(() => (q && tab === 'summary' ? api<{ rows: SumRow[]; total: { debit: number; credit: number } }>('/finance/ledger/summary', { query: q }) : Promise.resolve(undefined)), [key, tab]);
  const detail = useApi(() => (q && tab === 'detail' && account ? api<{ rows: DetailRow[]; truncated: boolean }>('/finance/ledger/detail', { query: { ...q, accountCode: account } }) : Promise.resolve(undefined)), [key, tab, account]);
  const aux = useApi(() => (q && tab === 'aux' && account ? api<{ rows: AuxRow[] }>('/finance/ledger/aux', { query: { ...q, accountCode: account, dim } }) : Promise.resolve(undefined)), [key, tab, account, dim]);

  const sumCols: ColumnsType<SumRow> = [
    {
      title: t('vch.account'), render: (_, r) => (
        <span style={{ paddingLeft: (r.level - 1) * 16, fontWeight: r.isLeaf ? undefined : 600 }}>
          {r.isLeaf ? <Typography.Link onClick={() => { setAccount(r.code); setTab('detail'); }}>{r.code}</Typography.Link> : r.code} {pickName(r)}
        </span>
      ),
    },
    { title: t('gl.direction'), width: 60, render: (_, r) => t(`gl.dir.${r.direction}`) },
    { title: t('gl.opening'), dataIndex: 'opening', align: 'right', width: 140, render: amt },
    { title: t('vch.debit'), dataIndex: 'debit', align: 'right', width: 140, render: amt },
    { title: t('vch.credit'), dataIndex: 'credit', align: 'right', width: 140, render: amt },
    { title: t('gl.closing'), dataIndex: 'closing', align: 'right', width: 140, render: amt },
  ];
  const detCols: ColumnsType<DetailRow> = [
    { title: t('vch.date'), width: 105, render: (_, r) => (r.kind === 'line' ? r.date : r.period) },
    { title: t('vch.voucherNo'), width: 190, render: (_, r) => (r.voucherNo ? <Typography.Link onClick={() => navigate('/finance/vouchers')}>{r.voucherNo}</Typography.Link> : '') },
    { title: t('vch.summary'), render: (_, r) => (r.kind === 'line' ? r.summary : <b>{t(`gl.row.${r.kind}`)}</b>) },
    { title: t('vch.currency'), width: 130, render: (_, r) => (r.currency && r.currency !== 'CNY' ? `${r.currency} ${money(r.origAmount ?? 0)}` : '') },
    { title: t('vch.debit'), dataIndex: 'debit', align: 'right', width: 130, render: amt },
    { title: t('vch.credit'), dataIndex: 'credit', align: 'right', width: 130, render: amt },
    { title: t('gl.balance'), dataIndex: 'balance', align: 'right', width: 140, render: amt },
  ];
  const curDim = DIMS.find((d) => d.key === dim)!;
  const auxCols: ColumnsType<AuxRow> = [
    { title: t(`gl.aux.${dim}`), render: (_, r) => (r.key ? (curDim.ref ? refLabel(md, curDim.ref, r.key) : r.key) : <span className="text-gray-400">{t('gl.noAux')}</span>) },
    { title: t('gl.opening'), dataIndex: 'opening', align: 'right', width: 140, render: amt },
    { title: t('vch.debit'), dataIndex: 'debit', align: 'right', width: 140, render: amt },
    { title: t('vch.credit'), dataIndex: 'credit', align: 'right', width: 140, render: amt },
    { title: t('gl.closing'), dataIndex: 'closing', align: 'right', width: 140, render: amt },
  ];
  const accountPicker = (
    <CatalogPicker style={{ width: 280 }} placeholder={t('vch.account')} title={t('catalog.account')} items={acc.allItems} value={account ?? null} onChange={(v) => setAccount(v ?? undefined)} />
  );

  return (
    <Card size="small" title={t('menu.ledger')}>
      <Space wrap className="mb-3">
        <BookSelect books={books.data} value={bookId} onChange={setBookId} />
        <DatePicker.RangePicker picker="month" allowClear={false} value={range} onChange={(v) => v?.[0] && v[1] && setRange([v[0], v[1]])} />
        {book?.type === 'company' && <span>{t('gl.includeChildren')} <Switch size="small" checked={children} onChange={setChildren} /></span>}
      </Space>
      <Tabs
        activeKey={tab} onChange={setTab}
        items={[
          {
            key: 'summary', label: t('gl.tabSummary'),
            children: (
              <Table<SumRow>
                rowKey="code" size="small" loading={summary.loading} dataSource={summary.data?.rows} columns={sumCols} pagination={false} scroll={{ x: 900 }}
                summary={() => summary.data && (
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0} colSpan={3}><b>{t('vch.total')}</b></Table.Summary.Cell>
                    <Table.Summary.Cell index={1} align="right"><b>{money(summary.data.total.debit)}</b></Table.Summary.Cell>
                    <Table.Summary.Cell index={2} align="right"><b>{money(summary.data.total.credit)}</b></Table.Summary.Cell>
                    <Table.Summary.Cell index={3} />
                  </Table.Summary.Row>
                )}
              />
            ),
          },
          {
            key: 'detail', label: t('gl.tabDetail'),
            children: (
              <>
                <Space className="mb-2">{accountPicker}</Space>
                {!account ? <Empty description={t('gl.pickAccount')} /> : (
                  <Table<DetailRow>
                    rowKey={(_, i) => String(i)} size="small" loading={detail.loading} dataSource={detail.data?.rows} columns={detCols} pagination={false} scroll={{ x: 900 }}
                    onRow={(r) => ({ style: r.kind !== 'line' ? { background: 'var(--erp-section-bg)' } : undefined })}
                  />
                )}
              </>
            ),
          },
          {
            key: 'aux', label: t('gl.tabAux'),
            children: (
              <>
                <Space className="mb-2">
                  {accountPicker}
                  <Select style={{ width: 160 }} value={dim} onChange={setDim} options={DIMS.map((d) => ({ value: d.key, label: t(`gl.aux.${d.key}`) }))} />
                </Space>
                {!account ? <Empty description={t('gl.pickAccount')} /> : (
                  <Table<AuxRow> rowKey={(r) => r.key ?? '-'} size="small" loading={aux.loading} dataSource={aux.data?.rows} columns={auxCols} pagination={false} />
                )}
              </>
            ),
          },
        ]}
      />
      {tab === 'detail' && detail.data?.truncated && <Typography.Text type="warning">{t('gl.truncated')}</Typography.Text>}
      {tab !== 'summary' && <Button type="link" onClick={() => setTab('summary')}>{t('gl.backSummary')}</Button>}
    </Card>
  );
}
