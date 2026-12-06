// AI 大模型配置 + AI 能力规划
import { ApiOutlined, CheckCircleFilled, ClockCircleOutlined, SaveOutlined } from '@ant-design/icons';
import { Alert, App, AutoComplete, Badge, Button, Card, Checkbox, Col, Descriptions, Form, Input, InputNumber, Row, Select, Space, Switch, Table, Tag } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Status {
  configured: boolean; baseUrl: string; model: string; temperature: number; hasKey: boolean; disableThinking?: boolean;
  provider?: string; keySource?: 'ui' | 'env' | ''; keyMask?: string;
  fallback?: { enabled: boolean; baseUrl: string; model: string; provider: string; disableThinking: boolean; hasKey: boolean; keyMask: string };
}
interface Usage {
  days: number;
  kinds: { kind: string; calls: number; ok: number; fallback: number; avgMs: number; adopted: number }[];
  docs: { docType: string; name: string; review: number; reviewAdopted: number; fill: number; fillAdopted: number }[];
}

/**
 * 模型来源预设:选中后填好接口地址与推荐模型(模型名可改,也可「获取模型列表」从厂商实时拉取)。
 * 都是 OpenAI 兼容接口;识图(照片 / 扫描件填表)需要多模态模型,预设里已标注。
 */
