// 全局 AI 助手:屏幕右侧悬浮按钮调用 openAiAssistant() 打开侧边抽屉。
// 跟随当前页面:顶部显示正在看的单据;单据在编辑时可上传照片 / 扫描件 / 文档或粘贴文字,由 AI 识别后填入当前表单,
// 填完提醒还缺的必填项(表单上标红,人工补充);对话时把当前单据内容一并告诉 AI,回答对应这张单据。
// 问答走流式(/ai/chat/stream):边生成边显示,新字由浅到深显现;生成中发送键变「停止」,点了立即断开、模型随之停止。
import { CheckOutlined, ClearOutlined, CopyOutlined, FileSearchOutlined, LinkOutlined, RightOutlined, RobotOutlined, SendOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Drawer, Input, Space, Tooltip, Typography, Upload } from 'antd';
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Components } from 'react-markdown';
import { useTranslation } from 'react-i18next';
import { useMobile } from '../utils/useMobile';
import { useLocation, useNavigate } from 'react-router';
import { api, ApiError, apiStream } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Markdown } from '../components/Markdown';
import { extractDocNos, findNavById, navId, parseHref, redactInternals, resolveRelative, safeUrl, transformMarkers } from './aiLinks';
import { useNavIndex } from './navIndex';
import { navCandidatesFor } from './navMatch';
import { matchRoute } from '../modules';
import type { NavEntry } from './navIndex';
import { usePageCtx } from './pageContext';
import type { FillReport } from './pageContext';

interface Msg {
  role: 'user' | 'assistant';
  content: string;
  /** 正在流式生成 */
  streaming?: boolean;
  /** 用户点了「停止」 */
  stopped?: boolean;
}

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

/** 回答里的站内链接:候选来自导航索引与单据检索,点击后跳转;窄屏助手占满全宽,跳转后需收起 */
interface LinkCtx { index: NavEntry[]; en: boolean; go: (path: string) => void }
const LinkContext = createContext<LinkCtx>({ index: [], en: false, go: () => {} });
/** 同一条消息内按 docType:docId 缓存单据解析结果(null = 无权或不存在) */
type DocInfo = { route: string; docNo: string | null; title: string } | null;
const DocCacheContext = createContext<Map<string, Promise<DocInfo>> | null>(null);

