// 数据中心 - 总览:里程碑统计卡 + 待办积压 + 批复 Top10 + 按月趋势
import { App, Card, Col, Row, Select, Space, Spin, Statistic, theme } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { ChartOption, EChart } from '../../components/EChart';
import { money, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useAuth } from '../../auth/AuthProvider';
import { useApi } from '../../utils/useApi';
import { ExportButton, fmt, RangeFilter, Stat, useBaseCode, usePalette, yearRange } from './shared';

interface Overview {
  byEvent: Stat[]; topApproved: Stat[];
  backlog: { approving: number; handling: number; pendingTasks: number; overdueTasks48h: number; drafts: number };
}

const SHOW = ['submitted', 'approved', 'signed', 'paid', 'confirmed', 'filed', 'completed'];
const BACKLOG = ['approving', 'handling', 'pendingTasks', 'overdueTasks48h', 'drafts'] as const;

export default function OverviewTab() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const palette = usePalette();
  const baseCode = useBaseCode();
  const md = useMasterdata();
  const [range, setRange] = useState(yearRange);
  const [companyId, setCompanyId] = useState<string>();
  const { me, can } = useAuth();
  // 公司筛选:管理员可选全部公司;其他人只能在本人可进入的公司里选(服务端同样校验),只有一家时不显示
  const companies = can('*') ? (md?.orgs ?? []).filter((o) => o.type === 'company') : (me?.companies ?? []);
  const q = { from: fmt(range[0]), to: fmt(range[1]), companyId };

  const ov = useApi(() => api<Overview>('/data-center/overview', { query: q }).catch((e) => { message.error(e.message); throw e; }), [fmt(range[0]), fmt(range[1]), companyId]);
  const trend = useApi(async () => {
    const [a, s] = await Promise.all([
      api<Stat[]>('/data-center/events', { query: { ...q, events: 'approved', groupBy: 'month' } }),
      api<Stat[]>('/data-center/events', { query: { ...q, events: 'signed', groupBy: 'month' } }),
    ]);
    return { a, s };
  }, [fmt(range[0]), fmt(range[1]), companyId]);

  const evLabel = (k: string, label?: string) => t(`p6.ev.${k}`, { defaultValue: label ?? k });
  const stat = (k: string) => ov.data?.byEvent.find((x) => x.key === k);

  const topOption = useMemo<ChartOption>(() => {
    const rows = [...(ov.data?.topApproved ?? [])].slice(0, 10).reverse();
    return {
      color: [palette[0]],
      grid: { left: 8, right: 24, top: 16, bottom: 28, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps: { dataIndex: number }[]) => {
        const r = rows[ps[0].dataIndex];
        return `${r.label}<br/>${t('p6.count')}: ${r.count}<br/>${t('p6.baseAmount')}: ${money(r.baseAmount)} ${baseCode}`;
      } },
      xAxis: { type: 'value', name: t('p6.unitDoc'), minInterval: 1 },
      yAxis: { type: 'category', data: rows.map((r) => t(`doctype.${r.key}`, { defaultValue: r.label })) },
      series: [{ type: 'bar', data: rows.map((r) => r.count), barMaxWidth: 18 }],
    };
  }, [ov.data, palette, t, baseCode]);

  const trendOption = useMemo<ChartOption>(() => {
    const months = [...new Set([...(trend.data?.a ?? []), ...(trend.data?.s ?? [])].map((x) => x.key))].sort();
    const val = (list: Stat[] | undefined, m: string) => list?.find((x) => x.key === m)?.count ?? 0;
    return {
      color: [palette[0], palette[2]],
      grid: { left: 8, right: 24, top: 40, bottom: 28, containLabel: true },
      legend: { top: 0 },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: months, name: t('p6.month') },
      yAxis: { type: 'value', name: t('p6.unitDoc'), minInterval: 1 },
      series: [
        { name: evLabel('approved'), type: 'line', smooth: true, data: months.map((m) => val(trend.data?.a, m)) },
        { name: evLabel('signed'), type: 'line', smooth: true, data: months.map((m) => val(trend.data?.s, m)) },
      ],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trend.data, palette, t]);

  const rejected = stat('rejected');
  const csvRows = (ov.data?.byEvent ?? []).map((x) => [evLabel(x.key, x.label), x.count, Number(x.baseAmount)]);

  return (
    <Spin spinning={ov.loading}>
      <Space wrap className="mb-3">
        <RangeFilter value={range} onChange={setRange} />
        {companies.length > 1 && (
          <Select
            allowClear showSearch optionFilterProp="label" placeholder={t('p6.allCompanies')} style={{ minWidth: 200 }} value={companyId} onChange={setCompanyId}
            options={companies.map((c) => ({ value: c.id, label: pickName(c) }))}
          />
        )}
        <ExportButton file={t('p6.tabOverview')} head={[t('p6.event'), t('p6.count'), `${t('p6.baseAmount')}(${baseCode})`]} rows={csvRows} />
      </Space>
      <Row gutter={[12, 12]} className="mb-3">
        {SHOW.map((k) => {
          const s = stat(k);
          return (
            <Col key={k} xs={12} md={8} xl={6}>
              <Card size="small">
                <Statistic title={evLabel(k, s?.label)} value={s?.count ?? 0} suffix={t('p6.unitDoc')} />
                <div className="text-xs mt-1" style={{ color: token.colorTextSecondary }}>{money(s?.baseAmount ?? 0)} {baseCode}</div>
              </Card>
            </Col>
          );
        })}
        <Col xs={12} md={8} xl={6}>
          <Card size="small">
            <Statistic title={evLabel('rejected', rejected?.label)} value={rejected?.count ?? 0} suffix={t('p6.unitDoc')} styles={{ content: { color: rejected?.count ? token.colorError : undefined } }} />
            <div className="text-xs mt-1" style={{ color: token.colorTextSecondary }}>{money(rejected?.baseAmount ?? 0)} {baseCode}</div>
          </Card>
        </Col>
      </Row>
      <Card size="small" title={t('p6.backlog')} className="mb-3">
        <Row gutter={[12, 12]}>
          {BACKLOG.map((k) => (
            <Col key={k} xs={12} md={8} xl={4} style={{ flex: 1 }}>
              <Statistic title={t(`p6.bk.${k}`)} value={ov.data?.backlog[k] ?? 0} styles={{ content: { color: k === 'overdueTasks48h' && ov.data?.backlog[k] ? '#fa8c16' : undefined } }} />
            </Col>
          ))}
        </Row>
      </Card>
      <Row gutter={[12, 12]}>
        <Col xs={24} lg={12}><Card size="small" title={t('p6.topApproved')}><EChart option={topOption} height={320} /></Card></Col>
        <Col xs={24} lg={12}><Card size="small" title={t('p6.monthTrend')}><Spin spinning={trend.loading}><EChart option={trendOption} height={320} /></Spin></Card></Col>
      </Row>
    </Spin>
  );
}