interface Provider { key: string; nameZh: string; nameEn: string; baseUrl: string; models: string[]; cloud?: boolean; noThink?: boolean; noteZh?: string; noteEn?: string }
// key 'gb10' 沿用旧名:已保存的配置按 key 识别预设,改名会让存量配置认不出来
const PROVIDERS: Provider[] = [
  { key: 'gb10', nameZh: '本机 Ollama(默认)', nameEn: 'Local Ollama (default)', baseUrl: 'http://127.0.0.1:11434/v1', models: ['qwen3.8:27b', 'gemma4:26b'], noThink: true,
    noteZh: '不需要 API Key;qwen3.8:27b 可识图。本机模型服务关闭时 AI 不可用。', noteEn: 'No API key needed; qwen3.8:27b reads images. Unavailable when the Ollama host is offline.' },
  { key: 'deepseek', nameZh: 'DeepSeek', nameEn: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'], cloud: true,
    noteZh: '性价比高;不支持识图,照片 / 扫描件填表请用文字版 PDF 或换其他厂商。', noteEn: 'Good value; no image input — use text PDFs or another provider for photos.' },
  { key: 'qwen', nameZh: '通义千问(阿里云百炼)', nameEn: 'Qwen (Alibaba Cloud)', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen-vl-max', 'qwen-vl-plus'], cloud: true,
    noteZh: '识图请选 qwen-vl-max / qwen-vl-plus。海外可用 dashscope-intl.aliyuncs.com。', noteEn: 'For images choose qwen-vl-max / qwen-vl-plus. Outside China use dashscope-intl.aliyuncs.com.' },
  { key: 'kimi', nameZh: 'Kimi(月之暗面)', nameEn: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.cn/v1', models: ['moonshot-v1-32k', 'moonshot-v1-128k', 'moonshot-v1-32k-vision-preview'], cloud: true },
  { key: 'zhipu', nameZh: '智谱 GLM', nameEn: 'Zhipu GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', models: ['glm-4-plus', 'glm-4-air', 'glm-4v-plus'], cloud: true,
    noteZh: '识图请选 glm-4v 系列。', noteEn: 'For images choose a glm-4v model.' },
  { key: 'openai', nameZh: 'OpenAI', nameEn: 'OpenAI', baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini'], cloud: true },
  { key: 'custom', nameZh: '其他(兼容 OpenAI 接口)', nameEn: 'Other (OpenAI-compatible)', baseUrl: '', models: [], cloud: true,
    noteZh: '填写厂商提供的接口地址(通常以 /v1 结尾)、模型名和 Key。', noteEn: 'Enter the provider base URL (usually ending in /v1), model and key.' },
];
const providerOf = (key?: string, baseUrl?: string) => PROVIDERS.find((p) => p.key === key) ?? PROVIDERS.find((p) => p.baseUrl && baseUrl && baseUrl.startsWith(p.baseUrl)) ?? PROVIDERS[PROVIDERS.length - 1];
const providerName = (key?: string, baseUrl?: string) => pickName(providerOf(key, baseUrl));

/** AI 能力清单:与后端 ai.module.ts 头部注释对应 */
const CAPABILITIES = [
  { done: true, nameZh: '通用 AI 助手(全局悬浮)', nameEn: 'Global AI assistant', descZh: '业务问答、写事由、解释流程', descEn: 'Q&A, drafting, process help' },
  { done: true, nameZh: '报销智能填单', nameEn: 'Smart expense fill', descZh: '口述/行程/发票文字 → 明细行(科目、币种白名单校验)', descEn: 'Text → expense lines, validated against master data' },
  { done: true, nameZh: '审批助手', nameEn: 'Approval assistant', descZh: '系统核对(累计占合同、超计划、比历史价、先货后款等,按数据计算)+ 单据摘要 + 风险点 + 审批建议', descEn: 'System checks (contract usage, plan overruns, price history, shipping on credit — computed from data) + summary, risks, recommendation' },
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
  const usage = useApi(() => api<Usage>('/ai/usage'), []);
  const [form] = Form.useForm();
  const [fbForm] = Form.useForm();
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (data) form.setFieldsValue({ provider: providerOf(data.provider, data.baseUrl).key, baseUrl: data.baseUrl, model: data.model, temperature: data.temperature, disableThinking: !!data.disableThinking, apiKey: '', clearKey: false });
    const f = data?.fallback;
    if (f) fbForm.setFieldsValue({ enabled: f.enabled, provider: f.baseUrl ? providerOf(f.provider, f.baseUrl).key : 'deepseek', baseUrl: f.baseUrl || PROVIDERS[1].baseUrl, model: f.model || PROVIDERS[1].models[0], disableThinking: f.disableThinking, apiKey: '', clearKey: false });
  }, [data, form, fbForm]);
  const fbProviderKey = Form.useWatch('provider', fbForm) as string | undefined;
  const fbProvider = PROVIDERS.find((p) => p.key === fbProviderKey);
  const onFbProvider = (key: string) => {
    const p = PROVIDERS.find((x) => x.key === key);
    if (p) fbForm.setFieldsValue({ ...(p.baseUrl ? { baseUrl: p.baseUrl } : {}), model: p.models[0] ?? '', disableThinking: !!p.noThink, apiKey: '' });
  };
  const providerKey = Form.useWatch('provider', form) as string | undefined;
  const provider = PROVIDERS.find((p) => p.key === providerKey);
  const [fetched, setFetched] = useState<string[]>([]);
  const modelOptions = [...new Set([...(provider?.models ?? []), ...fetched])].map((m) => ({ value: m }));
  const onProvider = (key: string) => {
    const p = PROVIDERS.find((x) => x.key === key);
    setFetched([]);
    if (!p) return;
    // 换厂商:Key 要重新填(旧 Key 不会发给新厂商)
    form.setFieldsValue({ ...(p.baseUrl ? { baseUrl: p.baseUrl } : {}), model: p.models[0] ?? '', disableThinking: !!p.noThink, apiKey: '' });
  };
  /** 从厂商拉取可用模型列表(用刚填的 Key,没填用已保存的) */
  const fetchModels = async () => {
    const { baseUrl, apiKey } = form.getFieldsValue(['baseUrl', 'apiKey']);
    if (!baseUrl) { message.warning(t('aiset.needBaseUrl')); return; }
    setBusy('models');
    try {
      const list = await api<string[]>('/ai/models', { body: { baseUrl, ...(apiKey ? { apiKey } : {}) } });
      setFetched(list);
      message.success(t('aiset.modelsFound', { n: list.length }));
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy('save');
    try {
      const v = await form.validateFields();
      if (!v.apiKey) delete v.apiKey;
      // 主模型与备用模型一起保存(后端按整份设置覆盖)
      const fb = await fbForm.validateFields();
      if (!fb.apiKey) delete fb.apiKey;
      await api('/ai/settings', { method: 'PUT', body: { ...v, fallback: fb } });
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
              {data?.configured ? <Badge status="success" text={`${t('admin.configured')} · ${providerName(data.provider, data.baseUrl)} · ${data.model}`} /> : <Badge status="default" text={t('admin.notConfigured')} />}
            </Descriptions.Item>
            <Descriptions.Item label={t('admin.hasKey')}>
              {data?.hasKey ? `${data.keyMask}(${data.keySource === 'ui' ? t('aiset.keyFromUi') : t('admin.keyInEnv')})` : t('aiset.noKey')}
            </Descriptions.Item>
          </Descriptions>
          <Form form={form} layout="vertical">
            {/* 模型来源:本机 Ollama(默认)或常用云端厂商,选中后自动填好接口地址与推荐模型 */}
            <Form.Item name="provider" label={t('aiset.provider')}>
              <Select options={PROVIDERS.map((p) => ({ value: p.key, label: `${pickName(p)}${p.cloud ? `(${t('aiset.cloud')})` : ''}` }))} onChange={onProvider} />
            </Form.Item>
            {provider?.noteZh && <Alert className="mb-3" type="info" showIcon title={pickName({ nameZh: provider.noteZh, nameEn: provider.noteEn ?? provider.noteZh })} />}
            <Form.Item name="baseUrl" label={t('admin.baseUrl')} rules={[{ type: 'url' }]}>
              <Input placeholder="https://api.deepseek.com/v1  |  http://127.0.0.1:11434/v1" />
            </Form.Item>
            <Form.Item label={t('admin.model')} required>
              <Space.Compact className="w-full">
                <Form.Item name="model" noStyle rules={[{ required: true }]}>
                  <AutoComplete options={modelOptions} placeholder="deepseek-chat  |  qwen3.8:27b" filterOption={(i, o) => String(o?.value ?? '').toLowerCase().includes(i.toLowerCase())} style={{ flex: 1 }} />
                </Form.Item>
                <Button loading={busy === 'models'} onClick={fetchModels}>{t('aiset.fetchModels')}</Button>
              </Space.Compact>
            </Form.Item>
            <Form.Item name="apiKey" label="API Key" extra={data?.keySource === 'ui' ? t('aiset.keyKeep', { mask: data.keyMask }) : t('aiset.keyHint')}>
              <Input.Password autoComplete="new-password" placeholder={data?.keySource === 'ui' ? data.keyMask : provider?.cloud ? 'sk-...' : t('aiset.keyLocal')} />
            </Form.Item>
            {data?.keySource === 'ui' && (
              <Form.Item name="clearKey" valuePropName="checked"><Checkbox>{t('aiset.clearKey')}</Checkbox></Form.Item>
            )}
            <Form.Item name="temperature" label={t('admin.temperature')}>
              <InputNumber min={0} max={2} step={0.1} />
            </Form.Item>
            <Form.Item name="disableThinking" label={t('aiset.noThink')} valuePropName="checked" extra={t('aiset.noThinkHint')}>
              <Switch />
            </Form.Item>
            <Space wrap>
              <Button type="primary" icon={<SaveOutlined />} loading={busy === 'save'} onClick={save}>{t('common.save')}</Button>
              <Button icon={<ApiOutlined />} loading={busy === 'test'} disabled={!data?.configured} onClick={test}>{t('admin.test')}</Button>
            </Space>
          </Form>
        </Card>
        <Card size="small" title={t('aiu.fbTitle')} className="mb-3">
          <Alert type="info" showIcon title={t('aiu.fbDesc')} className="mb-3" />
          <Form form={fbForm} layout="vertical">
            <Form.Item name="enabled" label={t('aiu.fbEnabled')} valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="provider" label={t('aiset.provider')}>
              <Select options={PROVIDERS.map((p) => ({ value: p.key, label: `${pickName(p)}${p.cloud ? `(${t('aiset.cloud')})` : ''}` }))} onChange={onFbProvider} />
            </Form.Item>
            <Form.Item name="baseUrl" label={t('admin.baseUrl')} rules={[{ type: 'url' }]}><Input /></Form.Item>
            <Form.Item name="model" label={t('admin.model')}>
              <AutoComplete options={(fbProvider?.models ?? []).map((m) => ({ value: m }))} />
            </Form.Item>
            <Form.Item name="apiKey" label="API Key" extra={data?.fallback?.hasKey ? t('aiset.keyKeep', { mask: data.fallback.keyMask }) : t('aiset.keyHint')}>
              <Input.Password autoComplete="new-password" placeholder={data?.fallback?.hasKey ? data.fallback.keyMask : 'sk-...'} />
            </Form.Item>
            {data?.fallback?.hasKey && <Form.Item name="clearKey" valuePropName="checked"><Checkbox>{t('aiset.clearKey')}</Checkbox></Form.Item>}
            <Form.Item name="disableThinking" label={t('aiset.noThink')} valuePropName="checked"><Switch /></Form.Item>
            <Button type="primary" icon={<SaveOutlined />} loading={busy === 'save'} onClick={save}>{t('common.save')}</Button>
          </Form>
        </Card>
      </Col>
      <Col xs={24} xl={12}>
        <Card size="small" title={t('aiu.usageTitle')} className="mb-3">
          <div className="text-xs text-gray-500 mb-2">{t('aiu.usageDesc')}</div>
          {usage.data && !usage.data.kinds.length ? <div className="text-gray-500">{t('aiu.none')}</div> : (
            <>
              <Table
                size="small" rowKey="kind" pagination={false} loading={usage.loading} dataSource={usage.data?.kinds ?? []} scroll={{ x: 'max-content' }}
                columns={[
                  { title: t('aiu.kind'), dataIndex: 'kind', render: (k: string) => t(`aiu.kinds.${k}`, { defaultValue: k }) },
                  { title: t('aiu.calls'), dataIndex: 'calls', align: 'right' },
                  { title: t('aiu.okRate'), align: 'right', render: (_, r) => (r.calls ? `${Math.round((r.ok / r.calls) * 100)}%` : '-') },
                  { title: t('aiu.avgMs'), dataIndex: 'avgMs', align: 'right', render: (v: number) => (v ? `${(v / 1000).toFixed(1)}s` : '-') },
                  { title: t('aiu.fallbackN'), dataIndex: 'fallback', align: 'right' },
                  { title: t('aiu.adopted'), dataIndex: 'adopted', align: 'right' },
                ]}
              />
              {!!usage.data?.docs.length && (
                <Table
                  className="mt-3" size="small" rowKey="docType" pagination={false} dataSource={usage.data.docs} scroll={{ x: 'max-content' }}
                  title={() => t('aiu.byDoc')}
                  columns={[
                    { title: t('aiu.doc'), dataIndex: 'name' },
                    { title: t('aiu.review'), align: 'right', render: (_, r) => `${r.review} / ${t('aiu.adopted')} ${r.reviewAdopted}` },
                    { title: t('aiu.fill'), align: 'right', render: (_, r) => `${r.fill} / ${t('aiu.adopted')} ${r.fillAdopted}` },
                  ]}
                />
              )}
            </>
          )}
        </Card>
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
