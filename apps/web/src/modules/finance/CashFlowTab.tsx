// 现金流量表(直接法):本期 / 本年累计,点金额看构成明细;与现金科目变动核对;科目 → 项目对照可自定义
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Drawer, Input, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface CfRow { code: string; nameZh: string; nameEn: string; total: boolean; header: boolean; current: number; ytd: number }
interface Cf { rows: CfRow[]; check: { netIncrease: number; cashChange: number; balanced: boolean; diff: number } }
interface DetailRow { voucherId: string; voucherNo: string; date: string; summary: string; accountCode: string; amount: number; source: 'line' | 'map' }
type MapT = Record<string, [string, string]>;

const amt = (v: number) => <span style={{ color: v < 0 ? '#ff4d4f' : undefined }}>{money(v)}</span>;

type CfQuery = { bookId: string; period: string; includeChildren: number; standard?: string; presentCurrency?: string };

export function CashFlowTab({ q }: { q: CfQuery | null }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const key = JSON.stringify(q);
  const cf = useApi(() => (q ? api<Cf>('/finance/statements/cash-flow', { query: q }) : Promise.resolve(undefined)), [key]);
  const [detail, setDetail] = useState<{ row: CfRow; ytd: boolean }>();
  const [mapOpen, setMapOpen] = useState(false);
  const items = (cf.data?.rows ?? []).filter((r) => !r.total);

  const cell = (r: CfRow, ytd: boolean) => {
    if (r.header) return '';
    const v = ytd ? r.ytd : r.current;
    // 展示币种下金额是逐月折算值,明细仍是本位币凭证分录,不提供下钻
    if (r.total || !v || q?.presentCurrency) return r.total ? <b>{amt(v)}</b> : amt(v);
    return <Typography.Link onClick={() => setDetail({ row: r, ytd })}>{amt(v)}</Typography.Link>;
  };
  const cols: ColumnsType<CfRow> = [
    { title: t('gl.item'), render: (_, r) => (r.total ? <b>{pickName(r)}</b> : <span style={{ paddingLeft: 16 }}>{pickName(r)}</span>) },
    { title: t('gl.current'), align: 'right', width: 170, render: (_, r) => cell(r, false) },
    { title: t('gl.ytd'), align: 'right', width: 170, render: (_, r) => cell(r, true) },
  ];

  return (
    <>
      <Space className="mb-2" wrap>
        {cf.data && (cf.data.check.balanced
          ? <Tag color="green">{t('cf.checkOk', { v: money(cf.data.check.cashChange) })}</Tag>
          : <Tag color="red">{t('cf.checkBad', { net: money(cf.data.check.netIncrease), cash: money(cf.data.check.cashChange) })}</Tag>)}
        <Button size="small" onClick={() => setMapOpen(true)}>{t('cf.mapping')}</Button>
      </Space>
      <Table<CfRow>
        rowKey="code" size="small" bordered loading={cf.loading} dataSource={cf.data?.rows} columns={cols} pagination={false} style={{ maxWidth: 900 }}
        onRow={(r) => ({ style: r.header ? { background: 'var(--erp-section-bg)' } : undefined })}
      />
      <Typography.Paragraph type="secondary" className="mt-2 mb-0" style={{ fontSize: 12 }}>{t('cf.note')}</Typography.Paragraph>
      {detail && q && <DetailModal q={q} row={detail.row} ytd={detail.ytd} onClose={() => setDetail(undefined)} />}
      <MappingDrawer open={mapOpen} items={items} editable={can('finance:settings')} onClose={(changed) => { setMapOpen(false); if (changed) void cf.reload(); }} />
    </>
  );
}

