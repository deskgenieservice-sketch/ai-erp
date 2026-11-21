// 数据中心 - 人事:在岗人数、部门 / 属地分布、编制空缺、期间人事流动、证件到期
import { App, Card, Col, Row, Space, Spin, Statistic, Table, Tag, theme } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { ChartOption, EChart } from '../../components/EChart';
import { useApi } from '../../utils/useApi';
import { ExportButton, SaveReportButton, Stat, usePalette } from './shared';

interface Hr {
  headcount: number; byDept: { key: string; label: string; count: number }[]; byNationality: { key: string; label: string; count: number }[];
  vacancies: { positionId: string; name: string; dept: string; headcount: number; occupied: number }[];
  flow: Stat[]; documents: { expiring: { days: number; count: number }[]; expired: number };
}

export default function HrTab() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { token } = theme.useToken();
  const palette = usePalette();
  const { data, loading } = useApi(() => api<Hr>('/data-center/hr').catch((e) => { message.error(e.message); return undefined; }), []);

  const deptOption = useMemo<ChartOption>(() => {
    const rows = [...(data?.byDept ?? [])].sort((a, b) => a.count - b.count);
    return {
      color: [palette[0]],
      grid: { left: 8, right: 24, top: 16, bottom: 28, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      xAxis: { type: 'value', name: t('p6.unitPerson'), minInterval: 1 },
      yAxis: { type: 'category', data: rows.map((r) => r.label) },
      series: [{ type: 'bar', barMaxWidth: 18, data: rows.map((r) => r.count) }],
    };
  }, [data, palette, t]);

  const pieOption = useMemo<ChartOption>(() => ({
    color: palette,
    tooltip: { trigger: 'item', formatter: (p: { name: string; value: number; percent: number }) => `${p.name}: ${p.value}${t('p6.unitPerson')} (${p.percent}%)` },
    legend: { bottom: 0, type: 'scroll' },
    series: [{ type: 'pie', radius: ['40%', '65%'], center: ['50%', '45%'], data: (data?.byNationality ?? []).map((r) => ({ name: r.label, value: r.count })) }],
  }), [data, palette, t]);

  const vacCols: ColumnsType<Hr['vacancies'][number]> = [
    { title: t('p6.position'), dataIndex: 'name' },
    { title: t('p6.dept'), dataIndex: 'dept' },
    { title: t('p6.headcountPlan'), dataIndex: 'headcount', align: 'right', width: 90 },
    { title: t('p6.occupied'), dataIndex: 'occupied', align: 'right', width: 90 },
    { title: t('p6.vacant'), align: 'right', width: 90, render: (_, r) => { const v = r.headcount - r.occupied; return v > 0 ? <Tag color="orange" className="!m-0">{v}</Tag> : v; } },
  ];
  const vac = data?.vacancies ?? [];

  return (
    <Spin spinning={loading}>
      <Space wrap className="mb-3">
        <SaveReportButton kind="hr" config={{}} />
        <ExportButton file={t('p6.vacancy')} head={vacCols.map((c) => String(c.title))} rows={vac.map((r) => [r.name, r.dept, r.headcount, r.occupied, r.headcount - r.occupied])} />
      </Space>
      <Row gutter={[12, 12]} className="mb-3">
        <Col xs={24} md={8} xl={6}><Card size="small"><Statistic title={t('p6.headcount')} value={data?.headcount ?? 0} suffix={t('p6.unitPerson')} /></Card></Col>
        {(data?.flow ?? []).map((f) => (
          <Col key={f.key} xs={12} md={8} xl={6}><Card size="small"><Statistic title={`${t('p6.flowPeriod')}${f.label}`} value={f.count} suffix={t('p6.unitPerson')} /></Card></Col>
        ))}
      </Row>
      <Row gutter={[12, 12]} className="mb-3">
        <Col xs={24} lg={14}><Card size="small" title={t('p6.byDept')}><EChart option={deptOption} height={Math.max(240, (data?.byDept.length ?? 0) * 28 + 60)} /></Card></Col>
        <Col xs={24} lg={10}><Card size="small" title={t('p6.byNationality')}><EChart option={pieOption} height={300} /></Card></Col>
      </Row>
      <Row gutter={[12, 12]}>
        <Col xs={24} lg={14}><Card size="small" title={t('p6.vacancy')}><Table size="small" rowKey="positionId" dataSource={vac} columns={vacCols} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} /></Card></Col>
        <Col xs={24} lg={10}>
          <Card size="small" title={t('p6.docExpiry')} extra={<a onClick={() => navigate('/hr/employee-documents')}>{t('p6.openDocs')}</a>}>
            <Row gutter={[12, 12]}>
              {(data?.documents.expiring ?? []).map((x) => (
                <Col key={x.days} span={12}>
                  <div className="cursor-pointer" role="link" tabIndex={0} onClick={() => navigate('/hr/employee-documents')} onKeyDown={(e) => e.key === 'Enter' && navigate('/hr/employee-documents')}>
                    <Statistic title={t('p6.expireIn', { d: x.days })} value={x.count} styles={{ content: { color: x.count ? '#fa8c16' : undefined } }} />
                  </div>
                </Col>
              ))}
              <Col span={12}>
                <div className="cursor-pointer" role="link" tabIndex={0} onClick={() => navigate('/hr/employee-documents')} onKeyDown={(e) => e.key === 'Enter' && navigate('/hr/employee-documents')}>
                  <Statistic title={t('p6.expired')} value={data?.documents.expired ?? 0} styles={{ content: { color: data?.documents.expired ? token.colorError : undefined } }} />
                </div>
              </Col>
            </Row>
          </Card>
        </Col>
      </Row>
    </Spin>
  );
}
