// 审批面板(所有单据通用):同意 / 驳回 / 转办 / AI 审批助手
import { CheckOutlined, CloseOutlined, RobotOutlined, SwapOutlined, UsergroupAddOutlined } from '@ant-design/icons';
import { Alert, App, Button, Input, Modal, Radio, Select, Space } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { pickName } from '../utils/format';
import { useMasterdata } from '../utils/masterdata';
import { Markdown } from './Markdown';

export function ApprovePanel({ taskId, docType, docId, onDone }: { taskId: string; docType: string; docId: string; onDone: () => Promise<void> | void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { me } = useAuth();
  const md = useMasterdata();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [toUserId, setToUserId] = useState<string>();
  const [signOpen, setSignOpen] = useState(false);
  const [signMode, setSignMode] = useState<'before' | 'after'>('before');
  const [signUserIds, setSignUserIds] = useState<string[]>([]);
  const [signComment, setSignComment] = useState('');

  const act = async (kind: 'approve' | 'reject') => {
    if (kind === 'reject' && !comment.trim()) { message.warning(t('flow.commentPlaceholder')); return; }
    setBusy(kind);
    try {
      await api(`/workflow/tasks/${taskId}/${kind}`, { body: { comment: comment || undefined } });
      message.success(kind === 'approve' ? t('flow.approveOk') : t('flow.rejectOk'));
      await onDone();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  const transfer = async () => {
    if (!toUserId) return;
    setBusy('transfer');
    try {
      await api(`/workflow/tasks/${taskId}/transfer`, { body: { toUserId, comment: comment || undefined } });
      message.success(t('biz.transferred'));
      setTransferOpen(false);
      await onDone();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  /** 加签:前加签先征询意见,后加签通过后须被加签人会签 */
  const addSign = async () => {
    if (!signUserIds.length) return;
    setBusy('addsign');
    try {
      await api(`/workflow/tasks/${taskId}/add-sign`, { body: { mode: signMode, userIds: signUserIds, comment: signComment.trim() || undefined } });
      message.success(t('wfx.addSignOk'));
      setSignOpen(false);
      setSignUserIds([]);
      setSignComment('');
      await onDone();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  const aiReview = async () => {
    setBusy('ai');
    setReview(t('ai.reviewing'));
    try {
      setReview((await api<{ reply: string }>('/ai/review', { body: { docType, docId } })).reply);
    } catch (e) {
      setReview(`⚠️ ${(e as ApiError).message}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="my-3 p-3 erp-no-print" style={{ border: '1px solid var(--erp-primary)', borderRadius: 'var(--erp-radius)', background: 'var(--erp-section-bg)' }}>
      <div className="font-medium mb-2">{t('flow.approveTitle')}</div>
      <Input.TextArea value={comment} onChange={(e) => setComment(e.target.value)} placeholder={t('flow.commentPlaceholder')} maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} />
      <Space className="mt-2" wrap>
        <Button type="primary" icon={<CheckOutlined />} loading={busy === 'approve'} onClick={() => act('approve')}>{t('flow.approve')}</Button>
        <Button danger icon={<CloseOutlined />} loading={busy === 'reject'} onClick={() => act('reject')}>{t('flow.reject')}</Button>
        <Button icon={<SwapOutlined />} onClick={() => setTransferOpen(true)}>{t('biz.transfer')}</Button>
        <Button icon={<UsergroupAddOutlined />} onClick={() => setSignOpen(true)}>{t('wfx.addSign')}</Button>
        <Button icon={<RobotOutlined />} loading={busy === 'ai'} onClick={aiReview}>{t('ai.review')}</Button>
      </Space>
      {review && <Alert className="mt-3" type="info" title={<Markdown>{review}</Markdown>} />}
      <Modal title={t('biz.transfer')} open={transferOpen} onCancel={() => setTransferOpen(false)} onOk={transfer} confirmLoading={busy === 'transfer'} okButtonProps={{ disabled: !toUserId }}>
        <div className="mb-1">{t('biz.transferTo')}</div>
        <Select
          className="w-full" showSearch optionFilterProp="label" value={toUserId} onChange={setToUserId}
          options={md?.users.filter((u) => u.id !== me?.id).map((u) => ({ value: u.id, label: pickName(u) }))}
        />
      </Modal>
      <Modal
        title={t('wfx.addSignTitle')} open={signOpen} onCancel={() => setSignOpen(false)} onOk={addSign}
        confirmLoading={busy === 'addsign'} okButtonProps={{ disabled: !signUserIds.length }}
      >
        <div className="mb-1">{t('wfx.mode')}</div>
        <Radio.Group
          className="mb-1" value={signMode} onChange={(e) => setSignMode(e.target.value)}
          options={[{ value: 'before', label: t('wfx.before') }, { value: 'after', label: t('wfx.after') }]}
        />
        <Alert className="mb-3" type="info" showIcon title={signMode === 'before' ? t('wfx.beforeTip') : t('wfx.afterTip')} />
        <div className="mb-1">{t('wfx.users')}({t('wfx.usersHint')})</div>
        <Select
          mode="multiple" allowClear showSearch optionFilterProp="label" className="w-full mb-3" value={signUserIds}
          onChange={(v) => setSignUserIds(v.slice(0, 10))} maxCount={10}
          options={md?.users.filter((u) => u.id !== me?.id).map((u) => ({ value: u.id, label: pickName(u) }))}
        />
        <div className="mb-1">{t('wfx.comment')}</div>
        <Input.TextArea value={signComment} onChange={(e) => setSignComment(e.target.value)} placeholder={t('wfx.commentPh')} maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} />
      </Modal>
    </div>
  );
}