export function AiAssistant() {
  const { t, i18n } = useTranslation();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // 每次提问一个编号:点「停止」或开始新的一问后,旧请求回来的结果一律丢弃
  const runRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const ctx = usePageCtx();
  const navigate = useNavigate();
  const { me } = useAuth();
  const navIndex = useNavIndex();
  const en = i18n.language === 'en-US';
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState('');
  const lastFillAt = useRef(0);
  // 对话式填报进行中:记住在填哪张单、上一轮还缺什么
  const [fillSession, setFillSession] = useState<{ title: string; missing: string[]; said: string[] } | null>(null);
  /** 把填写结果写成一段对话:填了什么 → 要你选的 → 还缺的(追问) */
  const fillReply = (r: FillReport) => {
    const parts: string[] = [];
    const plain = r.highlighted === false;
    parts.push(r.filled.length || r.lines
      ? t(plain ? 'aia.cfFilledPlain' : 'aia.cfFilled', { list: [...r.filled, ...(r.lines ? [t('aia.cfLines', { n: r.lines })] : [])].join('\n· ') })
      : t('aia.cfNothing'));
    for (const a of r.ambiguous) parts.push(t('aia.cfAmbiguous', { label: a.label, options: a.options.join(' / ') }));
    if (r.skipped.length) parts.push(t('aia.cfSkipped', { fields: r.skipped.join('、') }));
    if (r.warnings.length) parts.push(r.warnings.join('\n'));
    parts.push(r.missing.length ? t('aia.cfAsk', { fields: r.missing.join('、') }) : r.ambiguous.length ? '' : t(plain ? 'aia.cfDonePlain' : 'aia.cfDone'));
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

  // 跟随到底部:只在用户本来就看着底部时跟随,往上翻看历史时不强拉回来
  const stick = useRef(true);
  const onScroll = () => {
    const el = listRef.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs, busy]);

  /** 停止本次问答:断开流式连接(服务端随之中止模型),已生成的内容保留并标「已停止」 */
  const stop = () => {
    runRef.current++;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setMsgs((m) => {
      const last = m[m.length - 1];
      if (last?.role === 'assistant' && last.streaming) return [...m.slice(0, -1), { ...last, streaming: false, stopped: true }];
      return [...m, { role: 'assistant', content: '', stopped: true }];
    });
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    const next: Msg[] = [...msgs, { role: 'user', content: text }];
    stick.current = true;
    setMsgs(next);
    setInput('');
    const run = ++runRef.current;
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
        // ponytail: 填表识别接口不支持中途中断;点了「停止」只是丢弃结果(表单可能已被填入,用户可撤销修改)
        if (run !== runRef.current) return;
        setFiles([]);
        setNote('');
        setMsgs([...next, { role: 'assistant', content: fillReply(r) }]);
        setFillSession(r.missing.length || r.ambiguous.length ? { title: ctx.title, missing: [...r.missing, ...r.ambiguous.map((a) => a.label)], said: [...said, text].slice(-10) } : null);
      } catch (e) {
        if (run === runRef.current) setMsgs([...next, { role: 'assistant', content: `⚠️ ${(e as ApiError).message}` }]);
      } finally {
        if (run === runRef.current) setBusy(false);
      }
      return;
    }

    // 问答:流式输出。增量先攒着,每帧最多刷新一次界面(连续到达的小片段合并渲染,动画更顺)
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setMsgs([...next, { role: 'assistant', content: '', streaming: true }]);
    let acc = '';
    let frame = 0;
    const flush = () => {
      frame = 0;
      if (run !== runRef.current) return;
      setMsgs((m) => {
        const last = m[m.length - 1];
        return last?.streaming ? [...m.slice(0, -1), { ...last, content: acc }] : m;
      });
    };
    try {
      // 站内链接候选:本地功能索引(已按权限 / 行业过滤)+ 服务端单据检索(已按数据权限 / 公司过滤);模型只能从中挑
      // 功能候选的规则见 navCandidatesFor(与 pnpm ai:check 自检共用);related = 语义检索到的手册段落,取不到不影响提问
      const relatedP = api<{ texts: string[] }>('/ai/related', { method: 'POST', body: { question: text } })
        .then((r) => r.texts).catch(() => [] as string[]);
      // 单据:按提问里的单号检索;没有单号时只有短提问才整句检索(长句基本搜不到,省一次请求)
      type DocHit = { docType: string; docId: string; docNo: string | null; title: string };
      const docQueries = extractDocNos(text);
      if (!docQueries.length && text.trim().length <= 20) docQueries.push(text.trim());
      const [related, docHits] = await Promise.all([
        relatedP,
        Promise.all(docQueries.map((q) => api<{ docs: DocHit[] }>('/search', { query: { q, scope: 'docs', limit: 5 } })
          .then((r) => r.docs).catch(() => [] as DocHit[]))),
      ]);
      const navCandidates = navCandidatesFor(navIndex, text, related)
        .map((e) => ({ key: navId(e.key), label: en ? e.labelEn : e.labelZh, crumb: en ? e.crumbEn : e.crumbZh }));
      const docCandidates = docHits.flat().slice(0, 8).map(({ docType, docId, docNo, title }) => ({ docType, docId, docNo, title }));
      if (run !== runRef.current) return;
      // 只带最近 20 条有内容的消息,控制上下文长度
      const history = next.filter((m) => m.content.trim()).slice(-20).map(({ role, content }) => ({ role, content }));
      const pageTitleKey = matchRoute(loc.pathname)?.titleKey;
      await apiStream('/ai/chat/stream', { messages: history, page: pageTitleKey ? t(pageTitleKey) : undefined, context: ctx?.summary?.(), navCandidates, docCandidates }, (e) => {
        if (typeof e.delta === 'string') acc += e.delta;
        else if (typeof e.error === 'string') acc += `${acc ? '\n\n' : ''}⚠️ ${e.error}`;
        if (!frame) frame = requestAnimationFrame(flush);
      }, ac.signal);
    } catch (e) {
      acc += `${acc ? '\n\n' : ''}⚠️ ${(e as ApiError).message}`;
    } finally {
      cancelAnimationFrame(frame);
      if (run === runRef.current) {
        abortRef.current = null;
        setBusy(false);
        setMsgs((m) => {
          const last = m[m.length - 1];
          return last?.streaming ? [...m.slice(0, -1), { role: 'assistant', content: acc }] : m;
        });
      }
    }
  };

  // 点站内链接跳转:抽屉本身无遮罩不挡内容区,宽屏保持打开;窄屏抽屉占满全宽会挡住页面,跳转后收起
  const go = useCallback((path: string) => {
    navigate(path);
    if (!wide) setOpen(false);
  }, [navigate, wide]);
  const linkCtx = useMemo(() => ({ index: navIndex, en, go }), [navIndex, en, go]);

  return (
    <LinkContext.Provider value={linkCtx}>
      <Drawer
        title={<span><RobotOutlined style={{ color: 'var(--erp-primary)' }} /> {t('ai.assistant')}</span>}
        open={open}
        onClose={() => setOpen(false)}
        size={420}
        mask={false}
        extra={<Tooltip title={t('ai.clear')}><Button type="text" icon={<ClearOutlined />} aria-label={t('ai.clear')} onClick={() => { if (busy) stop(); setMsgs([]); }} /></Tooltip>}
        styles={{ body: { display: 'flex', flexDirection: 'column', padding: 0 } }}
      >
        <div ref={listRef} onScroll={onScroll} className="flex-1 overflow-auto p-4" style={{ background: '#f7f8fa' }}>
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
          <Bubble role="assistant" content={t('ai.welcome')} noActions />
          {msgs.map((m, i) => <Bubble key={i} {...m} />)}
          {/* 填表识别(非流式)进行中的等待提示;问答的等待提示在流式气泡里 */}
          {busy && !msgs[msgs.length - 1]?.streaming && <Thinking />}
        </div>
        <div className="p-3 border-t border-gray-200 flex gap-2 items-end">
          <Input.TextArea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={ctx?.fillable ? t('aia.chatFillPh') : t('ai.placeholder')}
            autoSize={{ minRows: 1, maxRows: 4 }}
            onPressEnter={(e) => { if (!e.shiftKey) { e.preventDefault(); void send(); } }}
            maxLength={4000}
          />
          {busy
            ? (
              <Tooltip title={t('ai.stop')}>
                <button type="button" className="erp-ai-stop" onClick={stop} aria-label={t('ai.stop')}><span /></button>
              </Tooltip>
            )
            : <Button type="primary" icon={<SendOutlined />} onClick={send} disabled={!input.trim()} aria-label={t('ai.send')} />}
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
    </LinkContext.Provider>
  );
}

