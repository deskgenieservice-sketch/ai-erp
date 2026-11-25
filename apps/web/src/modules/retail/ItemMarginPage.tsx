// 商品毛利:已审批日结单明细按门店 × 商品汇总(本位币):销量、营业额、不含税收入、成本、毛利、毛利率、让利、促销销量
import { Card, DatePicker, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Named { code: string; nameZh: string; nameEn: string }
interface Row { storeId: string; itemId: string; qty: string; gross: string; net: string; cost: string; margin: string; marginRate: string | null; discount: string; promoQty: string }
interface Resp { stores: (Named & { id: string })[]; items: Record<string, Named & { uom: string; isService: boolean }>; rows: Row[] }

export default function ItemMarginPage() {
  const { t } = useTranslation();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [storeId, setStoreId] = useState<string>();
  // 默认只看在用门店;打开后含已停用门店(查历史)
  const [all, setAll] = useState(false);
  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');
  const { data, loading } = useApi(() => api<Resp>('/retail/item-margin', { query: { from, to, storeId, all: all ? '1' : undefined } }), [from, to, storeId, all]);
  const storeName = (id: string) => { const s = data?.stores.find((x) => x.id === id); return s ? `${s.code} ${pickName(s)}` : id; };
  const sum = (k: keyof Row) => (data?.rows ?? []).reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const columns: ColumnsType<Row> = [
    {
      title: t('retail.item'), dataIndex: 'itemId', width: 240, fixed: 'left',
      render: (v: string) => { const it = data?.items[v]; return it ? <span>{it.code} {pickName(it)}{it.isService && <Tag className="ml-1">{t('retail.service')}</Tag>}</span> : v; },
    },
    { title: t('store.store'), dataIndex: 'storeId', width: 170, render: storeName },
    { title: t('retail.qty'), dataIndex: 'qty', width: 100, align: 'right', render: (v: string, r) => `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 })} ${data?.items[r.itemId]?.uom ?? ''}` },
    { title: t('store.gross'), dataIndex: 'gross', width: 120, align: 'right', render: (v: string) => money(v) },
    { title: t('store.net'), dataIndex: 'net', width: 120, align: 'right', render: (v: string) => money(v) },
    { title: t('store.cost'), dataIndex: 'cost', width: 110, align: 'right', render: (v: string) => money(v) },
    { title: t('store.margin'), dataIndex: 'margin', width: 110, align: 'right', render: (v: string) => <span style={{ color: Number(v) < 0 ? '#cf1322' : undefined }}>{money(v)}</span> },
    { title: t('store.marginRate'), dataIndex: 'marginRate', width: 90, align: 'right', render: (v: string | null) => (v === null ? '—' : `${v}%`) },
    { title: t('retail.discount'), dataIndex: 'discount', width: 110, align: 'right', render: (v: string) => (Number(v) ? money(v) : '—') },
    { title: t('retail.promoQty'), dataIndex: 'promoQty', width: 100, align: 'right', render: (v: string) => (Number(v) ? Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 }) : '—') },
  ];
  const net = sum('net');
  const margin = sum('margin');
  return (
    <Card
      size="small" title={t('nav.itemMargin')}
      extra={(
        <Space wrap>
          <Switch size="small" checked={all} onChange={setAll} /> <span>{t('store.withInactive')}</span>
          <Select allowClear size="small" style={{ width: 200 }} placeholder={t('store.allStores')} value={storeId} onChange={setStoreId}
            options={(data?.stores ?? []).map((s) => ({ value: s.id, label: `${s.code} ${pickName(s)}` }))} />
          <DatePicker.RangePicker size="small" value={range} allowClear={false} onChange={(v) => v?.[0] && v[1] && setRange([v[0], v[1]])} />
        </Space>
      )}
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('retail.marginTip')}</Typography.Paragraph>
      {/* 手机宽度:表格整体横向滚动,商品列固定 */}
      <Table
        size="small" rowKey={(r) => `${r.storeId}|${r.itemId}`} loading={loading} dataSource={data?.rows} columns={columns}
        scroll={{ x: 1300 }} pagination={{ pageSize: 50, hideOnSinglePage: true }}
        summary={() => (data?.rows.length ? (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={3}><b>{t('store.total')}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={3} align="right"><b>{money(sum('gross'))}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={4} align="right">{money(net)}</Table.Summary.Cell>
            <Table.Summary.Cell index={5} align="right">{money(sum('cost'))}</Table.Summary.Cell>
            <Table.Summary.Cell index={6} align="right"><b>{money(margin)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={7} align="right">{net > 0 ? `${((margin / net) * 100).toFixed(1)}%` : '—'}</Table.Summary.Cell>
            <Table.Summary.Cell index={8} align="right">{money(sum('discount'))}</Table.Summary.Cell>
            <Table.Summary.Cell index={9} />
          </Table.Summary.Row>
        ) : null)}
      />
    </Card>
  );
}
