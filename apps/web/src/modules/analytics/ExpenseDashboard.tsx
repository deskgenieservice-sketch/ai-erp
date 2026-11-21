// 费用分析看板:KPI + 趋势 + 部门/科目/项目分布 + 审批效率 + AI 解读
// 统计范围由后端按当前用户数据权限决定
import { ReloadOutlined, RobotOutlined } from '@ant-design/icons';
import { App, Button, Card, Col, DatePicker, Drawer, Empty, Row, Select, Skeleton, Space, Statistic, Table, Tabs, Typography, TreeSelect } from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { ChartOption, EChart } from '../../components/EChart';
import { Markdown } from '../../components/Markdown';
import { useTheme } from '../../theme/ThemeProvider';
import { money, Named, pickName, shade } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { buildOrgTree } from '../../utils/org';
import { useApi } from '../../utils/useApi';
import FxExposurePanel from './FxExposurePanel';

interface Item extends Named { id: string | null; amount: number; count?: number }
interface ExpenseStats {
  kpi: { totalAmount: number; count: number; avgAmount: number; pendingAmount: number; pendingCount: number; avgApprovalHours: number };
  trend: { month: string; amount: number; count: number }[];
  byDept: Item[];
  bySubject: Item[];
  byProject: Item[];
  topClaimants: Item[];
  byStatus: { status: string; count: number }[];
  workflow: (Named & { avgHours: number; count: number })[];
}

/** 分类色:以主题主色为首,其余为辨识度较高的固定色 */
function palette(primary: string) {
  return [primary, '#13c2c2', '#fa8c16', '#722ed1', '#52c41a', '#eb2f96', '#faad14', '#2f54eb', '#a0d911', '#8c8c8c'];
}

