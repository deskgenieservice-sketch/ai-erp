// 销项发票详情页的「电子发票」面板:状态 / IRN / QR + 问题清单 + 预览报文 / 提交 / 手工回填
// 缺票、未完成电子发票都不阻断审批与过账,这里只提示;不需要电子发票且无状态的发票不显示
import { Alert, App, Button, Descriptions, Form, Input, Modal, Popconfirm, QRCode, Select, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { DocSection } from '../../components/DocSection';
import { useAuth } from '../../auth/AuthProvider';
import { dateTime } from '../../utils/format';
import { useApi } from '../../utils/useApi';

export type EInvStatus = 'none' | 'pending' | 'validated' | 'rejected' | 'reported';
export const EINV_COLOR: Record<EInvStatus, string> = { none: 'default', pending: 'blue', validated: 'green', rejected: 'red', reported: 'cyan' };
export interface EInvIssue { code: string; level: 'error' | 'warn'; params?: Record<string, unknown> }
interface Detail {
  invoiceId: string; invoiceNo: string; einvStatus: EInvStatus; einvIrn: string | null; einvQr: string | null; einvMessage: string | null;
  einvSubmittedAt: string | null; einvValidatedAt: string | null; einvB2c: boolean; required: boolean; tier: string | null; from: string | null; provider: 'manual' | 'webhook';
  payload: unknown; issues: EInvIssue[];
}
type FillForm = { status: 'validated' | 'reported' | 'rejected'; irn?: string; qr?: string; message?: string };
/** QR 内容过长(加密印章)时二维码生成会失败,只显示文本 */
const QR_MAX = 1000;

export function EInvoicePanel({ invoiceId, refreshKey }: { invoiceId: string; refreshKey?: number }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const canManage = can('finance:voucher:manage');
  // 查询失败(无权限等)时不显示面板,不打扰单据流程
  const q = useApi(() => api<Detail>(`/finance/einvoice/${invoiceId}/payload`).catch(() => undefined), [invoiceId, refreshKey]);
  const [preview, setPreview] = useState(false);
  const [filling, setFilling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<FillForm>();
  const d = q.data;
  if (!d || (!d.required && d.einvStatus === 'none')) return null;

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      message.success(okMsg);
      await q.reload();
      return true;
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const fill = async () => {
    const v = await form.validateFields();
    const done = await run(() => api(`/finance/einvoice/${invoiceId}/manual`, { method: 'PUT', body: { status: v.status, irn: v.irn?.trim() || null, qr: v.qr?.trim() || null, message: v.message?.trim() || null } }), t('ngpack.einvFilled'));
    if (done) setFilling(false);
  };
  const finished = d.einvStatus === 'validated' || d.einvStatus === 'reported';
  const issueText = (i: EInvIssue) => t(`ngpack.is_${i.code}`, i.params);

  return (
    <DocSection title={t('ngpack.einvTitle')} extra={<Tag color={EINV_COLOR[d.einvStatus]}>{t(`ngpack.st_${d.einvStatus}`)}</Tag>}>
      <div className="px-4 py-2">
        <Space direction="vertical" size="small" style={{ width: '100%' }}>
          <Descriptions
            size="small" column={2} bordered
            items={[
              { key: 'req', label: t('ngpack.einvStatus'), children: <Space><Tag color={EINV_COLOR[d.einvStatus]}>{t(`ngpack.st_${d.einvStatus}`)}</Tag><Tag>{d.required ? t('ngpack.einvRequired') : t('ngpack.einvNotRequired')}</Tag><Tag color="geekblue">{d.einvB2c ? t('ngpack.einvB2c') : t('ngpack.einvB2b')}</Tag></Space> },
              { key: 'prov', label: t('ngpack.einvProvider'), children: d.provider === 'webhook' ? t('ngpack.einvProviderWebhook') : t('ngpack.einvProviderManual') },
              { key: 'irn', label: t('ngpack.einvIrn'), children: d.einvIrn ? <Typography.Text copyable>{d.einvIrn}</Typography.Text> : '-' },
              { key: 'time', label: `${t('ngpack.einvSubmittedAt')} / ${t('ngpack.einvValidatedAt')}`, children: `${dateTime(d.einvSubmittedAt) || '-'} / ${dateTime(d.einvValidatedAt) || '-'}` },
              {
                key: 'qr', label: t('ngpack.einvQr'), span: 2,
                children: d.einvQr ? (
                  <Space align="start">
                    {d.einvQr.length <= QR_MAX && <QRCode value={d.einvQr} size={96} bordered={false} />}
                    <Typography.Paragraph copyable style={{ maxWidth: 560, marginBottom: 0, wordBreak: 'break-all' }} ellipsis={{ rows: 3, expandable: 'collapsible' }}>{d.einvQr}</Typography.Paragraph>
                  </Space>
                ) : '-',
              },
              ...(d.einvMessage ? [{ key: 'msg', label: t('ngpack.einvMessage'), span: 2, children: d.einvMessage }] : []),
            ]}
          />
          {d.issues.length > 0 ? (
            <Alert
              type={d.issues.some((i) => i.level === 'error') ? 'warning' : 'info'} showIcon title={t('ngpack.einvIssues')}
              description={<ul style={{ margin: 0, paddingLeft: 18 }}>{d.issues.map((i, n) => <li key={n}><Tag color={i.level === 'error' ? 'orange' : 'default'}>{i.level === 'error' ? t('ngpack.einvReq') : 'i'}</Tag>{issueText(i)}</li>)}</ul>}
            />
          ) : <Typography.Text type="success">{t('ngpack.einvNoIssues')}</Typography.Text>}
          <Space wrap>
            <Button size="small" onClick={() => setPreview(true)}>{t('ngpack.einvPreview')}</Button>
            {canManage && !finished && (
              <Popconfirm title={t('ngpack.einvSubmitConfirm')} okText={t('common.ok')} cancelText={t('common.cancel')} onConfirm={() => void run(() => api(`/finance/einvoice/${invoiceId}/submit`, { method: 'POST' }), t('ngpack.einvSubmitted'))}>
                <Button size="small" type="primary" loading={busy}>{t('ngpack.einvSubmit')}</Button>
              </Popconfirm>
            )}
            {canManage && (
              <Button size="small" onClick={() => { form.setFieldsValue({ status: 'validated', irn: d.einvIrn ?? '', qr: d.einvQr ?? '', message: '' }); setFilling(true); }}>{t('ngpack.einvManual')}</Button>
            )}
          </Space>
        </Space>
      </div>

      <Modal open={preview} title={t('ngpack.einvPayloadTitle')} width={720} footer={null} onCancel={() => setPreview(false)} destroyOnHidden>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('ngpack.einvPayloadNote')}</Typography.Paragraph>
        <pre style={{ maxHeight: 460, overflow: 'auto', fontSize: 12, background: 'rgba(0,0,0,0.04)', padding: 12, borderRadius: 6 }}>{JSON.stringify(d.payload, null, 2)}</pre>
      </Modal>

      <Modal open={filling} title={t('ngpack.einvManualTitle')} onCancel={() => setFilling(false)} onOk={() => void fill()} confirmLoading={busy} okText={t('common.ok')} cancelText={t('common.cancel')} destroyOnHidden>
        <Form form={form} layout="vertical">
          <Form.Item name="status" label={t('ngpack.einvResultStatus')} rules={[{ required: true }]}>
            <Select options={(['validated', 'reported', 'rejected'] as const).map((v) => ({ value: v, label: t(`ngpack.st_${v}`) }))} />
          </Form.Item>
          <Form.Item
            name="irn" label={t('ngpack.einvIrn')}
            rules={[({ getFieldValue }) => ({ validator: (_, v) => (getFieldValue('status') === 'rejected' || String(v ?? '').trim() ? Promise.resolve() : Promise.reject(new Error(t('ngpack.einvIrnRequired')))) })]}
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item name="qr" label={t('ngpack.einvQr')}><Input.TextArea rows={3} maxLength={4000} /></Form.Item>
          <Form.Item name="message" label={t('ngpack.einvMessage')}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        </Form>
      </Modal>
    </DocSection>
  );
}
