// 物流跟踪:已审批的采购订单(进口)与发货单(出口)的在途清单;逾期(今天已过预计到港日且未到港)标红,点单号跳转单据
import { Card, Radio, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { NODE_COLOR } from './ShipmentPanel';

interface Row {
  docType: string; id: string; docNo: string; direction: 'in' | 'out'; partnerNameZh: string; partnerNameEn: string;
  blNo: string | null; vessel: string | null; destPort: string | null; etd: string | null; eta: string | null; atd: string | null; ata: string | null;
  node: string | null; nodeAt: string | null; overdue: boolean;
}

export default function ShipmentsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [direction, setDirection] = useState<'all' | 'in' | 'out'>('all');
  const [status, setStatus] = useState<'transit' | 'all'>('transit');
  const { data, loading } = useApi(
    () => api<Row[]>('/trade/shipments', { query: { status, direction: direction === 'all' ? undefined : direction } }),
    [status, direction],
  );

  const red = (r: Row, v: React.ReactNode) => (r.overdue ? <span style={{ color: '#cf1322', fontWeight: 600 }}>{v}</span> : v);
  const columns: ColumnsType<Row> = [
    {
      title: t('ship.docNo'), dataIndex: 'docNo', width: 190, fixed: 'left',
      render: (v: string, r) => <Typography.Link onClick={() => navigate(`/biz/${r.docType}/${r.id}`)}>{v}</Typography.Link>,
    },
    { title: t('ship.direction'), dataIndex: 'direction', width: 80, render: (v: Row['direction']) => <Tag color={v === 'in' ? 'blue' : 'purple'}>{t(`ship.dir.${v}`)}</Tag> },
    { title: t('ship.partner'), width: 200, render: (_, r) => pickName({ nameZh: r.partnerNameZh, nameEn: r.partnerNameEn }) },
    { title: t('ship.blNo'), dataIndex: 'blNo', width: 150, render: (v: string | null) => v || '—' },
    { title: t('ship.vessel'), dataIndex: 'vessel', width: 150, render: (v: string | null) => v || '—' },
    { title: t('ship.destPort'), dataIndex: 'destPort', width: 130, render: (v: string | null) => v || '—' },
    { title: t('ship.etd'), dataIndex: 'etd', width: 110, render: (v: string | null) => v || '—' },
    { title: t('ship.eta'), dataIndex: 'eta', width: 110, render: (v: string | null, r) => red(r, v || '—') },
    {
      title: t('ship.current'), width: 170,
      render: (_, r) => (r.node ? <span><Tag color={NODE_COLOR[r.node] === 'gray' ? undefined : NODE_COLOR[r.node]}>{t(`ship.node.${r.node}`)}</Tag>{r.nodeAt}</span> : <Typography.Text type="secondary">{t('ship.noNode')}</Typography.Text>),
    },
    { title: t('ship.overdueCol'), dataIndex: 'overdue', width: 90, render: (v: boolean) => (v ? <Tag color="red">{t('ship.overdue')}</Tag> : null) },
  ];

  return (
    <Card size="small" title={t('nav.shipments')} extra={(
      <Space wrap>
        <Radio.Group value={direction} onChange={(e) => setDirection(e.target.value)} optionType="button" size="small"
          options={[{ value: 'all', label: t('ship.dir.all') }, { value: 'in', label: t('ship.dir.in') }, { value: 'out', label: t('ship.dir.out') }]} />
        <Radio.Group value={status} onChange={(e) => setStatus(e.target.value)} optionType="button" size="small"
          options={[{ value: 'transit', label: t('ship.statusTransit') }, { value: 'all', label: t('ship.statusAll') }]} />
      </Space>
    )}>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('ship.tip')}</Typography.Paragraph>
      {/* 手机宽度:表格整体可横向滚动,单号列固定在左侧 */}
      <Table
        size="small" rowKey={(r) => `${r.docType}:${r.id}`} loading={loading} dataSource={data} columns={columns} scroll={{ x: 1300 }}
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
      />
    </Card>
  );
}
