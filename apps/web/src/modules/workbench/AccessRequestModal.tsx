// 申请开通功能:在工作台「全部应用」点上锁的功能弹出。
// 选一个能开通该功能的岗位,填期限与理由 → 生成权限申请单并提交(部门负责人 → 安全管理员审批);
// 通过后在期限内兼任该岗位,到期自动收回。
import { Alert, App, DatePicker, Form, Input, Modal, Select, Spin } from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { Named, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

export interface LockedApp extends Named {
  code: string;
  perm?: string;
}

interface PositionOption extends Named {
  id: string;
  dept: Named | null;
}

interface FormValues {
  positionId: string;
  range: [Dayjs, Dayjs];
  reason: string;
}

/** 单次申请最长期限(与服务端一致) */
const MAX_DAYS = 366;

export function AccessRequestModal({ app, onClose }: { app: LockedApp | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [form] = Form.useForm<FormValues>();
  const [saving, setSaving] = useState(false);
  const positions = useApi(
    () => (app?.perm ? api<PositionOption[]>('/iam/positions/for-perm', { query: { perm: app.perm } }) : Promise.resolve([] as PositionOption[])),
    [app?.code],
  );
  const options = positions.data ?? [];

  const submit = async () => {
    if (!app) return;
    const v = await form.validateFields();
    setSaving(true);
    try {
      const defaults = await api<Record<string, unknown>>('/biz/perm_request/defaults');
      const created = await api<{ id: string }>('/biz/perm_request', {
        method: 'POST',
        body: {
          ...defaults,
          appCode: app.code, appName: pickName(app), positionId: v.positionId,
          startDate: v.range[0].format('YYYY-MM-DD'), endDate: v.range[1].format('YYYY-MM-DD'), reason: v.reason,
        },
      });
      await api(`/biz/perm_request/${created.id}/submit`, { method: 'POST', body: { ccUserIds: [] } });
      message.success(t('access.submitted'));
      form.resetFields();
      onClose();
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={!!app}
      title={app ? t('access.title', { name: pickName(app) }) : ''}
      okText={t('access.submit')}
      okButtonProps={{ disabled: !options.length }}
      confirmLoading={saving}
      onOk={submit}
      onCancel={onClose}
      destroyOnHidden
    >
      {positions.loading ? <div className="py-6 text-center"><Spin /></div> : !options.length ? (
        <Alert type="info" showIcon title={t('access.noPosition')} />
      ) : (
        <>
          <Alert type="info" showIcon className="mb-4" title={t('access.tip')} />
          <Form form={form} layout="vertical" initialValues={{ range: [dayjs(), dayjs().add(30, 'day')], positionId: options.length === 1 ? options[0].id : undefined }}>
            <Form.Item name="positionId" label={t('access.position')} rules={[{ required: true }]}>
              <Select
                showSearch
                optionFilterProp="label"
                options={options.map((p) => ({ value: p.id, label: `${p.dept ? pickName(p.dept) + ' · ' : ''}${pickName(p)}` }))}
              />
            </Form.Item>
            <Form.Item
              name="range"
              label={t('access.period')}
              rules={[
                { required: true },
                {
                  validator: (_r, val?: [Dayjs, Dayjs]) =>
                    !val || val[1].diff(val[0], 'day') <= MAX_DAYS ? Promise.resolve() : Promise.reject(new Error(t('access.tooLong', { days: MAX_DAYS }))),
                },
              ]}
            >
              <DatePicker.RangePicker className="w-full" disabledDate={(d) => d.isBefore(dayjs(), 'day')} />
            </Form.Item>
            <Form.Item name="reason" label={t('access.reason')} rules={[{ required: true, whitespace: true }]}>
              <Input.TextArea rows={3} maxLength={1000} showCount />
            </Form.Item>
          </Form>
        </>
      )}
    </Modal>
  );
}
