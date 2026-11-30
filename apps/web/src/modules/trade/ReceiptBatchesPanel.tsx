// 入库单:批次去向面板(挂在入库单详情明细下方):入库 / 已领 / 剩余,被哪些领料单、发货单领走。
// 入库单是核心单据(供应链与工程共用),所以面板放核心;数据接口在核心 trade(/trade/goods-receipts/:id/batches)。
import { Space, Table, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { DocSection } from '../../components/DocSection';
import { useApi } from '../../utils/useApi';

const fmtQty = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString();

function DocTag({ type, id, docNo }: { type: string; id: string; docNo: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  if (type === 'history') return <Tag>{docNo}</Tag>;
  return <Typography.Link onClick={() => navigate(`/biz/${type}/${id}`)}>{t(`doctype.${type}`, { defaultValue: type })} {docNo}</Typography.Link>;
}

interface ReceiptBatchLine {
  lineId: string; itemId: string; itemName: string; batch: string; qty: number; used: number; remaining: number;
  consumers: { type: string; id: string; docNo: string; qty: number; returnedQty: number }[];
}

export function ReceiptBatchesPanel({ id, refreshKey }: { id: string; refreshKey?: number }) {
  const { t } = useTranslation();
  const { data } = useApi(() => api<ReceiptBatchLine[]>(`/trade/goods-receipts/${id}/batches`), [id, refreshKey]);
  if (!data?.length) return null;
  return (
    <DocSection title={t('mat.batchDest')}>
      <Table size="small" rowKey="lineId" pagination={false} dataSource={data}
        columns={[
          { title: t('mat.batch'), dataIndex: 'batch', width: 170 },
          { title: t('mat.item'), render: (_, r) => r.itemName },
          { title: t('mat.inQty'), dataIndex: 'qty', width: 90, align: 'right', render: fmtQty },
          { title: t('mat.usedQty'), dataIndex: 'used', width: 90, align: 'right', render: fmtQty },
          { title: t('mat.remaining'), dataIndex: 'remaining', width: 90, align: 'right', render: fmtQty },
          {
            title: t('mat.consumers'),
            render: (_, r) => (r.consumers.length ? (
              <Space wrap size={[12, 2]}>
                {r.consumers.map((c, i) => <span key={i}><DocTag type={c.type} id={c.id} docNo={c.docNo} /> × {fmtQty(c.qty)}{c.returnedQty ? `(${t('mat.back')} ${fmtQty(c.returnedQty)})` : ''}</span>)}
              </Space>
            ) : <Typography.Text type="secondary">—</Typography.Text>),
          },
        ]} />
    </DocSection>
  );
}
