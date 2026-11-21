// 个人信息:我的签名(用于打印单据的审批意见处)
import { UploadOutlined } from '@ant-design/icons';
import { App, Button, Card, Empty, Typography, Upload } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, fetchBlobUrl, upload } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { pickName } from '../utils/format';
import { useApi } from '../utils/useApi';

const MAX_SIZE = 2 * 1024 * 1024;

interface AttachmentLite { id: string; createdAt: string }

export default function ProfilePage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [src, setSrc] = useState<string>();
  const list = useApi(() => (me ? api<AttachmentLite[]>('/attachments', { query: { docType: 'user_signature', docId: me.id } }) : Promise.resolve([])), [me?.id]);

  // 取最新的一张作为当前签名
  const latest = [...(list.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  useEffect(() => {
    if (!latest) { setSrc(undefined); return; }
    let url: string | undefined;
    let alive = true;
    fetchBlobUrl(`/attachments/${latest.id}/download`).then((u) => { url = u; if (alive) setSrc(u); else URL.revokeObjectURL(u); }).catch(() => setSrc(undefined));
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [latest?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const onUpload = async (file: File) => {
    if (!['image/png', 'image/jpeg'].includes(file.type)) { message.error(t('p2.sigFormat')); return false; }
    if (file.size > MAX_SIZE) { message.error(t('p2.sigSize')); return false; }
    if (!me) return false;
    setBusy(true);
    try {
      await upload('/attachments', file, { docType: 'user_signature', docId: me.id });
      message.success(t('p2.sigOk'));
      await list.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
    return false; // 阻止 antd 自己上传
  };

  return (
    <Card size="small" title={`${t('p2.mySignature')} - ${pickName(me)}`} style={{ maxWidth: 560 }}>
      <Typography.Paragraph type="secondary">{t('p2.sigTip')}</Typography.Paragraph>
      <div className="mb-1">{t('p2.sigCurrent')}</div>
      <div className="mb-3 p-3 flex items-center justify-center" style={{ minHeight: 120, border: '1px dashed rgba(128,128,128,.5)', borderRadius: 'var(--erp-radius)', background: '#fff' }}>
        {src ? <img src={src} alt={t('p2.mySignature')} style={{ maxWidth: '100%', maxHeight: 120 }} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('p2.sigNone')} />}
      </div>
      <Upload accept="image/png,image/jpeg" beforeUpload={onUpload} showUploadList={false}>
        <Button type="primary" icon={<UploadOutlined />} loading={busy}>{latest ? t('p2.sigReplace') : t('p2.sigUpload')}</Button>
      </Upload>
    </Card>
  );
}
