// 数据中心 - AI 使用:填表次数、凭证草稿、AI 填写后保存的单据数、平均耗时
import { SearchOutlined } from '@ant-design/icons';
import { App, Button, Card, Col, Row, Space, Statistic, Table } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { useApi } from '../../utils/useApi';
import { ExportButton, fmt, RangeFilter, rangeOf, SaveReportButton } from './shared';

interface Ai { fills: number; voucherDrafts: number; savedWithAi: number; avgSeconds: number | null; byDocType: { docType: string; nameZh: string; count: number }[] }

export default function AiTab({ initial }: { initial?: { from?: string; to?: string } }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [range, setRange] = useState(() => rangeOf(initial));
  const cfg = { from: fmt(range[0]), to: fmt(range[1]) };
  const [applied, setApplied] = useState(cfg);
  const { data, loading } = useApi(() => api<Ai>('/data-center/ai', { query: applied }).catch((e) => { message.error(e.message); return undefined; }), [JSON.stringify(applied)]);
  const rows = data?.byDocType ?? [];
  const cards: [string, number | string, string?][] = [
    ['fills', data?.fills ?? 0, t('p6.unitTimes')], ['voucherDrafts', data?.voucherDrafts ?? 0, t('p6.unitTimes')],
    ['savedWithAi', data?.savedWithAi ?? 0, t('p6.unitDoc')], ['avgSeconds', data?.avgSeconds === null || data?.avgSeconds === undefined ? '-' : data.avgSeconds.toFixed(1), t('p6.unitSec')],
  ];

  return (
    <div>
      <Space wrap className="mb-3">
        <RangeFilter value={range} onChange={setRange} />
        <Button type="primary" icon={<SearchOutlined />} onClick={() => setApplied(cfg)}>{t('p6.query')}</Button>
        <SaveReportButton kind="ai" config={cfg} />
        <ExportButton file={t('p6.tabAi')} head={[t('p6.docType'), t('p6.count')]} rows={rows.map((r) => [t(`doctype.${r.docType}`, { defaultValue: r.nameZh }), r.count])} />
      </Space>
      <Row gutter={[12, 12]} className="mb-3">
        {cards.map(([k, v, suffix]) => <Col key={k} xs={12} md={6}><Card size="small" loading={loading}><Statistic title={t(`p6.ai.${k}`)} value={v} suffix={suffix} /></Card></Col>)}
      </Row>
      <Card size="small" title={t('p6.ai.byDoc')}>
        <Table
          size="small" rowKey="docType" loading={loading} dataSource={rows} pagination={{ pageSize: 15, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
          columns={[
            { title: t('p6.docType'), render: (_, r) => t(`doctype.${r.docType}`, { defaultValue: r.nameZh }) },
            { title: t('p6.count'), dataIndex: 'count', align: 'right', width: 120, sorter: (a, b) => a.count - b.count },
          ]}
        />
      </Card>
    </div>
  );
}