/** 生成中 / 中途停止时,补齐没闭合的加粗与行内代码标记,避免露出原始的 ** 和 ` */
const balanceMd = (s: string) => {
  let out = s;
  if (((out.match(/\*\*/g) ?? []).length) % 2) out += '**';
  if (((out.replace(/```/g, '').match(/`/g) ?? []).length) % 2) out += '`';
  return out;
};

/** 等待首字:三个跳动的点 */
function Thinking() {
  const { t } = useTranslation();
  return (
    <div className="flex mb-3 justify-start" role="status" aria-label={t('ai.thinking')}>
      <div className="erp-ai-bubble erp-ai-thinking"><i /><i /><i /></div>
    </div>
  );
}

/** 对话气泡:我说的原样显示;AI 的按 Markdown 排版,生成中新字由浅到深显现,结束后可复制 */
const Bubble = memo(function Bubble({ role, content, streaming, stopped, noActions }: Msg & { noActions?: boolean }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  if (role === 'user') {
    return (
      <div className="flex mb-3 justify-end erp-ai-in">
        <div className="erp-ai-bubble erp-ai-mine">{content}</div>
      </div>
    );
  }
  const docCache = useRef(new Map<string, Promise<DocInfo>>());
  if (streaming && !content) return <Thinking />;
  const copy = () => {
    void navigator.clipboard?.writeText(redactInternals(content)).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }).catch(() => {});
  };
  return (
    <div className="flex mb-3 justify-start erp-ai-in">
      <div className="erp-ai-bubble">
        {content && (
          <DocCacheContext.Provider value={docCache.current}>
            <Markdown streaming={streaming} urlTransform={safeUrl} components={MD_COMPONENTS}>
              {transformMarkers(redactInternals(streaming || stopped ? balanceMd(content) : content), !!streaming)}
            </Markdown>
          </DocCacheContext.Provider>
        )}
        {!noActions && (stopped || (!streaming && content)) && (
          <div className="erp-ai-meta">
            {stopped && <span className="erp-ai-stopped">{t('ai.stopped')}</span>}
            {!streaming && content && (
              <button type="button" className="erp-ai-copy" onClick={copy} aria-label={t('ai.copy')}>
                {copied ? <CheckOutlined /> : <CopyOutlined />} {copied ? t('ai.copied') : t('ai.copy')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

/** 站内链接外观:小图标 + 名称 */
function InnerLink({ path, label, onGo }: { path: string; label: React.ReactNode; onGo: (path: string) => void }) {
  return (
    <a href={path} className="erp-ai-link" onClick={(e) => {
      // 带修饰键 / 中键保留浏览器默认(新标签打开),普通点击走单页跳转
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      onGo(path);
    }}>
      <LinkOutlined style={{ fontSize: 12, marginRight: 2 }} />{label}
    </a>
  );
}

/** 单据链接:向服务端校验(与检索同一权限口径);无权 / 不存在只显示文字 */
function DocLink({ docType, docId, children }: { docType: string; docId: string; children: React.ReactNode }) {
  const { go } = useContext(LinkContext);
  const cache = useContext(DocCacheContext);
  const [info, setInfo] = useState<DocInfo | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    const k = `${docType}:${docId}`;
    let p = cache?.get(k);
    if (!p) {
      p = api<NonNullable<DocInfo>>('/search/resolve-doc', { query: { docType, docId } }).catch(() => null);
      cache?.set(k, p);
    }
    void p.then((r) => { if (alive) setInfo(r); });
    return () => { alive = false; };
  }, [docType, docId, cache]);
  if (!info) return <>{children}</>;
  return <InnerLink path={info.route} label={[info.docNo, info.title].filter(Boolean).join(' ')} onGo={go} />;
}

/** AI 回答里的 <a>:只有通过校验的才成为链接,其余只显示文字 */
function AiAnchor({ href, children }: { href?: string; children?: React.ReactNode }) {
  const { index, en, go } = useContext(LinkContext);
  const p = parseHref(href);
  if (p.kind === 'nav') {
    const e = findNavById(index, p.key);
    return e ? <InnerLink path={e.path} label={en ? e.labelEn : e.labelZh} onGo={go} /> : <>{children}</>;
  }
  if (p.kind === 'rel') {
    const e = resolveRelative(index, p.path);
    return e ? <InnerLink path={e.path} label={children || (en ? e.labelEn : e.labelZh)} onGo={go} /> : <>{children}</>;
  }
  if (p.kind === 'doc') return <DocLink docType={p.docType} docId={p.docId}>{children}</DocLink>;
  if (p.kind === 'ext') return <a href={p.href} target="_blank" rel="noopener noreferrer">{children}</a>;
  return <>{children}</>;
}
const MD_COMPONENTS: Components = { a: ({ href, children }) => <AiAnchor href={href}>{children}</AiAnchor> };
