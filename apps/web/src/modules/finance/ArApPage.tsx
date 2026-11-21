// 往来核销与账龄:账龄分析(按往来单位 / 员工分段,可导出)+ 核销工作台(自动 / 手工 / 部分核销、取消核销)
import { Alert, App, Button, Card, Col, Collapse, DatePicker, Empty, Input, InputNumber, Popconfirm, Row, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, download } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

type Dim = 'partnerId' | 'employeeId';
interface ArapAccount { code: string; nameZh: string; nameEn: string; direction: string; dim: Dim }
interface AgingRow { dimValue: string; name: { code: string; nameZh: string; nameEn: string } | null; balance: number; buckets: number[]; unapplied: number; oldest: string | null }
interface Aging { buckets: number[]; rows: AgingRow[]; total: { balance: number; buckets: number[]; unapplied: number } }
interface Item { id: string; date: string; voucherNo: string; sourceNo: string; summary: string; contractCode: string | null; side: 'inc' | 'dec'; amount: number; settled: number; open: number }
interface Settlement { id: string; amount: number; auto: boolean; createdAt: string; lines: { id: string; amount: number; summary: string; voucherNo: string; date: string }[] }

const r2 = (v: number) => Math.round(v * 100) / 100;
const amt = (v: number) => (v ? <span style={{ color: v < 0 ? '#ff4d4f' : undefined }}>{money(v)}</span> : '');

export default function ArApPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('aging');
  const accounts = useApi(() => api<ArapAccount[]>('/finance/arap/accounts'), []);
  const [code, setCode] = useState('1122');
  const account = accounts.data?.find((a) => a.code === code);
  const [dimValue, setDimValue] = useState<string>();
  useEffect(() => setDimValue(undefined), [code]);

  const accountSelect = (
    <Select
      style={{ width: 300 }} value={code} onChange={setCode} showSearch optionFilterProp="label" loading={accounts.loading}
      options={(accounts.data ?? []).map((a) => ({ value: a.code, label: `${a.code} ${pickName(a)}` }))}
    />
  );

  return (
    <Card size="small" title={t('menu.arap')}>
      <Tabs
        activeKey={tab} onChange={setTab}
        items={[
          { key: 'aging', label: t('arap.tabAging'), children: <AgingPanel code={code} accountSelect={accountSelect} onPick={(v) => { setDimValue(v); setTab('settle'); }} /> },
          {
            key: 'settle', label: t('arap.tabSettle'),
            children: account ? <SettlePanel account={account} accountSelect={accountSelect} dimValue={dimValue} setDimValue={setDimValue} /> : <Empty />,
          },
        ]}
      />
    </Card>
  );
}

function AgingPanel({ code, accountSelect, onPick }: { code: string; accountSelect: React.ReactNode; onPick: (v: string) => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [asOf, setAsOf] = useState<Dayjs>(dayjs());
  const [bucketText, setBucketText] = useState('30,60,90,180,365');
  const [buckets, setBuckets] = useState('30,60,90,180,365');
  const q = { accountCode: code, asOf: asOf.format('YYYY-MM-DD'), buckets };
  const aging = useApi(() => api<Aging>('/finance/arap/aging', { query: q }), [code, q.asOf, buckets]);
  const segs = aging.data?.buckets ?? [];
  const labels = segs.map((b, i) => t('arap.seg', { from: i ? segs[i - 1] + 1 : 0, to: b })).concat(segs.length ? [t('arap.segOver', { d: segs[segs.length - 1] })] : []);
  const applyBuckets = () => {
    const list = bucketText.split(/[,，\s]+/).filter(Boolean).map(Number);
    if (!list.length || list.some((x, i) => !Number.isInteger(x) || x <= 0 || (i > 0 && x <= list[i - 1]))) { message.error(t('arap.bucketInvalid')); return; }
    setBuckets(list.join(','));
  };

  const cols: ColumnsType<AgingRow> = [
    {
      title: t('arap.party'), fixed: 'left', width: 240,
      render: (_, r) => <Typography.Link onClick={() => onPick(r.dimValue)}>{r.name ? `${r.name.code} ${pickName(r.name)}` : r.dimValue}</Typography.Link>,
    },
    { title: t('arap.balance'), dataIndex: 'balance', align: 'right', width: 130, render: (v: number) => <b>{amt(v)}</b> },
    ...labels.map((l, k) => ({
      title: l, key: `b${k}`, align: 'right' as const, width: 120,
      render: (_: unknown, r: AgingRow) => <span style={{ color: k >= 3 && r.buckets[k] ? '#d4380d' : undefined }}>{r.buckets[k] ? money(r.buckets[k]) : ''}</span>,
    })),
    { title: t('arap.unapplied'), dataIndex: 'unapplied', align: 'right', width: 130, render: (v: number) => amt(v) },
    { title: t('arap.oldest'), dataIndex: 'oldest', width: 110 },
  ];

  return (
    <>
      <Space wrap className="mb-3">
        {accountSelect}
        <span>{t('arap.asOf')}</span>
        <DatePicker allowClear={false} value={asOf} onChange={(v) => v && setAsOf(v)} />
        <span>{t('arap.buckets')}</span>
        <Input style={{ width: 180 }} value={bucketText} onChange={(e) => setBucketText(e.target.value)} onPressEnter={applyBuckets} onBlur={applyBuckets} />
        <Button onClick={() => download(`/finance/arap/aging/export?${new URLSearchParams(q)}`, `aging-${code}-${q.asOf}.xlsx`).catch((e) => message.error(String(e)))}>{t('arap.export')}</Button>
      </Space>
      <Table<AgingRow>
        rowKey="dimValue" size="small" loading={aging.loading} dataSource={aging.data?.rows} columns={cols} pagination={false} scroll={{ x: 1200 }}
        summary={() => aging.data && aging.data.rows.length > 0 && (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0}><b>{t('arap.total')}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={1} align="right"><b>{money(aging.data.total.balance)}</b></Table.Summary.Cell>
            {aging.data.total.buckets.map((v, k) => <Table.Summary.Cell key={k} index={2 + k} align="right"><b>{v ? money(v) : ''}</b></Table.Summary.Cell>)}
            <Table.Summary.Cell index={99} align="right"><b>{aging.data.total.unapplied ? money(aging.data.total.unapplied) : ''}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={100} />
          </Table.Summary.Row>
        )}
      />
      <Typography.Paragraph type="secondary" className="mt-2 mb-0" style={{ fontSize: 12 }}>{t('arap.agingNote')}</Typography.Paragraph>
    </>
  );
}

