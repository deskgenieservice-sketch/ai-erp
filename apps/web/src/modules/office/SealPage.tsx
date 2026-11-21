// 印章台账:印章类型、所属公司、保管岗位与当前保管人;维护需 office:seal:manage
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Card, Form, Input, Modal, Select, Switch, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { Named, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import type { PositionRow } from '../admin/PositionPage';

const KINDS = ['company', 'contract', 'finance', 'legal', 'project'] as const;
interface Seal extends Named {
  id: string; code: string; kind: (typeof KINDS)[number]; companyId: string | null; keeperPositionId: string | null; isActive: boolean; remark: string | null;
  keeperPosition: (Named & { id: string; code: string }) | null; keepers: (Named & { id: string })[];
}
interface FormValues { code: string; nameZh: string; nameEn: string; kind: Seal['kind']; companyId?: string | null; keeperPositionId?: string | null; isActive: boolean; remark?: string }

export default function SealPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const md = useMasterdata();
  const canManage = can('office:seal:manage');
  const [form] = Form.useForm<FormValues>();
  const [editing, setEditing] = useState<Seal | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const seals = useApi(() => api<Seal[]>('/office/seals'), []);
  const positions = useApi(() => api<PositionRow[]>('/iam/positions'), []);

  const companies = (md?.orgs ?? []).filter((o) => o.type === 'company');
  const deptName = (id: string) => pickName((md?.orgs ?? []).find((o) => o.id === id));

  const openEdit = (s: Seal | 'new') => {
    setEditing(s);
    form.resetFields();
    if (s === 'new') form.setFieldsValue({ kind: 'company', isActive: true });
    else form.setFieldsValue({ ...s, companyId: s.companyId ?? undefined, keeperPositionId: s.keeperPositionId ?? undefined, remark: s.remark ?? '' });
  };

  const submit = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const body = { ...v, companyId: v.companyId ?? null, keeperPositionId: v.keeperPositionId ?? null, remark: v.remark?.trim() || undefined };
      if (editing && editing !== 'new') await api(`/office/seals/${editing.id}`, { method: 'PUT', body });
      else await api('/office/seals', { method: 'POST', body });
      message.success(t('common.saved'));
      setEditing(null);
      await seals.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<Seal> = [
    { title: t('org2.sealCode'), dataIndex: 'code', width: 120 },
    { title: t('org2.sealName'), width: 180, render: (_, s) => pickName(s) },
    { title: t('org2.sealKind'), width: 130, render: (_, s) => <Tag color="volcano">{t(`org2.sealKinds.${s.kind}`)}</Tag> },
    { title: t('org2.sealCompany'), width: 160, render: (_, s) => (s.companyId ? deptName(s.companyId) : '-') },
    { title: t('org2.sealKeeperPos'), width: 160, render: (_, s) => (s.keeperPosition ? pickName(s.keeperPosition) : '-') },
    {
      title: t('org2.sealKeepers'), width: 200,
      render: (_, s) => (s.keeperPosition ? (s.keepers.length ? s.keepers.map((k) => <Tag key={k.id}>{pickName(k)}</Tag>) : <span className="text-gray-400">{t('org2.noKeeper')}</span>) : '-'),
    },
    { title: t('org2.sealRemark'), dataIndex: 'remark', ellipsis: true },
    { title: t('org2.sealActive'), dataIndex: 'isActive', width: 80, render: (v: boolean) => (v ? t('common.yes') : t('common.no')) },
    ...(canManage ? [{
      title: t('common.actions'), width: 90, fixed: 'right' as const,
      render: (_: unknown, s: Seal) => <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(s)}>{t('common.edit')}</Button>,
    }] : []),
  ];

  return (
    <Card size="small" title={t('org2.sealTitle')} extra={canManage && <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit('new')}>{t('org2.newSeal')}</Button>}>
      <Table<Seal> rowKey="id" size="middle" loading={seals.loading} dataSource={seals.data} columns={columns} scroll={{ x: 1100 }} pagination={{ pageSize: 20 }} />

      <Modal
        open={!!editing} title={editing === 'new' ? t('org2.newSeal') : t('org2.editSeal')} confirmLoading={saving} destroyOnHidden
        onOk={submit} onCancel={() => setEditing(null)}
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="code" label={t('org2.sealCode')} rules={[{ required: true }]}><Input maxLength={40} /></Form.Item>
          <Form.Item name="nameZh" label={t('org2.nameZh')} rules={[{ required: true }]}><Input maxLength={60} /></Form.Item>
          <Form.Item name="nameEn" label={t('org2.nameEn')} rules={[{ required: true }]}><Input maxLength={100} /></Form.Item>
          <Form.Item name="kind" label={t('org2.sealKind')} rules={[{ required: true }]}>
            <Select options={KINDS.map((k) => ({ value: k, label: t(`org2.sealKinds.${k}`) }))} />
          </Form.Item>
          <Form.Item name="companyId" label={t('org2.sealCompany')}>
            <Select allowClear showSearch optionFilterProp="label" options={companies.map((c) => ({ value: c.id, label: pickName(c) }))} />
          </Form.Item>
          <Form.Item
            name="keeperPositionId" label={t('org2.sealKeeperPos')}
            extra={<Form.Item noStyle shouldUpdate={(a, b) => a.keeperPositionId !== b.keeperPositionId}>{({ getFieldValue }) => {
              const p = positions.data?.find((x) => x.id === getFieldValue('keeperPositionId'));
              return p ? `${t('org2.sealKeepers')}:${p.holders.map((h) => pickName(h)).join('、') || t('org2.noKeeper')}` : null;
            }}</Form.Item>}
          >
            <Select
              allowClear showSearch optionFilterProp="label"
              options={(positions.data ?? []).filter((p) => p.isActive).map((p) => ({ value: p.id, label: `${pickName(p)} · ${deptName(p.deptId)}` }))}
            />
          </Form.Item>
          <Form.Item name="remark" label={t('org2.sealRemark')}><Input.TextArea rows={2} maxLength={200} /></Form.Item>
          <Form.Item name="isActive" label={t('org2.sealActive')} valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
