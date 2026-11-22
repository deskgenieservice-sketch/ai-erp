// 物资追溯面板(挂在单据页明细下方):
//   材料需用计划 → 物资全貌(每行 计划 / 已入库 / 已领用 / 已退料 / 结余 + 相关采购、入库、领料、退料单据)
//   工程领料单   → 批次来源(已审批:实际分配;草稿:先进先出预分配,可手工指定批次)
//   入库单       → 批次去向(入库 / 已领 / 剩余,被哪些领料单、发货单领走)
import { App, Button, InputNumber, Modal, Progress, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { DocSection } from '../../components/DocSection';
import { pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

const fmtQty = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString();

function DocTag({ type, id, docNo }: { type: string; id: string; docNo: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  if (type === 'history') return <Tag>{docNo}</Tag>;
  return <Typography.Link onClick={() => navigate(`/biz/${type}/${id}`)}>{t(`doctype.${type}`, { defaultValue: type })} {docNo}</Typography.Link>;
}

// ---------------- 材料需用计划:物资全貌 ----------------

interface Overview {
  lines: { id: string; item?: { code: string; nameZh: string; nameEn: string; uom: string }; part: string | null; planned: number; received: number; issued: number; returned: number; net: number; left: number }[];
  docs: { type: string; id: string; docNo: string; status: string; docDate: string }[];
}

export function PlanOverviewPanel({ id, refreshKey }: { id: string; refreshKey?: number }) {
  const { t } = useTranslation();
  const { data } = useApi(() => api<Overview>(`/eng/material-plans/${id}/overview`), [id, refreshKey]);
  if (!data) return null;
  const order = ['purchase_requisition', 'purchase_order', 'goods_receipt', 'material_issue', 'material_return'];
  return (
    <DocSection title={t('mat.overview')}>
      <Table size="small" rowKey="id" pagination={false} dataSource={data.lines} scroll={{ x: 900 }}
        columns={[
          { title: t('mat.item'), render: (_, r) => (r.item ? `${r.item.code} ${pickName(r.item)}` : '-') },
          { title: t('mat.part'), dataIndex: 'part', width: 120 },
          { title: t('mat.planned'), dataIndex: 'planned', align: 'right', width: 100, render: fmtQty },
          { title: t('mat.received'), dataIndex: 'received', align: 'right', width: 100, render: fmtQty },
          { title: t('mat.issued'), dataIndex: 'issued', align: 'right', width: 100, render: fmtQty },
          { title: t('mat.returned'), dataIndex: 'returned', align: 'right', width: 90, render: fmtQty },
          { title: t('mat.left'), dataIndex: 'left', align: 'right', width: 100, render: (v: number) => <span style={{ color: v < 0 ? '#cf1322' : undefined }}>{fmtQty(v)}</span> },
          { title: t('mat.usage'), width: 150, render: (_, r) => <Progress size="small" percent={r.planned ? Math.round((r.net / r.planned) * 100) : 0} status={r.net > r.planned ? 'exception' : 'normal'} /> },
        ]} />
      <div className="mt-3">
        <Typography.Text strong>{t('mat.chain')}</Typography.Text>
        {order.map((type) => {
          const list = data.docs.filter((d) => d.type === type);
          return (
            <div key={type} className="mt-1" style={{ fontSize: 13 }}>
              <span style={{ display: 'inline-block', width: 100, color: '#888' }}>{t(`doctype.${type}`, { defaultValue: type })}</span>
              {list.length ? (
                <Space wrap size={[12, 2]}>
                  {list.map((d) => <span key={d.id}><DocTag type={type} id={d.id} docNo={d.docNo} /> <Typography.Text type="secondary" style={{ fontSize: 12 }}>{d.docDate} · {t(`doc.status.${d.status}`, { defaultValue: d.status })}</Typography.Text></span>)}
                </Space>
              ) : <Typography.Text type="secondary">—</Typography.Text>}
            </div>
          );
        })}
      </div>
    </DocSection>
  );
}

// ---------------- 工程领料单:批次来源 ----------------

interface IssueBatchLine {
  lineId: string; itemId: string; itemName: string; qty: number; approved: boolean; manual: boolean;
  allocs: { receiptLineId: string; receiptId?: string; receiptNo: string; qty: number; returnedQty?: number }[];
  available: { receiptLineId: string; receiptId: string; receiptNo: string; receiptDate: string; remaining: number }[];
}

export function IssueBatchesPanel({ id, editable, refreshKey }: { id: string; editable: boolean; refreshKey?: number }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const res = useApi(() => api<IssueBatchLine[]>(`/eng/material-issues/${id}/batches`), [id, refreshKey]);
  const [edit, setEdit] = useState<IssueBatchLine | null>(null);
  const [picks, setPicks] = useState<Record<string, number>>({});
  if (!res.data?.length) return null;
  const savePicks = async (line: IssueBatchLine, list: { receiptLineId: string; qty: number }[]) => {
    try {
      await api(`/eng/material-issues/${id}/batches`, { method: 'PUT', body: { lines: [{ lineId: line.lineId, picks: list }] } });
      message.success(t('common.saved'));
      setEdit(null);
      res.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };
  const pickSum = Object.values(picks).reduce((s, v) => s + (v || 0), 0);
  return (
    <DocSection title={t('mat.batchSource')}>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('mat.batchTip')}</Typography.Paragraph>
      <Table size="small" rowKey="lineId" pagination={false} dataSource={res.data}
        columns={[
          { title: t('mat.item'), render: (_, r) => r.itemName },
          { title: t('mat.issueQty'), dataIndex: 'qty', width: 100, align: 'right', render: fmtQty },
          {
            title: t('mat.batches'),
            render: (_, r) => (
              <Space wrap size={[8, 4]}>
                {r.allocs.map((a) => (
                  <Tag key={a.receiptLineId} color={r.approved ? 'blue' : r.manual ? 'gold' : 'default'} style={{ cursor: a.receiptId ? 'pointer' : undefined }}
                    onClick={() => a.receiptId && navigate(`/biz/goods_receipt/${a.receiptId}`)}>
                    {a.receiptNo} × {fmtQty(a.qty)}{a.returnedQty ? `(${t('mat.back')} ${fmtQty(a.returnedQty)})` : ''}
                  </Tag>
                ))}
                {!r.approved && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.manual ? t('mat.manual') : t('mat.fifo')}</Typography.Text>}
              </Space>
            ),
          },
          ...(editable ? [{
            title: '', width: 150,
            render: (_: unknown, r: IssueBatchLine) => (
              <Space size={4}>
                <Button size="small" onClick={() => { setEdit(r); setPicks(Object.fromEntries(r.allocs.map((a) => [a.receiptLineId, a.qty]))); }}>{t('mat.pick')}</Button>
                {r.manual && <Button size="small" type="link" onClick={() => savePicks(r, [])}>{t('mat.resetFifo')}</Button>}
              </Space>
            ),
          }] : []),
        ]} />
      <Modal title={edit ? `${t('mat.pick')} · ${edit.itemName}` : ''} open={!!edit} onCancel={() => setEdit(null)} width={620}
        okButtonProps={{ disabled: !edit || Math.abs(pickSum - edit.qty) > 1e-6 }}
        onOk={() => edit && savePicks(edit, Object.entries(picks).filter(([, q]) => q > 0).map(([receiptLineId, qty]) => ({ receiptLineId, qty })))}>
        {edit && (
          <>
            <Typography.Paragraph>{t('mat.pickSum', { sum: fmtQty(pickSum), qty: fmtQty(edit.qty) })}</Typography.Paragraph>
            <Table size="small" rowKey="receiptLineId" pagination={false} dataSource={edit.available}
              columns={[
                { title: t('mat.batch'), dataIndex: 'receiptNo' },
                { title: t('mat.receiptDate'), dataIndex: 'receiptDate', width: 110 },
                { title: t('mat.remaining'), dataIndex: 'remaining', width: 100, align: 'right', render: fmtQty },
                {
                  title: t('mat.take'), width: 130,
                  render: (_, b) => <InputNumber size="small" min={0} max={b.remaining} precision={3} value={picks[b.receiptLineId] ?? 0} onChange={(v) => setPicks((m) => ({ ...m, [b.receiptLineId]: Number(v ?? 0) }))} />,
                },
              ]} />
          </>
        )}
      </Modal>
    </DocSection>
  );
}

// ---------------- 入库单:批次去向 ----------------

interface ReceiptBatchLine {
  lineId: string; itemId: string; itemName: string; batch: string; qty: number; used: number; remaining: number;
  consumers: { type: string; id: string; docNo: string; qty: number; returnedQty: number }[];
}

export function ReceiptBatchesPanel({ id, refreshKey }: { id: string; refreshKey?: number }) {
  const { t } = useTranslation();
  const { data } = useApi(() => api<ReceiptBatchLine[]>(`/eng/goods-receipts/${id}/batches`), [id, refreshKey]);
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
