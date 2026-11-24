// 工程项目看板:每个项目的合同额、产值、收款、成本构成与毛利;点项目看月度趋势
import { Card, Col, Empty, Progress, Row, Statistic, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { ChartOption, EChart } from '../../components/EChart';
import { useTheme } from '../../theme/ThemeProvider';
import { money, Named, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface ProjectRow extends Named {
  id: string; code: string; country: string | null;
  contract: number; measured: number; received: number; subSettled: number; subPaid: number; purchase: number; material: number; expense: number; labor?: number; equipment?: number; cost: number;
  schedule: { planId: string; planned: number; actual: number; planEnd: string | null } | null;
  targetCost: number | null; margin: number; marginRate: number | null; progress: number | null;
}

const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);

export default function EngDashboard() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { data, loading } = useApi(() => api<ProjectRow[]>('/eng/projects'), []);
  const [selected, setSelected] = useState<string>();
  const current = data?.find((p) => p.id === selected) ?? data?.find((p) => p.contract > 0) ?? data?.[0];
  const trend = useApi(() => (current ? api<{ month: string; measured: number; cost: number }[]>(`/eng/projects/${current.id}/trend`) : Promise.resolve([])), [current?.id]);

  const totals = useMemo(() => (data ?? []).reduce((s, p) => ({ contract: s.contract + p.contract, measured: s.measured + p.measured, margin: s.margin + p.margin }), { contract: 0, measured: 0, margin: 0 }), [data]);

  const columns: ColumnsType<ProjectRow> = [
    { title: t('eng.projects'), fixed: 'left', width: 240, render: (_, p) => <div><Typography.Link onClick={() => setSelected(p.id)}>{pickName(p)}</Typography.Link><div className="text-xs text-gray-400">{p.code}{p.country ? ` · ${p.country}` : ''}</div></div> },
    { title: t('eng.contract'), dataIndex: 'contract', width: 130, align: 'right', render: (v) => money(v) },
    { title: t('eng.measured'), dataIndex: 'measured', width: 130, align: 'right', render: (v) => money(v) },
    { title: t('eng.progress'), width: 130, render: (_, p) => (p.progress === null ? '—' : <Progress percent={Math.round(p.progress * 100)} size="small" />) },
    { title: t('eng.received'), dataIndex: 'received', width: 120, align: 'right', render: (v) => money(v) },
    { title: t('eng.subSettled'), dataIndex: 'subSettled', width: 120, align: 'right', render: (v) => money(v) },
    { title: t('eng.material'), dataIndex: 'material', width: 110, align: 'right', render: (v) => money(v) },
    { title: t('eng.expense'), dataIndex: 'expense', width: 110, align: 'right', render: (v) => money(v) },
    { title: t('eng.labor'), dataIndex: 'labor', width: 110, align: 'right', render: (v) => money(v ?? 0) },
    { title: t('eng.equipment'), dataIndex: 'equipment', width: 110, align: 'right', render: (v) => money(v ?? 0) },
    {
      title: t('eng.cost'), width: 140, align: 'right', render: (_, p) => (
        <span>{money(p.cost)}{p.targetCost !== null && p.cost > p.targetCost && <Tag color="red" className="ml-1">{t('eng.costOver')}</Tag>}</span>
      ),
    },
    { title: t('eng.targetCost'), dataIndex: 'targetCost', width: 120, align: 'right', render: (v) => (v === null ? '—' : money(v)) },
    { title: t('eng.margin'), dataIndex: 'margin', width: 120, align: 'right', render: (v: number) => <span style={{ color: v < 0 ? '#f5222d' : undefined }}>{money(v)}</span> },
    { title: t('eng.marginRate'), dataIndex: 'marginRate', width: 90, align: 'right', render: (v: number | null) => <span style={{ color: v !== null && v < 0 ? '#f5222d' : undefined }}>{pct(v)}</span> },
    {
      // 实际落后计划超过 5 个百分点标红
      title: t('eng.schedule'), width: 170, render: (_, p) => (!p.schedule ? <span className="text-gray-400">{t('eng.noPlan')}</span> : (
        <span>
          {p.schedule.planned.toFixed(1)}% / {p.schedule.actual.toFixed(1)}%
          {p.schedule.planned - p.schedule.actual > 5 && <Tag color="red" className="ml-1">{t('eng.behind')}</Tag>}
        </span>
      )),
    },
    { title: t('eng.purchase'), dataIndex: 'purchase', width: 130, align: 'right', render: (v) => <span className="text-gray-500">{money(v)}</span> },
  ];

  const trendOption: ChartOption = {
    color: [theme.primaryColor, '#fa8c16'],
    tooltip: { trigger: 'axis', valueFormatter: (v: number) => money(v) },
    legend: { top: 0 },
    grid: { left: 70, right: 20, top: 36, bottom: 30 },
    xAxis: { type: 'category', data: (trend.data ?? []).map((x) => x.month) },
    yAxis: { type: 'value' },
    series: [
      { name: t('eng.measured'), type: 'bar', barMaxWidth: 32, data: (trend.data ?? []).map((x) => Math.round(x.measured)), itemStyle: { borderRadius: [3, 3, 0, 0] } },
      { name: t('eng.cost'), type: 'bar', barMaxWidth: 32, data: (trend.data ?? []).map((x) => Math.round(x.cost)), itemStyle: { borderRadius: [3, 3, 0, 0] } },
    ],
  };

  const breakdown: ChartOption | null = current ? {
    color: ['#13c2c2', '#722ed1', '#fa8c16'],
    tooltip: { trigger: 'item', valueFormatter: (v: number) => money(v) },
    legend: { bottom: 0 },
    series: [{
      type: 'pie', radius: ['45%', '70%'], center: ['50%', '45%'], label: { show: false }, itemStyle: { borderColor: '#fff', borderWidth: 2 },
      data: [
        { name: t('eng.subSettled'), value: Math.round(current.subSettled) },
        { name: t('eng.material'), value: Math.round(current.material) },
        { name: t('eng.expense'), value: Math.round(current.expense) },
        { name: t('eng.labor'), value: Math.round(current.labor ?? 0) },
        { name: t('eng.equipment'), value: Math.round(current.equipment ?? 0) },
      ],
    }],
  } : null;

  return (
    <div>
      <Row gutter={[12, 12]} className="mb-3">
        <Col xs={24} md={8}><Card size="small"><Statistic title={t('eng.totalContract')} value={totals.contract} precision={2} loading={loading} /></Card></Col>
        <Col xs={24} md={8}><Card size="small"><Statistic title={t('eng.totalMeasured')} value={totals.measured} precision={2} loading={loading} /></Card></Col>
        <Col xs={24} md={8}><Card size="small"><Statistic title={t('eng.totalMargin')} value={totals.margin} precision={2} loading={loading} styles={{ content: { color: totals.margin < 0 ? '#f5222d' : undefined } }} /></Card></Col>
      </Row>
      <Card size="small" title={t('eng.title')} className="mb-3" extra={<Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('eng.caliber')}</Typography.Text>}>
        <Table<ProjectRow>
          rowKey="id" size="middle" loading={loading} dataSource={data ?? []} columns={columns} pagination={false} scroll={{ x: 1900 }}
          onRow={(p) => ({ onClick: () => setSelected(p.id), style: { cursor: 'pointer', background: p.id === current?.id ? 'var(--erp-section-bg)' : undefined } })}
        />
      </Card>
      {current && (
        <Row gutter={12}>
          <Col xs={24} xl={16}>
            <Card size="small" title={`${t('eng.trend')} · ${pickName(current)}`}>
              {trend.data?.length ? <EChart option={trendOption} /> : <Empty />}
            </Card>
          </Col>
          <Col xs={24} xl={8}>
            <Card size="small" title={`${t('eng.cost')} · ${pickName(current)}`}>
              {current.cost > 0 && breakdown ? <EChart option={breakdown} /> : <Empty />}
            </Card>
          </Col>
        </Row>
      )}
    </div>
  );
}
