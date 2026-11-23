// 单据协同组件(所有单据通用):附件 / 沟通记录(@提及)/ 关联单据
import { DeleteOutlined, DownloadOutlined, PaperClipOutlined, SendOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Avatar, Button, Empty, Input, Select, Space, Table, Tag, Typography, Upload } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError, download, upload } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { dateTime, money, Named, pickName } from '../utils/format';
import { useMasterdata, userLabel } from '../utils/masterdata';
import { useApi } from '../utils/useApi';

interface DocRef { docType: string; docId: string }

/** 附件组件的可选分组参数:category 指定上传分类并只列该分类;excludeCategories 只列不属于这些分类的文件;taskId 随上传提交 */
interface AttachmentScope {
  category?: string; excludeCategories?: string[]; taskId?: string; compact?: boolean; readOnly?: boolean;
  /** 单据还没有编号(新建未保存)时:首次上传前调用,返回可挂附件的 docId(如自动暂存的草稿) */
  ensureDocId?: () => Promise<string>;
}

export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

// ---------------- 附件 ----------------

interface AttachmentRow { id: string; fileName: string; size: number; mime: string; createdAt: string; uploadedById: string; uploader?: Named; category?: string | null; taskId?: string | null }

export function DocAttachments({ docType, docId, category, excludeCategories, taskId, compact, readOnly, ensureDocId }: DocRef & AttachmentScope) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const list = useApi(() => (docId ? api<AttachmentRow[]>('/attachments', { query: { docType, docId } }) : Promise.resolve([] as AttachmentRow[])), [docType, docId]);
  const rows = (list.data ?? []).filter((a) => (!category || a.category === category) && (!excludeCategories || !a.category || !excludeCategories.includes(a.category)));

  const onUpload = async (file: File) => {
    if (file.size > 20 * 1024 * 1024) { message.error(t('collab.uploadHint')); return false; }
    setBusy(true);
    try {
      const target = docId || (await ensureDocId?.());
      if (!target) return false;
      await upload('/attachments', file, { docType, docId: target, ...(category ? { category } : {}), ...(taskId ? { taskId } : {}) });
      await list.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
    return false; // 阻止 antd 自己上传
  };

  return (
    <div>
      {!readOnly && (
        <Space className="mb-2 erp-no-print" wrap>
          <Upload beforeUpload={onUpload} showUploadList={false} multiple>
            <Button icon={<UploadOutlined />} loading={busy}>{t('collab.upload')}</Button>
          </Upload>
          {!compact && <Typography.Text type="secondary">{t('collab.uploadHint')}</Typography.Text>}
        </Space>
      )}
      <Table<AttachmentRow>
        size="small" rowKey="id" pagination={false} loading={list.loading} dataSource={rows} showHeader={!compact}
        locale={{ emptyText: compact ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('p2.noFiles')}</Typography.Text> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} /> }} scroll={{ x: 'max-content' }}
        columns={[
          { title: t('collab.attachments'), render: (_, a) => <span><PaperClipOutlined /> {a.fileName}</span> },
          { title: t('collab.size'), width: 100, align: 'right', render: (_, a) => formatSize(a.size) },
          { title: t('collab.uploader'), width: 110, render: (_, a) => pickName(a.uploader) },
          { title: t('common.time'), width: 170, render: (_, a) => dateTime(a.createdAt) },
          {
            title: t('common.actions'), width: 110, render: (_, a) => (
              <Space size={0}>
                <Button type="link" size="small" icon={<DownloadOutlined />} onClick={() => download(`/attachments/${a.id}/download`, a.fileName).catch((e) => message.error(e.message))} />
                {a.uploadedById === me?.id && (
                  <Button type="link" size="small" danger icon={<DeleteOutlined />} onClick={async () => { await api(`/attachments/${a.id}`, { method: 'DELETE' }); await list.reload(); }} />
                )}
              </Space>
            ),
          },
        ]}
      />
    </div>
  );
}

