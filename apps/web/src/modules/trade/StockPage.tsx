// 库存查询:按物料 + 仓库显示结存数量、结存单价与金额(移动加权平均),可查看库存流水
// 结存单价/金额受字段权限控制(如库管员不可见),接口返回 null 时整列不显示
import { SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { useAuth } from '../../auth/AuthProvider';
import { OpeningModal } from './OpeningModal';
import { Button, Card, Drawer, Input, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { money, Named, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface StockRow {
  itemId: string; warehouseId: string; qty: string; lastMove: string | null; avgCost: string | null; amount: string | null;
  item: Named & { code: string; spec: string | null; uom: string };
  warehouse: Named & { id: string; code: string };
}
interface MoveRow {
  id: string; qty: string; unitCost: string | null; amount: string | null; docType: string; docId: string; docNo: string; moveDate: string; createdAt: string;
}

const qtyText = (v: unknown) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const dayText = (v?: string | null) => (v ? v.slice(0, 10) : '-');

export default function StockPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const md = useMasterdata();
  const [keyword, setKeyword] = useState('');
  const [query, setQuery] = useState({ keyword: '', warehouseId: '' });
  // 当前查看流水的库存行,null=关闭抽屉
  const [moving, setMoving] = useState<StockRow | null>(null);

  const { data, loading, reload } = useApi(() => api<StockRow[]>('/trade/stock', { query }), [JSON.stringify(query)]);
  const { me } = useAuth();
  const canOpening = !!me?.permissions?.some((p) => p === '*' || p === 'masterdata:manage');
  const [openingOpen, setOpeningOpen] = useState(false);
  const moves = useApi(
    () => (moving ? api<MoveRow[]>('/trade/stock/moves', { query: { itemId: moving.itemId, warehouseId: moving.warehouseId } }) : Promise.resolve([])),
    [moving?.itemId, moving?.warehouseId],
  );

  const search = () => setQuery({ ...query, keyword });
  // 有一行带金额即说明当前用户可见(字段权限隐藏时接口统一返回 null)
  const showMoney = (data ?? []).some((r) => r.amount !== null);
  const showMoveMoney = (moves.data ?? []).some((r) => r.amount !== null);

  const columns: ColumnsType<StockRow> = [
    { title: t('stock.itemCode'), width: 140, render: (_, r) => r.item.code },
    { title: t('stock.itemName'), ellipsis: true, render: (_, r) => pickName(r.item) },
    { title: t('stock.spec'), width: 160, ellipsis: true, render: (_, r) => r.item.spec || '-' },
    { title: t('stock.uom'), width: 80, render: (_, r) => r.item.uom },
    { title: t('stock.warehouse'), width: 160, ellipsis: true, render: (_, r) => pickName(r.warehouse) },
    {
      title: t('stock.qty'), width: 140, align: 'right',
      render: (_, r) => <span style={{ color: Number(r.qty) <= 0 ? '#ff4d4f' : undefined }}>{qtyText(r.qty)}</span>,
    },
    ...(showMoney ? [
      { title: t('stock.avgCost'), width: 130, align: 'right' as const, render: (_: unknown, r: StockRow) => money(r.avgCost, 4) },
      { title: t('stock.amount'), width: 150, align: 'right' as const, render: (_: unknown, r: StockRow) => money(r.amount) },
    ] : []),
    { title: t('stock.lastMove'), width: 120, render: (_, r) => dayText(r.lastMove) },
    { title: t('common.actions'), width: 80, render: (_, r) => <Typography.Link onClick={() => setMoving(r)}>{t('stock.moves')}</Typography.Link> },
  ];

  const moveColumns: ColumnsType<MoveRow> = [
    { title: t('stock.moveDate'), width: 110, render: (_, r) => dayText(r.moveDate) },
    { title: t('stock.docType'), width: 120, render: (_, r) => t(`doctype.${r.docType}`) },
    { title: t('flow.docNo'), render: (_, r) => (r.docType === 'stock_opening' || r.docType === 'history' ? r.docNo : <Typography.Link onClick={() => navigate(`/biz/${r.docType}/${r.docId}`)}>{r.docNo}</Typography.Link>) },
    { title: t('stock.inQty'), width: 120, align: 'right', render: (_, r) => (Number(r.qty) > 0 ? <span style={{ color: '#52c41a' }}>{qtyText(r.qty)}</span> : '') },
    { title: t('stock.outQty'), width: 120, align: 'right', render: (_, r) => (Number(r.qty) < 0 ? <span style={{ color: '#ff4d4f' }}>{qtyText(Math.abs(Number(r.qty)))}</span> : '') },
    ...(showMoveMoney ? [
      { title: t('stock.unitCost'), width: 110, align: 'right' as const, render: (_: unknown, r: MoveRow) => money(r.unitCost, 4) },
      { title: t('stock.moveAmount'), width: 130, align: 'right' as const, render: (_: unknown, r: MoveRow) => money(r.amount) },
    ] : []),
  ];

  return (
    <Card size="small" title={t('stock.title')} extra={canOpening ? <Button icon={<UploadOutlined />} onClick={() => setOpeningOpen(true)}>{t('opening.btn')}</Button> : undefined}>
      <OpeningModal open={openingOpen} onClose={() => setOpeningOpen(false)} onDone={() => reload()} />
      <Space wrap className="mb-3">
        <Input
          allowClear prefix={<SearchOutlined />} placeholder={t('stock.keywordHint')} value={keyword} style={{ width: 260 }}
          onChange={(e) => setKeyword(e.target.value)} onPressEnter={search}
        />
        <Select
          allowClear showSearch optionFilterProp="label" style={{ width: 220 }} placeholder={t('stock.warehouse')}
          value={query.warehouseId || undefined}
          onChange={(v) => setQuery({ ...query, warehouseId: v ?? '' })}
          options={(md?.warehouses ?? []).map((w) => ({ value: w.id, label: `${w.code} ${pickName(w)}` }))}
        />
        <Button type="primary" onClick={search}>{t('common.search')}</Button>
      </Space>
      <Table<StockRow>
        rowKey={(r) => `${r.itemId}:${r.warehouseId}`} size="middle" loading={loading} dataSource={data ?? []} columns={columns}
        scroll={{ x: 'max-content' }}
        pagination={{ pageSize: 20, showSizeChanger: true, showTotal: (n) => `${t('common.total')} ${n}` }}
      />

      <Drawer
        open={!!moving} size={720} destroyOnHidden onClose={() => setMoving(null)}
        title={moving ? `${t('stock.moves')} - ${moving.item.code} ${pickName(moving.item)} / ${pickName(moving.warehouse)}` : ''}
      >
        <Table<MoveRow>
          rowKey="id" size="small" bordered loading={moves.loading} dataSource={moves.data ?? []} columns={moveColumns}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
        />
      </Drawer>
    </Card>
  );
}
