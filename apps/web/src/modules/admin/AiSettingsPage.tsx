// AI 大模型配置 + AI 能力规划
import { ApiOutlined, CheckCircleFilled, ClockCircleOutlined, SaveOutlined } from '@ant-design/icons';
import { Alert, App, Badge, Button, Card, Col, Descriptions, Form, Input, InputNumber, Row, Space, Switch, Tag } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Status { configured: boolean; baseUrl: string; model: string; temperature: number; hasKey: boolean; disableThinking?: boolean }

/** AI 能力清单:与后端 ai.module.ts 头部注释对应 */
const CAPABILITIES = [
  { done: true, nameZh: '通用 AI 助手(全局悬浮)', nameEn: 'Global AI assistant', descZh: '业务问答、写事由、解释流程', descEn: 'Q&A, drafting, process help' },
  { done: true, nameZh: '报销智能填单', nameEn: 'Smart expense fill', descZh: '口述/行程/发票文字 → 明细行(科目、币种白名单校验)', descEn: 'Text → expense lines, validated against master data' },
  { done: true, nameZh: '审批助手', nameEn: 'Approval assistant', descZh: '单据摘要 + 风险点 + 审批建议', descEn: 'Summary, risks, recommendation' },
  { done: true, nameZh: '中英互译接口', nameEn: 'Translation API', descZh: '主数据双语字段、单据事由一键翻译', descEn: 'Bilingual master data & text' },
  { done: true, nameZh: '发票/单据 OCR(多模态)', nameEn: 'Invoice OCR (multimodal)', descZh: '拍照识别发票、行程单、海关单据', descEn: 'Photo → invoice / customs data', phase: 'P4' },
  { done: true, nameZh: '自然语言查数', nameEn: 'Ask your data', descZh: '"本月尼日利亚项目差旅费多少" → 只读视图 Text-to-SQL', descEn: 'NL → read-only SQL over views', phase: 'P2' },
  { done: true, nameZh: '合同条款审查', nameEn: 'Contract review', descZh: '工程主合同/分包/贸易合同风险条款识别', descEn: 'Risk clauses in EPC / trade contracts', phase: 'P3' },
  { done: true, nameZh: '制度知识库(RAG)', nameEn: 'Policy knowledge base (RAG)', descZh: 'pgvector 已就位:报销标准、外事制度、技术规范检索问答', descEn: 'pgvector ready: policies & specs Q&A', phase: 'P2' },
  { done: true, nameZh: '贸易智能', nameEn: 'Trade intelligence', descZh: 'HS 编码建议(物料主数据)、汇率风险敞口(数据分析)、报关草稿导出(发货单)', descEn: 'HS code hints (items), FX exposure (analytics), customs draft (delivery notes)', phase: 'P2' },
];

export default function AiSettingsPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { data, reload } = useApi(() => api<Status>('/ai/status'), []);
  const [form] = Form.useForm();
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => { if (data) form.setFieldsValue({ baseUrl: data.baseUrl, model: data.model, temperature: data.temperature, disableThinking: !!data.disableThinking }); }, [data, form]);

  const save = async () => {
    setBusy('save');
    try {
      await api('/ai/settings', { method: 'PUT', body: await form.validateFields() });
      message.success(t('common.saved'));
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy('test');
    try {
      const r = await api<{ ms: number }>('/ai/test', { method: 'POST' });
      message.success(t('admin.testOk', { ms: r.ms }));
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Row gutter={12}>
      <Col xs={24} xl={12}>
        <Card size="small" title={t('admin.aiTitle')} className="mb-3">
          <Alert type="info" showIcon title={t('admin.aiDesc')} className="mb-4" />
          <Descriptions size="small" column={1} bordered className="mb-4">
            <Descriptions.Item label={t('admin.aiStatus')}>
              {data?.configured ? <Badge status="success" text={t('admin.configured')} /> : <Badge status="default" text={t('admin.notConfigured')} />}
            </Descriptions.Item>
            <Descriptions.Item label={t('admin.hasKey')}>{data?.hasKey ? t('admin.keyInEnv') : t('admin.keyMissing')}</Descriptions.Item>
          </Descriptions>
          <Form form={form} layout="vertical">
            <Form.Item name="baseUrl" label={t('admin.baseUrl')} rules={[{ type: 'url' }]}>
              <Input placeholder="https://api.deepseek.com/v1  |  http://127.0.0.1:11434/v1" />
            </Form.Item>
            <Form.Item name="model" label={t('admin.model')}>
              <Input placeholder="deepseek-chat  |  qwen3.8:27b" />
            </Form.Item>
            <Form.Item name="temperature" label={t('admin.temperature')}>
              <InputNumber min={0} max={2} step={0.1} />
            </Form.Item>
            <Form.Item name="disableThinking" label={t('aiset.noThink')} valuePropName="checked" extra={t('aiset.noThinkHint')}>
              <Switch />
            </Form.Item>
            <Space wrap>
              {/* 一键填入本机推荐配置:GB10 上的本地模型(多模态,可识别图片),不需要 API Key */}
              <Button onClick={() => form.setFieldsValue({ baseUrl: 'http://100.95.142.117:11434/v1', model: 'qwen3.8:27b', temperature: 0.3, disableThinking: true })}>{t('aiset.preset')}</Button>
              <Button type="primary" icon={<SaveOutlined />} loading={busy === 'save'} onClick={save}>{t('common.save')}</Button>
              <Button icon={<ApiOutlined />} loading={busy === 'test'} disabled={!data?.configured} onClick={test}>{t('admin.test')}</Button>
            </Space>
          </Form>
        </Card>
      </Col>
      <Col xs={24} xl={12}>
        <Card size="small" title={t('admin.capabilities')}>
          {CAPABILITIES.map((c) => (
            <div key={c.nameZh} className="flex items-start gap-3 py-2 border-b border-gray-100 last:border-0">
              {c.done ? <CheckCircleFilled style={{ color: '#52c41a', marginTop: 3 }} /> : <ClockCircleOutlined style={{ color: '#bfbfbf', marginTop: 3 }} />}
              <div className="flex-1">
                <div>{pickName(c)} {c.done ? <Tag color="success">{t('admin.done')}</Tag> : <Tag>{t('admin.plannedCap')} {c.phase}</Tag>}</div>
                <div className="text-xs text-gray-500">{pickName({ nameZh: c.descZh, nameEn: c.descEn })}</div>
              </div>
            </div>
          ))}
        </Card>
      </Col>
    </Row>
  );
}