export default function ExpenseDashboard() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { theme } = useTheme();
  const md = useMasterdata();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().subtract(5, 'month').startOf('month'), dayjs()]);
  const [deptId, setDeptId] = useState<string>();
  const [projectId, setProjectId] = useState<string>();
  const [insight, setInsight] = useState<string | null>(null);
  const [insightBusy, setInsightBusy] = useState(false);

  const filter = { from: range[0].format('YYYY-MM-DD'), to: range[1].format('YYYY-MM-DD'), deptId, projectId };
  const { data, loading, reload } = useApi(() => api<ExpenseStats>('/analytics/expense', { query: filter }), [JSON.stringify(filter)]);
  const colors = palette(theme.primaryColor);
  const orgTree = useMemo(() => buildOrgTree(md?.orgs ?? []), [md]);

  const tooltipMoney = { trigger: 'axis', valueFormatter: (v: number) => money(v) };

  const charts = useMemo(() => {
    if (!data) return null;
    const trend: ChartOption = {
      color: [colors[0], colors[2]],
      tooltip: { trigger: 'axis' },
      legend: { top: 0 },
      grid: { left: 60, right: 50, top: 36, bottom: 30 },
      xAxis: { type: 'category', data: data.trend.map((x) => x.month) },
      yAxis: [{ type: 'value', name: t('analytics.amount') }, { type: 'value', name: t('analytics.count'), splitLine: { show: false } }],
      series: [
        { name: t('analytics.amount'), type: 'bar', data: data.trend.map((x) => Math.round(x.amount)), barMaxWidth: 36, itemStyle: { borderRadius: [3, 3, 0, 0] } },
        { name: t('analytics.count'), type: 'line', yAxisIndex: 1, smooth: true, data: data.trend.map((x) => x.count) },
      ],
    };
    const bar = (items: Item[], color: string, horizontal = false): ChartOption => {
      const names = items.map((x) => pickName(x));
      const values = items.map((x) => Math.round(x.amount));
      return {
        color: [color],
        tooltip: tooltipMoney,
        grid: { left: horizontal ? 150 : 60, right: 30, top: 16, bottom: 30 },
        xAxis: horizontal ? { type: 'value' } : { type: 'category', data: names, axisLabel: { interval: 0, width: 90, overflow: 'truncate' } },
        yAxis: horizontal ? { type: 'category', data: names.slice().reverse(), axisLabel: { width: 140, overflow: 'truncate' } } : { type: 'value' },
        series: [{ type: 'bar', data: horizontal ? values.slice().reverse() : values, barMaxWidth: 28, itemStyle: { borderRadius: horizontal ? [0, 3, 3, 0] : [3, 3, 0, 0] } }],
      };
    };
    const pie: ChartOption = {
      color: colors,
      tooltip: { trigger: 'item', valueFormatter: (v: number) => money(v) },
      legend: { type: 'scroll', orient: 'vertical', right: 0, top: 'middle' },
      series: [{
        type: 'pie', radius: ['45%', '70%'], center: ['38%', '50%'], itemStyle: { borderColor: '#fff', borderWidth: 2 },
        label: { show: false }, data: data.bySubject.map((x) => ({ name: pickName(x), value: Math.round(x.amount) })),
      }],
    };
    const wf: ChartOption = {
      color: [shade(colors[0], 0.25)],
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => `${v} ${t('analytics.hours')}` },
      grid: { left: 120, right: 30, top: 16, bottom: 30 },
      xAxis: { type: 'value', name: t('analytics.hours') },
      yAxis: { type: 'category', data: data.workflow.map((x) => pickName(x)) },
      series: [{ type: 'bar', data: data.workflow.map((x) => x.avgHours), barMaxWidth: 24, label: { show: true, position: 'right' } }],
    };
    return { trend, dept: bar(data.byDept, colors[0]), project: bar(data.byProject, colors[3], true), pie, wf };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, theme.primaryColor, t]);

  const runInsight = async () => {
    setInsightBusy(true);
    setInsight('');
    try {
      setInsight((await api<{ reply: string }>('/analytics/expense/insight', { body: filter })).reply);
    } catch (e) {
      setInsight(null);
      message.error((e as ApiError).message);
    } finally {
      setInsightBusy(false);
    }
  };

  const kpi = data?.kpi;
  const stat = (title: string, value: number | undefined, suffix?: string, precision = 2) => (
    <Card size="small"><Statistic title={title} value={value ?? 0} precision={precision} suffix={suffix} loading={loading} /></Card>
  );

  const expensePanel = (
    <div>
      <Card size="small" className="mb-3">
        <Space wrap>
          <Typography.Text strong>{t('analytics.title')}</Typography.Text>
          <DatePicker.RangePicker value={range} allowClear={false} onChange={(v) => v && setRange([v[0]!, v[1]!])} />
          <TreeSelect allowClear treeDefaultExpandAll placeholder={t('analytics.dept')} style={{ width: 200 }} treeData={orgTree} value={deptId} onChange={setDeptId} />
          <Select allowClear placeholder={t('analytics.project')} style={{ width: 220 }} value={projectId} onChange={setProjectId}
            options={md?.projects.map((p) => ({ value: p.id, label: pickName(p) }))} />
          <Button icon={<ReloadOutlined />} onClick={() => reload()}>{t('common.refresh')}</Button>
          <Button type="primary" icon={<RobotOutlined />} onClick={runInsight} loading={insightBusy}>{t('analytics.insight')}</Button>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('analytics.scopeTip')}</Typography.Text>
        </Space>
      </Card>

      <Row gutter={[12, 12]} className="mb-3">
        <Col xs={12} md={8} xl={4}>{stat(t('analytics.totalAmount'), kpi?.totalAmount, t('analytics.unit'))}</Col>
        <Col xs={12} md={8} xl={4}>{stat(t('analytics.count'), kpi?.count, undefined, 0)}</Col>
        <Col xs={12} md={8} xl={4}>{stat(t('analytics.avgAmount'), kpi?.avgAmount, t('analytics.unit'))}</Col>
        <Col xs={12} md={8} xl={4}>{stat(t('analytics.pending'), kpi?.pendingAmount, t('analytics.unit'))}</Col>
        <Col xs={12} md={8} xl={4}>{stat(t('analytics.pending') + ' · ' + t('analytics.count'), kpi?.pendingCount, undefined, 0)}</Col>
        <Col xs={12} md={8} xl={4}>{stat(t('analytics.avgHours'), kpi?.avgApprovalHours, t('analytics.hours'), 1)}</Col>
      </Row>

      {loading && !data ? <Card><Skeleton active /></Card> : !data || !data.kpi.count ? <Card><Empty /></Card> : charts && (
        <Row gutter={[12, 12]}>
          <Col xs={24} xl={16}><Card size="small" title={t('analytics.trend')}><EChart option={charts.trend} /></Card></Col>
          <Col xs={24} xl={8}><Card size="small" title={t('analytics.bySubject')}><EChart option={charts.pie} /></Card></Col>
          <Col xs={24} xl={12}><Card size="small" title={t('analytics.byDept')}><EChart option={charts.dept} /></Card></Col>
          <Col xs={24} xl={12}><Card size="small" title={t('analytics.byProject')}><EChart option={charts.project} /></Card></Col>
          <Col xs={24} xl={12}><Card size="small" title={t('analytics.workflow')}><EChart option={charts.wf} height={220} /></Card></Col>
          <Col xs={24} xl={12}>
            <Card size="small" title={t('analytics.topClaimants')}>
              <Table<Item>
                size="small" pagination={false} rowKey={(r) => String(r.id)} dataSource={data.topClaimants}
                columns={[
                  { title: '#', width: 40, render: (_, __, i) => i + 1 },
                  { title: t('iam.name'), render: (_, r) => pickName(r) },
                  { title: t('analytics.count'), dataIndex: 'count', width: 80, align: 'right' },
                  { title: t('analytics.amount'), width: 140, align: 'right', render: (_, r) => money(r.amount) },
                ]}
              />
            </Card>
          </Col>
        </Row>
      )}

      <Drawer title={<span><RobotOutlined style={{ color: 'var(--erp-primary)' }} /> {t('analytics.insightTitle')}</span>} open={insight !== null} onClose={() => setInsight(null)} size={560}>
        {insightBusy ? <Skeleton active paragraph={{ rows: 8 }} /> : <Markdown>{insight ?? ''}</Markdown>}
      </Drawer>
    </div>
  );

  // 费用分析 + 汇率风险敞口两个页签(敞口页签首次切换时才请求数据)
  return (
    <Tabs items={[
      { key: 'expense', label: t('analytics.title'), children: expensePanel },
      { key: 'fx', label: t('aitrade.fx.tab'), children: <FxExposurePanel /> },
    ]} />
  );
}
