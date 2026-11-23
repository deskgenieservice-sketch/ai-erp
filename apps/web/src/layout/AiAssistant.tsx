// 全局 AI 助手:屏幕右侧悬浮按钮调用 openAiAssistant() 打开侧边抽屉。
// 跟随当前页面:顶部显示正在看的单据;单据在编辑时可上传照片 / 扫描件 / 文档或粘贴文字,由 AI 识别后填入当前表单,
// 填完提醒还缺的必填项(表单上标红,人工补充);对话时把当前单据内容一并告诉 AI,回答对应这张单据。
import { ClearOutlined, FileSearchOutlined, RobotOutlined, SendOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Drawer, Input, Space, Spin, Tooltip, Typography, Upload } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { api, ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { usePageCtx } from './pageContext';

interface Msg { role: 'user' | 'assistant'; content: string }

// 模块级订阅:组件挂载时注册 setOpen,外部(图标栏按钮)调用 openAiAssistant() 即打开抽屉
let openHandler: (() => void) | null = null;
export function openAiAssistant() { openHandler?.(); }

export function AiAssistant() {
  const { t } = useTranslation();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const ctx = usePageCtx();
  const navigate = useNavigate();
  const { me } = useAuth();
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState('');
  const lastFillAt = useRef(0);
  // 换了页面(另一张单据)时清空已选的文件与说明,避免把上一张单据的材料填进这一张
  useEffect(() => { setFiles([]); setNote(''); }, [ctx?.docType, ctx?.title]);

  // 单据页 AI 填写完成后,在对话里报告结果并提醒人工补充
  useEffect(() => {
    const f = ctx?.lastFill;
    if (!f || f.at === lastFillAt.current) return;
    lastFillAt.current = f.at;
    const text = [t('aia.filled', { n: f.filled }), f.missing.length ? t('aia.missing', { fields: f.missing.join('、') }) : t('aia.allFilled')].join('\n');
    setMsgs((m) => [...m, { role: 'assistant', content: text }]);
    setOpen(true);
  }, [ctx?.lastFill, t]);

  const fill = () => {
    if (!ctx?.openFill) return;
    // 先收起助手,让识别结果预览完整显示;填入表单后助手会自动弹回报告结果
    setOpen(false);
    ctx.openFill(files, note);
    setFiles([]);
    setNote('');
  };
  const checkMissing = () => {
    const miss = ctx?.missing?.() ?? [];
    setMsgs((m) => [...m, { role: 'assistant', content: miss.length ? t('aia.missingNow', { fields: miss.join('、') }) : t('aia.nothingMissing') }]);
  };

  useEffect(() => {
    const fn = () => setOpen(true);
    openHandler = fn;
    return () => { if (openHandler === fn) openHandler = null; };
  }, []);

  useEffect(() => {
    if (open && configured === null) {
      api<{ configured: boolean }>('/ai/status').then((s) => setConfigured(s.configured)).catch(() => setConfigured(false));
    }
  }, [open, configured]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    const next: Msg[] = [...msgs, { role: 'user', content: text }];
    setMsgs(next);
    setInput('');
    setBusy(true);
    try {
      // 只带最近 20 条,控制上下文长度
      const { reply } = await api<{ reply: string }>('/ai/chat', { body: { messages: next.slice(-20), page: loc.pathname, context: ctx?.summary?.() } });
      setMsgs([...next, { role: 'assistant', content: reply }]);
    } catch (e) {
      setMsgs([...next, { role: 'assistant', content: `⚠️ ${(e as ApiError).message}` }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Drawer
        title={<span><RobotOutlined style={{ color: 'var(--erp-primary)' }} /> {t('ai.assistant')}</span>}
        open={open}
        onClose={() => setOpen(false)}
        size={420}
        mask={false}
        extra={<Tooltip title={t('ai.clear')}><Button type="text" icon={<ClearOutlined />} onClick={() => setMsgs([])} /></Tooltip>}
        styles={{ body: { display: 'flex', flexDirection: 'column', padding: 0 } }}
      >
        <div className="flex-1 overflow-auto p-4" style={{ background: '#f7f8fa' }}>
          {configured === false && (
            <Alert type="warning" showIcon title={t('ai.notConfigured')} className="mb-3"
              action={me?.permissions?.some((p) => p === '*' || p === 'system:ai') ? <Button size="small" onClick={() => navigate('/admin/ai')}>{t('aia.configure')}</Button> : undefined} />
          )}
          {/* 当前页面与 AI 填写 */}
          <Card size="small" className="mb-3" title={<span style={{ fontSize: 13 }}><FileSearchOutlined /> {t('aia.current')}:{ctx ? ctx.title : t('aia.noPage')}</span>}
            styles={{ body: { display: ctx ? undefined : 'none' } }}>
            {ctx && (ctx.fillable ? (
              <>
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>{t('aia.fillHint')}</Typography.Paragraph>
                <Upload multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.txt,.csv" beforeUpload={(f) => { setFiles((fs) => [...fs, f].slice(0, 5)); return false; }}
                  fileList={files.map((f, i) => ({ uid: String(i), name: f.name, status: 'done' as const }))}
                  onRemove={(file) => setFiles((fs) => fs.filter((_, i) => String(i) !== file.uid))}>
                  <Button size="small" icon={<UploadOutlined />} disabled={files.length >= 5}>{t('aia.pick')}</Button>
                </Upload>
                <Input.TextArea className="mt-2" value={note} onChange={(e) => setNote(e.target.value)} autoSize={{ minRows: 2, maxRows: 5 }} maxLength={3000} placeholder={t('aia.textPh')} />
                <Space className="mt-2">
                  <Button type="primary" size="small" icon={<RobotOutlined />} disabled={!configured || (!files.length && !note.trim())} onClick={fill}>{t('aia.start')}</Button>
                  <Button size="small" onClick={checkMissing}>{t('aia.checkMissing')}</Button>
                </Space>
              </>
            ) : (
              <Space direction="vertical" size={4}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('aia.notEditing')}</Typography.Text>
                {ctx.missing && <Button size="small" onClick={checkMissing}>{t('aia.checkMissing')}</Button>}
              </Space>
            ))}
          </Card>
          <Bubble role="assistant" content={t('ai.welcome')} />
          {msgs.map((m, i) => <Bubble key={i} role={m.role} content={m.content} />)}
          {busy && <div className="text-gray-400 text-sm"><Spin size="small" /> {t('ai.thinking')}</div>}
          <div ref={endRef} />
        </div>
        <div className="p-3 border-t border-gray-200 flex gap-2">
          <Input.TextArea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('ai.placeholder')}
            autoSize={{ minRows: 1, maxRows: 4 }}
            onPressEnter={(e) => { if (!e.shiftKey) { e.preventDefault(); void send(); } }}
            maxLength={4000}
          />
          <Button type="primary" icon={<SendOutlined />} onClick={send} loading={busy} aria-label={t('ai.send')} />
        </div>
      </Drawer>
    </>
  );
}

function Bubble({ role, content }: Msg) {
  const mine = role === 'user';
  return (
    <div className={`flex mb-3 ${mine ? 'justify-end' : 'justify-start'}`}>
      <div
        style={{
          maxWidth: '85%', padding: '8px 12px', borderRadius: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 13,
          background: mine ? 'var(--erp-primary)' : '#fff', color: mine ? '#fff' : '#333',
          boxShadow: mine ? 'none' : '0 1px 2px rgba(0,0,0,.06)',
        }}
      >
        {content}
      </div>
    </div>
  );
}
