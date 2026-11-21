// 经办 / 备案面板:当前用户的待办是「办理」或「备案」节点时显示
// 填写该阶段的结果字段、上传该阶段要求的附件,提交办理结果;允许时可退回上一个经办节点重办
import { CheckOutlined, RobotOutlined, RollbackOutlined } from '@ant-design/icons';
import { App, Button, Col, Form, Input, Row, Space, theme } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { AttachmentGroups } from '../../components/AttachmentGroups';
import { SignedCompareNotice } from '../../components/DocCompare';
import { pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { AiCheck, AiFillResult } from './aiFill';
import { FieldInput } from './BizField';
import type { AttachmentTypeMeta, DocDetail, StageMeta } from './types';

type MyTask = NonNullable<NonNullable<DocDetail['wf']>['myTask']>;

export function HandlePanel({ task, stage, stages, attachmentTypes, docType, docId, onDone }: {
  task: MyTask;
  stage?: StageMeta;
  /** 该单据全部办理阶段(按流程顺序),用来判断是否已过「签订」 */
  stages?: StageMeta[];
  attachmentTypes: AttachmentTypeMeta[];
  docType: string;
  docId: string;
  onDone: () => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const { token } = theme.useToken();
  const md = useMasterdata();
  const [form] = Form.useForm();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  // 智能识别:服务是否可用;被识别填入的字段 → 是否已核对(提交办理前须全部核对)
  const [aiConfigured, setAiConfigured] = useState(false);
  const [aiMarks, setAiMarks] = useState<Record<string, boolean>>({});

  const fields = stage?.fields ?? [];
  // 该阶段要求的附件分类;没有声明时取归属该阶段的分类
  const stageTypes = attachmentTypes.filter((x) => (stage?.attachments ?? []).includes(x.key) || (!stage?.attachments?.length && x.stage === task.stage));

  useEffect(() => {
    api<{ configured: boolean }>('/ai/status').then((s) => setAiConfigured(s.configured)).catch(() => setAiConfigured(false));
  }, []);

  // 备案或「签订」之后的节点:提醒先看签署版与正文的比对结论
  const signIdx = (stages ?? []).findIndex((x) => x.key === 'sign');
  const curIdx = (stages ?? []).findIndex((x) => x.key === task.stage);
  const showCompare = task.kind === 'file' || (signIdx >= 0 && curIdx > signIdx);

  // 切换待办时重置表单;日期字段默认今天
  useEffect(() => {
    setAiMarks({});
    form.resetFields();
    form.setFieldsValue(Object.fromEntries(fields.filter((f) => f.type === 'date').map((f) => [f.key, dayjs().format('YYYY-MM-DD')])));
    setComment('');
  }, [task.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const kind = task.kind === 'file' ? 'file' : 'handle';
  const primaryText = pickName({ nameZh: task.actionZh ?? '', nameEn: task.actionEn ?? '' }) || (kind === 'file' ? t('p2.btnFile') : t('p2.btnHandle'));

  /** 从本次待办已上传的结果文件识别该阶段字段,填进办理表单并标「待核对」 */
  const recognize = async () => {
    setBusy('ai');
    try {
      const atts = await api<{ id: string; category?: string | null; taskId?: string | null }[]>('/attachments', { query: { docType, docId } });
      const ids = atts.filter((a) => a.taskId === task.id && stageTypes.some((x) => x.key === a.category)).map((a) => a.id);
      if (!ids.length) { message.warning(t('p5.stageAi.needFile')); return; }
      const r = await api<AiFillResult>('/ai/fill-stage', { body: { docType, docId, stage: task.stage, attachmentIds: ids } });
      const editable = new Set(fields.filter((f) => !f.readonly).map((f) => f.key));
      const hit = r.header.filter((f) => f.status === 'filled' && f.value !== null && f.value !== undefined && editable.has(f.key));
      const miss = r.header.filter((f) => !hit.includes(f)).map((f) => f.label);
      form.setFieldsValue(Object.fromEntries(hit.map((f) => [f.key, f.value])));
      setAiMarks((m) => ({ ...m, ...Object.fromEntries(hit.map((f) => [f.key, false])) }));
      if (hit.length) message.success(t('p5.stageAi.done', { n: hit.length }));
      if (miss.length) message.warning(t('p5.stageAi.miss', { fields: miss.join('、') }));
      if (!hit.length && !miss.length) message.info(t('p5.stageAi.none'));
      if (r.warnings?.length) modal.warning({ title: t('p5.ai.warnings'), content: <ul className="pl-4 mb-0">{r.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul> });
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    // 识别填入的字段须逐个核对后才能提交
    const pending = fields.filter((f) => aiMarks[f.key] === false);
    if (pending.length) {
      message.warning(t('p5.ai.unconfirmed', { fields: pending.map((f) => pickName({ nameZh: f.labelZh, nameEn: f.labelEn })).join('、') }));
      form.scrollToField(pending[0].key, { behavior: 'smooth', block: 'center' });
      return;
    }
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
      {showCompare && <SignedCompareNotice docType={docType} docId={docId} />}
      {fields.length > 0 && (
        <Form form={form} layout="vertical" requiredMark onValuesChange={(changed) => setAiMarks((m) => {
          const hit = Object.keys(changed).filter((k) => m[k] === false);
          return hit.length ? { ...m, ...Object.fromEntries(hit.map((k) => [k, true])) } : m; // 手动改过视为已核对
        })}>
          <Row gutter={16}>
            {fields.map((f) => (
              <Col key={f.key} xs={24} md={12} xl={f.type === 'textarea' ? 24 : 8}>
                <Form.Item
                  name={f.key} label={pickName({ nameZh: f.labelZh, nameEn: f.labelEn })}
                  rules={f.required ? [{ required: true, message: t('common.required') }] : undefined}
                  className={aiMarks[f.key] === undefined ? undefined : aiMarks[f.key] ? 'erp-ai-confirmed' : 'erp-ai-filled'}
                  extra={aiMarks[f.key] === undefined ? undefined : <AiCheck checked={aiMarks[f.key]} onChange={(v) => setAiMarks((m) => ({ ...m, [f.key]: v }))} />}
                >
                  <FieldInput f={{ ...f, readonly: false }} md={md} />
                </Form.Item>
              </Col>
            ))}
          </Row>
        </Form>
      )}
      {stageTypes.length > 0 && <AttachmentGroups docType={docType} docId={docId} types={stageTypes} taskId={task.id} hideOther />}
      {aiConfigured && fields.length > 0 && stageTypes.length > 0 && (
        <div className="mb-3">
          <Button icon={<RobotOutlined />} loading={busy === 'ai'} onClick={recognize}>{t('p5.stageAi.btn')}</Button>
          <span className="ml-2 text-gray-500" style={{ fontSize: 12 }}>{t('p5.stageAi.hint')}</span>
        </div>
      )}
      <div className="mb-1">{t('p2.handleComment')}</div>
      <Input.TextArea value={comment} onChange={(e) => setComment(e.target.value)} placeholder={t('p2.handleCommentPh')} maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} />
      <Space className="mt-2" wrap>
        <Button type="primary" icon={<CheckOutlined />} loading={busy === 'approve'} onClick={submit}>{primaryText}</Button>
        {task.canSendBack && <Button danger icon={<RollbackOutlined />} loading={busy === 'reject'} onClick={sendBack}>{t('p2.sendBack')}</Button>}
      </Space>
    </div>
  );
}
