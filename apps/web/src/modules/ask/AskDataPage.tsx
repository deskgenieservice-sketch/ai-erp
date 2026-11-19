// 自然语言查数:输入业务问题 → 系统理解成的查询条件(可核对)→ 表格 + 图表
// 只统计本人有权查看的数据;默认只统计已审批单据,可在结果上方勾选「包含全部状态」重新查询(不再经过大模型)
import { RobotOutlined, SearchOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Collapse, Empty, Input, Segmented, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { ChartOption, EChart } from '../../components/EChart';
import { useTheme } from '../../theme/ThemeProvider';
import { money, pickName } from '../../utils/format';

type Chart = 'table' | 'bar' | 'line' | 'pie';
interface Spec { dataset: string; includeAllStatus?: boolean; chart?: Chart; title?: string | null; [k: string]: unknown }
interface Column { key: string; labelZh: string; labelEn: string; kind: 'dimension' | 'metric' }
interface Result {
  question: string | null; spec: Spec; dataset: { code: string; nameZh: string; nameEn: string };
  interpretation: { dataset: string; metrics: string[]; groupBy: string[]; filters: string[] };
  columns: Column[]; rows: Record<string, string | number | null>[];
}

const EXAMPLES = [
  '今年每个月业主计量产值是多少?',
  '各客户已审批销售合同金额合计,从高到低',
  '各费用科目的报销金额占比',
  '各项目的分包结算金额',
];

export default function AskDataPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { theme } = useTheme();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chart, setChart] = useState<Chart>('table');

  const ask = async (q = question) => {
    if (!q.trim()) return;
    setQuestion(q);
    setBusy(true);
    setError(null);
    try {
      const r = await api<Result>('/ask/query', { body: { question: q.trim() } });
      setResult(r);
      setChart(r.spec.chart ?? 'table');
    } catch (e) { setError(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };

  /** 调整条件后直接重查(不经过大模型) */
  const rerun = async (patch: Partial<Spec>) => {
    if (!result) return;
    setBusy(true);
    try {
      setResult(await api<Result>('/ask/run', { body: { spec: { ...result.spec, ...patch }, question: result.question } }));
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };

  const dims = result?.columns.filter((c) => c.kind === 'dimension') ?? [];
  const metrics = result?.columns.filter((c) => c.kind === 'metric') ?? [];
  const columns: ColumnsType<Record<string, string | number | null>> = (result?.columns ?? []).map((c) => ({
    title: pickName({ nameZh: c.labelZh, nameEn: c.labelEn }), dataIndex: c.key, key: c.key,
    align: c.kind === 'metric' ? 'right' : 'left',
    render: (v: string | number | null) => (c.kind === 'metric' ? (v === null ? '—' : money(v)) : v ?? '—'),
    sorter: c.kind === 'metric' ? (a, b) => Number(a[c.key] ?? 0) - Number(b[c.key] ?? 0) : undefined,
  }));

  const option = useMemo<ChartOption | null>(() => {
    if (!result || chart === 'table' || !dims.length || !metrics.length) return null;
    const cats = result.rows.map((r) => String(r[dims[0].key] ?? '—'));
    if (chart === 'pie') {
      return {
        tooltip: { trigger: 'item', valueFormatter: (v: number) => money(v) }, legend: { type: 'scroll', bottom: 0 },
        series: [{ type: 'pie', radius: ['40%', '68%'], data: result.rows.map((r, i) => ({ name: cats[i], value: Number(r[metrics[0].key] ?? 0) })) }],
      };
    }
    return {
      color: [theme.primaryColor, '#fa8c16', '#13c2c2', '#722ed1'],
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => money(v) }, legend: { top: 0 },
      grid: { left: 80, right: 20, top: 36, bottom: 60 },
      xAxis: { type: 'category', data: cats, axisLabel: { rotate: cats.length > 6 ? 30 : 0 } }, yAxis: { type: 'value' },
      series: metrics.map((m) => ({ name: pickName({ nameZh: m.labelZh, nameEn: m.labelEn }), type: chart, data: result.rows.map((r) => Number(r[m.key] ?? 0)), barMaxWidth: 36 })),
    };
  }, [result, chart, dims, metrics, theme.primaryColor]);

  return (
    <Card size="small" title={<span><RobotOutlined /> {t('menu.ask')}</span>}>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('ask.hint')}</Typography.Paragraph>
      <Space.Compact style={{ width: '100%', maxWidth: 820 }}>
        <Input
          size="large" allowClear maxLength={500} value={question} placeholder={t('ask.placeholder')} prefix={<SearchOutlined />}
          onChange={(e) => setQuestion(e.target.value)} onPressEnter={() => ask()}
        />
        <Button size="large" type="primary" loading={busy} onClick={() => ask()}>{t('ask.ask')}</Button>
      </Space.Compact>
      <Space wrap className="mt-2">
        {EXAMPLES.map((x) => <Tag key={x} className="cursor-pointer" onClick={() => ask(x)}>{x}</Tag>)}
      </Space>
      {busy && !result && <Alert className="mt-3" type="info" showIcon title={t('ask.thinking')} />}
      {error && <Alert className="mt-3" type="warning" showIcon title={error} />}
      {result && (
        <div className="mt-4">
          <Typography.Title level={5} style={{ marginTop: 0 }}>{result.spec.title || result.question}</Typography.Title>
          {/* 系统理解成的条件:让用户核对口径 */}
          <Space wrap size={[6, 6]} className="mb-3">
            <Tag color="blue">{t('ask.dataset')}:{result.interpretation.dataset}</Tag>
            {result.interpretation.metrics.map((x) => <Tag key={x} color="green">{x}</Tag>)}
            {result.interpretation.groupBy.map((x) => <Tag key={x} color="purple">{t('ask.groupBy')}:{x}</Tag>)}
            {result.interpretation.filters.map((x) => <Tag key={x}>{x}</Tag>)}
            <Checkbox checked={!!result.spec.includeAllStatus} disabled={busy} onChange={(e) => rerun({ includeAllStatus: e.target.checked })}>{t('ask.allStatus')}</Checkbox>
          </Space>
          {!result.rows.length ? <Empty description={t('ask.noData')} /> : (
            <>
              {!!dims.length && (
                <Segmented
                  className="mb-3" value={chart} onChange={(v) => setChart(v as Chart)}
                  options={(['table', 'bar', 'line', 'pie'] as Chart[]).map((c) => ({ value: c, label: t(`ask.chart.${c}`) }))}
                />
              )}
              {option ? <EChart option={option} height={340} /> : (
                <Table rowKey={(_, i) => String(i)} size="small" columns={columns} dataSource={result.rows} pagination={result.rows.length > 20 ? { pageSize: 20 } : false} scroll={{ x: 'max-content' }} />
              )}
            </>
          )}
          <Collapse
            ghost className="mt-2" size="small"
            items={[{ key: 'spec', label: t('ask.showSpec'), children: <pre style={{ fontSize: 12, margin: 0, whiteSpace: 'pre-wrap' }}>{JSON.stringify(result.spec, null, 2)}</pre> }]}
          />
        </div>
      )}
    </Card>
  );
}
