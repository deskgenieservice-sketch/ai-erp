// 餐饮成本分析(本位币):
//   菜品成本卡:每道菜的份成本(按配方 × 食材单位成本)、不含税售价、毛利、食材成本率、销量与菜单分析(明星 / 金牛 / 谜题 / 瘦狗)
//   食材成本率:各门店收入、理论耗用、领用、盘点差异、实际耗用、成本率;下方按食材列理论与实际差异
import { Card, DatePicker, Segmented, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Named { code: string; nameZh: string; nameEn: string }
interface Part { itemId: string; qty: string; unitCost: string | null; cost: string | null }
interface Dish {
  itemId: string; bomNo: string; price: string | null; currency: string | null; promo: boolean; netPrice: string | null; cost: string | null; margin: string | null;
  costRate: string | null; soldQty: string; revenue: string; klass: 'star' | 'plowhorse' | 'puzzle' | 'dog' | null; parts: Part[];
}
interface DishResp { stores: (Named & { id: string })[]; storeId: string | null; avgQty: string; weightedMargin: string; dishes: Dish[]; items: Record<string, Named & { uom: string }> }
interface StoreSum { storeId: string; code: string; nameZh: string; nameEn: string; revenue: string; groupRevenue: string; theo: string; issue: string; variance: string; actual: string; theoRate: string | null; actualRate: string | null }
interface VarRow { storeId: string; itemId: string; theoQty: string; theo: string; issueQty: string; issue: string; varQty: string; variance: string; actualQty: string; actual: string; varRate: string | null }
interface FoodResp { stores: StoreSum[]; rows: VarRow[]; items: Record<string, Named & { uom: string }> }

const KLASS_COLOR: Record<string, string> = { star: 'green', plowhorse: 'blue', puzzle: 'gold', dog: 'red' };
const num = (v: string | null | undefined, d = 3) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: d }));
const pct = (v: string | null) => (v === null ? '—' : `${v}%`);

