// 经营计划执行:项目当前经营计划(按月)与实际对比——产值(业主计量)、营业额(销项开票)、收款、付款;本位币
// 表格逐月显示 计划 / 实际 / 完成率,偏差超过 10% 标红;下方累计曲线
import { Card, Empty, Segmented, Select, Space, Table, Typography } from 'antd';
import * as echarts from 'echarts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

type Key = 'output' | 'revenue' | 'receipt' | 'payment';
interface Exec {
  plan: { id: string; docNo: string; version: string | null } | null;
  months: { month: string; plan: Record<Key, number>; actual: Record<Key, number>; remark?: string | null }[];
}
const KEYS: Key[] = ['output', 'revenue', 'receipt', 'payment'];

export default function PlanExecutionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const md = useMasterdata();
  const [params, setParams] = useSearchParams();
  const projectId = params.get('project') ?? undefined;
  const [metric, setMetric] = useState<Key>('output');
  const { data, loading } = useApi(() => (projectId ? api<Exec>(`/eng/projects/${projectId}/plan-execution`) : Promise.resolve(null)), [projectId]);
  const chartRef = useRef<HTMLDivElement>(null);

  const rows = data?.months ?? [];
  const cum = useMemo(() => {
    let p = 0; let a = 0;
    return rows.map((r) => { p += r.plan[metric]; a += r.actual[metric]; return { month: r.month, p, a }; });
  }, [rows, metric]);

  useEffect(() => {
    if (!chartRef.current || !cum.length) return;
    const c = echarts.init(chartRef.current);
    c.setOption({
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => money(v) },
      legend: { top: 0, data: [t('bp.cumPlan'), t('bp.cumActual')] },
      grid: { left: 70, right: 20, top: 36, bottom: 30 },
      xAxis: { type: 'category', data: cum.map((x) => x.month) },
      yAxis: { type: 'value' },
      series: [
        { name: t('bp.cumPlan'), type: 'line', data: cum.map((x) => Math.round(x.p)), lineStyle: { type: 'dashed' }, color: '#8c8c8c' },
        { name: t('bp.cumActual'), type: 'line', data: cum.map((x) => Math.round(x.a)), color: '#1677ff', areaStyle: { opacity: 0.08 } },
      ],
    });
    const onResize = () => c.resize();
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); c.dispose(); };
  }, [cum, t]);

  const engProjects = (md?.projects ?? []).filter((p) => p.kind !== 'trade');
  const rate = (p: number, a: number) => (p ? Math.round((a / p) * 100) : null);
  const cell = (p: number, a: number) => {
    const r = rate(p, a);
    const off = r !== null && Math.abs(r - 100) > 10;
    return (
      <div style={{ textAlign: 'right', lineHeight: 1.3 }}>
        <div>{money(a)}</div>
        <div style={{ fontSize: 12, color: '#888' }}>{money(p)}{r !== null && <span style={{ marginLeft: 6, color: off ? '#cf1322' : '#389e0d' }}>{r}%</span>}</div>
      </div>
    );
  };
  const total = (k: Key, side: 'plan' | 'actual') => rows.reduce((s, r) => s + r[side][k], 0);

  return (
    <Card size="small" title={t('nav.planExecution')} extra={(
      <Space>
        <Select showSearch optionFilterProp="label" placeholder={t('gt.pickProject')} style={{ width: 280 }} value={projectId}
          options={engProjects.map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }))} onChange={(v) => setParams({ project: v })} />
      </Space>
    )}>
      {!projectId && <Empty description={t('gt.pickProject')} />}
      {projectId && data && (
        <>
          <Space className="mb-2" wrap>
            {data.plan
              ? <Typography.Text>{t('bp.current')}:<Typography.Link onClick={() => navigate(`/biz/business_plan/${data.plan!.id}`)}>{data.plan.version || data.plan.docNo}</Typography.Link></Typography.Text>
              : <Typography.Text type="warning">{t('bp.noPlan')}</Typography.Text>}
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('bp.tip')}</Typography.Text>
          </Space>
          <Table size="small" rowKey="month" loading={loading} pagination={false} dataSource={rows} scroll={{ x: 900 }}
            columns={[
              { title: t('bp.month'), dataIndex: 'month', width: 100, fixed: 'left' },
              ...KEYS.map((k) => ({ title: t(`bp.${k}`), key: k, render: (_: unknown, r: Exec['months'][number]) => cell(r.plan[k], r.actual[k]) })),
            ]}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0}><b>{t('common.total')}</b></Table.Summary.Cell>
                {KEYS.map((k, i) => <Table.Summary.Cell key={k} index={i + 1}>{cell(total(k, 'plan'), total(k, 'actual'))}</Table.Summary.Cell>)}
              </Table.Summary.Row>
            )} />
          <div className="mt-4 mb-1">
            <Segmented value={metric} onChange={(v) => setMetric(v as Key)} options={KEYS.map((k) => ({ value: k, label: t(`bp.${k}`) }))} />
          </div>
          {rows.length ? <div ref={chartRef} style={{ height: 320 }} /> : <Empty />}
        </>
      )}
    </Card>
  );
}