function DetailModal({ q, row, ytd, onClose }: { q: CfQuery; row: CfRow; ytd: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const from = ytd ? `${q.period.slice(0, 4)}-01` : q.period;
  const d = useApi(() => api<DetailRow[]>('/finance/statements/cash-flow/detail', { query: { bookId: q.bookId, includeChildren: q.includeChildren, from, to: q.period, item: row.code } }), []);
  return (
    <Modal open title={`${pickName(row)}(${from} ~ ${q.period})`} footer={null} onCancel={onClose} width={860}>
      <Table<DetailRow>
        rowKey={(r, i) => `${r.voucherId}-${i}`} size="small" loading={d.loading} dataSource={d.data} pagination={{ pageSize: 20, hideOnSinglePage: true }}
        columns={[
          { title: t('vch.date'), dataIndex: 'date', width: 105 },
          { title: t('vch.voucherNo'), dataIndex: 'voucherNo', width: 190 },
          { title: t('vch.summary'), dataIndex: 'summary' },
          { title: t('cf.contraAccount'), dataIndex: 'accountCode', width: 100 },
          { title: t('cf.source'), dataIndex: 'source', width: 100, render: (v: DetailRow['source']) => (v === 'line' ? t('cf.sourceLine') : t('cf.sourceMap')) },
          { title: t('vch.total'), dataIndex: 'amount', align: 'right', width: 130, render: amt },
        ]}
      />
    </Modal>
  );
}

function MappingDrawer({ open, items, editable, onClose }: { open: boolean; items: CfRow[]; editable: boolean; onClose: (changed: boolean) => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const map = useApi(() => (open ? api<{ defaults: MapT; custom: MapT }>('/finance/cash-flow-map') : Promise.resolve(undefined)), [open]);
  const [rows, setRows] = useState<{ prefix: string; pair: [string, string] }[]>([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => setRows(Object.entries(map.data?.custom ?? {}).map(([prefix, pair]) => ({ prefix, pair }))), [map.data]);
  const options = useMemo(() => items.map((i) => ({ value: i.code, label: `${i.code} ${pickName(i)}` })), [items]);
  const label = (c: string) => options.find((o) => o.value === c)?.label ?? c;

  const save = async () => {
    if (rows.some((r) => !/^[0-9.]{1,40}$/.test(r.prefix))) { message.error(t('cf.prefixInvalid')); return; }
    setSaving(true);
    try {
      await api('/finance/cash-flow-map', { method: 'PUT', body: Object.fromEntries(rows.map((r) => [r.prefix, r.pair])) });
      message.success(t('cf.saved'));
      onClose(true);
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setSaving(false); }
  };

  return (
    <Drawer
      open={open} width={760} title={t('cf.mapping')} onClose={() => onClose(false)} destroyOnHidden
      extra={editable && <Button type="primary" loading={saving} onClick={save}>{t('cf.save')}</Button>}
    >
      <Alert type="info" className="mb-3" message={t('cf.mapHint')} />
      <Typography.Title level={5}>{t('cf.custom')}</Typography.Title>
      <Table
        rowKey={(_, i) => String(i)} size="small" pagination={false} dataSource={rows} locale={{ emptyText: t('cf.noCustom') }}
        columns={[
          { title: t('cf.prefix'), width: 120, render: (_, r, i) => <Input size="small" disabled={!editable} value={r.prefix} onChange={(e) => setRows((x) => x.map((y, k) => (k === i ? { ...y, prefix: e.target.value.trim() } : y)))} /> },
          ...([0, 1] as const).map((side) => ({
            title: side ? t('cf.outItem') : t('cf.inItem'),
            render: (_: unknown, r: { pair: [string, string] }, i: number) => (
              <Select size="small" disabled={!editable} style={{ width: 240 }} value={r.pair[side]} options={options} showSearch optionFilterProp="label"
                onChange={(v) => setRows((x) => x.map((y, k) => (k === i ? { ...y, pair: (side ? [y.pair[0], v] : [v, y.pair[1]]) as [string, string] } : y)))} />
            ),
          })),
          { title: '', width: 40, render: (_, __, i) => editable && <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => setRows((x) => x.filter((_, k) => k !== i))} /> },
        ]}
      />
      {editable && <Button className="mt-2" size="small" icon={<PlusOutlined />} onClick={() => setRows((x) => [...x, { prefix: '', pair: ['C03', 'C14'] }])}>{t('cf.add')}</Button>}
      <Typography.Title level={5} className="mt-4">{t('cf.defaults')}</Typography.Title>
      <Table
        rowKey="prefix" size="small" pagination={false} loading={map.loading}
        dataSource={Object.entries(map.data?.defaults ?? {}).map(([prefix, pair]) => ({ prefix, pair }))}
        columns={[
          { title: t('cf.prefix'), dataIndex: 'prefix', width: 120 },
          { title: t('cf.inItem'), render: (_, r) => label(r.pair[0]) },
          { title: t('cf.outItem'), render: (_, r) => label(r.pair[1]) },
        ]}
      />
    </Drawer>
  );
}
