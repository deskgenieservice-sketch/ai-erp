// 车队看板:每台车的状态、在途趟次(超过预计回车标红)、里程与保养;证照到期清单(含已过期)
import { Card, InputNumber, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { pickName } from '../../utils/format';
import { refLabel, useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface VehicleRow {
  id: string; code: string; plateNo: string; vehicleType: string; ownership: string; status: string; driverId: string | null;
  odometer: string; nextServiceKm: string | null; nextServiceDate: string | null; serviceDue: boolean;
  trip: { id: string; docNo: string; status: string; origin: string; destination: string; departDate: string; planReturnDate: string | null; overdue: boolean } | null;
}
interface LicenseRow { id: string; vehicleId: string | null; driverId: string | null; kind: string; number: string | null; expiryDate: string; daysLeft: number }
interface Resp { today: string; vehicles: VehicleRow[]; licenses: LicenseRow[] }

const STATUS_COLOR: Record<string, string> = { idle: 'default', onTrip: 'blue', repair: 'orange', retired: 'red' };

export default function FleetPage() {
  const { t } = useTranslation();
  const md = useMasterdata();
  const [days, setDays] = useState(30);
  const { data, loading } = useApi(() => api<Resp>('/logistics/fleet', { query: { days } }), [days]);
  const user = (id: string | null) => (id ? pickName(md?.users.find((u) => u.id === id)) || refLabel(md, 'user', id) : '—');
  const plate = (id: string | null) => data?.vehicles.find((v) => v.id === id)?.plateNo ?? (id ? refLabel(md, 'vehicle', id) : '');

  const vehicleCols: ColumnsType<VehicleRow> = [
    { title: t('logistics.plate'), dataIndex: 'plateNo', width: 120, fixed: 'left' },
    { title: t('logistics.type'), dataIndex: 'vehicleType', width: 90, render: (v: string) => t(`logistics.vt.${v}`) },
    { title: t('logistics.status'), dataIndex: 'status', width: 90, render: (v: string) => <Tag color={STATUS_COLOR[v]}>{t(`logistics.st.${v}`)}</Tag> },
    { title: t('logistics.driver'), dataIndex: 'driverId', width: 100, render: user },
    {
      title: t('logistics.onTrip'), key: 'trip', width: 300,
      render: (_, r) => (r.trip ? (
        <span>
          <Link to={`/biz/trip/${r.trip.id}`}>{r.trip.docNo}</Link> {r.trip.origin} → {r.trip.destination} · {r.trip.departDate}
          {r.trip.status === 'approving' && <Tag className="ml-1">{t('logistics.approving')}</Tag>}
          {r.trip.overdue && <Tag color="red" className="ml-1">{t('logistics.overdue', { date: r.trip.planReturnDate })}</Tag>}
        </span>
      ) : '—'),
    },
    { title: t('logistics.odometer'), dataIndex: 'odometer', width: 110, align: 'right', render: (v: string) => Number(v).toLocaleString('en-US') },
    {
      title: t('logistics.nextService'), key: 'svc', width: 200,
      render: (_, r) => (
        <span style={{ color: r.serviceDue ? '#cf1322' : undefined }}>
          {[r.nextServiceKm && `${Number(r.nextServiceKm).toLocaleString('en-US')} km`, r.nextServiceDate].filter(Boolean).join(' / ') || '—'}
          {r.serviceDue && <Tag color="red" className="ml-1">{t('logistics.due')}</Tag>}
        </span>
      ),
    },
  ];
  const licenseCols: ColumnsType<LicenseRow> = [
    { title: t('logistics.owner'), key: 'owner', width: 160, render: (_, r) => (r.vehicleId ? plate(r.vehicleId) : user(r.driverId)) },
    { title: t('logistics.licenseKind'), dataIndex: 'kind', width: 120, render: (v: string) => t(`logistics.lk.${v}`) },
    { title: t('logistics.licenseNo'), dataIndex: 'number', width: 160, render: (v: string | null) => v ?? '—' },
    { title: t('logistics.expiry'), dataIndex: 'expiryDate', width: 110 },
    {
      title: t('logistics.daysLeft'), dataIndex: 'daysLeft', width: 120,
      render: (v: number) => (v < 0 ? <Tag color="red">{t('logistics.expired', { n: -v })}</Tag> : <Tag color={v <= 7 ? 'orange' : 'gold'}>{t('logistics.left', { n: v })}</Tag>),
    },
  ];

  return (
    <Space orientation="vertical" style={{ width: '100%' }} size="middle">
      <Card size="small" title={t('nav.fleet')} loading={loading && !data}>
        <Table size="small" rowKey="id" dataSource={data?.vehicles} columns={vehicleCols} scroll={{ x: 1100 }} pagination={{ pageSize: 50, hideOnSinglePage: true }} />
      </Card>
      <Card
        size="small" title={t('logistics.licenses')}
        extra={<Space>{t('logistics.within')}<InputNumber size="small" min={0} max={365} value={days} onChange={(v) => setDays(Number(v ?? 30))} style={{ width: 80 }} />{t('logistics.daysUnit')}</Space>}
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('logistics.licenseTip')}</Typography.Paragraph>
        <Table size="small" rowKey="id" loading={loading} dataSource={data?.licenses} columns={licenseCols} scroll={{ x: 700 }} pagination={{ pageSize: 50, hideOnSinglePage: true }} />
      </Card>
    </Space>
  );
}