// ---------------- 沟通记录 ----------------

interface CommentRow { id: string; content: string; createdAt: string; user?: Named; mentions: Named[] }

export function DocComments({ docType, docId }: DocRef) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const [content, setContent] = useState('');
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const list = useApi(() => api<CommentRow[]>(`/docs/${docType}/${docId}/comments`), [docType, docId]);

  const send = async () => {
    if (!content.trim()) return;
    setBusy(true);
    try {
      await api(`/docs/${docType}/${docId}/comments`, { body: { content, mentionIds } });
      setContent('');
      setMentionIds([]);
      await list.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {list.data?.length ? list.data.map((c) => (
        <div key={c.id} className="flex gap-3 py-2 border-b border-gray-100">
          <Avatar size={32} style={{ background: 'var(--erp-primary)', flex: 'none' }}>{pickName(c.user).slice(0, 1)}</Avatar>
          <div className="flex-1">
            <div><b>{pickName(c.user)}</b> <Typography.Text type="secondary" style={{ fontSize: 12 }}>{dateTime(c.createdAt)}</Typography.Text></div>
            <div style={{ whiteSpace: 'pre-wrap' }}>
              {c.mentions.map((m) => <Tag key={pickName(m)} color="purple">@{pickName(m)}</Tag>)}
              {c.content}
            </div>
          </div>
        </div>
      )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('collab.noComments')} />}
      <div className="mt-3 erp-no-print">
        <Select
          mode="multiple" allowClear className="w-full mb-2" placeholder={t('collab.mention')} value={mentionIds} onChange={setMentionIds}
          showSearch optionFilterProp="label" options={md?.users.map((u) => ({ value: u.id, label: userLabel(u, md) }))}
        />
        <Space.Compact className="w-full">
          <Input.TextArea value={content} onChange={(e) => setContent(e.target.value)} placeholder={t('collab.commentPh')} maxLength={2000} autoSize={{ minRows: 2, maxRows: 5 }} />
          <Button type="primary" icon={<SendOutlined />} loading={busy} onClick={send} style={{ height: 'auto' }}>{t('collab.send')}</Button>
        </Space.Compact>
      </div>
    </div>
  );
}

// ---------------- 关联单据 ----------------

interface LinkRow {
  direction: 'up' | 'down'; relation: string; docType: string; docId: string; typeNameZh?: string; typeNameEn?: string;
  docNo?: string; title?: string; amount?: string; currency?: string; status?: string; route?: string; canView: boolean;
}

export function DocLinks({ docType, docId }: DocRef) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data, loading } = useApi(() => api<LinkRow[]>(`/links/${docType}/${docId}`), [docType, docId]);
  return (
    <Table<LinkRow>
      size="small" rowKey={(r) => `${r.direction}:${r.docType}:${r.docId}`} pagination={false} loading={loading} dataSource={data ?? []}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('collab.noLinks')} /> }}
      columns={[
        { title: '', width: 110, render: (_, r) => <Tag color={r.direction === 'up' ? 'blue' : 'green'}>{r.direction === 'up' ? t('collab.upstream') : t('collab.downstream')}</Tag> },
        { title: t('flow.docType'), width: 140, render: (_, r) => pickName({ nameZh: r.typeNameZh ?? '', nameEn: r.typeNameEn ?? '' }) },
        { title: t('flow.docNo'), width: 170, render: (_, r) => (r.canView && r.route ? <Typography.Link onClick={() => navigate(r.route!)}>{r.docNo}</Typography.Link> : r.docNo) },
        { title: t('flow.title'), dataIndex: 'title' },
        { title: t('common.amount'), width: 150, align: 'right', render: (_, r) => `${money(r.amount)} ${r.currency ?? ''}` },
        { title: '', width: 80, render: (_, r) => t(`collab.relation.${r.relation}`) },
      ]}
    />
  );
}
