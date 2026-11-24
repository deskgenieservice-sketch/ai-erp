// 设备台账(按月):每台设备的自有 / 租赁、当前项目、状态、本期使用量、本期费用、使用天数与闲置天数
import { Card, DatePicker, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { refLabel, useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface Row {
  id: string; code: string; nameZh: string; nameEn: string; model: string | null; ownership: 'own' | 'rented'; projectId: string | null; status: string; isActive: boolean;
  rateUnit: string; qty: number; amount: number; usedDays: number; idleDays: number;
}
interface Ledger { period: string; days: number; rows: Row[]; totals: { amount: number; usedDays: number; idleDays: number } }

const STATUS_COLOR: Record<string, string | undefined> = { idle: undefined, working: 'green', repair: 'orange', exit: 'red' };

export default function EquipmentLedgerPage() {
  const { t } = useTranslation();
  const md = useMasterdata();
  const [month, setMonth] = useState<Dayjs>(dayjs());
  const period = month.format('YYYY-MM');
  const { data, loading } = useApi(() => api<Ledger>('/eng/equipment-ledger', { query: { period } }), [period]);

  const columns: ColumnsType<Row> = [
    { title: t('closeout.eqCode'), dataIndex: 'code', width: 110, fixed: 'left' },
    { title: t('closeout.eqName'), width: 220, render: (_, r) => <span>{pickName(r)}{r.model ? <span className="text-gray-400"> / {r.model}</span> : null}</span> },
    { title: t('closeout.eqOwnership'), dataIndex: 'ownership', width: 100, render: (v: Row['ownership']) => <Tag color={v === 'own' ? 'blue' : 'purple'}>{t(`closeout.${v}`)}</Tag> },
    { title: t('closeout.eqProject'), dataIndex: 'projectId', width: 200, render: (v: string | null) => (v ? refLabel(md, 'project', v) : '—') },
    { title: t('closeout.eqStatus'), dataIndex: 'status', width: 90, render: (v: string) => <Tag color={STATUS_COLOR[v]}>{t(`closeout.${v}`)}</Tag> },
    { title: t('closeout.eqQty'), dataIndex: 'qty', width: 130, align: 'right', render: (v: number, r) => (v ? `${v} ${t(`closeout.${r.rateUnit}`)}` : '—') },
    { title: t('closeout.eqAmount'), dataIndex: 'amount', width: 130, align: 'right', render: (v: number) => (v ? money(v) : '—') },
    { title: t('closeout.eqUsedDays'), dataIndex: 'usedDays', width: 100, align: 'right' },
    { title: t('closeout.eqIdleDays'), dataIndex: 'idleDays', width: 100, align: 'right', render: (v: number, r) => <span style={{ color: r.isActive && r.usedDays === 0 ? '#d46b08' : undefined }}>{v}</span> },
  ];

  return (
    <Card size="small" title={t('nav.equipmentLedger')} extra={(
      <Space>
        {t('closeout.eqPeriod')}
        <DatePicker picker="month" allowClear={false} value={month} onChange={(v) => v && setMonth(v)} />
      </Space>
    )}>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('closeout.eqTip')}</Typography.Paragraph>
      {/* 手机宽度:表格整体可横向滚动,设备编码列固定在左侧 */}
      <Table
        size="small" rowKey="id" loading={loading} dataSource={data?.rows} columns={columns} scroll={{ x: 1150 }} pagination={{ pageSize: 20, hideOnSinglePage: true }}
        summary={() => (data ? (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={6}><b>{t('closeout.eqTotal')}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={6} align="right"><b>{money(data.totals.amount)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={7} align="right"><b>{data.totals.usedDays}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={8} align="right"><b>{data.totals.idleDays}</b></Table.Summary.Cell>
          </Table.Summary.Row>
        ) : null)}
      />
    </Card>
  );
}
