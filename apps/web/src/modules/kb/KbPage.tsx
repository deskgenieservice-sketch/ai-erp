// 知识库:提问(RAG,带出处)/ 分类浏览 / 文档维护(kb:manage)
import { DeleteOutlined, EditOutlined, ImportOutlined, PlusOutlined, RobotOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import {
  Alert, App, Button, Card, Col, Drawer, Empty, Form, Input, Row, Segmented, Select, Space, Spin, Tabs, Tag, TreeSelect, Typography, Upload,
} from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { api, ApiError, Paged, upload } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { Markdown } from '../../components/Markdown';
import { dateTime, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { buildOrgTree } from '../../utils/org';
import { useApi } from '../../utils/useApi';

export interface KbSource { n: number; docId: string; title: string; heading: string; snippet: string; score: number }
interface KbDocRow {
  id: string; title: string; category: string; lang: string; sort: number; visibility: string; visibleRoles: string[]; visibleDepts: string[];
  updatedAt: string; content?: string; _count?: { chunks: number };
}

const CATEGORIES = ['manual', 'policy', 'spec', 'faq'];

/** 问答结果:AI 回答 + 出处(点击出处打开原文) */
export function AnswerView({ answer, sources, onOpen }: { answer: string | null; sources: KbSource[]; onOpen: (s: KbSource) => void }) {
  const { t } = useTranslation();
  return (
    <div>
      {answer ? (
        <Card size="small" title={<span><RobotOutlined style={{ color: 'var(--erp-primary)' }} /> {t('kb.answer')}</span>} className="mb-3">
          <Markdown>{answer}</Markdown>
        </Card>
      ) : (
        <Alert type="info" showIcon className="mb-3" title={t('kb.noLlm')} />
      )}
      {!!sources.length && (
        <Card size="small" title={t('kb.sources')}>
          {sources.map((s) => (
            <div key={`${s.docId}-${s.n}`} className="erp-app-tile px-2 py-2 cursor-pointer" onClick={() => onOpen(s)}>
              <Tag color="blue">[{s.n}]</Tag><Typography.Link>{s.heading}</Typography.Link>
              <div className="text-xs text-gray-500 mt-1" style={{ whiteSpace: 'pre-wrap' }}>{s.snippet.slice(0, 200)}…</div>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

export default function KbPage() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const { message, modal } = App.useApp();
  const md = useMasterdata();
  const [params, setParams] = useSearchParams();
  const [form] = Form.useForm();
  const canManage = can('kb:manage');

  const [category, setCategory] = useState('');
  const [keyword, setKeyword] = useState('');
  const [query, setQuery] = useState({ category: '', keyword: '' });
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<{ answer: string | null; sources: KbSource[] } | null>(null);
  const [editing, setEditing] = useState<KbDocRow | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const docId = params.get('doc');

  const status = useApi(() => api<{ docs: number; chunks: number; embedded: number; embeddingEnabled: boolean }>('/kb/status'), []);
  // 只列当前界面语言的文档(中文界面只看中文,英文界面只看英文)
  const list = useApi(() => api<Paged<KbDocRow>>('/kb/docs', { query: { ...query, lang: i18n.language, pageSize: 200 } }), [query.category, query.keyword, i18n.language]);
  const doc = useApi(() => (docId ? api<KbDocRow>(`/kb/docs/${docId}`) : Promise.resolve(null)), [docId]);
  const visibility = Form.useWatch('visibility', form);
  const orgTree = useMemo(() => buildOrgTree(md?.orgs ?? []), [md]);
  const roles = useApi(() => (canManage ? api<{ code: string; nameZh: string; nameEn: string }[]>('/iam/roles').catch(() => []) : Promise.resolve([])), [canManage]);

  // 默认打开第一篇
  useEffect(() => {
    if (!docId && list.data?.items.length) setParams({ doc: list.data.items[0].id }, { replace: true });
  }, [docId, list.data, setParams]);

  const ask = async () => {
    if (!question.trim()) return;
    setAsking(true);
    try {
      setResult(await api('/kb/ask', { body: { question } }));
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setAsking(false);
    }
  };

  const openEditor = (d: KbDocRow | 'new') => {
    setEditing(d);
    form.resetFields();
    form.setFieldsValue(d === 'new'
      ? { category: category || 'policy', lang: i18n.language, visibility: 'all', visibleRoles: [], visibleDepts: [], sort: 0, content: '' }
      : d);
  };

  const save = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const r = editing === 'new'
        ? await api<{ id: string }>('/kb/docs', { body: v })
        : await api<{ id: string }>(`/kb/docs/${(editing as KbDocRow).id}`, { method: 'PUT', body: v });
      message.success(t('common.saved'));
      setEditing(null);
      await list.reload();
      await status.reload();
      setParams({ doc: r.id });
      await doc.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const grouped = CATEGORIES.map((c) => ({ c, docs: (list.data?.items ?? []).filter((d) => d.category === c) })).filter((g) => g.docs.length);

  return (
    <div>
      {/* 提问 */}
      <Card size="small" className="mb-3">
        <Input.Search
          size="large" enterButton={<span><RobotOutlined /> {t('kb.ask')}</span>} loading={asking} value={question}
          onChange={(e) => setQuestion(e.target.value)} onSearch={ask} placeholder={t('kb.askPh')} maxLength={1000}
        />
        {status.data && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('kb.status', { docs: status.data.docs, chunks: status.data.chunks, emb: status.data.embeddingEnabled ? t('kb.embOn') : t('kb.embOff') })}
          </Typography.Text>
        )}
        {asking && <div className="mt-3"><Spin /></div>}
        {result && !asking && <div className="mt-3"><AnswerView {...result} onOpen={(s) => setParams({ doc: s.docId })} /></div>}
      </Card>

      <Row gutter={12}>
        {/* 文档目录 */}
        <Col xs={24} lg={7}>
          <Card
            size="small" title={t('kb.title')}
            extra={canManage && (
              <Space size={4}>
                <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openEditor('new')} />
                <Upload
                  showUploadList={false} accept=".md,.txt,.markdown"
                  beforeUpload={async (f) => {
                    try { const r = await upload<{ id: string }>('/kb/upload', f, { category: category || 'policy', lang: i18n.language }); await list.reload(); setParams({ doc: r.id }); } catch (e) { message.error((e as ApiError).message); }
                    return false;
                  }}
                >
                  <Button size="small" icon={<UploadOutlined />} title={t('kb.upload')} />
                </Upload>
                <Button size="small" icon={<ImportOutlined />} title={t('kb.importManual')} onClick={async () => { const r = await api<{ count: number }>('/kb/import-manual', { method: 'POST' }); message.success(`${r.count}`); await list.reload(); }} />
              </Space>
            )}
          >
            <Segmented
              block size="small" className="mb-2" value={category}
              onChange={(v) => { setCategory(String(v)); setQuery({ ...query, category: String(v) }); }}
              options={[{ value: '', label: t('common.all') }, ...CATEGORIES.map((c) => ({ value: c, label: t(`kb.category.${c}`) }))]}
            />
            <Input
              size="small" allowClear prefix={<SearchOutlined />} className="mb-2" value={keyword} placeholder={t('common.keyword')}
              onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => setQuery({ ...query, keyword })}
            />
            {list.loading ? <Spin /> : !grouped.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} /> : grouped.map((g) => (
              <div key={g.c} className="mb-2">
                <div className="text-xs text-gray-400 px-2 py-1">{t(`kb.category.${g.c}`)}</div>
                {g.docs.map((d) => (
                  <div
                    key={d.id} className="erp-app-tile px-2 py-1 cursor-pointer flex justify-between gap-2"
                    style={{ background: d.id === docId ? 'var(--erp-section-bg)' : undefined }}
                    onClick={() => setParams({ doc: d.id })}
                  >
                    <span className="truncate">{d.title}</span>
                    {d.visibility !== 'all' && <span className="text-xs text-gray-400 whitespace-nowrap">🔒</span>}
                  </div>
                ))}
              </div>
            ))}
          </Card>
        </Col>

        {/* 文档正文 */}
        <Col xs={24} lg={17}>
          <Card
            size="small"
            title={doc.data?.title}
            extra={doc.data && canManage && (
              <Space>
                <Tag>{t(`kb.vis.${doc.data.visibility}`)}</Tag>
                <Button size="small" icon={<EditOutlined />} onClick={() => openEditor(doc.data!)}>{t('common.edit')}</Button>
                <Button
                  size="small" danger icon={<DeleteOutlined />}
                  onClick={() => modal.confirm({
                    title: t('common.delete'), content: t('common.confirmDelete'), okButtonProps: { danger: true },
                    onOk: async () => { await api(`/kb/docs/${doc.data!.id}`, { method: 'DELETE' }); setParams({}); await list.reload(); },
                  })}
                />
              </Space>
            )}
          >
            {doc.loading ? <Spin /> : doc.data ? (
              <>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t(`kb.category.${doc.data.category}`)} · {t('kb.updatedAt')} {dateTime(doc.data.updatedAt)}
                </Typography.Text>
                <div className="mt-3"><Markdown>{doc.data.content ?? ''}</Markdown></div>
              </>
            ) : <Empty />}
          </Card>
        </Col>
      </Row>

      {/* 编辑器 */}
      <Drawer
        title={editing === 'new' ? t('kb.newDoc') : t('kb.editDoc')} open={!!editing} onClose={() => setEditing(null)} size={900}
        extra={<Button type="primary" loading={saving} onClick={save}>{t('common.save')}</Button>}
      >
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col span={12}><Form.Item name="title" label={t('kb.titleLabel')} rules={[{ required: true }]}><Input maxLength={200} /></Form.Item></Col>
            <Col span={4}><Form.Item name="category" label={t('kb.categoryLabel')} rules={[{ required: true }]}><Select options={CATEGORIES.map((c) => ({ value: c, label: t(`kb.category.${c}`) }))} /></Form.Item></Col>
            <Col span={4}><Form.Item name="lang" label={t('kb.lang')}><Select options={[{ value: 'zh-CN', label: '中文' }, { value: 'en-US', label: 'English' }]} /></Form.Item></Col>
            <Col span={4}><Form.Item name="sort" label={t('org.sort')}><Input type="number" /></Form.Item></Col>
            <Col span={8}><Form.Item name="visibility" label={t('kb.visibility')}><Select options={['all', 'roles', 'depts'].map((v) => ({ value: v, label: t(`kb.vis.${v}`) }))} /></Form.Item></Col>
            <Col span={16}>
              {visibility === 'roles' && (
                <Form.Item name="visibleRoles" label={t('kb.vis.roles')}>
                  <Select mode="multiple" options={(roles.data ?? []).map((r) => ({ value: r.code, label: pickName(r) }))} />
                </Form.Item>
              )}
              {visibility === 'depts' && (
                <Form.Item name="visibleDepts" label={t('kb.vis.depts')}>
                  <TreeSelect multiple treeData={orgTree} treeDefaultExpandAll />
                </Form.Item>
              )}
            </Col>
          </Row>
          <Form.Item noStyle shouldUpdate>
            {() => (
              <Tabs items={[
                { key: 'edit', label: t('kb.content'), children: <Form.Item name="content" rules={[{ required: true }]}><Input.TextArea autoSize={{ minRows: 18, maxRows: 40 }} style={{ fontFamily: 'monospace' }} /></Form.Item> },
                { key: 'preview', label: t('kb.preview'), children: <Markdown>{form.getFieldValue('content') ?? ''}</Markdown> },
              ]} />
            )}
          </Form.Item>
        </Form>
      </Drawer>
    </div>
  );
}
