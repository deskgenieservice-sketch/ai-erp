// 资产清单与折旧:按期间看原值 / 本期折旧 / 累计折旧 / 净值,一键计提本期折旧,资产处置
import { PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Form, Input, InputNumber, Modal, Select, Popconfirm, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

type Named = { nameZh: string; nameEn: string };
interface Row {
  id: string; docNo: string; assetName: string; category: string; spec: string | null; docDate: string; dept: Named | null; project: (Named & { code: string }) | null;
  original: number; impairment: number; salvageRate: number; usefulLifeMonths: number; start: string; end: string | null; monthly: number; current: number; accum: number; net: number;
  state: 'pending' | 'active' | 'done' | 'disposed'; disposalDate: string | null; disposalReason: string | null;
  taxClass: string | null; taxVatPaid: 'yes' | 'no' | 'unknown'; taxOpeningWdv: number | null; taxOpeningYearsUsed: number | null;
}
interface CapClass { key: string; nameZh: string; nameEn: string }
interface Register { rows: Row[]; total: { original: number; impairment: number; current: number; accum: number; net: number }; vouchers: { id: string; voucherNo: string; status: string; amount: number; book: string }[] }

const STATE_COLOR: Record<Row['state'], string> = { pending: 'default', active: 'green', done: 'blue', disposed: 'red' };

export default function AssetRegisterPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { can: hasPerm } = useAuth();
  const [period, setPeriod] = useState<Dayjs>(dayjs());
  const p = period.format('YYYY-MM');
  const reg = useApi(() => api<Register>('/finance/assets/register', { query: { period: p } }), [p]);
  const [busy, setBusy] = useState(false);
  const [disposing, setDisposing] = useState<Row>();
  const [form] = Form.useForm();
  const canManage = hasPerm('finance:voucher:manage');
  // 资产税务字段(尼日利亚资本免税额):缺失不阻断任何操作
  const canTax = hasPerm('finance:settings');
  const classes = useApi(() => api<CapClass[]>('/finance/country/capital-classes'), []);
  const [taxing, setTaxing] = useState<Row>();
  const [taxForm] = Form.useForm<{ taxClass: string | null; taxVatPaid: string; taxOpeningWdv: number | null; taxOpeningYearsUsed: number | null }>();
  const clsName = (k: string | null) => { const c = classes.data?.find((x) => x.key === k); return c ? pickName(c) : k ?? t('ngpack.taxNone'); };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); await reg.reload(); } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };

  const cols: ColumnsType<Row> = [
    { title: t('asset.docNo'), width: 150, fixed: 'left', render: (_, r) => <Typography.Link onClick={() => navigate(`/biz/fixed_asset/${r.id}`)}>{r.docNo}</Typography.Link> },
    { title: t('asset.name'), render: (_, r) => <Space orientation="vertical" size={0}><span>{r.assetName}</span><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t(`asset.cat.${r.category}`)}{r.spec ? ` · ${r.spec}` : ''}</Typography.Text></Space> },
    { title: t('asset.dept'), width: 160, render: (_, r) => <Space orientation="vertical" size={0}><span>{r.dept ? pickName(r.dept) : ''}</span>{r.project && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.project.code}</Typography.Text>}</Space> },
    { title: t('asset.original'), dataIndex: 'original', align: 'right', width: 120, render: (v: number) => money(v) },
    { title: t('asset.impairment'), dataIndex: 'impairment', align: 'right', width: 110, render: (v: number) => (v ? money(v) : '') },
    { title: t('asset.life'), width: 200, render: (_, r) => <span>{r.usefulLifeMonths} {t('asset.months')} · {r.start}~{r.end ?? '-'}</span> },
    { title: t('asset.monthly'), dataIndex: 'monthly', align: 'right', width: 110, render: (v: number) => money(v) },
    { title: t('asset.current'), dataIndex: 'current', align: 'right', width: 110, render: (v: number) => (v ? <b>{money(v)}</b> : '') },
    { title: t('asset.accum'), dataIndex: 'accum', align: 'right', width: 120, render: (v: number) => money(v) },
    { title: t('asset.net'), dataIndex: 'net', align: 'right', width: 120, render: (v: number) => money(v) },
    { title: t('ngpack.assetTax'), width: 190, render: (_, r) => (
      <Space size={4}>
        <Tag color={r.taxVatPaid === 'yes' ? 'green' : r.taxVatPaid === 'no' ? 'red' : 'default'}>{clsName(r.taxClass)} · {t(`ngpack.vat_${r.taxVatPaid}`)}</Tag>
        {canTax && <Typography.Link onClick={() => { taxForm.setFieldsValue({ taxClass: r.taxClass, taxVatPaid: r.taxVatPaid, taxOpeningWdv: r.taxOpeningWdv, taxOpeningYearsUsed: r.taxOpeningYearsUsed }); setTaxing(r); }}>{t('ngpack.edit')}</Typography.Link>}
      </Space>
    ) },
    { title: t('asset.state'), width: 100, render: (_, r) => <Tag color={STATE_COLOR[r.state]} title={r.disposalReason ?? undefined}>{t(`asset.st.${r.state}`)}{r.disposalDate ? ` ${r.disposalDate}` : ''}</Tag> },
    ...(canManage ? [{
      title: '', width: 80, render: (_: unknown, r: Row) => (r.state !== 'disposed' && !r.disposalDate
        ? <Typography.Link onClick={() => { form.resetFields(); setDisposing(r); }}>{t('asset.dispose')}</Typography.Link> : null),
    }] : []),
  ];

  return (
    <Card size="small" title={t('menu.assets')}>
      <Space wrap className="mb-3">
        <DatePicker picker="month" allowClear={false} value={period} onChange={(v) => v && setPeriod(v)} />
        {canManage && (
          <Popconfirm title={t('asset.depConfirm', { period: p, amount: money(reg.data?.total.current ?? 0) })} onConfirm={() => run(async () => {
            const r = await api<{ ids: string[]; amount: number }>('/finance/assets/depreciation', { method: 'POST', body: { period: p } });
            message.success(r.ids.length ? t('asset.depDone', { n: r.ids.length }) : t('asset.depExists'));
          })}>
            <Button type="primary" loading={busy} disabled={!reg.data?.total.current}>{t('asset.depreciate')}</Button>
          </Popconfirm>
        )}
        {hasPerm('finance:asset:create') && <Button icon={<PlusOutlined />} onClick={() => navigate('/biz/fixed_asset/new')}>{t('asset.new')}</Button>}
        {reg.data?.vouchers.map((v) => (
          <Tag key={v.id} color={v.status === 'pending' ? 'orange' : 'green'} className="cursor-pointer" onClick={() => navigate('/finance/vouchers')}>
            {v.voucherNo} · {money(v.amount)}
          </Tag>
        ))}
      </Space>
      <Table<Row>
        rowKey="id" size="small" loading={reg.loading} dataSource={reg.data?.rows} columns={cols} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 1700 }}
        summary={() => reg.data && reg.data.rows.length > 0 && (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={3}><b>{t('asset.totalInUse')}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={1} align="right"><b>{money(reg.data.total.original)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={2} align="right"><b>{money(reg.data.total.impairment)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={3} colSpan={2} />
            <Table.Summary.Cell index={4} align="right"><b>{money(reg.data.total.current)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={5} align="right"><b>{money(reg.data.total.accum)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={6} align="right"><b>{money(reg.data.total.net)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={7} colSpan={canManage ? 2 : 1} />
          </Table.Summary.Row>
        )}
      />
      <Typography.Paragraph type="secondary" className="mt-2 mb-0" style={{ fontSize: 12 }}>{t('asset.note')}</Typography.Paragraph>
      <Modal
        open={!!taxing} title={`${t('ngpack.assetTaxTitle')}:${taxing?.assetName ?? ''}`} confirmLoading={busy} onCancel={() => setTaxing(undefined)} destroyOnHidden
        onOk={async () => {
          const v = await taxForm.validateFields();
          await run(async () => {
            await api(`/finance/assets/${taxing!.id}/tax`, { method: 'PUT', body: { taxClass: v.taxClass ?? null, taxVatPaid: v.taxVatPaid, taxOpeningWdv: v.taxOpeningWdv ?? null, taxOpeningYearsUsed: v.taxOpeningYearsUsed ?? null } });
            message.success(t('ngpack.saved'));
            setTaxing(undefined);
          });
        }}
      >
        <Alert type="info" className="mb-3" title={t('ngpack.assetTaxTip')} />
        <Form form={taxForm} layout="vertical">
          <Form.Item name="taxClass" label={t('ngpack.taxClass')}><Select allowClear options={(classes.data ?? []).map((c) => ({ value: c.key, label: pickName(c) }))} /></Form.Item>
          <Form.Item name="taxVatPaid" label={t('ngpack.vatPaid')}><Select options={(['yes', 'no', 'unknown'] as const).map((v) => ({ value: v, label: t(`ngpack.vat_${v}`) }))} /></Form.Item>
          <Form.Item name="taxOpeningWdv" label={t('ngpack.openingWdv')}><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="taxOpeningYearsUsed" label={t('ngpack.yearsUsed')}><InputNumber min={0} max={200} precision={0} style={{ width: '100%' }} /></Form.Item>
        </Form>
      </Modal>
      <Modal
        open={!!disposing} title={t('asset.disposeTitle', { name: disposing?.assetName })} confirmLoading={busy} onCancel={() => setDisposing(undefined)} destroyOnHidden
        onOk={async () => {
          const v = await form.validateFields();
          await run(async () => {
            await api(`/finance/assets/${disposing!.id}/dispose`, { method: 'POST', body: { date: (v.date as Dayjs).format('YYYY-MM-DD'), reason: v.reason } });
            message.success(t('asset.disposed'));
            setDisposing(undefined);
          });
        }}
      >
        <Alert type="info" className="mb-3" title={t('asset.disposeHint')} />
        <Form form={form} layout="vertical" initialValues={{ date: dayjs() }}>
          <Form.Item name="date" label={t('asset.disposeDate')} rules={[{ required: true }]}><DatePicker /></Form.Item>
          <Form.Item name="reason" label={t('asset.disposeReason')} rules={[{ required: true, whitespace: true, max: 200 }]}><Input /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
