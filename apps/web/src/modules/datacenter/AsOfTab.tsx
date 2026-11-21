// 数据中心 - 截至某日:按里程碑回放当天的快照(审批中 / 办理中 / 批了未签 / 批了未付)
import { SearchOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Col, DatePicker, Row, Select, Space, Statistic, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { dateTime, money } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { DOC_ROUTES } from '..';
import { ExportButton, SaveReportButton, useBaseCode, useDocTypeOptions } from './shared';

interface Item { docType: string; nameZh: string; docId: string; docNo: string | null; baseAmount: string | number; submittedAt: string | null; approvedAt: string | null }
interface Block { count: number; baseAmount: string | number; items: Item[] }
interface AsOf { date: string; approving: Block; handling: Block; unsigned: Block; unpaid: Block }
const BLOCKS = ['approving', 'handling', 'unsigned', 'unpaid'] as const;

export default function AsOfTab({ initial }: { initial?: { date?: string; docTypes?: string[] } }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const baseCode = useBaseCode();
  const docTypeOptions = useDocTypeOptions();
  const [date, setDate] = useState(() => (initial?.date ? dayjs(initial.date) : dayjs()));
  const [docTypes, setDocTypes] = useState<string[]>(initial?.docTypes ?? []);
  const cfg = { date: date.format('YYYY-MM-DD'), docTypes };
  const [applied, setApplied] = useState(cfg);

  const { data, loading } = useApi(() => api<AsOf>('/data-center/as-of', { query: { date: applied.date, docTypes: applied.docTypes.join(',') } })
    .catch((e) => { message.error(e.message); return undefined; }), [JSON.stringify(applied)]);

  const columns: ColumnsType<Item> = [
    {
      title: t('p6.docNo'), width: 170, render: (_, r) => (r.docNo && DOC_ROUTES[r.docType]
        ? <Typography.Link onClick={() => navigate(DOC_ROUTES[r.docType](r.docId))}>{r.docNo}</Typography.Link> : (r.docNo ?? '-')),
    },
    { title: t('p6.docType'), width: 150, render: (_, r) => t(`doctype.${r.docType}`, { defaultValue: r.nameZh }) },
    { title: `${t('p6.baseAmount')}(${baseCode})`, dataIndex: 'baseAmount', width: 160, align: 'right', render: (v) => money(v) },
    { title: t('p6.submittedAt'), dataIndex: 'submittedAt', width: 170, render: (v) => dateTime(v) },
    { title: t('p6.approvedAt'), dataIndex: 'approvedAt', width: 170, render: (v) => dateTime(v) },
  ];
  const csvRows = (b: Block) => b.items.map((r) => [r.docNo ?? '', t(`doctype.${r.docType}`, { defaultValue: r.nameZh }), Number(r.baseAmount), dateTime(r.submittedAt), dateTime(r.approvedAt)]);
  const csvHead = [t('p6.docNo'), t('p6.docType'), `${t('p6.baseAmount')}(${baseCode})`, t('p6.submittedAt'), t('p6.approvedAt')];

  return (
    <div>
      <Alert type="info" showIcon className="mb-3" message={t('p6.asofTip')} />
      <Space wrap className="mb-3">
        <DatePicker allowClear={false} value={date} onChange={(d) => d && setDate(d)} disabledDate={(d) => d.isAfter(dayjs(), 'day')} />
        <Select
          mode="multiple" allowClear showSearch optionFilterProp="label" maxTagCount="responsive" style={{ minWidth: 240 }} placeholder={t('p6.allDocTypes')}
          value={docTypes} onChange={setDocTypes} options={docTypeOptions}
        />
        <Button type="primary" icon={<SearchOutlined />} onClick={() => setApplied(cfg)}>{t('p6.query')}</Button>
        <SaveReportButton kind="asof" config={cfg} />
      </Space>
      <Row gutter={[12, 12]}>
        {BLOCKS.map((k) => {
          const b = data?.[k];
          return (
            <Col key={k} xs={24} xl={12}>
              <Card
                size="small" loading={loading} title={t(`p6.asof.${k}`)}
                extra={b && <ExportButton file={`${t(`p6.asof.${k}`)}-${applied.date}`} head={csvHead} rows={csvRows(b)} />}
              >
                <Row gutter={16} className="mb-2">
                  <Col span={12}><Statistic title={t('p6.count')} value={b?.count ?? 0} suffix={t('p6.unitDoc')} /></Col>
                  <Col span={12}><Statistic title={`${t('p6.baseAmount')}(${baseCode})`} value={money(b?.baseAmount ?? 0)} /></Col>
                </Row>
                <Table size="small" rowKey={(r) => `${r.docType}-${r.docId}`} dataSource={b?.items ?? []} columns={columns} pagination={{ pageSize: 8, hideOnSinglePage: true, size: 'small' }} scroll={{ x: 'max-content' }} />
              </Card>
            </Col>
          );
        })}
      </Row>
    </div>
  );
}
