// 酒店经营指标:按酒店汇总出租率、平均房价(ADR)、每间可售房收入(RevPAR)、房费、营业总额;下方逐日明细并对照日结单房费
import { Card, DatePicker, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface HotelSum {
  storeId: string; code: string; nameZh: string; nameEn: string; days: number; available: number; sold: number; guests: number;
  occupancy: string | null; adr: string | null; revpar: string | null; roomRevenue: string; totalRevenue: string; currency: string | null;
}
interface DayRow {
  id: string; docNo: string; storeId: string; date: string; currency: string; guests: number; available: number; sold: number; complimentary: number; houseUse: number; outOfOrder: number;
  occupancy: string; adr: string; revpar: string; roomRevenue: string; settledRoom: string | null; totalRevenue: string;
}
interface Resp { hotels: HotelSum[]; rows: DayRow[] }

const pct = (v: string | null) => (v === null ? '—' : `${v}%`);
const m = (v: string | null) => (v === null ? '—' : money(v));

export default function HotelKpiPage() {
  const { t } = useTranslation();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [storeId, setStoreId] = useState<string>();
  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');
  const { data, loading } = useApi(() => api<Resp>('/hotel/kpi', { query: { from, to, storeId } }), [from, to, storeId]);
  const hotelName = (id: string) => { const h = data?.hotels.find((x) => x.storeId === id); return h ? `${h.code} ${pickName(h)}` : id; };

  const sumCols: ColumnsType<HotelSum> = [
    { title: t('hotel.hotel'), key: 'h', width: 200, fixed: 'left', render: (_, r) => `${r.code} ${pickName(r)}` },
    { title: t('hotel.days'), dataIndex: 'days', width: 70, align: 'right' },
    { title: t('hotel.available'), dataIndex: 'available', width: 90, align: 'right' },
    { title: t('hotel.sold'), dataIndex: 'sold', width: 90, align: 'right' },
    { title: t('hotel.occupancy'), dataIndex: 'occupancy', width: 90, align: 'right', render: pct },
    { title: t('hotel.adr'), dataIndex: 'adr', width: 120, align: 'right', render: m },
    { title: t('hotel.revpar'), dataIndex: 'revpar', width: 120, align: 'right', render: m },
    { title: t('hotel.roomRevenue'), dataIndex: 'roomRevenue', width: 140, align: 'right', render: m },
    { title: t('hotel.totalRevenue'), dataIndex: 'totalRevenue', width: 140, align: 'right', render: m },
    { title: t('hotel.currency'), dataIndex: 'currency', width: 70 },
  ];
  const dayCols: ColumnsType<DayRow> = [
    { title: t('hotel.date'), dataIndex: 'date', width: 110, fixed: 'left', render: (v: string, r) => <Link to={`/biz/night_audit/${r.id}`}>{v}</Link> },
    { title: t('hotel.hotel'), dataIndex: 'storeId', width: 180, render: hotelName },
    { title: t('hotel.available'), dataIndex: 'available', width: 80, align: 'right' },
    { title: t('hotel.sold'), dataIndex: 'sold', width: 70, align: 'right' },
    { title: t('hotel.comp'), dataIndex: 'complimentary', width: 70, align: 'right' },
    { title: t('hotel.houseUse'), dataIndex: 'houseUse', width: 70, align: 'right' },
    { title: t('hotel.ooo'), dataIndex: 'outOfOrder', width: 70, align: 'right' },
    { title: t('hotel.guests'), dataIndex: 'guests', width: 70, align: 'right' },
    { title: t('hotel.occupancy'), dataIndex: 'occupancy', width: 90, align: 'right', render: pct },
    { title: t('hotel.adr'), dataIndex: 'adr', width: 110, align: 'right', render: m },
    { title: t('hotel.revpar'), dataIndex: 'revpar', width: 110, align: 'right', render: m },
    { title: t('hotel.roomRevenue'), dataIndex: 'roomRevenue', width: 130, align: 'right', render: m },
    {
      title: t('hotel.settledRoom'), dataIndex: 'settledRoom', width: 150, align: 'right',
      render: (v: string | null, r) => (v === null ? <Tag color="orange">{t('hotel.noSettlement')}</Tag>
        : Number(v) === Number(r.roomRevenue) ? money(v) : <span style={{ color: '#cf1322' }}>{money(v)}</span>),
    },
    { title: t('hotel.totalRevenue'), dataIndex: 'totalRevenue', width: 130, align: 'right', render: m },
  ];

  return (
    <Card
      size="small" title={t('nav.hotelKpi')}
      extra={(
        <Space wrap>
          <Select allowClear size="small" style={{ width: 200 }} placeholder={t('hotel.allHotels')} value={storeId} onChange={setStoreId}
            options={(data?.hotels ?? []).map((h) => ({ value: h.storeId, label: `${h.code} ${pickName(h)}` }))} />
          <DatePicker.RangePicker size="small" value={range} allowClear={false} onChange={(v) => v?.[0] && v[1] && setRange([v[0], v[1]])} />
        </Space>
      )}
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('hotel.tip')}</Typography.Paragraph>
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Table size="small" rowKey="storeId" loading={loading} dataSource={data?.hotels} columns={sumCols} scroll={{ x: 1100 }} pagination={false} />
        <Typography.Text strong>{t('hotel.daily')}</Typography.Text>
        <Table size="small" rowKey="id" loading={loading} dataSource={data?.rows} columns={dayCols} scroll={{ x: 1500 }} pagination={{ pageSize: 62, hideOnSinglePage: true }} />
      </Space>
    </Card>
  );
}
