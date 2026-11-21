// 员工证件台账:护照 / 签证 / 工作许可等到期提醒;每条证件可挂附件
// 有 hr:employee:manage 可维护全部,否则服务端只返回本人证件
import { DeleteOutlined, EditOutlined, PaperClipOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Drawer, Form, Input, Modal, Select, Space, Switch, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { DocAttachments } from '../../components/DocCollab';
import { Named, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

const KINDS = ['passport', 'visa', 'work_permit', 'cerpac', 'residence', 'id_card', 'driver', 'other'] as const;
interface EmpDoc {
  id: string; userId: string; kind: (typeof KINDS)[number]; docNo: string; country: string | null; issuedAt: string | null; expiresAt: string | null;
  remark: string | null; daysLeft: number | null; user: (Named & { id: string; deptId: string | null; isActive: boolean }) | null;
}
interface FormValues { userId: string; kind: EmpDoc['kind']; docNo: string; country?: string; issuedAt?: Dayjs | null; expiresAt?: Dayjs | null; remark?: string }
const dayOrNull = (v?: Dayjs | null) => (v ? v.format('YYYY-MM-DD') : null);

export default function EmployeeDocumentPage() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const { can } = useAuth();
  const md = useMasterdata();
  const canManage = can('hr:employee:manage');
  const [form] = Form.useForm<FormValues>();
  const [userId, setUserId] = useState<string>();
  const [expiring, setExpiring] = useState(false);
  const [editing, setEditing] = useState<EmpDoc | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [attachFor, setAttachFor] = useState<EmpDoc | null>(null);
  const list = useApi(
    () => api<EmpDoc[]>('/hr/employee-documents', { query: { userId, expiringDays: expiring ? 90 : undefined } }),
    [userId, expiring],
  );
  const userOptions = (md?.users ?? []).map((u) => ({ value: u.id, label: `${pickName(u)} (${u.username})` }));

  const openEdit = (d: EmpDoc | 'new') => {
    setEditing(d);
    form.resetFields();
    if (d === 'new') form.setFieldsValue({ kind: 'passport', userId });
    else form.setFieldsValue({ ...d, country: d.country ?? '', issuedAt: d.issuedAt ? dayjs(d.issuedAt) : null, expiresAt: d.expiresAt ? dayjs(d.expiresAt) : null, remark: d.remark ?? '' });
  };

  const submit = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const body = { ...v, country: v.country?.trim() || undefined, issuedAt: dayOrNull(v.issuedAt), expiresAt: dayOrNull(v.expiresAt), remark: v.remark?.trim() || undefined };
      if (editing && editing !== 'new') await api(`/hr/employee-documents/${editing.id}`, { method: 'PUT', body });
      else await api('/hr/employee-documents', { method: 'POST', body });
      message.success(t('common.saved'));
      setEditing(null);
      await list.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = (d: EmpDoc) => modal.confirm({
    title: t('common.confirmDelete'), content: `${t(`org2.docKinds.${d.kind}`)} ${d.docNo}`, okButtonProps: { danger: true },
    onOk: async () => {
      try {
        await api(`/hr/employee-documents/${d.id}`, { method: 'DELETE' });
        message.success(t('common.deleted'));
        await list.reload();
      } catch (e) {
        message.error((e as ApiError).message);
      }
    },
  });

  /** 剩余天数:已过期红字;<=30 天红;<=90 天橙 */
  const daysCell = (d: EmpDoc) => {
    if (d.daysLeft === null || d.daysLeft === undefined) return '-';
    if (d.daysLeft < 0) return <Tag color="error">{t('org2.docExpired')}</Tag>;
    if (d.daysLeft <= 30) return <Tag color="error">{t('org2.docDays', { n: d.daysLeft })}</Tag>;
    if (d.daysLeft <= 90) return <Tag color="warning">{t('org2.docDays', { n: d.daysLeft })}</Tag>;
    return t('org2.docDays', { n: d.daysLeft });
  };

  const columns: ColumnsType<EmpDoc> = [
    { title: t('org2.docUser'), width: 140, render: (_, d) => pickName(d.user) },
    { title: t('org2.docKind'), width: 130, render: (_, d) => t(`org2.docKinds.${d.kind}`) },
    { title: t('org2.docNo'), dataIndex: 'docNo', width: 160 },
    { title: t('org2.docCountry'), dataIndex: 'country', width: 100, render: (v: string | null) => v || '-' },
    { title: t('org2.docIssuedAt'), dataIndex: 'issuedAt', width: 120, render: (v: string | null) => v?.slice(0, 10) || '-' },
    { title: t('org2.docExpiresAt'), dataIndex: 'expiresAt', width: 120, render: (v: string | null) => v?.slice(0, 10) || '-' },
    { title: t('org2.docDaysLeft'), width: 110, render: (_, d) => daysCell(d), sorter: (a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) },
    { title: t('org2.docRemark'), dataIndex: 'remark', ellipsis: true },
    {
      title: t('common.actions'), width: 250, fixed: 'right',
      render: (_, d) => (
        <Space size={0}>
          <Button type="link" size="small" icon={<PaperClipOutlined />} onClick={() => setAttachFor(d)}>{t('org2.docAttach')}</Button>
          {canManage && <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(d)}>{t('common.edit')}</Button>}
          {canManage && <Button type="link" size="small" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} onClick={() => remove(d)} />}
        </Space>
      ),
    },
  ];

  return (
    <Card size="small" title={t('org2.docTitle')} extra={canManage && <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit('new')}>{t('org2.newDoc')}</Button>}>
      {!canManage && <Alert type="info" showIcon className="mb-3" title={t('org2.docReadOnlyHint')} />}
      <Space wrap className="mb-3">
        {canManage && <Select allowClear showSearch optionFilterProp="label" placeholder={t('org2.docUser')} style={{ width: 220 }} value={userId} onChange={setUserId} options={userOptions} />}
        <Space><Switch checked={expiring} onChange={setExpiring} /><span>{t('org2.docExpiring')}</span></Space>
      </Space>
      <Table<EmpDoc> rowKey="id" size="middle" loading={list.loading} dataSource={list.data} columns={columns} scroll={{ x: 1200 }} pagination={{ pageSize: 20 }} />

      <Modal
        open={!!editing} title={editing === 'new' ? t('org2.newDoc') : t('org2.editDoc')} confirmLoading={saving} destroyOnHidden
        onOk={submit} onCancel={() => setEditing(null)}
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="userId" label={t('org2.docUser')} rules={[{ required: true }]}>
            <Select showSearch optionFilterProp="label" options={userOptions} disabled={editing !== 'new'} />
          </Form.Item>
          <Form.Item name="kind" label={t('org2.docKind')} rules={[{ required: true }]}>
            <Select options={KINDS.map((k) => ({ value: k, label: t(`org2.docKinds.${k}`) }))} />
          </Form.Item>
          <Form.Item name="docNo" label={t('org2.docNo')} rules={[{ required: true }]}><Input maxLength={60} /></Form.Item>
          <Form.Item name="country" label={t('org2.docCountry')}><Input maxLength={40} /></Form.Item>
          <Space size={12} className="w-full" align="start">
            <Form.Item name="issuedAt" label={t('org2.docIssuedAt')}><DatePicker /></Form.Item>
            <Form.Item name="expiresAt" label={t('org2.docExpiresAt')}><DatePicker /></Form.Item>
          </Space>
          <Form.Item name="remark" label={t('org2.docRemark')}><Input.TextArea rows={2} maxLength={200} /></Form.Item>
        </Form>
      </Modal>

      <Drawer
        open={!!attachFor} onClose={() => setAttachFor(null)} size={560} destroyOnHidden
        title={attachFor ? `${t('org2.docAttachTitle')} - ${pickName(attachFor.user)} ${t(`org2.docKinds.${attachFor.kind}`)}` : ''}
      >
        {attachFor && <DocAttachments docType="employee_document" docId={attachFor.id} />}
      </Drawer>
    </Card>
  );
}
