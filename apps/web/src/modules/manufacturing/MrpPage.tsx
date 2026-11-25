// 缺料分析:未完工生产工单的未领用料 − 库存 − 在途采购 − 已申请未下单 = 缺料;按项目一键生成采购申请草稿(打开新建页补全后保存)
import { ReloadOutlined, ShoppingOutlined } from '@ant-design/icons';
import { App, Button, Card, Empty, Space, Switch, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Named { code: string; nameZh: string; nameEn: string }
interface ItemRow { itemId: string; need: string; stock: string; onOrder: string; requested: string; short: string }
interface ProjectRow { projectId: string; orders: string[]; needDate: string | null; lines: { itemId: string; qty: string; price: string; orders: string[] }[] }
interface Mrp {
  orders: number; items: ItemRow[]; projects: ProjectRow[]; canRequisition: boolean;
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

  /** 取草稿后打开采购申请新建页(与「下推」一致:不入库,补全后保存) */
  const requisition = async (projectId: string) => {
    setBusy(projectId);
    try {
      const draft = await api<Record<string, unknown>>('/mfg/mrp/requisition', { query: { projectId } });
      navigate('/biz/purchase_requisition/new', { state: { draft } });
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const columns: ColumnsType<ItemRow> = [
    { title: t('mfg.item'), dataIndex: 'itemId', width: 260, fixed: 'left', render: (v: string) => itemLabel(v) },
    { title: t('mfg.uom'), width: 70, render: (_, r) => uom(r.itemId) },
    { title: t('mfg.need'), dataIndex: 'need', width: 110, align: 'right', render: qty },
    { title: t('mfg.stock'), dataIndex: 'stock', width: 110, align: 'right', render: qty },
    { title: t('mfg.onOrder'), dataIndex: 'onOrder', width: 110, align: 'right', render: qty },
    { title: t('mfg.requested'), dataIndex: 'requested', width: 120, align: 'right', render: qty },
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
        <Table size="small" rowKey="itemId" loading={loading} dataSource={items} columns={columns} scroll={{ x: 900 }} pagination={{ pageSize: 50, hideOnSinglePage: true }} />
      </Card>

      <Card size="small" title={t('mfg.byProject')}>
        {!data?.projects.length ? <Empty description={t('mfg.noShortage')} /> : data.projects.map((p) => (
          <Card
            key={p.projectId} size="small" type="inner" className="mb-3"
            title={<span>{projectLabel(p.projectId)}{p.needDate ? <Typography.Text type="secondary" style={{ fontWeight: 400, marginLeft: 8 }}>{t('mfg.needBy', { date: p.needDate })}</Typography.Text> : null}</span>}
            extra={data.canRequisition && (
              <Button type="primary" size="small" icon={<ShoppingOutlined />} loading={busy === p.projectId} onClick={() => void requisition(p.projectId)}>
                {t('mfg.createPr')}
              </Button>
            )}
          >
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>{t('mfg.orders')}: {p.orders.join('、')}</Typography.Paragraph>
            <Table
              size="small" rowKey="itemId" pagination={false} dataSource={p.lines} scroll={{ x: 600 }}
              columns={[
                { title: t('mfg.item'), dataIndex: 'itemId', render: (v: string) => itemLabel(v) },
                { title: t('mfg.short'), dataIndex: 'qty', width: 120, align: 'right', render: (v: string, r) => `${qty(v)} ${uom(r.itemId)}` },
                { title: t('mfg.orders'), dataIndex: 'orders', width: 220, render: (v: string[]) => v.join('、') },
              ]}
            />
          </Card>
        ))}
      </Card>
    </Space>
  );
}
