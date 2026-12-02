// 数据维护台的危险操作:从备份还原 / 清空到出厂(后端 POST /system/maintenance/restore、/factory-reset)
// 只给超级管理员显示;须重输本人密码 + 输入确认词。完成后库已整体替换,清掉令牌回登录页。
import { ExclamationCircleOutlined, RollbackOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Checkbox, Form, Input, Modal, Space, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, tokenStore } from '../../api/client';
import { dateTime } from '../../utils/format';

export interface BackupFile { name: string; size: number; createdAt: string; kind: 'db' | 'files' }

type Kind = 'restore' | 'reset';
interface Result { ms: number; preBackup: string }

/** 同一次备份的附件包:db-20261202-020000.dump ↔ files-20261202-020000.tar.gz */
export const pairedFiles = (db: string, list: BackupFile[]) => {
  const ts = db.replace(/^db-/, '').replace(/\.dump$/, '');
  return list.find((b) => b.name === `files-${ts}.tar.gz`)?.name ?? null;
};

/** 完成后:提示结果,确定后清令牌回登录页(数据库已整体替换,旧登录已无意义) */
function finish(content: string) {
  Modal.success({
    content, okText: 'OK',
    onOk: () => { tokenStore.clear(); location.href = '/login'; },
  });
}

export function DangerModal({ kind, backup, files, onClose }: { kind: Kind; backup?: BackupFile; files?: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [form] = Form.useForm<{ password: string; confirm: string; withFiles: boolean }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const word = kind === 'restore' ? 'RESTORE' : 'RESET';

  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true); setError(undefined);
    try {
      if (kind === 'restore' && backup) {
        const r = await api<Result>('/system/maintenance/restore', { method: 'POST', body: { db: backup.name, files: v.withFiles ? files : null, password: v.password, confirm: v.confirm } });
        finish(t('maint.restoreDone', { sec: (r.ms / 1000).toFixed(0), file: r.preBackup }));
      } else {
        const r = await api<Result>('/system/maintenance/factory-reset', { method: 'POST', body: { password: v.password, confirm: v.confirm } });
        finish(t('maint.resetDone', { file: r.preBackup }));
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally { setBusy(false); }
  };

  return (
    <Modal
      open title={<Space><ExclamationCircleOutlined className="text-red-500" />{kind === 'restore' ? t('maint.restoreTitle') : t('maint.resetTitle')}</Space>}
      onCancel={busy ? undefined : onClose} closable={!busy} maskClosable={false} destroyOnHidden
      footer={[
        <Button key="c" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>,
        <Button key="ok" danger type="primary" loading={busy} onClick={submit}>{kind === 'restore' ? t('maint.restoreGo') : t('maint.resetGo')}</Button>,
      ]}
    >
      <Typography.Paragraph strong>
        {kind === 'restore' && backup ? t('maint.restoreDesc', { time: dateTime(backup.createdAt) }) : t('maint.resetDesc')}
      </Typography.Paragraph>
      {kind === 'restore' && backup && <Typography.Paragraph type="secondary" className="text-xs">{backup.name}</Typography.Paragraph>}
      <Alert type="warning" showIcon className="!mb-3" title={t('maint.restoreSafety')} description={kind === 'reset' ? t('maint.resetAfter') : undefined} />
      {busy && <Alert type="info" showIcon className="!mb-3" title={t('maint.restoreRunning')} />}
      {error && <Alert type="error" showIcon className="!mb-3" title={error} />}
      <Form form={form} layout="vertical" initialValues={{ withFiles: !!files }} disabled={busy}>
        {kind === 'restore' && files && (
          <Form.Item name="withFiles" valuePropName="checked" extra={<span className="text-gray-400">{t('maint.restoreFilesHint')} · {files}</span>}>
            <Checkbox>{t('maint.restoreFiles')}</Checkbox>
          </Form.Item>
        )}
        <Form.Item name="password" label={t('maint.restorePwd')} rules={[{ required: true }]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item name="confirm" label={t('maint.restoreConfirm', { word })} rules={[{ required: true }, { validator: (_, v) => (v?.trim() === word ? Promise.resolve() : Promise.reject(new Error(t('maint.restoreConfirm', { word })))) }]}>
          <Input autoComplete="off" placeholder={word} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

/** 维护台底部「危险操作」卡片:清空到出厂;还原入口在备份列表每行 */
export function DangerZone() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Card size="small" title={<span className="text-red-600">{t('maint.dangerZone')}</span>} styles={{ header: { borderBottomColor: '#ffccc7' } }}>
      <Typography.Paragraph type="secondary" className="text-xs">{t('maint.superOnlyHint')}</Typography.Paragraph>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-medium">{t('maint.resetTitle')}</div>
          <div className="text-xs text-gray-500">{t('maint.resetDesc')}</div>
        </div>
        <Button danger icon={<RollbackOutlined />} onClick={() => setOpen(true)}>{t('maint.resetTitle')}</Button>
      </div>
      {open && <DangerModal kind="reset" onClose={() => setOpen(false)} />}
    </Card>
  );
}