export default function FoodCostPage() {
  const { t } = useTranslation();
  const [view, setView] = useState<'dish' | 'food'>('dish');
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [storeId, setStoreId] = useState<string>();
  const [all, setAll] = useState(false);
  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');
  const query = { from, to, storeId, all: all ? '1' : undefined };
  const dish = useApi(() => (view === 'dish' ? api<DishResp>('/catering/dish-cost', { query }) : Promise.resolve(undefined)), [view, from, to, storeId, all]);
  const food = useApi(() => (view === 'food' ? api<FoodResp>('/catering/food-cost', { query }) : Promise.resolve(undefined)), [view, from, to, storeId, all]);
  const itemName = (items: Record<string, Named> | undefined, id: string) => { const x = items?.[id]; return x ? `${x.code} ${pickName(x)}` : id; };

  const dishCols: ColumnsType<Dish> = [
    { title: t('catering.dish'), dataIndex: 'itemId', width: 220, fixed: 'left', render: (v: string) => itemName(dish.data?.items, v) },
    { title: t('catering.price'), key: 'price', width: 130, align: 'right', render: (_, r) => (r.price === null ? '—' : <span>{num(r.price, 2)} {r.currency}{r.promo && <Tag className="ml-1" color="orange">{t('catering.promo')}</Tag>}</span>) },
    { title: t('catering.netPrice'), dataIndex: 'netPrice', width: 120, align: 'right', render: (v: string | null) => (v === null ? '—' : money(v)) },
    { title: t('catering.portionCost'), dataIndex: 'cost', width: 110, align: 'right', render: (v: string | null) => (v === null ? <Tag color="red">{t('catering.noCost')}</Tag> : money(v)) },
    { title: t('catering.margin'), dataIndex: 'margin', width: 110, align: 'right', render: (v: string | null) => (v === null ? '—' : <span style={{ color: Number(v) < 0 ? '#cf1322' : undefined }}>{money(v)}</span>) },
    { title: t('catering.costRate'), dataIndex: 'costRate', width: 100, align: 'right', render: (v: string | null) => (v === null ? '—' : <span style={{ color: Number(v) > 40 ? '#d46b08' : undefined }}>{v}%</span>) },
    { title: t('catering.soldQty'), dataIndex: 'soldQty', width: 90, align: 'right', render: (v: string) => num(v) },
    { title: t('catering.revenue'), dataIndex: 'revenue', width: 120, align: 'right', render: (v: string) => money(v) },
    { title: t('catering.klass'), dataIndex: 'klass', width: 110, render: (v: string | null) => (v ? <Tag color={KLASS_COLOR[v]}>{t(`catering.k.${v}`)}</Tag> : '—') },
    { title: t('catering.recipe'), dataIndex: 'bomNo', width: 150 },
  ];
  const partCols: ColumnsType<Part> = [
    { title: t('catering.ingredient'), dataIndex: 'itemId', render: (v: string) => itemName(dish.data?.items, v) },
    { title: t('catering.portionQty'), dataIndex: 'qty', width: 120, align: 'right', render: (v: string, r) => `${num(v, 4)} ${dish.data?.items[r.itemId]?.uom ?? ''}` },
    { title: t('catering.unitCost'), dataIndex: 'unitCost', width: 120, align: 'right', render: (v: string | null) => (v === null ? <Tag color="red">{t('catering.noCost')}</Tag> : num(v, 4)) },
    { title: t('catering.portionCost'), dataIndex: 'cost', width: 120, align: 'right', render: (v: string | null) => (v === null ? '—' : num(v, 4)) },
  ];
  const storeCols: ColumnsType<StoreSum> = [
    { title: t('store.store'), key: 'store', width: 180, fixed: 'left', render: (_, r) => `${r.code} ${pickName(r)}` },
    { title: t('catering.revenue'), dataIndex: 'revenue', width: 120, align: 'right', render: (v: string) => money(v) },
    { title: t('catering.groupRevenue'), dataIndex: 'groupRevenue', width: 120, align: 'right', render: (v: string) => (Number(v) ? money(v) : '—') },
    { title: t('catering.theo'), dataIndex: 'theo', width: 110, align: 'right', render: (v: string) => money(v) },
    { title: t('catering.issue'), dataIndex: 'issue', width: 110, align: 'right', render: (v: string) => money(v) },
    { title: t('catering.variance'), dataIndex: 'variance', width: 110, align: 'right', render: (v: string) => <span style={{ color: Number(v) > 0 ? '#cf1322' : undefined }}>{money(v)}</span> },
    { title: t('catering.actual'), dataIndex: 'actual', width: 110, align: 'right', render: (v: string) => money(v) },
    { title: t('catering.theoRate'), dataIndex: 'theoRate', width: 100, align: 'right', render: pct },
    { title: t('catering.actualRate'), dataIndex: 'actualRate', width: 100, align: 'right', render: pct },
  ];
  const storeName = (id: string) => { const s = food.data?.stores.find((x) => x.storeId === id); return s ? `${s.code} ${pickName(s)}` : id; };
  const varCols: ColumnsType<VarRow> = [
    { title: t('catering.ingredient'), dataIndex: 'itemId', width: 200, fixed: 'left', render: (v: string) => itemName(food.data?.items, v) },
    { title: t('store.store'), dataIndex: 'storeId', width: 160, render: storeName },
    { title: t('catering.theoQty'), dataIndex: 'theoQty', width: 100, align: 'right', render: (v: string, r) => (Number(v) ? `${num(v)} ${food.data?.items[r.itemId]?.uom ?? ''}` : '—') },
    { title: t('catering.issueQty'), dataIndex: 'issueQty', width: 100, align: 'right', render: (v: string) => (Number(v) ? num(v) : '—') },
    { title: t('catering.varQty'), dataIndex: 'varQty', width: 100, align: 'right', render: (v: string) => (Number(v) ? <span style={{ color: Number(v) > 0 ? '#cf1322' : '#389e0d' }}>{num(v)}</span> : '—') },
    { title: t('catering.varRate'), dataIndex: 'varRate', width: 90, align: 'right', render: pct },
    { title: t('catering.theo'), dataIndex: 'theo', width: 110, align: 'right', render: (v: string) => money(v) },
    { title: t('catering.variance'), dataIndex: 'variance', width: 110, align: 'right', render: (v: string) => (Number(v) ? money(v) : '—') },
    { title: t('catering.actual'), dataIndex: 'actual', width: 110, align: 'right', render: (v: string) => money(v) },
  ];

  const stores = dish.data?.stores ?? food.data?.stores.map((s) => ({ id: s.storeId, code: s.code, nameZh: s.nameZh, nameEn: s.nameEn })) ?? [];
  return (
    <Card
      size="small" title={t('nav.foodCost')}
      extra={(
        <Space wrap>
          <Segmented size="small" value={view} onChange={(v) => setView(v as 'dish' | 'food')}
            options={[{ value: 'dish', label: t('catering.dishTab') }, { value: 'food', label: t('catering.foodTab') }]} />
          <Switch size="small" checked={all} onChange={setAll} /> <span>{t('store.withInactive')}</span>
          <Select allowClear={view === 'food'} size="small" style={{ width: 200 }} placeholder={t('store.allStores')} value={storeId ?? (view === 'dish' ? dish.data?.storeId ?? undefined : undefined)}
            onChange={setStoreId} options={stores.map((s) => ({ value: s.id, label: `${s.code} ${pickName(s)}` }))} />
          <DatePicker.RangePicker size="small" value={range} allowClear={false} onChange={(v) => v?.[0] && v[1] && setRange([v[0], v[1]])} />
        </Space>
      )}
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
        {view === 'dish' ? t('catering.dishTip', { avg: dish.data?.avgQty ?? '—', margin: dish.data?.weightedMargin ?? '—' }) : t('catering.foodTip')}
      </Typography.Paragraph>
      {view === 'dish' ? (
        <Table
          size="small" rowKey="itemId" loading={dish.loading} dataSource={dish.data?.dishes} columns={dishCols} scroll={{ x: 1300 }} pagination={{ pageSize: 50, hideOnSinglePage: true }}
          expandable={{ expandedRowRender: (r) => <Table size="small" rowKey="itemId" dataSource={r.parts} columns={partCols} pagination={false} /> }}
        />
      ) : (
        <Space orientation="vertical" style={{ width: '100%' }}>
          <Table size="small" rowKey="storeId" loading={food.loading} dataSource={food.data?.stores} columns={storeCols} scroll={{ x: 1100 }} pagination={false} />
          <Typography.Text strong>{t('catering.byIngredient')}</Typography.Text>
          <Table size="small" rowKey={(r) => `${r.storeId}|${r.itemId}`} loading={food.loading} dataSource={food.data?.rows} columns={varCols} scroll={{ x: 1100 }} pagination={{ pageSize: 50, hideOnSinglePage: true }} />
        </Space>
      )}
    </Card>
  );
}
