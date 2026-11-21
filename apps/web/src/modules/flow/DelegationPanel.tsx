// 审批代理:我委托的 / 委托我的;休假、出差时把待办交给代理人,取消后只影响之后产生的待办
import { PlusOutlined } from '@ant-design/icons';
import { App, Button, DatePicker, Form, Input, Modal, Segmented, Select, Space, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { dateTime, Named, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface Delegation {
  id: string; fromUserId: string; toUserId: string; startAt: string; endAt: string; docTypes: string[]; reason: string | null;
  isActive: boolean; sourceType?: string | null; from: Named | null; to: Named | null; effective: boolean;
}
interface LaunchGroup extends Named { code: string; items: (Named & { docType?: string; status: string })[] }
interface FormValues { toUserId: string; range: [Dayjs, Dayjs]; docTypes?: string[]; reason?: string }

export default function DelegationPanel() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const { me, can } = useAuth();
  const md = useMasterdata();
  const isAdmin = can('system:workflow');
  const [scope, setScope] = useState<'mine' | 'toMe' | 'all'>('mine');
  const list = useApi(() => api<Delegation[]>('/workflow/delegations', { query: { all: scope === 'all' ? 1 : undefined } }), [scope]);
  // 单据类型取自业务发起接口(所有登录用户可用),只列已上线的
  const launch = useApi(() => api<LaunchGroup[]>('/workflow/launch'), []);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<FormValues>();

  const typeOptions = useMemo(() => (launch.data ?? []).flatMap((g) => g.items)
    .filter((i) => i.docType && i.status === 'ready')
    .map((i) => ({ value: i.docType!, label: pickName(i) })), [launch.data]);
  const typeName = (code: string) => typeOptions.find((o) => o.value === code)?.label ?? code;

  const rows = (list.data ?? []).filter((d) => scope === 'all' || (scope === 'mine' ? d.fromUserId === me?.id : d.toUserId === me?.id));

  const openNew = () => {
    form.resetFields();
    form.setFieldsValue({ range: [dayjs(), dayjs().add(7, 'day').endOf('day')] });
    setOpen(true);
  };

  const submit = async () => {
    const v = await form.validateFields();
    if (v.toUserId === me?.id) { message.warning(t('org2.delSelf')); return; }
    setSaving(true);
    try {
      await api('/workflow/delegations', {
        method: 'POST',
        body: { toUserId: v.toUserId, startAt: v.range[0].toISOString(), endAt: v.range[1].toISOString(), docTypes: v.docTypes ?? [], reason: v.reason?.trim() || undefined },
      });
      message.success(t('common.saved'));
      setOpen(false);
      await list.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const cancel = (d: Delegation) => modal.confirm({
    title: t('org2.delCancel'), content: t('org2.delCancelConfirm'), okButtonProps: { danger: true },
    onOk: async () => {
      try {
        await api(`/workflow/delegations/${d.id}`, { method: 'DELETE' });
        message.success(t('org2.delCancelled2'));
        await list.reload();
      } catch (e) {
        message.error((e as ApiError).message);
      }
    },
  });

  const status = (d: Delegation) => {
    if (!d.isActive) return <Tag>{t('org2.delCancelled')}</Tag>;
    if (d.effective) return <Tag color="success">{t('org2.delEffective')}</Tag>;
    return new Date(d.endAt) < new Date() ? <Tag>{t('org2.delEnded')}</Tag> : <Tag color="processing">{t('org2.delPending')}</Tag>;
  };

  const columns: ColumnsType<Delegation> = [
    { title: t('org2.delFrom'), width: 120, render: (_, d) => pickName(d.from) },
    { title: t('org2.delTo'), width: 120, render: (_, d) => pickName(d.to) },
    { title: t('org2.delRange'), width: 330, render: (_, d) => `${dateTime(d.startAt)} ~ ${dateTime(d.endAt)}` },
    {
      title: t('org2.delDocTypes'), width: 260,
      render: (_, d) => (d.docTypes.length ? d.docTypes.map((c) => <Tag key={c}>{typeName(c)}</Tag>) : <Tag color="blue">{t('org2.delAllTypes')}</Tag>),
    },
    { title: t('org2.delReason'), dataIndex: 'reason', ellipsis: true },
    { title: t('org2.delSource'), width: 100, render: (_, d) => (d.sourceType && d.sourceType !== 'manual' ? t('org2.delSourceAuto') : t('org2.delSourceManual')) },
    { title: t('org2.delStatus'), width: 100, render: (_, d) => status(d) },
    {
      title: t('common.actions'), width: 110, fixed: 'right',
      render: (_, d) => d.isActive && (d.fromUserId === me?.id || isAdmin)
        ? <Button type="link" size="small" danger onClick={() => cancel(d)}>{t('org2.delCancel')}</Button> : null,
    },
  ];

  return (
    <>
      <Space wrap className="mb-3">
        <Segmented
          value={scope} onChange={(v) => setScope(v as typeof scope)}
          options={[{ value: 'mine', label: t('org2.delMine') }, { value: 'toMe', label: t('org2.delToMe') }, ...(isAdmin ? [{ value: 'all', label: t('org2.delAll') }] : [])]}
        />
        <Button type="primary" icon={<PlusOutlined />} onClick={openNew}>{t('org2.delNew')}</Button>
      </Space>
      <Table<Delegation> rowKey="id" size="middle" loading={list.loading} dataSource={rows} columns={columns} scroll={{ x: 1100 }} pagination={{ pageSize: 20 }} />

      <Modal open={open} title={t('org2.delNew')} confirmLoading={saving} destroyOnHidden onOk={submit} onCancel={() => setOpen(false)}>
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="toUserId" label={t('org2.delTo')} rules={[{ required: true }]}>
            <Select
              showSearch optionFilterProp="label"
              options={(md?.users ?? []).filter((u) => u.id !== me?.id).map((u) => ({ value: u.id, label: `${pickName(u)} (${u.username})` }))}
            />
          </Form.Item>
          <Form.Item name="range" label={t('org2.delRange')} rules={[{ required: true }]}>
            <DatePicker.RangePicker showTime className="w-full" />
          </Form.Item>
          <Form.Item name="docTypes" label={t('org2.delDocTypes')} extra={t('org2.delTypesHint')}>
            <Select mode="multiple" allowClear showSearch optionFilterProp="label" placeholder={t('org2.delAllTypes')} options={typeOptions} />
          </Form.Item>
          <Form.Item name="reason" label={t('org2.delReason')}><Input maxLength={200} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
