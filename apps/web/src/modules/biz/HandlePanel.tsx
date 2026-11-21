// 经办 / 备案面板:当前用户的待办是「办理」或「备案」节点时显示
// 填写该阶段的结果字段、上传该阶段要求的附件,提交办理结果;允许时可退回上一个经办节点重办
import { CheckOutlined, RollbackOutlined } from '@ant-design/icons';
import { App, Button, Col, Form, Input, Row, Space, theme } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { AttachmentGroups } from '../../components/AttachmentGroups';
import { pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { FieldInput } from './BizField';
import type { AttachmentTypeMeta, DocDetail, StageMeta } from './types';

type MyTask = NonNullable<NonNullable<DocDetail['wf']>['myTask']>;

export function HandlePanel({ task, stage, attachmentTypes, docType, docId, onDone }: {
  task: MyTask;
  stage?: StageMeta;
  attachmentTypes: AttachmentTypeMeta[];
  docType: string;
  docId: string;
  onDone: () => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const md = useMasterdata();
  const [form] = Form.useForm();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const fields = stage?.fields ?? [];
  // 该阶段要求的附件分类;没有声明时取归属该阶段的分类
  const stageTypes = attachmentTypes.filter((x) => (stage?.attachments ?? []).includes(x.key) || (!stage?.attachments?.length && x.stage === task.stage));

  // 切换待办时重置表单;日期字段默认今天
  useEffect(() => {
    form.resetFields();
    form.setFieldsValue(Object.fromEntries(fields.filter((f) => f.type === 'date').map((f) => [f.key, dayjs().format('YYYY-MM-DD')])));
    setComment('');
  }, [task.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const kind = task.kind === 'file' ? 'file' : 'handle';
  const primaryText = pickName({ nameZh: task.actionZh ?? '', nameEn: task.actionEn ?? '' }) || (kind === 'file' ? t('p2.btnFile') : t('p2.btnHandle'));

  const submit = async () => {
    let data: Record<string, unknown> = {};
    try {
      data = await form.validateFields();
    } catch {
      return; // 表单自己会标红未填项
    }
    setBusy('approve');
    try {
      await api(`/workflow/tasks/${task.id}/approve`, { body: { comment: comment.trim() || undefined, data } });
      message.success(t('p2.handleOk'));
      await onDone();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  const sendBack = async () => {
    if (!comment.trim()) { message.warning(t('p2.sendBackNeedComment')); return; }
    setBusy('reject');
    try {
      await api(`/workflow/tasks/${task.id}/reject`, { body: { comment: comment.trim() } });
      message.success(t('p2.sendBackOk'));
      await onDone();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="my-3 p-3 erp-no-print" style={{ border: `1px solid ${token.colorPrimary}`, borderRadius: 'var(--erp-radius)', background: 'var(--erp-section-bg)' }}>
      <div className="font-medium mb-2">{t(kind === 'file' ? 'p2.fileTitle' : 'p2.handleTitle', { name: pickName({ nameZh: task.nameZh, nameEn: task.nameEn }) })}</div>
      {fields.length > 0 && (
        <Form form={form} layout="vertical" requiredMark>
          <Row gutter={16}>
            {fields.map((f) => (
              <Col key={f.key} xs={24} md={12} xl={f.type === 'textarea' ? 24 : 8}>
                <Form.Item
                  name={f.key} label={pickName({ nameZh: f.labelZh, nameEn: f.labelEn })}
                  rules={f.required ? [{ required: true, message: t('common.required') }] : undefined}
                >
                  <FieldInput f={{ ...f, readonly: false }} md={md} />
                </Form.Item>
              </Col>
            ))}
          </Row>
        </Form>
      )}
      {stageTypes.length > 0 && <AttachmentGroups docType={docType} docId={docId} types={stageTypes} taskId={task.id} hideOther />}
      <div className="mb-1">{t('p2.handleComment')}</div>
      <Input.TextArea value={comment} onChange={(e) => setComment(e.target.value)} placeholder={t('p2.handleCommentPh')} maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} />
      <Space className="mt-2" wrap>
        <Button type="primary" icon={<CheckOutlined />} loading={busy === 'approve'} onClick={submit}>{primaryText}</Button>
        {task.canSendBack && <Button danger icon={<RollbackOutlined />} loading={busy === 'reject'} onClick={sendBack}>{t('p2.sendBack')}</Button>}
      </Space>
    </div>
  );
}