function SettlePanel({ account, accountSelect, dimValue, setDimValue }: {
  account: ArapAccount; accountSelect: React.ReactNode; dimValue?: string; setDimValue: (v?: string) => void;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Record<string, number>>({});
  const [showHistory, setShowHistory] = useState(false);
  const open = useApi(
    () => (dimValue ? api<{ increases: Item[]; decreases: Item[]; balance: number }>('/finance/arap/open', { query: { accountCode: account.code, dimValue } }) : Promise.resolve(undefined)),
    [account.code, dimValue],
  );
  const history = useApi(
    () => (dimValue && showHistory ? api<Settlement[]>('/finance/arap/history', { query: { accountCode: account.code, dimValue } }) : Promise.resolve(undefined)),
    [account.code, dimValue, showHistory],
  );
  useEffect(() => setSel({}), [account.code, dimValue]);

  const options = useMemo(() => (account.dim === 'partnerId'
    ? (md?.partners ?? []).map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }))
    : (md?.users ?? []).map((u) => ({ value: u.id, label: `${u.username} ${pickName(u)}` }))), [md, account.dim]);

  const sumSide = (list?: Item[]) => r2((list ?? []).reduce((s, x) => s + (sel[x.id] ?? 0), 0));
  const incSum = sumSide(open.data?.increases);
  const decSum = sumSide(open.data?.decreases);
  const canSettle = incSum > 0 && incSum === decSum;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); setSel({}); await Promise.all([open.reload(), showHistory ? history.reload() : Promise.resolve()]); } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e));
    } finally { setBusy(false); }
  };
  const autoSettle = (all: boolean) => run(async () => {
    const r = await api<{ settlements: number; amount: number }>('/finance/arap/auto-settle', { method: 'POST', body: { accountCode: account.code, dimValue: all ? undefined : dimValue } });
    message.success(t('arap.autoDone', { n: r.settlements, amount: money(r.amount) }));
  });

  const cols = (title: string): ColumnsType<Item> => [
    { title: t('arap.date'), dataIndex: 'date', width: 100 },
    { title: title, render: (_, r) => <Space orientation="vertical" size={0}><span>{r.summary}</span><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.voucherNo}{r.contractCode ? ` · ${r.contractCode}` : ''}</Typography.Text></Space> },
    { title: t('arap.amount'), dataIndex: 'amount', align: 'right', width: 110, render: (v: number) => money(v) },
    { title: t('arap.open'), dataIndex: 'open', align: 'right', width: 110, render: (v: number) => money(v) },
    {
      title: t('arap.apply'), width: 140, align: 'right',
      render: (_, r) => (sel[r.id] !== undefined
        ? <InputNumber size="small" min={0.01} max={r.open} precision={2} value={sel[r.id]} onChange={(v) => setSel((s) => ({ ...s, [r.id]: Number(v ?? 0) }))} style={{ width: 120 }} />
        : ''),
    },
  ];
  const rowSelection = (list?: Item[]) => ({
    selectedRowKeys: (list ?? []).filter((x) => sel[x.id] !== undefined).map((x) => x.id),
    onChange: (keys: React.Key[]) => setSel((s) => {
      const next = { ...s };
      for (const x of list ?? []) {
        if (keys.includes(x.id)) next[x.id] ??= x.open; else delete next[x.id];
      }
      return next;
    }),
  });

  return (
    <>
      <Space wrap className="mb-3">
        {accountSelect}
        <Select
          style={{ width: 300 }} placeholder={t(account.dim === 'partnerId' ? 'arap.pickPartner' : 'arap.pickEmployee')} value={dimValue} onChange={setDimValue}
          showSearch optionFilterProp="label" allowClear options={options}
        />
        <Button disabled={!dimValue} loading={busy} onClick={() => autoSettle(false)}>{t('arap.autoOne')}</Button>
        <Popconfirm title={t('arap.autoAllConfirm', { code: account.code })} onConfirm={() => autoSettle(true)}>
          <Button loading={busy}>{t('arap.autoAll')}</Button>
        </Popconfirm>
        <Button type="primary" disabled={!canSettle} loading={busy} onClick={() => run(async () => {
          await api('/finance/arap/settle', { method: 'POST', body: { accountCode: account.code, items: Object.entries(sel).map(([voucherLineId, amount]) => ({ voucherLineId, amount })) } });
          message.success(t('arap.settled'));
        })}>{t('arap.settleSelected')}</Button>
      </Space>
      <Alert type="info" showIcon className="mb-2" title={t('arap.settleHint')} />
      {!dimValue ? <Empty description={t(account.dim === 'partnerId' ? 'arap.pickPartner' : 'arap.pickEmployee')} /> : (
        <>
          <Space className="mb-2" size={24}>
            <span>{t('arap.balance')}:<b>{money(open.data?.balance ?? 0)}</b></span>
            {(incSum > 0 || decSum > 0) && <Tag color={canSettle ? 'green' : 'orange'}>{t('arap.selectedSum', { inc: money(incSum), dec: money(decSum) })}</Tag>}
          </Space>
          <Row gutter={12}>
            <Col xs={24} xl={12}>
              <Table<Item>
                rowKey="id" size="small" loading={open.loading} dataSource={open.data?.increases} columns={cols(t('arap.incSide'))} pagination={{ pageSize: 50, hideOnSinglePage: true }}
                rowSelection={rowSelection(open.data?.increases)} scroll={{ x: 640 }}
              />
            </Col>
            <Col xs={24} xl={12}>
              <Table<Item>
                rowKey="id" size="small" loading={open.loading} dataSource={open.data?.decreases} columns={cols(t('arap.decSide'))} pagination={{ pageSize: 50, hideOnSinglePage: true }}
                rowSelection={rowSelection(open.data?.decreases)} scroll={{ x: 640 }}
              />
            </Col>
          </Row>
          <Collapse
            className="mt-3" onChange={(k) => setShowHistory(k.length > 0)}
            items={[{
              key: 'h', label: t('arap.history'),
              children: (
                <Table<Settlement>
                  rowKey="id" size="small" loading={history.loading} dataSource={history.data} pagination={{ pageSize: 20, hideOnSinglePage: true }}
                  columns={[
                    { title: t('arap.lines'), render: (_, s) => s.lines.map((l) => <div key={l.id}>{l.date} {l.voucherNo} {l.summary} · {money(l.amount)}</div>) },
                    { title: t('arap.amount'), dataIndex: 'amount', align: 'right', width: 120, render: (v: number) => money(v) },
                    { title: t('arap.settledAt'), width: 170, render: (_, s) => <Space>{dayjs(s.createdAt).format('YYYY-MM-DD HH:mm')}<Tag>{s.auto ? t('arap.auto') : t('arap.manual')}</Tag></Space> },
                    {
                      title: '', width: 90, render: (_, s) => (
                        <Popconfirm title={t('arap.unsettleConfirm')} onConfirm={() => run(async () => { await api('/finance/arap/unsettle', { method: 'POST', body: { accountCode: account.code, ids: [s.id] } }); })}>
                          <Typography.Link>{t('arap.unsettle')}</Typography.Link>
                        </Popconfirm>
                      ),
                    },
                  ]}
                />
              ),
            }]}
          />
        </>
      )}
    </>
  );
}
