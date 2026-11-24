// 全局 AI 助手:屏幕右侧悬浮按钮调用 openAiAssistant() 打开侧边抽屉。
// 跟随当前页面:顶部显示正在看的单据;单据在编辑时可上传照片 / 扫描件 / 文档或粘贴文字,由 AI 识别后填入当前表单,
// 填完提醒还缺的必填项(表单上标红,人工补充);对话时把当前单据内容一并告诉 AI,回答对应这张单据。
import { ClearOutlined, FileSearchOutlined, RightOutlined, RobotOutlined, SendOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Drawer, Input, Space, Spin, Tooltip, Typography, Upload } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMobile } from '../utils/useMobile';
import { useLocation, useNavigate } from 'react-router';
import { api, ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { usePageCtx } from './pageContext';
import type { FillReport } from './pageContext';

interface Msg { role: 'user' | 'assistant'; content: string }

// 模块级订阅:组件挂载时注册 setOpen,外部(图标栏按钮)调用 openAiAssistant() 即打开抽屉
let openHandler: (() => void) | null = null;
export function openAiAssistant() { openHandler?.(); }

/**
 * 聊天框里的话是「让我填表」还是「问问题」:
 * - 明确说填 / 录入 / 补全 / 帮我申请…… → 填表
 * - 不是提问,且带具体内容(日期、金额、天数) → 填表(如「11月25日到12月25日休年假,交接给张三」)
 * - 其余(怎么、如何、为什么、问号结尾……) → 问答
 * ponytail: 关键词规则,误判时用户可在填单预览里取消;要更准可改成让模型先判意图(多一次调用、慢约 10 秒)
 */
const FILL_WORDS = /(填|录入|补全|补齐|帮我.{0,10}(申请|报销|请假|借款|提交|写|做|弄|开)|fill|complete the form)/i;
const QUESTION = /[?？]|怎么|如何|为什么|为啥|是否|能不能|可不可以|吗[。!！]?$|什么|哪/;
const HAS_DATA = /\d{1,2}\s*[月号日]|\d{4}[-/.]\d{1,2}|\d+(\.\d+)?\s*(元|万|块|天|小时|人民币|美元|奈拉|CNY|USD|NGN|RMB)/i;
export const wantsFill = (text: string) => FILL_WORDS.test(text) || (!QUESTION.test(text) && HAS_DATA.test(text));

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
  // 对话式填报进行中:记住在填哪张单、上一轮还缺什么
  const [fillSession, setFillSession] = useState<{ title: string; missing: string[]; said: string[] } | null>(null);
  /** 把填写结果写成一段对话:填了什么 → 要你选的 → 还缺的(追问) */
  const fillReply = (r: FillReport) => {
    const parts: string[] = [];
    parts.push(r.filled.length || r.lines
      ? t('aia.cfFilled', { list: [...r.filled, ...(r.lines ? [t('aia.cfLines', { n: r.lines })] : [])].join('\n· ') })
      : t('aia.cfNothing'));
    for (const a of r.ambiguous) parts.push(t('aia.cfAmbiguous', { label: a.label, options: a.options.join(' / ') }));
    if (r.skipped.length) parts.push(t('aia.cfSkipped', { fields: r.skipped.join('、') }));
    if (r.warnings.length) parts.push(r.warnings.join('\n'));
    parts.push(r.missing.length ? t('aia.cfAsk', { fields: r.missing.join('、') }) : r.ambiguous.length ? '' : t('aia.cfDone'));
    return parts.filter(Boolean).join('\n\n');
  };
  // 窄屏(手机)助手占满全宽,没有左边缘可挂把手
  const wide = !useMobile();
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
    // 对话式填报:在可填写的单据上,说「帮我填」或给出具体内容就直接填进表单;
    // 填完追问还缺的项,之后的回答(只要不是提问)继续填,直到必填项齐全
    const inSession = !!fillSession && fillSession.title === ctx?.title;
    // 填写中:不是提问,或者虽是问句但说的是还缺的那几项(如「天数不能自动算吗」「事由你帮我写」),都继续填
    const aboutMissing = inSession && fillSession!.missing.some((m) => text.includes(m) || text.includes(m.replace(/^请假|^出访/, '')));
    if (ctx?.fillable && ctx.autoFill && (wantsFill(text) || (inSession && (!QUESTION.test(text) || aboutMissing)))) {
      setBusy(true);
      const extra = note.trim();
      // 追问后的回答往往只有「张三」「你帮我写」这样的短句:把本次对话前面说过的话、表单已填内容、还缺的项一起交给模型
      const said = inSession ? fillSession!.said : [];
      const hint = [
        said.length ? `\n(本次对话前面说过:${said.join(';')})` : '',
        inSession && fillSession!.missing.length ? `\n(上一轮还缺:${fillSession!.missing.join('、')})` : '',
        ctx.summary ? `\n(已填内容:${ctx.summary().slice(0, 1500)})` : '',
      ].join('');
      try {
        // 明确说要改(改成 / 换成 / 不是 / 错了 / 更正)才覆盖已填内容,否则补充回答只填空着的项
        const correcting = /改成|改为|换成|不是|错了|填错|更正|修改/.test(text);
        const r = await ctx.autoFill(files, `${text}${extra ? `\n${extra}` : ''}${hint}`, { onlyEmpty: inSession && !correcting });
        setFiles([]);
        setNote('');
        setMsgs([...next, { role: 'assistant', content: fillReply(r) }]);
        setFillSession(r.missing.length || r.ambiguous.length ? { title: ctx.title, missing: [...r.missing, ...r.ambiguous.map((a) => a.label)], said: [...said, text].slice(-10) } : null);
      } catch (e) {
        setMsgs([...next, { role: 'assistant', content: `⚠️ ${(e as ApiError).message}` }]);
      } finally {
        setBusy(false);
      }
      return;
    }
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
            placeholder={ctx?.fillable ? t('aia.chatFillPh') : t('ai.placeholder')}
            autoSize={{ minRows: 1, maxRows: 4 }}
            onPressEnter={(e) => { if (!e.shiftKey) { e.preventDefault(); void send(); } }}
            maxLength={4000}
          />
          <Button type="primary" icon={<SendOutlined />} onClick={send} loading={busy} aria-label={t('ai.send')} />
        </div>
      </Drawer>
      {/* 左边缘收起把手:把助手收到右侧不挡页面,对话保留;右侧「AI助手」按钮再呼出 */}
      {open && wide && (
        <Tooltip title={t('ai.collapse')} placement="left">
          <button
            type="button" aria-label={t('ai.collapse')} onClick={() => setOpen(false)}
            style={{
              position: 'fixed', top: '50%', right: 420, transform: 'translateY(-50%)', zIndex: 1001,
              width: 22, height: 72, border: 'none', borderRadius: '8px 0 0 8px', cursor: 'pointer',
              background: 'var(--erp-primary, #1677ff)', color: '#fff', boxShadow: '-2px 0 8px rgba(0,0,0,.15)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
            }}
          >
            <RightOutlined style={{ fontSize: 12 }} />
          </button>
        </Tooltip>
      )}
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
