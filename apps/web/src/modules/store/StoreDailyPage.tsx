// 门店日报:已审批的销售日结单与会员储值单,按门店 × 营业日汇总(本位币):营业额、不含税收入、税额、成本、毛利、各收款渠道、储值实收
import { DatePicker, Card, Select, Space, Switch, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Named { id: string; code: string; nameZh: string; nameEn: string }
interface Row {
  storeId: string; date: string; count: number; gross: string; net: string; tax: string; cost: string; margin: string; marginRate: string | null; topup: string;
  channels: Record<string, string>;
}
interface Daily { stores: Named[]; channels: Named[]; rows: Row[] }

export default function StoreDailyPage() {
  const { t } = useTranslation();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [storeId, setStoreId] = useState<string>();
  // 默认只看在用门店;打开后含已停用门店(查历史)
  const [all, setAll] = useState(false);
  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');
  const { data, loading } = useApi(() => api<Daily>('/store/daily', { query: { from, to, storeId, all: all ? '1' : undefined } }), [from, to, storeId, all]);

  // 只显示期间内出现过的收款渠道
  const used = (data?.channels ?? []).filter((c) => data?.rows.some((r) => r.channels[c.id]));
  const storeName = (id: string) => { const s = data?.stores.find((x) => x.id === id); return s ? `${s.code} ${pickName(s)}` : id; };
  const sum = (k: keyof Row) => (data?.rows ?? []).reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const num = (v: string | number) => money(v);
  const columns: ColumnsType<Row> = [
    { title: t('store.date'), dataIndex: 'date', width: 110, fixed: 'left' },
    { title: t('store.store'), dataIndex: 'storeId', width: 180, render: storeName },
    { title: t('store.count'), dataIndex: 'count', width: 70, align: 'right' },
    { title: t('store.gross'), dataIndex: 'gross', width: 130, align: 'right', render: num },
    { title: t('store.net'), dataIndex: 'net', width: 130, align: 'right', render: num },
    { title: t('store.tax'), dataIndex: 'tax', width: 110, align: 'right', render: num },
    { title: t('store.cost'), dataIndex: 'cost', width: 120, align: 'right', render: num },
    { title: t('store.margin'), dataIndex: 'margin', width: 120, align: 'right', render: num },
    { title: t('store.marginRate'), dataIndex: 'marginRate', width: 90, align: 'right', render: (v: string | null) => (v === null ? '—' : `${v}%`) },
    ...used.map((c) => ({ title: pickName(c), key: c.id, width: 120, align: 'right' as const, render: (_: unknown, r: Row) => (r.channels[c.id] ? num(r.channels[c.id]) : '—') })),
    { title: t('store.topup'), dataIndex: 'topup', width: 120, align: 'right', render: (v: string) => (Number(v) ? num(v) : '—') },
  ];
  const net = sum('net');
  const margin = sum('margin');

  return (
    <Card
      size="small" title={t('nav.storeDaily')}
      extra={(
        <Space wrap>
          <Switch size="small" checked={all} onChange={setAll} /> <span>{t('store.withInactive')}</span>
          <Select allowClear size="small" style={{ width: 200 }} placeholder={t('store.allStores')} value={storeId} onChange={setStoreId}
            options={(data?.stores ?? []).map((s) => ({ value: s.id, label: `${s.code} ${pickName(s)}` }))} />
          <DatePicker.RangePicker size="small" value={range} allowClear={false} onChange={(v) => v?.[0] && v[1] && setRange([v[0], v[1]])} />
        </Space>
      )}
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('store.dailyTip')}</Typography.Paragraph>
      {/* 手机宽度:表格整体横向滚动,日期列固定 */}
      <Table
        size="small" rowKey={(r) => `${r.storeId}|${r.date}`} loading={loading} dataSource={data?.rows} columns={columns}
        scroll={{ x: 1200 + used.length * 120 }} pagination={{ pageSize: 31, hideOnSinglePage: true }}
        summary={() => (data?.rows.length ? (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={2}><b>{t('store.total')}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={2} align="right">{sum('count')}</Table.Summary.Cell>
            <Table.Summary.Cell index={3} align="right"><b>{num(sum('gross'))}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={4} align="right">{num(net)}</Table.Summary.Cell>
            <Table.Summary.Cell index={5} align="right">{num(sum('tax'))}</Table.Summary.Cell>
            <Table.Summary.Cell index={6} align="right">{num(sum('cost'))}</Table.Summary.Cell>
            <Table.Summary.Cell index={7} align="right"><b>{num(margin)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={8} align="right">{net > 0 ? `${((margin / net) * 100).toFixed(1)}%` : '—'}</Table.Summary.Cell>
            {used.map((c, i) => (
              <Table.Summary.Cell key={c.id} index={9 + i} align="right">{num((data?.rows ?? []).reduce((s, r) => s + Number(r.channels[c.id] ?? 0), 0))}</Table.Summary.Cell>
            ))}
            <Table.Summary.Cell index={9 + used.length} align="right">{num(sum('topup'))}</Table.Summary.Cell>
          </Table.Summary.Row>
        ) : null)}
      />
    </Card>
  );
}
