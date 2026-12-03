// 单车单趟利润(本位币):按趟次看收入、外协运费、出车费用(油费 / 路桥 / 路检杂费 / 其他)、利润、公里与油耗;按车辆汇总另加维修保养与不分趟次的费用
import { Card, DatePicker, Segmented, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { refLabel, useMasterdata } from '../../utils/masterdata';
import { vehicleLabel } from '../vehicle/vehicleLabel';
import { useApi } from '../../utils/useApi';

interface TripRow {
  id: string; docNo: string; vehicleId: string; driverId: string | null; customerId: string | null; origin: string; destination: string;
  departDate: string; returnDate: string | null; signed: boolean; podNo: string | null;
  revenue: string; hireFee: string; costs: Record<string, string>; cost: string; profit: string; margin: string | null;
  noInvoice: string; km: string | null; litres: string; per100: string | null;
}
interface VehicleRow {
  vehicleId: string; plateNo: string; code: string; ownership: string; trips: number; signed: number; km: string;
  revenue: string; tripCost: string; otherCost: string; service: string; cost: string; profit: string; margin: string | null; perKm: string | null;
}
interface Resp { trips: TripRow[]; vehicles: VehicleRow[]; names: Record<string, string> }

const red = (v: string) => <span style={{ color: Number(v) < 0 ? '#cf1322' : undefined }}>{money(v)}</span>;
const pct = (v: string | null) => (v === null ? '—' : `${v}%`);

export default function TripProfitPage() {
  const { t } = useTranslation();
  const md = useMasterdata();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [vehicleId, setVehicleId] = useState<string>();
  const [view, setView] = useState<'trips' | 'vehicles'>('trips');
  // 默认只看在用车辆;打开后含已停用车辆(查历史)
  const [all, setAll] = useState(false);
  const from = range[0].format('YYYY-MM-DD');
  const to = range[1].format('YYYY-MM-DD');
  const { data, loading } = useApi(() => api<Resp>('/logistics/trip-profit', { query: { from, to, vehicleId, all: all ? '1' : undefined } }), [from, to, vehicleId, all]);
  const vName = (id: string) => data?.names[id] ?? refLabel(md, 'vehicle', id);
  const other = (r: TripRow) => Object.entries(r.costs).filter(([k]) => !['fuel', 'toll', 'levy'].includes(k)).reduce((s, [, v]) => s + Number(v), 0);

  const tripCols: ColumnsType<TripRow> = [
    { title: t('logistics.trip'), dataIndex: 'docNo', width: 150, fixed: 'left', render: (v: string, r) => <Link to={`/biz/trip/${r.id}`}>{v}</Link> },
    { title: t('logistics.vehicle'), dataIndex: 'vehicleId', width: 160, render: vName },
    { title: t('logistics.route'), key: 'route', width: 180, render: (_, r) => `${r.origin} → ${r.destination}` },
    { title: t('logistics.depart'), dataIndex: 'departDate', width: 105 },
    {
      title: t('logistics.pod'), dataIndex: 'signed', width: 90,
      render: (v: boolean) => (v ? <Tag color="green">{t('logistics.signed')}</Tag> : <Tag color="orange">{t('logistics.unsigned')}</Tag>),
    },
    { title: t('logistics.revenue'), dataIndex: 'revenue', width: 120, align: 'right', render: (v: string) => money(v) },
    { title: t('logistics.hireFee'), dataIndex: 'hireFee', width: 110, align: 'right', render: (v: string) => (Number(v) ? money(v) : '—') },
    { title: t('logistics.fuel'), key: 'fuel', width: 110, align: 'right', render: (_, r) => (r.costs.fuel ? money(r.costs.fuel) : '—') },
    { title: t('logistics.toll'), key: 'toll', width: 100, align: 'right', render: (_, r) => (r.costs.toll ? money(r.costs.toll) : '—') },
    { title: t('logistics.levy'), key: 'levy', width: 100, align: 'right', render: (_, r) => (r.costs.levy ? money(r.costs.levy) : '—') },
    { title: t('logistics.otherCost'), key: 'other', width: 100, align: 'right', render: (_, r) => (other(r) ? money(other(r)) : '—') },
    { title: t('logistics.profit'), dataIndex: 'profit', width: 120, align: 'right', render: red },
    { title: t('logistics.margin'), dataIndex: 'margin', width: 80, align: 'right', render: pct },
    { title: t('logistics.km'), dataIndex: 'km', width: 80, align: 'right', render: (v: string | null) => (v === null ? '—' : Number(v).toLocaleString('en-US')) },
    { title: t('logistics.per100'), dataIndex: 'per100', width: 100, align: 'right', render: (v: string | null) => v ?? '—' },
    { title: t('logistics.noInvoice'), dataIndex: 'noInvoice', width: 110, align: 'right', render: (v: string) => (Number(v) ? <span style={{ color: '#d46b08' }}>{money(v)}</span> : '—') },
  ];
  const vehicleCols: ColumnsType<VehicleRow> = [
    { title: t('logistics.vehicle'), dataIndex: 'vehicleId', width: 180, fixed: 'left', render: (v: string, r) => <span>{vName(v) || r.plateNo}{r.ownership === 'hired' && <Tag className="ml-1">{t('logistics.hired')}</Tag>}</span> },
    { title: t('logistics.trips'), key: 'trips', width: 90, align: 'right', render: (_, r) => `${r.signed} / ${r.trips}` },
    { title: t('logistics.km'), dataIndex: 'km', width: 90, align: 'right', render: (v: string) => Number(v).toLocaleString('en-US') },
    { title: t('logistics.revenue'), dataIndex: 'revenue', width: 120, align: 'right', render: (v: string) => money(v) },
    { title: t('logistics.tripCost'), dataIndex: 'tripCost', width: 120, align: 'right', render: (v: string) => money(v) },
    { title: t('logistics.vehicleCost'), dataIndex: 'otherCost', width: 120, align: 'right', render: (v: string) => (Number(v) ? money(v) : '—') },
    { title: t('logistics.service'), dataIndex: 'service', width: 110, align: 'right', render: (v: string) => (Number(v) ? money(v) : '—') },
    { title: t('logistics.profit'), dataIndex: 'profit', width: 120, align: 'right', render: red },
    { title: t('logistics.margin'), dataIndex: 'margin', width: 80, align: 'right', render: pct },
    { title: t('logistics.perKm'), dataIndex: 'perKm', width: 100, align: 'right', render: (v: string | null) => (v === null ? '—' : money(v)) },
  ];
  const sum = <T,>(rows: T[] | undefined, f: (r: T) => string) => (rows ?? []).reduce((s, r) => s + Number(f(r) ?? 0), 0);

  return (
    <Card
      size="small" title={t('nav.tripProfit')}
      extra={(
        <Space wrap>
          <Switch size="small" checked={all} onChange={setAll} /> <span>{t('logistics.withInactive')}</span>
          <Segmented size="small" value={view} onChange={(v) => setView(v as 'trips' | 'vehicles')}
            options={[{ value: 'trips', label: t('logistics.byTrip') }, { value: 'vehicles', label: t('logistics.byVehicle') }]} />
          <Select allowClear showSearch optionFilterProp="label" size="small" style={{ width: 200 }} placeholder={t('logistics.allVehicles')} value={vehicleId} onChange={setVehicleId}
            options={(md?.lookups.vehicle ?? []).map((v) => ({ value: v.id, label: vehicleLabel(v as never, pickName) }))} />
          <DatePicker.RangePicker size="small" value={range} allowClear={false} onChange={(v) => v?.[0] && v[1] && setRange([v[0], v[1]])} />
        </Space>
      )}
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t(view === 'trips' ? 'logistics.tripTip' : 'logistics.vehicleTip')}</Typography.Paragraph>
      {view === 'trips' ? (
        <Table
          size="small" rowKey="id" loading={loading} dataSource={data?.trips} columns={tripCols} scroll={{ x: 1800 }} pagination={{ pageSize: 50, hideOnSinglePage: true }}
          summary={() => (data?.trips.length ? (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={5}><b>{t('logistics.total')}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={5} align="right"><b>{money(sum(data.trips, (r) => r.revenue))}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={6} align="right">{money(sum(data.trips, (r) => r.hireFee))}</Table.Summary.Cell>
              <Table.Summary.Cell index={7} align="right">{money(sum(data.trips, (r) => r.costs.fuel ?? '0'))}</Table.Summary.Cell>
              <Table.Summary.Cell index={8} align="right">{money(sum(data.trips, (r) => r.costs.toll ?? '0'))}</Table.Summary.Cell>
              <Table.Summary.Cell index={9} align="right">{money(sum(data.trips, (r) => r.costs.levy ?? '0'))}</Table.Summary.Cell>
              <Table.Summary.Cell index={10} align="right">{money(data.trips.reduce((s, r) => s + other(r), 0))}</Table.Summary.Cell>
              <Table.Summary.Cell index={11} align="right"><b>{red(String(sum(data.trips, (r) => r.profit)))}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={12} colSpan={4} />
            </Table.Summary.Row>
          ) : null)}
        />
      ) : (
        <Table
          size="small" rowKey="vehicleId" loading={loading} dataSource={data?.vehicles} columns={vehicleCols} scroll={{ x: 1200 }} pagination={{ pageSize: 50, hideOnSinglePage: true }}
          summary={() => (data?.vehicles.length ? (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={3}><b>{t('logistics.total')}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={3} align="right"><b>{money(sum(data.vehicles, (r) => r.revenue))}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={4} align="right">{money(sum(data.vehicles, (r) => r.tripCost))}</Table.Summary.Cell>
              <Table.Summary.Cell index={5} align="right">{money(sum(data.vehicles, (r) => r.otherCost))}</Table.Summary.Cell>
              <Table.Summary.Cell index={6} align="right">{money(sum(data.vehicles, (r) => r.service))}</Table.Summary.Cell>
              <Table.Summary.Cell index={7} align="right"><b>{red(String(sum(data.vehicles, (r) => r.profit)))}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={8} colSpan={2} />
            </Table.Summary.Row>
          ) : null)}
        />
      )}
    </Card>
  );
}
