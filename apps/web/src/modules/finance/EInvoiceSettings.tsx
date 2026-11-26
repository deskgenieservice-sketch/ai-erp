// 财务设置里的「电子发票接入商」一节:manual / webhook、地址、密钥环境变量名(密钥内容只在服务器环境变量里);保存与测试连接
import { App, Button, Form, Input, Radio, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useApi } from '../../utils/useApi';

interface ProviderView { config: { provider: 'manual' | 'webhook'; url: string; secretEnv: string }; secretSet: boolean | null }
type Form_ = ProviderView['config'];

export function EInvoiceSettings() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const q = useApi(() => api<ProviderView>('/finance/einvoice/provider'), []);
  const [form] = Form.useForm<Form_>();
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const provider = Form.useWatch('provider', form);

  useEffect(() => {
    if (q.data) form.setFieldsValue(q.data.config);
  }, [q.data, form]);

  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      await api('/finance/einvoice/provider', { method: 'PUT', body: { provider: v.provider, url: v.provider === 'webhook' ? (v.url ?? '').trim() : '', secretEnv: v.provider === 'webhook' ? (v.secretEnv ?? '').trim() : '' } });
      message.success(t('ngpack.einvSaved'));
      await q.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setTesting(true);
    try {
      const r = await api<{ ok: boolean; message: string }>('/finance/einvoice/provider/test', { method: 'POST' });
      message.success(`${t('ngpack.einvTestOk')}:${r.message}`);
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setTesting(false);
    }
  };

  return (
    <Form form={form} layout="vertical" style={{ maxWidth: 640 }} disabled={q.loading && !q.data}>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('ngpack.einvProviderTip')}</Typography.Paragraph>
      <Form.Item name="provider" label={t('ngpack.einvProvider')} initialValue="manual">
        <Radio.Group options={[{ value: 'manual', label: t('ngpack.einvProviderManual') }, { value: 'webhook', label: t('ngpack.einvProviderWebhook') }]} />
      </Form.Item>
      {provider === 'webhook' && (
        <>
          <Form.Item name="url" label={t('ngpack.einvUrl')} rules={[{ required: true, message: t('common.required') }, { type: 'url' }]} extra={t('ngpack.einvWebhookHint')}>
            <Input placeholder="https://" maxLength={500} />
          </Form.Item>
          <Form.Item name="secretEnv" label={t('ngpack.einvSecretEnv')} rules={[{ pattern: /^(EINVOICE_[A-Z0-9_]{1,50})?$/, message: 'EINVOICE_XXX' }]}>
            <Input placeholder="EINVOICE_SECRET" maxLength={60} addonAfter={q.data?.secretSet == null ? null : q.data.secretSet ? <Tag color="green" style={{ margin: 0 }}>{t('ngpack.einvSecretSet')}</Tag> : <Tag color="orange" style={{ margin: 0 }}>{t('ngpack.einvSecretMissing')}</Tag>} />
          </Form.Item>
        </>
      )}
      <Space>
        <Button type="primary" loading={busy} onClick={() => void save()}>{t('common.save')}</Button>
        <Button loading={testing} onClick={() => void test()}>{t('ngpack.einvTest')}</Button>
      </Space>
    </Form>
  );
}
