// 国家包参数:按分组列出税率 / 申报日 / 门槛,每项带出处与「待确认 / 已确认」状态;改值打回待确认,确认单独一个动作
import { App, Card, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { dateTime, money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

type ParamValue = number | boolean | string;
interface ParamRow {
  key: string; group: string; nameZh: string; nameEn: string; type: 'percent' | 'amount' | 'int' | 'bool' | 'text'; unit: string | null;
  value: ParamValue; default: ParamValue; status: 'pending' | 'confirmed'; source: string; sourceNote: string | null; note: string | null;
  confirmedBy: string | null; confirmedAt: string | null;
}
interface PackLite { code: string; nameZh: string; nameEn: string }
const GROUP_ORDER = ['vat', 'wht', 'paye', 'cit', 'einvoice', 'payroll', 'capitalAllowance'];

export default function CountryParamsPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const canEdit = can('finance:settings');
  const [country, setCountry] = useState('NG');
  const [editing, setEditing] = useState<ParamRow>();
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<{ value: ParamValue; note?: string }>();
  const packs = useApi(() => api<PackLite[]>('/finance/country/packs'), []);
  const q = useApi(() => api<ParamRow[]>(`/finance/country/params/${country}`), [country]);

  const show = (r: ParamRow) => {
    if (r.type === 'bool') return r.value ? t('ngpack.yes') : t('ngpack.no');
    if (r.type === 'amount') return `${money(r.value)}${r.unit ? ` ${r.unit}` : ''}`;
    return `${r.value}${r.unit ? (r.unit === '%' ? '%' : ` ${r.unit}`) : ''}`;
  };
  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    try {
      await fn();
      message.success(okMsg);
      await q.reload();
      return true;
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
      return false;
    }
  };
  const openEdit = (r: ParamRow) => {
    setEditing(r);
    form.setFieldsValue({ value: r.value, note: r.note ?? '' });
  };
  const save = async () => {
    const v = await form.validateFields();
    if (!editing) return;
    setSaving(true);
    const done = await run(() => api(`/finance/country/params/${country}/${editing.key}`, { method: 'PUT', body: { value: v.value, note: v.note?.trim() || undefined } }), t('ngpack.saved'));
    setSaving(false);
    if (done) setEditing(undefined);
  };
  const confirm = (r: ParamRow) => run(() => api(`/finance/country/params/${country}/${r.key}/confirm`, { method: 'POST', body: {} }), t('ngpack.confirmedOk'));

  const rows = q.data ?? [];
  const groups = GROUP_ORDER.filter((g) => rows.some((r) => r.group === g));
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card size="small" title={t('ngpack.paramsTitle')} extra={
        <Space>
          <span>{t('ngpack.country')}</span>
          <Select style={{ width: 150 }} value={country} onChange={setCountry} options={(packs.data ?? []).map((p) => ({ value: p.code, label: `${p.code} ${pickName(p)}` }))} />
        </Space>
      }>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>{t('ngpack.paramsTip')}</Typography.Paragraph>
      </Card>
      {groups.map((g) => (
        <Card key={g} size="small" title={t(`ngpack.g_${g}`)}>
          <Table<ParamRow>
            rowKey="key" size="small" bordered loading={q.loading} pagination={false} scroll={{ x: 'max-content' }}
            dataSource={rows.filter((r) => r.group === g)}
            columns={[
              { title: t('ngpack.name'), width: 280, render: (_, r) => pickName(r) },
              { title: t('ngpack.value'), width: 150, align: 'right', render: (_, r) => show(r) },
              {
                title: t('ngpack.status'), dataIndex: 'status', width: 90,
                render: (v: ParamRow['status'], r) => (
                  <Tag color={v === 'confirmed' ? 'green' : 'gold'} title={v === 'confirmed' ? `${t('ngpack.confirmedAt')}: ${dateTime(r.confirmedAt)}` : undefined}>{t(`ngpack.${v}`)}</Tag>
                ),
              },
              { title: t('ngpack.source'), dataIndex: 'source', width: 90, render: (v: string) => <Typography.Link href={v} target="_blank" rel="noreferrer">{t('ngpack.source')}</Typography.Link> },
              { title: t('ngpack.remark'), render: (_, r) => [r.sourceNote, r.note].filter(Boolean).join(' / ') || '-' },
              {
                title: t('ngpack.actions'), width: 120, fixed: 'right',
                render: (_, r) => canEdit && (
                  <Space size="small">
                    <Typography.Link onClick={() => openEdit(r)}>{t('ngpack.edit')}</Typography.Link>
                    {r.status === 'pending' && (
                      <Popconfirm title={t('ngpack.confirmTitle')} okText={t('common.ok')} cancelText={t('common.cancel')} onConfirm={() => void confirm(r)}>
                        <Typography.Link>{t('ngpack.confirm')}</Typography.Link>
                      </Popconfirm>
                    )}
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      ))}
      <Modal
        open={!!editing} title={`${t('ngpack.editTitle')}:${editing ? pickName(editing) : ''}`} onCancel={() => setEditing(undefined)}
        onOk={() => void save()} confirmLoading={saving} okText={t('common.ok')} cancelText={t('common.cancel')} destroyOnHidden
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('ngpack.editWarn')}</Typography.Paragraph>
        <Form form={form} layout="vertical">
          <Form.Item name="value" label={`${t('ngpack.value')}(${t('ngpack.defaultValue')}: ${editing ? String(editing.default) : ''})`} valuePropName={editing?.type === 'bool' ? 'checked' : 'value'} rules={[{ required: true }]}>
            {editing?.type === 'bool' ? <Switch /> : editing?.type === 'text' ? <Input maxLength={200} /> : <InputNumber style={{ width: '100%' }} min={0} precision={editing?.type === 'int' ? 0 : undefined} addonAfter={editing?.unit ?? undefined} />}
          </Form.Item>
          <Form.Item name="note" label={t('ngpack.noteLabel')}><Input.TextArea rows={2} maxLength={300} /></Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
