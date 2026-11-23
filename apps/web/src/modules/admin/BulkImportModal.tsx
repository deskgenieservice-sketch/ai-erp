// 组织与人员批量导入:下载模板 → 上传 → 显示结果(新增 / 更新 / 跳过 / 出错行)→ 下载初始密码清单
import { DownloadOutlined, InboxOutlined } from '@ant-design/icons';
import { Alert, App, Button, Modal, Space, Table, Typography, Upload } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, download, upload } from '../../api/client';

interface Result {
  orgs: { created: number; updated: number };
  users: { created: number; skipped: number };
  rolesApplied: boolean;
  errors: { sheet: string; row: number; message: string }[];
  passwordsFile: string | null;
}

export function BulkImportModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);

  const run = async (file: File) => {
    setBusy(true);
    try {
      const r = await upload<Result>('/iam/import', file);
      setRes(r);
      onDone();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
    return false;
  };
  const savePasswords = () => {
    if (!res?.passwordsFile) return;
    const bin = Uint8Array.from(atob(res.passwordsFile), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bin], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url; a.download = t('bulk.pwdFile'); a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Modal title={t('bulk.title')} open={open} onCancel={() => { setRes(null); onClose(); }} footer={null} width={720} destroyOnHidden>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('bulk.hint')}</Typography.Paragraph>
      <Space className="mb-3">
        <Button icon={<DownloadOutlined />} onClick={() => download('/iam/import/template', t('bulk.tplFile')).catch((e) => message.error((e as ApiError).message))}>{t('bulk.template')}</Button>
      </Space>
      <Upload.Dragger accept=".xlsx" showUploadList={false} beforeUpload={run} disabled={busy}>
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p>{busy ? t('bulk.running') : t('bulk.drop')}</p>
      </Upload.Dragger>
      {res && (
        <div className="mt-3">
          <Alert type={res.errors.length ? 'warning' : 'success'} showIcon
            title={t('bulk.summary', { oc: res.orgs.created, ou: res.orgs.updated, uc: res.users.created, us: res.users.skipped, e: res.errors.length })}
            description={res.rolesApplied ? undefined : t('bulk.noRoles')} />
          {res.passwordsFile && (
            <Alert className="mt-2" type="info" showIcon title={t('bulk.pwdHint')}
              action={<Button type="primary" size="small" icon={<DownloadOutlined />} onClick={savePasswords}>{t('bulk.pwdDownload')}</Button>} />
          )}
          {res.errors.length > 0 && (
            <Table className="mt-2" size="small" rowKey={(r) => `${r.sheet}-${r.row}-${r.message}`} pagination={false} scroll={{ y: 240 }} dataSource={res.errors}
              columns={[
                { title: t('bulk.sheet'), dataIndex: 'sheet', width: 70 },
                { title: t('bulk.row'), dataIndex: 'row', width: 60 },
                { title: t('bulk.problem'), dataIndex: 'message' },
              ]} />
          )}
        </div>
      )}
    </Modal>
  );
}
