// 数据中心 - 里程碑分析:选里程碑 / 单据类型 / 分组 / 区间 → 表格 + 柱状图,可保存为报表
import { SearchOutlined } from '@ant-design/icons';
import { App, Button, Card, Segmented, Select, Space, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { ChartOption, EChart } from '../../components/EChart';
import { money } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { ExportButton, fmt, RangeFilter, rangeOf, SaveReportButton, Stat, useBaseCode, useDocTypeOptions, usePalette } from './shared';

export interface EventsCfg { events: string[]; docTypes: string[]; groupBy: string; from?: string; to?: string }
const GROUPS = ['docType', 'dept', 'month', 'user', 'event'];

export default function EventsTab({ initial }: { initial?: Partial<EventsCfg> }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const palette = usePalette();
  const baseCode = useBaseCode();
  const docTypeOptions = useDocTypeOptions();
  const meta = useApi(() => api<{ events: { code: string; nameZh: string }[] }>('/data-center/meta'), []);
  const [events, setEvents] = useState<string[]>(initial?.events ?? ['approved']);
  const [docTypes, setDocTypes] = useState<string[]>(initial?.docTypes ?? []);
  const [groupBy, setGroupBy] = useState(initial?.groupBy ?? 'docType');
  const [range, setRange] = useState(() => rangeOf(initial));
  const [metric, setMetric] = useState<'count' | 'amount'>('count');
  // 点「查询」后才发请求,避免选一项查一次
  const [applied, setApplied] = useState<EventsCfg>(() => ({ events, docTypes, groupBy, from: fmt(range[0]), to: fmt(range[1]) }));

  const cfg: EventsCfg = { events, docTypes, groupBy, from: fmt(range[0]), to: fmt(range[1]) };
  const list = useApi(() => api<Stat[]>('/data-center/events', {
    query: { from: applied.from, to: applied.to, events: applied.events.join(','), docTypes: applied.docTypes.join(','), groupBy: applied.groupBy },
  }).catch((e) => { message.error(e.message); return [] as Stat[]; }), [JSON.stringify(applied)]);

  const labelOf = (r: Stat) => (applied.groupBy === 'docType' ? t(`doctype.${r.key}`, { defaultValue: r.label }) : applied.groupBy === 'event' ? t(`p6.ev.${r.key}`, { defaultValue: r.label }) : r.label);
  const rows = list.data ?? [];

  const option = useMemo<ChartOption>(() => ({
    color: [palette[0]],
    grid: { left: 8, right: 24, top: 24, bottom: 28, containLabel: true },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: (ps: { dataIndex: number }[]) => { const r = rows[ps[0].dataIndex]; return `${labelOf(r)}<br/>${t('p6.count')}: ${r.count}<br/>${t('p6.baseAmount')}: ${money(r.baseAmount)} ${baseCode}`; },
    },
    xAxis: { type: 'category', data: rows.map(labelOf), axisLabel: { interval: 0, rotate: rows.length > 8 ? 30 : 0 } },
    yAxis: metric === 'count'
      ? { type: 'value', name: t('p6.unitDoc'), minInterval: 1 }
      : { type: 'value', name: baseCode, axisLabel: { formatter: (v: number) => money(v, 0) } },
    series: [{ type: 'bar', barMaxWidth: 32, data: rows.map((r) => (metric === 'count' ? r.count : Number(r.baseAmount))) }],
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [rows, metric, palette, baseCode, t]);

  const columns: ColumnsType<Stat> = [
    { title: t(`p6.grp.${applied.groupBy}`), render: (_, r) => labelOf(r) },
    { title: t('p6.count'), dataIndex: 'count', width: 110, align: 'right', sorter: (a, b) => a.count - b.count },
    { title: `${t('p6.baseAmount')}(${baseCode})`, dataIndex: 'baseAmount', width: 190, align: 'right', render: (v) => money(v), sorter: (a, b) => Number(a.baseAmount) - Number(b.baseAmount) },
  ];

  return (
    <div>
      <Space wrap className="mb-3">
        <Select
          mode="multiple" allowClear maxTagCount="responsive" style={{ minWidth: 220 }} placeholder={t('p6.pickEvents')} value={events} onChange={setEvents}
          options={(meta.data?.events ?? []).map((e) => ({ value: e.code, label: t(`p6.ev.${e.code}`, { defaultValue: e.nameZh }) }))}
        />
        <Select
          mode="multiple" allowClear showSearch optionFilterProp="label" maxTagCount="responsive" style={{ minWidth: 240 }} placeholder={t('p6.allDocTypes')}
          value={docTypes} onChange={setDocTypes} options={docTypeOptions}
        />
        <Select value={groupBy} onChange={setGroupBy} style={{ width: 150 }} options={GROUPS.map((g) => ({ value: g, label: `${t('p6.groupBy')}:${t(`p6.grp.${g}`)}` }))} />
        <RangeFilter value={range} onChange={setRange} />
        <Button type="primary" icon={<SearchOutlined />} onClick={() => setApplied(cfg)}>{t('p6.query')}</Button>
        <SaveReportButton kind="events" config={{ ...cfg }} />
        <ExportButton file={t('p6.tabEvents')} head={[t(`p6.grp.${applied.groupBy}`), t('p6.count'), `${t('p6.baseAmount')}(${baseCode})`]} rows={rows.map((r) => [labelOf(r), r.count, Number(r.baseAmount)])} />
      </Space>
      <Card size="small" className="mb-3" loading={list.loading} extra={<Segmented size="small" value={metric} onChange={(v) => setMetric(v as 'count' | 'amount')} options={[{ value: 'count', label: t('p6.count') }, { value: 'amount', label: t('p6.baseAmount') }]} />}>
        <EChart option={option} height={300} />
      </Card>
      <Table size="small" rowKey="key" loading={list.loading} dataSource={rows} columns={columns} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} />
    </div>
  );
}
