// 出纳管理:资金日报 / 日记账 / 银行对账 / 余额调节表
// 资金日报点账户进入该账户日记账;银行对账与余额调节表只对银行账户
import { Alert, Card, DatePicker, Empty, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { BankRecPanel, ReconciliationPanel } from './BankRecPanel';

export interface FundRow {
  id: string; code: string; nameZh: string; nameEn: string; kind: 'bank' | 'cash'; bankName: string | null; accountNo: string | null; currency: string;
  glAccountCode: string; opening: number; income: number; expense: number; closing: number; closingBase: number; unmatchedStatements: number;
}
interface JournalRow {
  id: string; date: string; voucherNo: string; summary: string; oppAccounts: string; partner: { nameZh: string; nameEn: string } | null;
  income: number; expense: number; balance: number; matched: boolean;
}
interface Journal { opening: number; income: number; expense: number; closing: number; rows: JournalRow[]; truncated: boolean; account: { kind: string; currency: string } }

const RED = '#ff4d4f';
export const amt = (v?: number | null) => (v === undefined || v === null ? '' : v === 0 ? '' : <span style={{ color: v < 0 ? RED : undefined }}>{money(v)}</span>);
const amt0 = (v: number) => <span style={{ color: v < 0 ? RED : undefined }}>{money(v)}</span>;

export default function CashierPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [tab, setTab] = useState('fund');
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [bankId, setBankId] = useState<string>();
  const q = { from: range[0].format('YYYY-MM-DD'), to: range[1].format('YYYY-MM-DD') };

  // 资金日报同时提供账户列表(只含启用账户)
  const fund = useApi(() => api<{ rows: FundRow[]; totalBase: number }>('/finance/cashier/fund-report', { query: q }), [q.from, q.to]);
  const accounts = fund.data?.rows ?? [];
  const current = accounts.find((a) => a.id === bankId);
  const journal = useApi(
    () => (tab === 'journal' && bankId ? api<Journal>(`/finance/cashier/${bankId}/journal`, { query: q }) : Promise.resolve(undefined)),
    [tab, bankId, q.from, q.to],
  );

  const accLabel = (a: FundRow) => `${a.code} ${pickName(a)} · ${a.currency}`;
  const accountSelect = (bankOnly: boolean) => (
    <Select
      style={{ width: 300 }} placeholder={t('cash.pickAccount')} value={bankId} onChange={setBankId} showSearch optionFilterProp="label"
      options={accounts.filter((a) => !bankOnly || a.kind === 'bank').map((a) => ({ value: a.id, label: accLabel(a) }))}
    />
  );
  const rangePicker = <DatePicker.RangePicker allowClear={false} value={range} onChange={(v) => v?.[0] && v[1] && setRange([v[0], v[1]])} />;

  const fundCols: ColumnsType<FundRow> = [
    {
      title: t('cash.account'), render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Typography.Link onClick={() => { setBankId(r.id); setTab('journal'); }}>{r.code} {pickName(r)}</Typography.Link>
          {r.accountNo && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.bankName} {r.accountNo}</Typography.Text>}
        </Space>
      ),
    },
    { title: t('cash.glAccount'), dataIndex: 'glAccountCode', width: 110 },
    { title: t('cash.currency'), width: 110, render: (_, r) => <Space size={4}><Tag color={r.kind === 'bank' ? 'blue' : 'gold'}>{t(`cash.kind.${r.kind}`)}</Tag>{r.currency}</Space> },
    { title: t('cash.opening'), dataIndex: 'opening', align: 'right', width: 140, render: amt0 },
    { title: t('cash.income'), dataIndex: 'income', align: 'right', width: 140, render: amt },
    { title: t('cash.expense'), dataIndex: 'expense', align: 'right', width: 140, render: amt },
    { title: t('cash.closing'), dataIndex: 'closing', align: 'right', width: 140, render: (v: number) => <b>{amt0(v)}</b> },
    { title: t('cash.closingBase'), dataIndex: 'closingBase', align: 'right', width: 140, render: amt0 },
    {
      title: t('cash.unmatched'), dataIndex: 'unmatchedStatements', align: 'right', width: 110,
      render: (v: number, r) => (r.kind === 'bank' && v ? <Typography.Link onClick={() => { setBankId(r.id); setTab('rec'); }}>{v}</Typography.Link> : ''),
    },
  ];

  const jCols: ColumnsType<JournalRow> = [
    { title: t('cash.date'), dataIndex: 'date', width: 105 },
    { title: t('cash.voucherNo'), width: 190, render: (_, r) => <Typography.Link onClick={() => navigate('/finance/vouchers')}>{r.voucherNo}</Typography.Link> },
    { title: t('cash.summary'), dataIndex: 'summary' },
    { title: t('cash.oppAccount'), dataIndex: 'oppAccounts', width: 140 },
    { title: t('cash.partner'), width: 160, render: (_, r) => (r.partner ? pickName(r.partner) : '') },
    { title: t('cash.income'), dataIndex: 'income', align: 'right', width: 130, render: amt },
    { title: t('cash.expense'), dataIndex: 'expense', align: 'right', width: 130, render: amt },
    { title: t('cash.balance'), dataIndex: 'balance', align: 'right', width: 140, render: amt0 },
    ...(journal.data?.account.kind === 'bank'
      ? [{ title: t('cash.status'), width: 80, render: (_: unknown, r: JournalRow) => (r.matched ? <Tag color="green">{t('cash.matched')}</Tag> : <Tag>{t('cash.notMatched')}</Tag>) }]
      : []),
  ];

  const needAccount = (bankOnly: boolean, node: React.ReactNode) => {
    if (!accounts.length && !fund.loading) return <Empty description={t('cash.noAccount')} />;
    if (!current) return <Empty description={t('cash.pickAccount')} />;
    if (bankOnly && current.kind !== 'bank') return <Empty description={t('cash.bankOnly')} />;
    return node;
  };

  return (
    <Card size="small" title={t('menu.cashier')}>
      <Tabs
        activeKey={tab} onChange={setTab}
        items={[
          {
            key: 'fund', label: t('cash.tabFund'),
            children: (
              <>
                <Space wrap className="mb-3">{rangePicker}</Space>
                <Table<FundRow>
                  rowKey="id" size="small" loading={fund.loading} dataSource={accounts} columns={fundCols} pagination={false} scroll={{ x: 1100 }}
                  locale={{ emptyText: <Empty description={t('cash.noAccount')} /> }}
                  summary={() => !!accounts.length && (
                    <Table.Summary.Row>
                      <Table.Summary.Cell index={0} colSpan={7}><b>{t('cash.totalBase')}</b></Table.Summary.Cell>
                      <Table.Summary.Cell index={1} align="right"><b>{money(fund.data?.totalBase ?? 0)}</b></Table.Summary.Cell>
                      <Table.Summary.Cell index={2} />
                    </Table.Summary.Row>
                  )}
                />
                <Typography.Paragraph type="secondary" className="mt-2 mb-0" style={{ fontSize: 12 }}>{t('cash.fundNote')}</Typography.Paragraph>
              </>
            ),
          },
          {
            key: 'journal', label: t('cash.tabJournal'),
            children: (
              <>
                <Space wrap className="mb-3">{accountSelect(false)}{rangePicker}</Space>
                {needAccount(false, (
                  <>
                    <Table<JournalRow>
                      rowKey="id" size="small" loading={journal.loading} dataSource={journal.data?.rows} columns={jCols} pagination={false} scroll={{ x: 1200 }}
                      title={() => journal.data && <span>{t('cash.opening')}:<b>{money(journal.data.opening)}</b> {current?.currency}</span>}
                      summary={() => journal.data && (
                        <Table.Summary.Row>
                          <Table.Summary.Cell index={0} colSpan={5}><b>{t('cash.periodTotal')}</b></Table.Summary.Cell>
                          <Table.Summary.Cell index={1} align="right"><b>{money(journal.data.income)}</b></Table.Summary.Cell>
                          <Table.Summary.Cell index={2} align="right"><b>{money(journal.data.expense)}</b></Table.Summary.Cell>
                          <Table.Summary.Cell index={3} align="right"><b>{money(journal.data.closing)}</b></Table.Summary.Cell>
                          {journal.data.account.kind === 'bank' && <Table.Summary.Cell index={4} />}
                        </Table.Summary.Row>
                      )}
                    />
                    {journal.data?.truncated && <Alert type="warning" showIcon className="mt-2" message={t('cash.truncated')} />}
                  </>
                ))}
              </>
            ),
          },
          {
            key: 'rec', label: t('cash.tabRec'),
            children: (
              <>
                <Space wrap className="mb-3">{accountSelect(true)}</Space>
                {needAccount(true, <BankRecPanel bankId={bankId!} onChanged={fund.reload} />)}
              </>
            ),
          },
          {
            key: 'adjust', label: t('cash.tabAdjust'),
            children: (
              <>
                <Space wrap className="mb-3">{accountSelect(true)}</Space>
                {needAccount(true, <ReconciliationPanel bankId={bankId!} />)}
              </>
            ),
          },
        ]}
      />
    </Card>
  );
}
