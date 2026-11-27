// 修改密码(初始密码/重置后强制进入此页)
import { LockOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Form, Input } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { HOME_PATH } from '../modules/nav';

/** embedded:嵌在「个人设置」里时改完留在原页,不跳回工作台 */
export default function ChangePasswordPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useTranslation();
  const { me, replaceToken } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const onFinish = async (v: { oldPassword: string; newPassword: string }) => {
    setBusy(true);
    try {
      const { token } = await api<{ token: string }>('/auth/change-password', { body: { oldPassword: v.oldPassword, newPassword: v.newPassword } });
      await replaceToken(token);
      message.success(t('account.changed'));
      if (!embedded) navigate(HOME_PATH, { replace: true });
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card size="small" title={t('account.title')} style={{ maxWidth: 520 }}>
      {me?.mustChangePwd && <Alert type="warning" showIcon title={t('account.mustChange')} className="mb-4" />}
      <Form layout="vertical" onFinish={onFinish} requiredMark={false}>
        <Form.Item name="oldPassword" label={t('account.oldPassword')} rules={[{ required: true, message: t('common.required') }]}>
          <Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
        </Form.Item>
        <Form.Item
          name="newPassword" label={t('account.newPassword')} extra={t('account.policy')}
          rules={[
            { required: true, message: t('common.required') },
            { pattern: /^(?=.*[A-Za-z])(?=.*\d).{8,64}$/, message: t('account.policy') },
          ]}
        >
          <Input.Password prefix={<LockOutlined />} autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          name="confirm" label={t('account.confirmPassword')} dependencies={['newPassword']}
          rules={[
            { required: true, message: t('common.required') },
            ({ getFieldValue }) => ({ validator: (_, v) => (!v || v === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error(t('account.mismatch')))) }),
          ]}
        >
          <Input.Password prefix={<LockOutlined />} autoComplete="new-password" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={busy}>{t('common.save')}</Button>
      </Form>
    </Card>
  );
}
