// 缺料分析:未完工生产工单的未领用料 − 库存 − 在途采购 − 已申请未下单 − 在制 = 缺料;
// 外购件按项目一键生成采购申请草稿,自制件(有 BOM)一键生成下级生产工单草稿(都打开新建页补全后保存)
import { ReloadOutlined, ShoppingOutlined, ToolOutlined } from '@ant-design/icons';
import { App, Button, Card, Empty, Space, Switch, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Named { code: string; nameZh: string; nameEn: string }
interface ItemRow { itemId: string; need: string; stock: string; onOrder: string; requested: string; inProduction: string; short: string; make: boolean }
interface ProjectRow { projectId: string; orders: string[]; needDate: string | null; lines: { itemId: string; qty: string; price: string; orders: string[]; make: boolean }[] }
interface Mrp {
  orders: number; items: ItemRow[]; projects: ProjectRow[]; canRequisition: boolean; canOrder: boolean;
  itemInfo: Record<string, Named & { spec: string | null; uom: string }>; projectInfo: Record<string, Named>;
}

const qty = (v: string | number) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 });

export default function MrpPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [onlyShort, setOnlyShort] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const { data, loading, reload } = useApi(() => api<Mrp>('/mfg/mrp'), []);

  const itemLabel = (id: string) => {
    const it = data?.itemInfo[id];
    return it ? `${it.code} ${pickName(it)}${it.spec ? ` / ${it.spec}` : ''}` : id;
  };
  const uom = (id: string) => data?.itemInfo[id]?.uom ?? '';
  const projectLabel = (id: string) => {
    const p = data?.projectInfo[id];
    return p ? `${p.code} ${pickName(p)}` : id;
  };

  /** 取草稿后打开新建页(与「下推」一致:不入库,补全后保存):外购件 → 采购申请,自制件 → 下级生产工单 */
  const openDraft = async (key: string, path: string, docType: string, query: Record<string, string>) => {
    setBusy(key);
    try {
      const draft = await api<Record<string, unknown>>(path, { query });
      navigate(`/biz/${docType}/new`, { state: { draft } });
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const columns: ColumnsType<ItemRow> = [
    { title: t('mfg.item'), dataIndex: 'itemId', width: 260, fixed: 'left', render: (v: string, r) => <span>{itemLabel(v)}{r.make && <Tag color="geekblue" className="ml-1">{t('mfg.make')}</Tag>}</span> },
    { title: t('mfg.uom'), width: 70, render: (_, r) => uom(r.itemId) },
    { title: t('mfg.need'), dataIndex: 'need', width: 110, align: 'right', render: qty },
    { title: t('mfg.stock'), dataIndex: 'stock', width: 110, align: 'right', render: qty },
    { title: t('mfg.onOrder'), dataIndex: 'onOrder', width: 110, align: 'right', render: qty },
    { title: t('mfg.requested'), dataIndex: 'requested', width: 120, align: 'right', render: qty },
    { title: t('mfg.inProduction'), dataIndex: 'inProduction', width: 100, align: 'right', render: qty },
    {
      title: t('mfg.short'), dataIndex: 'short', width: 110, align: 'right',
      render: (v: string) => (Number(v) > 0 ? <Typography.Text type="danger" strong>{qty(v)}</Typography.Text> : <Tag color="green">{t('mfg.enough')}</Tag>),
    },
  ];
  const items = (data?.items ?? []).filter((r) => !onlyShort || Number(r.short) > 0);

  return (
    <Space orientation="vertical" size="middle" className="w-full">
      <Card
        size="small" title={t('nav.mrp')}
        extra={(
          <Space wrap>
            <Switch size="small" checked={onlyShort} onChange={setOnlyShort} /> <span>{t('mfg.onlyShort')}</span>
            <Button size="small" icon={<ReloadOutlined />} onClick={() => reload()}>{t('mfg.refresh')}</Button>
          </Space>
        )}
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('mfg.tip', { n: data?.orders ?? 0 })}</Typography.Paragraph>
        {/* 手机宽度:表格整体横向滚动,物料列固定在左侧 */}
        <Table size="small" rowKey="itemId" loading={loading} dataSource={items} columns={columns} scroll={{ x: 1000 }} pagination={{ pageSize: 50, hideOnSinglePage: true }} />
      </Card>

      <Card size="small" title={t('mfg.byProject')}>
        {!data?.projects.length ? <Empty description={t('mfg.noShortage')} /> : data.projects.map((p) => (
          <Card
            key={p.projectId} size="small" type="inner" className="mb-3"
            title={<span>{projectLabel(p.projectId)}{p.needDate ? <Typography.Text type="secondary" style={{ fontWeight: 400, marginLeft: 8 }}>{t('mfg.needBy', { date: p.needDate })}</Typography.Text> : null}</span>}
            extra={data.canRequisition && p.lines.some((l) => !l.make) && (
              <Button type="primary" size="small" icon={<ShoppingOutlined />} loading={busy === p.projectId} onClick={() => void openDraft(p.projectId, '/mfg/mrp/requisition', 'purchase_requisition', { projectId: p.projectId })}>
                {t('mfg.createPr')}
              </Button>
            )}
          >
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>{t('mfg.orders')}: {p.orders.join('、')}</Typography.Paragraph>
            <Table
              size="small" rowKey="itemId" pagination={false} dataSource={p.lines} scroll={{ x: 750 }}
              columns={[
                { title: t('mfg.item'), dataIndex: 'itemId', render: (v: string) => itemLabel(v) },
                { title: t('mfg.short'), dataIndex: 'qty', width: 120, align: 'right', render: (v: string, r) => `${qty(v)} ${uom(r.itemId)}` },
                { title: t('mfg.orders'), dataIndex: 'orders', width: 220, render: (v: string[]) => v.join('、') },
                {
                  title: t('mfg.action'), width: 150,
                  render: (_, r) => (r.make
                    ? data.canOrder && (
                      <Button size="small" icon={<ToolOutlined />} loading={busy === `${p.projectId}:${r.itemId}`}
                        onClick={() => void openDraft(`${p.projectId}:${r.itemId}`, '/mfg/mrp/order', 'production_order', { projectId: p.projectId, itemId: r.itemId })}>
                        {t('mfg.createMo')}
                      </Button>
                    )
                    : <Typography.Text type="secondary">{t('mfg.buy')}</Typography.Text>),
                },
              ]}
            />
          </Card>
        ))}
      </Card>
    </Space>
  );
}
