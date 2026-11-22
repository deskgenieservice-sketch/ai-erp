// 全局 AI 助手:入口在左侧图标栏(SideNav),调用 openAiAssistant() 打开侧边对话抽屉
import { ClearOutlined, RobotOutlined, SendOutlined } from '@ant-design/icons';
import { Alert, Button, Drawer, Input, Spin, Tooltip } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { api, ApiError } from '../api/client';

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
      const { reply } = await api<{ reply: string }>('/ai/chat', { body: { messages: next.slice(-20), page: loc.pathname } });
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
          {configured === false && <Alert type="warning" showIcon title={t('ai.notConfigured')} className="mb-3" />}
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
