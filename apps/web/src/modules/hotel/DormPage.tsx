// 员工宿舍:床位看板(每间房的床位、在住人员、空床)与按月住宿费清单(按天折算,用于工资扣款 / 成本分摊)
import { Card, DatePicker, Segmented, Space, Statistic, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { useMasterdata, refLabel } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface Stay { id: string; docNo: string; bedNo: string; occupantId: string | null; occupantName: string; checkinDate: string; expectedOut: string | null; costDeptId: string | null }
interface Room { id: string; building: string; roomNo: string; beds: number; gender: string; monthlyRate: string; currency: string; vacant: number; stays: Stay[] }
interface Board { summary: { rooms: number; beds: number; occupied: number; vacant: number }; rooms: Room[] }
interface Charge {
  id: string; docNo: string; occupantName: string; room: string; bedNo: string; from: string; to: string; days: number; monthlyRate: string; amount: string; currency: string;
  costDeptId: string | null; projectId: string | null;
}
interface Charges { period: string; daysInMonth: number; rows: Charge[] }

export default function DormPage() {
  const { t } = useTranslation();
  const md = useMasterdata();
  const [view, setView] = useState<'board' | 'charges'>('board');
  const [month, setMonth] = useState<Dayjs>(dayjs());
  const period = month.format('YYYY-MM');
  const board = useApi(() => (view === 'board' ? api<Board>('/dorm/board') : Promise.resolve(undefined)), [view]);
  const charges = useApi(() => (view === 'charges' ? api<Charges>('/dorm/charges', { query: { period } }) : Promise.resolve(undefined)), [view, period]);
  const dept = (id: string | null) => (id ? pickName(md?.orgs.find((o) => o.id === id)) || id : '—');

  const roomCols: ColumnsType<Room> = [
    { title: t('dorm.room'), key: 'room', width: 200, fixed: 'left', render: (_, r) => `${r.building} ${r.roomNo}` },
    { title: t('dorm.gender'), dataIndex: 'gender', width: 80, render: (v: string) => t(`dorm.g.${v}`) },
    { title: t('dorm.beds'), dataIndex: 'beds', width: 70, align: 'right' },
    { title: t('dorm.vacant'), dataIndex: 'vacant', width: 80, align: 'right', render: (v: number) => (v ? <Tag color="green">{v}</Tag> : <Tag>{t('dorm.full')}</Tag>) },
    {
      title: t('dorm.occupants'), key: 'stays',
      render: (_, r) => (r.stays.length ? (
        <Space size={[4, 4]} wrap>
          {r.stays.map((s) => <Tag key={s.id}><Link to={`/biz/dorm_checkin/${s.id}`}>{s.bedNo}# {s.occupantName}</Link> · {s.checkinDate}{s.expectedOut ? ` → ${s.expectedOut}` : ''}</Tag>)}
        </Space>
      ) : '—'),
    },
    { title: t('dorm.rate'), key: 'rate', width: 140, align: 'right', render: (_, r) => `${money(r.monthlyRate)} ${r.currency}` },
  ];
  const chargeCols: ColumnsType<Charge> = [
    { title: t('dorm.occupant'), dataIndex: 'occupantName', width: 130, fixed: 'left', render: (v: string, r) => <Link to={`/biz/dorm_checkin/${r.id}`}>{v}</Link> },
    { title: t('dorm.room'), key: 'room', width: 180, render: (_, r) => `${r.room} · ${r.bedNo}#` },
    { title: t('dorm.stay'), key: 'stay', width: 200, render: (_, r) => `${r.from} ~ ${r.to}` },
    { title: t('dorm.days'), dataIndex: 'days', width: 70, align: 'right' },
    { title: t('dorm.rate'), dataIndex: 'monthlyRate', width: 110, align: 'right', render: (v: string) => money(v) },
    { title: t('dorm.amount'), dataIndex: 'amount', width: 120, align: 'right', render: (v: string, r) => `${money(v)} ${r.currency}` },
    { title: t('dorm.costDept'), dataIndex: 'costDeptId', width: 150, render: dept },
    { title: t('dorm.project'), dataIndex: 'projectId', width: 200, render: (v: string | null) => (v ? refLabel(md, 'project', v) : '—') },
  ];
  const s = board.data?.summary;
  return (
    <Card
      size="small" title={t('nav.dormBoard')}
      extra={(
        <Space wrap>
          <Segmented size="small" value={view} onChange={(v) => setView(v as 'board' | 'charges')}
            options={[{ value: 'board', label: t('dorm.boardTab') }, { value: 'charges', label: t('dorm.chargesTab') }]} />
          {view === 'charges' && <DatePicker picker="month" size="small" value={month} allowClear={false} onChange={(v) => v && setMonth(v)} />}
        </Space>
      )}
    >
      {view === 'board' ? (
        <Space orientation="vertical" style={{ width: '100%' }}>
          <Space size="large" wrap>
            <Statistic title={t('dorm.rooms')} value={s?.rooms ?? 0} />
            <Statistic title={t('dorm.beds')} value={s?.beds ?? 0} />
            <Statistic title={t('dorm.occupied')} value={s?.occupied ?? 0} />
            <Statistic title={t('dorm.vacant')} value={s?.vacant ?? 0} valueStyle={{ color: '#389e0d' }} />
          </Space>
          <Table size="small" rowKey="id" loading={board.loading} dataSource={board.data?.rooms} columns={roomCols} scroll={{ x: 900 }} pagination={{ pageSize: 50, hideOnSinglePage: true }} />
        </Space>
      ) : (
        <>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('dorm.chargeTip', { days: charges.data?.daysInMonth ?? '—' })}</Typography.Paragraph>
          <Table size="small" rowKey="id" loading={charges.loading} dataSource={charges.data?.rows} columns={chargeCols} scroll={{ x: 1100 }} pagination={{ pageSize: 100, hideOnSinglePage: true }} />
        </>
      )}
    </Card>
  );
}
