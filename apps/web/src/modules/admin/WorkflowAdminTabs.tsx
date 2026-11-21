// 流程管理的运维页签:催办设置、待办改派、提醒规则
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

interface RuleSettings { enabled: boolean; days: number; repeatDays: number; maxTimes: number }
interface ReminderRule { code: string; nameZh: string; nameEn: string; defaults: RuleSettings; settings: RuleSettings }

/** 提醒规则:每条规则的启用 / 触发天数 / 重复间隔 / 最多次数,并可立即扫描 */
export function RulesTab() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { data, loading, reload } = useApi(() => api<ReminderRule[]>('/reminders/rules'), []);
  const [edit, setEdit] = useState<Record<string, RuleSettings>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => { if (data) setEdit(Object.fromEntries(data.map((r) => [r.code, { ...r.settings }]))); }, [data]);

  const patch = (code: string, p: Partial<RuleSettings>) => setEdit((e) => ({ ...e, [code]: { ...e[code], ...p } }));

  const save = async () => {
    setBusy('save');
    try {
      await api('/reminders/rules', { method: 'PUT', body: edit });
      message.success(t('common.saved'));
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  /** 立即扫描:rule 为空 = 全部规则 */
  const run = async (rule?: string) => {
    setBusy(rule ?? 'all');
    try {
      const r = await api<Record<string, number>>('/reminders/run', { method: 'PUT', body: rule ? { rule } : {} });
      const names = new Map((data ?? []).map((x) => [x.code, pickName(x)]));
      const detail = Object.entries(r).map(([code, n]) => `${names.get(code) ?? code} ${n}`).join('、');
      message.success(detail ? t('p2.ruleRunOk', { detail }) : t('p2.ruleRunNone'));
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const num = (code: string, key: 'days' | 'repeatDays' | 'maxTimes', max: number, min = 0) => (
    <InputNumber min={min} max={max} precision={0} style={{ width: 90 }} value={edit[code]?.[key]} onChange={(v) => patch(code, { [key]: Number(v ?? min) })} />
  );

  const columns: ColumnsType<ReminderRule> = [
    { title: t('p2.ruleName'), render: (_, r) => pickName(r) },
    { title: t('p2.ruleEnabled'), width: 90, render: (_, r) => <Switch checked={!!edit[r.code]?.enabled} onChange={(v) => patch(r.code, { enabled: v })} /> },
    { title: t('p2.ruleDays'), width: 120, render: (_, r) => num(r.code, 'days', 365) },
    { title: t('p2.ruleRepeat'), width: 140, render: (_, r) => num(r.code, 'repeatDays', 365) },
    { title: t('p2.ruleMax'), width: 120, render: (_, r) => num(r.code, 'maxTimes', 50, 1) },
    { title: t('common.actions'), width: 120, render: (_, r) => <Button size="small" loading={busy === r.code} onClick={() => run(r.code)}>{t('p2.ruleRunRow')}</Button> },
  ];

  return (
    <Card size="small">
      <Alert type="info" showIcon className="mb-3" title={t('p2.ruleTip')} />
      <Table<ReminderRule> rowKey="code" size="small" loading={loading} columns={columns} dataSource={data ?? []} pagination={false} scroll={{ x: 700 }} />
      <Space className="mt-3">
        <Button type="primary" icon={<SaveOutlined />} loading={busy === 'save'} onClick={save}>{t('common.save')}</Button>
        <Button icon={<ThunderboltOutlined />} loading={busy === 'all'} onClick={() => run()}>{t('p2.ruleRun')}</Button>
      </Space>
    </Card>
  );
}
