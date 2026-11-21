// 数据中心 - 审批效率:单据类型 / 节点耗时 / 处理人三张表
import { SearchOutlined } from '@ant-design/icons';
import { App, Button, Card, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { useApi } from '../../utils/useApi';
import { ExportButton, fmt, RangeFilter, rangeOf, SaveReportButton } from './shared';

interface DocRow { docType: string; nameZh: string; submitted: number; approved: number; rejected: number; returned: number; avgHours: number | null; p90Hours: number | null }
interface StepRow { name: string; handled: number; avgHours: number | null; p90Hours: number | null; reminded: number; pending: number }
interface UserRow { userId: string; name: string; handled: number; avgHours: number | null; reminded: number; pending: number }
interface Eff { docTypes: DocRow[]; steps: StepRow[]; assignees: UserRow[] }

/** 平均处理时长超过该小时数视为偏慢,标橙 */
const SLOW_HOURS = 24;
const hours = (v: number | null | undefined) => (v === null || v === undefined ? '-' : v.toFixed(1));

export default function EfficiencyTab({ initial }: { initial?: { from?: string; to?: string } }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [range, setRange] = useState(() => rangeOf(initial));
  const cfg = { from: fmt(range[0]), to: fmt(range[1]) };
  const [applied, setApplied] = useState(cfg);
  const { data, loading } = useApi(() => api<Eff>('/data-center/efficiency', { query: applied }).catch((e) => { message.error(e.message); return undefined; }), [JSON.stringify(applied)]);

  const slow = (v: number | null) => (v !== null && v > SLOW_HOURS ? <Tag color="orange" className="!m-0">{hours(v)}</Tag> : hours(v));
  const num = { align: 'right' as const, width: 100 };
  const steps = [...(data?.steps ?? [])].sort((a, b) => (b.avgHours ?? -1) - (a.avgHours ?? -1));

  const docCols: ColumnsType<DocRow> = [
    { title: t('p6.docType'), render: (_, r) => t(`doctype.${r.docType}`, { defaultValue: r.nameZh }) },
    { title: t('p6.submitted'), dataIndex: 'submitted', ...num },
    { title: t('p6.approved'), dataIndex: 'approved', ...num },
    { title: t('p6.rejected'), dataIndex: 'rejected', ...num },
    { title: t('p6.returned'), dataIndex: 'returned', ...num },
    { title: t('p6.avgHours'), dataIndex: 'avgHours', ...num, render: hours },
    { title: t('p6.p90Hours'), dataIndex: 'p90Hours', ...num, render: hours },
  ];
  const stepCols: ColumnsType<StepRow> = [
    { title: t('p6.stepName'), dataIndex: 'name' },
    { title: t('p6.handled'), dataIndex: 'handled', ...num },
    { title: t('p6.avgHours'), dataIndex: 'avgHours', ...num, render: slow },
    { title: t('p6.p90Hours'), dataIndex: 'p90Hours', ...num, render: hours },
    { title: t('p6.reminded'), dataIndex: 'reminded', ...num },
    { title: t('p6.pending'), dataIndex: 'pending', ...num },
  ];
  const userCols: ColumnsType<UserRow> = [
    { title: t('p6.assignee'), dataIndex: 'name' },
    { title: t('p6.handled'), dataIndex: 'handled', ...num, sorter: (a, b) => a.handled - b.handled },
    { title: t('p6.avgHours'), dataIndex: 'avgHours', ...num, render: slow, sorter: (a, b) => (a.avgHours ?? -1) - (b.avgHours ?? -1) },
    { title: t('p6.reminded'), dataIndex: 'reminded', ...num, sorter: (a, b) => a.reminded - b.reminded },
    { title: t('p6.pending'), dataIndex: 'pending', ...num, sorter: (a, b) => a.pending - b.pending },
  ];
  const tableProps = { size: 'small' as const, loading, pagination: { pageSize: 15, hideOnSinglePage: true }, scroll: { x: 'max-content' } };

  return (
    <div>
      <Space wrap className="mb-3">
        <RangeFilter value={range} onChange={setRange} />
        <Button type="primary" icon={<SearchOutlined />} onClick={() => setApplied(cfg)}>{t('p6.query')}</Button>
        <SaveReportButton kind="efficiency" config={cfg} />
      </Space>
      <Card size="small" className="mb-3" title={t('p6.effByDoc')} extra={<ExportButton file={t('p6.effByDoc')} head={docCols.map((c) => String(c.title))}
        rows={(data?.docTypes ?? []).map((r) => [t(`doctype.${r.docType}`, { defaultValue: r.nameZh }), r.submitted, r.approved, r.rejected, r.returned, r.avgHours ?? '', r.p90Hours ?? ''])} />}>
        <Table {...tableProps} rowKey="docType" dataSource={data?.docTypes ?? []} columns={docCols} />
      </Card>
      <Card size="small" className="mb-3" title={`${t('p6.effByStep')}(${t('p6.slowTip', { h: SLOW_HOURS })})`} extra={<ExportButton file={t('p6.effByStep')} head={stepCols.map((c) => String(c.title))}
        rows={steps.map((r) => [r.name, r.handled, r.avgHours ?? '', r.p90Hours ?? '', r.reminded, r.pending])} />}>
        <Table {...tableProps} rowKey="name" dataSource={steps} columns={stepCols} />
      </Card>
      <Card size="small" title={t('p6.effByUser')} extra={<ExportButton file={t('p6.effByUser')} head={userCols.map((c) => String(c.title))}
        rows={(data?.assignees ?? []).map((r) => [r.name, r.handled, r.avgHours ?? '', r.reminded, r.pending])} />}>
        <Table {...tableProps} rowKey="userId" dataSource={data?.assignees ?? []} columns={userCols} />
      </Card>
    </div>
  );
}
