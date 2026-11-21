// 流程管理的两个运维页签:催办设置、待办改派
import { SaveOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Form, InputNumber, Popconfirm, Select, Space, Switch, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface Reminder { enabled: boolean; hours: number; repeatHours: number; maxTimes: number }

/** 催办设置:开关 / 停留小时 / 间隔 / 最多次数,并可立即执行一次扫描 */
export function ReminderTab() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { data, reload } = useApi(() => api<Reminder>('/workflow/reminder-settings'), []);
  const [form] = Form.useForm<Reminder>();
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => { if (data) form.setFieldsValue(data); }, [data, form]);

  const save = async () => {
    setBusy('save');
    try {
      await api('/workflow/reminder-settings', { method: 'PUT', body: await form.validateFields() });
      message.success(t('common.saved'));
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const runNow = async () => {
    setBusy('run');
    try {
      const r = await api<{ reminded: number }>('/workflow/admin/remind-now', { method: 'POST', body: {} });
      message.success(t('wfx.remindNowOk', { n: r.reminded }));
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card size="small" loading={!data}>
      <Alert type="info" showIcon className="mb-3" title={t('wfx.remindTip')} />
      <Form form={form} layout="vertical" style={{ maxWidth: 420 }}>
        <Form.Item name="enabled" label={t('wfx.remindEnabled')} valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="hours" label={t('wfx.remindHours')} rules={[{ required: true }]}><InputNumber min={1} max={720} precision={0} className="w-full" /></Form.Item>
        <Form.Item name="repeatHours" label={t('wfx.remindRepeat')} rules={[{ required: true }]}><InputNumber min={1} max={720} precision={0} className="w-full" /></Form.Item>
        <Form.Item name="maxTimes" label={t('wfx.remindMax')} rules={[{ required: true }]}><InputNumber min={1} max={20} precision={0} className="w-full" /></Form.Item>
      </Form>
      <Space>
        <Button type="primary" icon={<SaveOutlined />} loading={busy === 'save'} onClick={save}>{t('common.save')}</Button>
        <Button icon={<ThunderboltOutlined />} loading={busy === 'run'} onClick={runNow}>{t('wfx.remindNow')}</Button>
      </Space>
    </Card>
  );
}

interface OpenTask {
  taskId: string; docNo: string; docTypeNameZh?: string; docTypeNameEn?: string; title: string;
  stepNameZh: string; stepNameEn: string; status: 'pending' | 'waiting'; waitedHours: number;
}

/** 待办改派:选原处理人 → 列出在途待办 → 勾选(或全部)→ 选新处理人 → 改派 */
export function ReassignTab() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const [fromId, setFromId] = useState<string>();
  const [toId, setToId] = useState<string>();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { data, loading, reload } = useApi(
    () => (fromId ? api<OpenTask[]>('/workflow/admin/tasks', { query: { assigneeId: fromId } }) : Promise.resolve([] as OpenTask[])),
    [fromId],
  );

  useEffect(() => setSelected([]), [fromId]);

  const userOptions = (md?.users ?? []).map((u) => ({ value: u.id, label: `${pickName(u)} (${u.username})` }));
  const toName = userOptions.find((o) => o.value === toId)?.label ?? '';

  const run = async (taskIds?: string[]) => {
    if (!fromId || !toId) { message.warning(t('wfx.selectFirst')); return; }
    setBusy(true);
    try {
      const r = await api<{ count: number }>('/workflow/admin/reassign', { body: { fromUserId: fromId, toUserId: toId, taskIds } });
      message.success(t('wfx.reassignOk', { n: r.count }));
      setSelected([]);
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const columns: ColumnsType<OpenTask> = [
    { title: t('wfx.docNo'), dataIndex: 'docNo', width: 170 },
    { title: t('wfx.docType'), width: 130, render: (_, r) => pickName({ nameZh: r.docTypeNameZh ?? '', nameEn: r.docTypeNameEn ?? '' }) },
    { title: t('flow.title'), dataIndex: 'title', ellipsis: true },
    { title: t('wfx.step'), width: 140, render: (_, r) => pickName({ nameZh: r.stepNameZh, nameEn: r.stepNameEn }) },
    { title: t('wfx.taskStatus'), dataIndex: 'status', width: 110, render: (v: string) => (v === 'waiting' ? <Tag color="orange">{t('wfx.statusWaiting')}</Tag> : <Tag color="processing">{t('wfx.statusPending')}</Tag>) },
    { title: t('wfx.waited'), dataIndex: 'waitedHours', width: 100, align: 'right' },
  ];

  return (
    <Card size="small">
      <Alert type="info" showIcon className="mb-3" title={t('wfx.reassignTip')} />
      <Space wrap className="mb-3">
        <Select showSearch optionFilterProp="label" style={{ width: 240 }} placeholder={t('wfx.pickFrom')} options={userOptions} value={fromId} onChange={setFromId} allowClear />
        <span>→</span>
        <Select showSearch optionFilterProp="label" style={{ width: 240 }} placeholder={t('wfx.pickTo')} options={userOptions.filter((o) => o.value !== fromId)} value={toId} onChange={setToId} allowClear />
        <Popconfirm title={t('wfx.reassignConfirm', { n: selected.length, name: toName })} disabled={!selected.length || !toId} onConfirm={() => run(selected)}>
          <Button type="primary" disabled={!selected.length || !toId} loading={busy}>{t('wfx.reassign')}</Button>
        </Popconfirm>
        <Popconfirm title={t('wfx.reassignConfirm', { n: data?.length ?? 0, name: toName })} disabled={!data?.length || !toId} onConfirm={() => run()}>
          <Button danger disabled={!data?.length || !toId} loading={busy}>{t('wfx.reassignAll')}</Button>
        </Popconfirm>
      </Space>
      <Table
        rowKey="taskId" size="small" loading={loading} columns={columns} dataSource={data ?? []} pagination={false}
        rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]) }}
        locale={{ emptyText: fromId ? t('wfx.noTasks') : t('wfx.pickFrom') }}
      />
    </Card>
  );
}
