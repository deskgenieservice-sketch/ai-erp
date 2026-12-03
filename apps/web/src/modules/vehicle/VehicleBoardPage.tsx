// 车辆与用车:派车看板(按类别列车辆、当前和未来 7 天的已派用车、证照 30 天内到期)与用车统计(按月,按车辆 / 项目汇总次数、里程、费用)
import { Card, DatePicker, Segmented, Space, Statistic, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { money } from '../../utils/format';
import { useMasterdata, refLabel } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface BookedRequest {
  id: string; docNo: string; status: string; category: string; startAt: string; endAt: string; origin: string; destination: string;
  ownerName: string; driverName: string; current: boolean;
}
interface BoardLicense { id: string; kind: string; number: string | null; expiryDate: string; daysLeft: number }
interface BoardVehicle {
  id: string; code: string; plateNo: string; nameZh: string; nameEn: string; category: string; vehicleType: string; status: string; driverId: string | null;
  odometer: string; inUse: boolean; requests: BookedRequest[]; licenses: BoardLicense[];
}
interface Board { days: number; summary: { total: number; inUse: number; byCategory: Record<string, number>; licensesDue: number }; vehicles: BoardVehicle[] }
interface UsageRow { count: number; mileage: string; fuelCost: string; tollCost: string; otherCost: string; total: string }
interface Usage {
  period: string; summary: UsageRow;
  byVehicle: (UsageRow & { vehicleId: string; plateNo: string; nameZh: string; category: string })[];
  byProject: (UsageRow & { projectId: string | null })[];
}

const CATEGORIES = ['passenger', 'transport', 'special'];
const fmtTime = (iso: string) => dayjs(iso).format('MM-DD HH:mm');

export default function VehicleBoardPage() {
  const { t } = useTranslation();
  const md = useMasterdata();
  const [view, setView] = useState<'board' | 'usage'>('board');
  const [month, setMonth] = useState<Dayjs>(dayjs());
  const period = month.format('YYYY-MM');
  const board = useApi(() => (view === 'board' ? api<Board>('/vehicle/board') : Promise.resolve(undefined)), [view]);
  const usage = useApi(() => (view === 'usage' ? api<Usage>('/vehicle/usage', { query: { period } }) : Promise.resolve(undefined)), [view, period]);

  const boardCols: ColumnsType<BoardVehicle> = [
    { title: t('vehicle.plate'), key: 'plate', width: 190, fixed: 'left', render: (_, v) => `${v.plateNo}${v.nameZh && v.nameZh !== v.plateNo ? ` ${v.nameZh}` : ''}` },
    { title: t('vehicle.type'), dataIndex: 'vehicleType', width: 100, render: (v: string) => t(`vehicle.vt.${v}`, { defaultValue: v }) },
    {
      title: t('vehicle.status'), key: 'status', width: 110,
      render: (_, v) => (v.inUse ? <Tag color="orange">{t('vehicle.inUseTag')}</Tag> : <Tag>{t(`vehicle.st.${v.status}`, { defaultValue: v.status })}</Tag>),
    },
    {
      title: t('vehicle.requests', { days: board.data?.days ?? 7 }), key: 'requests',
      render: (_, v) => (v.requests.length ? (
        <Space size={[4, 4]} wrap>
          {v.requests.map((r) => (
            <Tag key={r.id} color={r.current ? 'orange' : 'blue'}>
              <Link to={`/biz/vehicle_request/${r.id}`}>{r.docNo}</Link> {fmtTime(r.startAt)} ~ {fmtTime(r.endAt)} · {r.origin} → {r.destination} · {r.ownerName}{r.driverName ? ` / ${r.driverName}` : ''}
            </Tag>
          ))}
        </Space>
      ) : <Typography.Text type="secondary">{t('vehicle.noRequests')}</Typography.Text>),
    },
    { title: t('vehicle.odometer'), dataIndex: 'odometer', width: 100, align: 'right', render: (v: string) => money(v, 1) },
    {
      title: t('vehicle.licenses'), key: 'licenses', width: 260,
      render: (_, v) => (v.licenses.length ? (
        <Space size={[4, 4]} wrap>
          {v.licenses.map((l) => (
            <Tag key={l.id} color={l.daysLeft < 0 ? 'red' : 'gold'}>
              {t(`vehicle.lk.${l.kind}`, { defaultValue: l.kind })} {l.expiryDate} · {l.daysLeft < 0 ? t('vehicle.expired', { n: -l.daysLeft }) : t('vehicle.left', { n: l.daysLeft })}
            </Tag>
          ))}
        </Space>
      ) : '—'),
    },
  ];

  const usageCols = <T extends UsageRow>(first: ColumnsType<T>[number]): ColumnsType<T> => [
    first,
    { title: t('vehicle.count'), dataIndex: 'count', width: 90, align: 'right' },
    { title: t('vehicle.mileage'), dataIndex: 'mileage', width: 110, align: 'right', render: (v: string) => money(v, 1) },
    { title: t('vehicle.fuel'), dataIndex: 'fuelCost', width: 110, align: 'right', render: (v: string) => money(v) },
    { title: t('vehicle.toll'), dataIndex: 'tollCost', width: 110, align: 'right', render: (v: string) => money(v) },
    { title: t('vehicle.other'), dataIndex: 'otherCost', width: 110, align: 'right', render: (v: string) => money(v) },
    { title: t('vehicle.amount'), dataIndex: 'total', width: 120, align: 'right', render: (v: string) => money(v) },
  ];

  const b = board.data;
  const u = usage.data;
  return (
    <Card
      size="small" title={t('nav.vehicleBoard')}
      extra={(
        <Space wrap>
          <Segmented size="small" value={view} onChange={(v) => setView(v as 'board' | 'usage')}
            options={[{ value: 'board', label: t('vehicle.boardTab') }, { value: 'usage', label: t('vehicle.usageTab') }]} />
          {view === 'usage' && <DatePicker picker="month" size="small" value={month} allowClear={false} onChange={(v) => v && setMonth(v)} />}
        </Space>
      )}
    >
      {view === 'board' ? (
        <Space orientation="vertical" style={{ width: '100%' }} size="middle">
          <Space size="large" wrap>
            <Statistic title={t('vehicle.total')} value={b?.summary.total ?? 0} />
            {CATEGORIES.map((c) => <Statistic key={c} title={t(`vehicle.cat.${c}`)} value={b?.summary.byCategory[c] ?? 0} />)}
            <Statistic title={t('vehicle.inUse')} value={b?.summary.inUse ?? 0} valueStyle={{ color: '#d46b08' }} />
            <Statistic title={t('vehicle.licensesDue')} value={b?.summary.licensesDue ?? 0} valueStyle={{ color: (b?.summary.licensesDue ?? 0) ? '#cf1322' : undefined }} />
          </Space>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>{t('vehicle.boardTip')}</Typography.Paragraph>
          {CATEGORIES.map((c) => (
            <div key={c}>
              <Typography.Title level={5} style={{ marginTop: 0 }}>{t(`vehicle.cat.${c}`)}</Typography.Title>
              <Table size="small" rowKey="id" loading={board.loading} dataSource={(b?.vehicles ?? []).filter((v) => v.category === c)} columns={boardCols}
                locale={{ emptyText: t('vehicle.noVehicles') }} scroll={{ x: 1000 }} pagination={{ pageSize: 50, hideOnSinglePage: true }} />
            </div>
          ))}
        </Space>
      ) : (
        <Space orientation="vertical" style={{ width: '100%' }} size="middle">
          <Space size="large" wrap>
            <Statistic title={t('vehicle.count')} value={u?.summary.count ?? 0} />
            <Statistic title={t('vehicle.mileage')} value={money(u?.summary.mileage ?? 0, 1)} />
            <Statistic title={t('vehicle.amount')} value={money(u?.summary.total ?? 0)} />
          </Space>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>{t('vehicle.usageTip')}</Typography.Paragraph>
          <Typography.Title level={5} style={{ marginTop: 0 }}>{t('vehicle.byVehicle')}</Typography.Title>
          <Table size="small" rowKey="vehicleId" loading={usage.loading} dataSource={u?.byVehicle} scroll={{ x: 800 }} pagination={{ pageSize: 100, hideOnSinglePage: true }}
            columns={usageCols<NonNullable<Usage['byVehicle']>[number]>({
              title: t('vehicle.plate'), key: 'v', width: 200, fixed: 'left',
              render: (_, r) => (r.plateNo ? `${r.plateNo}${r.nameZh && r.nameZh !== r.plateNo ? ` ${r.nameZh}` : ''}` : t('vehicle.unknownVehicle')),
            })} />
          <Typography.Title level={5}>{t('vehicle.byProject')}</Typography.Title>
          <Table size="small" rowKey={(r) => r.projectId ?? '-'} loading={usage.loading} dataSource={u?.byProject} scroll={{ x: 800 }} pagination={{ pageSize: 100, hideOnSinglePage: true }}
            columns={usageCols<NonNullable<Usage['byProject']>[number]>({
              title: t('vehicle.project'), key: 'p', width: 240, fixed: 'left',
              render: (_, r) => (r.projectId ? refLabel(md, 'project', r.projectId) : t('vehicle.noProject')),
            })} />
        </Space>
      )}
    </Card>
  );
}
