// 内部通信(类似微信的左右两栏):左栏「消息 / 通讯录」切换,右栏对话窗口;手机宽度下两栏切换显示
// 通讯录里点某个人 = 发起(或取回已有的)单聊并在右栏打开
// 实时:复用顶栏角标那条 SSE(layout/unreadStore),收到推送就刷新;没有 SSE 时每 15 秒轮询
import { ArrowLeftOutlined, CloseOutlined, DownOutlined, EllipsisOutlined, FileAddOutlined, FileOutlined, MailOutlined, PhoneOutlined, PlusCircleOutlined, PlusOutlined, ScissorOutlined, SearchOutlined, SmileOutlined, TeamOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { App, Badge, Button, Card, Checkbox, Dropdown, Empty, Grid, Input, Popover, Segmented, Spin, Tag, Tooltip, theme } from 'antd';
import dayjs from 'dayjs';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { api, upload } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { refreshUnread, useUnread } from '../../layout/unreadStore';
import { pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { ContactList, DirUser } from './ContactList';
import { StatusAvatar, StatusText } from '../../components/WorkStatus';
import { UserAvatar } from '../../components/UserAvatar';
import { EmojiPanel } from './EmojiPanel';
import { ForwardModal } from './ForwardModal';
import { MailComposeModal } from './MailComposeModal';
import { PendingFile, PendingFiles } from './PendingFiles';
import { MembersModal, MessageBubble, NewChatModal, SendDocModal } from './parts';
import { Capabilities, Conv, convName, listTime, Member, Msg, PAGE } from './types';

const MAX_PENDING = 9;
/** 后端单次上限:批量删除 200 条,转发 50 条 */
const MAX_HIDE = 200;
const MAX_FORWARD = 50;
/** 浏览器是否支持屏幕捕获(部分手机浏览器没有) */
/** 截取其他窗口 / 整个屏幕需要浏览器屏幕捕获(会弹出选择窗口);截当前窗口不需要 */
const canCaptureScreen = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;

const KIND_TAG: Record<string, string> = { direct: 'default', group: 'blue', dept: 'green', project: 'orange' };

interface SearchHit { id: string; conversationId: string; content: string; createdAt: string }

export default function ImPage({ defaultTab = 'chats' }: { defaultTab?: 'chats' | 'contacts' }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [tab, setTab] = useState<'chats' | 'contacts'>(defaultTab);
  const [opening, setOpening] = useState<string | null>(null);
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const mobile = !screens.md;
  const [sp, setSp] = useSearchParams();
  const activeId = sp.get('c');
  const { tick, sseOk } = useUnread();
  const [poll, setPoll] = useState(0);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const { modal } = App.useApp();

  // 能力(通话 / 发信)只在页面加载时取一次
  useEffect(() => { api<Capabilities>('/im/capabilities').then(setCaps).catch(() => {}); }, []);

  const convs = useApi(() => api<Conv[]>('/im/conversations'), []);
  const list = convs.data ?? [];
  const active = list.find((c) => c.id === activeId);

  // 推送 / 轮询信号:刷新会话列表
  const signal = tick + poll;
  useEffect(() => { if (signal > 0) void convs.reload(); }, [signal]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (sseOk) return;
    const id = setInterval(() => setPoll((p) => p + 1), 15_000);
    return () => clearInterval(id);
  }, [sseOk]);

  const select = (id: string | null) => setSp(id ? { c: id } : {});

  const search = async (v: string) => {
    const kw = v.trim();
    if (!kw) { setHits(null); return; }
    try { setHits(await api<SearchHit[]>('/im/search', { query: { q: kw } })); } catch { setHits([]); }
  };

  // 删除会话(只对本人);正打开的会话删除后回到空状态
  const deleteConv = (c: Conv) => modal.confirm({
    title: t('imx.delConvTip'), okText: t('imx.ok'), cancelText: t('imx.cancel'), okButtonProps: { danger: true },
    onOk: async () => {
      try {
        await api(`/im/conversations/${c.id}`, { method: 'DELETE' });
        if (c.id === activeId) select(null);
        await convs.reload();
        refreshUnread();
      } catch (e) { message.error((e as Error).message); }
    },
  });
  const convMenu = (c: Conv) => ({ items: [{ key: 'del', danger: true, label: t('imx.delConv'), onClick: () => deleteConv(c) }] });

  const convOf = (id: string) => list.find((c) => c.id === id);

  // 通讯录点人:取回或新建单聊,刷新会话列表后在右栏打开
  const pickContact = async (u: DirUser) => {
    if (opening) return;
    setOpening(u.id);
    try {
      const { id } = await api<{ id: string }>('/im/direct', { body: { userId: u.id } });
      await convs.reload();
      select(id);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setOpening(null);
    }
  };

  const listPane = (
    <div className="flex flex-col h-full" style={{ borderRight: mobile ? undefined : `1px solid ${token.colorBorderSecondary}` }}>
      <div className="px-2 pt-2">
        <Segmented
          block value={tab} onChange={(v) => setTab(v as 'chats' | 'contacts')}
          options={[{ value: 'chats', label: t('im.title') }, { value: 'contacts', label: t('org2.dirTitle') }]}
        />
      </div>
      {tab === 'contacts' ? (
        <div className="flex-1 min-h-0 pt-2">
          <ContactList activePeerId={active?.kind === 'direct' ? active.peerId : null} opening={opening} onPick={pickContact} />
        </div>
      ) : (<>
      <div className="p-2 flex gap-2">
        <Input
          allowClear prefix={<SearchOutlined />} placeholder={t('im.searchPh')} value={q}
          onChange={(e) => { setQ(e.target.value); if (!e.target.value) setHits(null); }} onPressEnter={() => search(q)}
        />
        <Tooltip title={t('im.newChat')}><Button type="primary" icon={<PlusOutlined />} aria-label={t('im.newChat')} onClick={() => setNewOpen(true)} /></Tooltip>
      </div>
      <div className="flex-1 overflow-auto">
        {hits ? (
          hits.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('im.noHits')} /> : hits.map((h) => (
            <div key={h.id} className="px-3 py-2 cursor-pointer erp-app-tile" onClick={() => { setHits(null); setQ(''); select(h.conversationId); }}>
              <div className="flex justify-between text-xs" style={{ color: token.colorTextTertiary }}>
                <span className="truncate">{convOf(h.conversationId) ? convName(convOf(h.conversationId)!) : ''}</span><span>{dayjs(h.createdAt).format('MM-DD HH:mm')}</span>
              </div>
              <div className="truncate">{h.content}</div>
            </div>
          ))
        ) : convs.loading && !convs.data ? <div className="text-center p-6"><Spin /></div> : list.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('im.noConv')} />
        ) : list.map((c) => {
          const name = convName(c);
          const preview = !c.last ? '' : c.last.recalled ? t('im.recalled') : c.last.deleted ? t('imx.msgDeleted') : c.last.kind === 'call' ? t('imx.callPrev') : c.last.kind === 'mail' ? t('imx.mailPrev') : c.last.kind === 'file' ? t('im.prevFile') : c.last.kind === 'doc' ? t('im.prevDoc') : c.last.content;
          return (
            <Dropdown key={c.id} trigger={['contextMenu']} menu={convMenu(c)}>
            <div
              role="button" tabIndex={0} className="group px-3 py-2 cursor-pointer flex gap-2 items-center erp-app-tile"
              style={{ background: c.id === activeId ? token.colorPrimaryBg : undefined }}
              onClick={() => select(c.id)} onKeyDown={(e) => e.key === 'Enter' && select(c.id)}
            >
              <Badge count={c.unread} size="small" dot={c.muted} overflowCount={99}>
                <UserAvatar userId={c.kind === 'direct' ? c.peerId : null} name={name} style={{ background: token.colorPrimary }} />
              </Badge>
              <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-2">
                  <span className="truncate"><b>{name}</b> <Tag color={KIND_TAG[c.kind]} className="!ml-1 !text-[10px] !leading-4 !px-1">{t(`im.kind.${c.kind}`)}</Tag>{c.dissolved && <Tag className="!ml-0 !text-[10px] !leading-4 !px-1">{t('imx.dissolved')}</Tag>}</span>
                  <span className="text-xs shrink-0 flex items-center gap-1" style={{ color: token.colorTextTertiary }}>
                    {listTime(c.lastMessageAt)}
                    <Dropdown trigger={['click']} menu={convMenu(c)}>
                      <Button
                        type="text" size="small" icon={<EllipsisOutlined />} aria-label={t('imx.more')} className="!opacity-0 group-hover:!opacity-100 focus:!opacity-100"
                        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
                      />
                    </Dropdown>
                  </span>
                </div>
                <div className="truncate text-xs" style={{ color: token.colorTextSecondary }}>{preview}</div>
              </div>
            </div>
            </Dropdown>
          );
        })}
      </div>
      </>)}
    </div>
  );

  const chatPane = active
    ? <ChatPane key={active.id} conv={active} caps={caps} signal={signal} onGone={() => { select(null); void convs.reload(); }} mobile={mobile} onBack={() => select(null)} onRead={() => { void convs.reload(); refreshUnread(); }} onRefresh={() => convs.reload()} />
    : (
      <div className="h-full flex items-center justify-center">
        {activeId && convs.loading ? <Spin /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('im.pickConv')} />}
      </div>
    );

  return (
    // 手机:可见高度(dvh,不含浏览器地址栏)− 顶栏 52 − 内容上下留白 8+12 − 底部图标栏 56(含安全区)− 卡片边框 2
    <Card styles={{ body: { padding: 0, height: mobile ? 'calc(100dvh - 130px - env(safe-area-inset-bottom))' : 'calc(100vh - 150px)', minHeight: mobile ? 360 : 420, display: 'flex' } }}>
      {(!mobile || !activeId) && <div style={{ width: mobile ? '100%' : 320, flexShrink: 0 }}>{listPane}</div>}
      {(!mobile || activeId) && <div className="flex-1 min-w-0">{chatPane}</div>}
      <NewChatModal open={newOpen} onClose={() => setNewOpen(false)} onCreated={async (id) => { setNewOpen(false); await convs.reload(); select(id); }} />
    </Card>
  );
}

export function ChatPane({ conv, caps, signal, mobile, onBack, onRead, onRefresh, onGone }: {
  conv: Conv; caps: Capabilities | null; onGone: () => void; signal: number; mobile: boolean; onBack: () => void; onRead: () => void; onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const { message, modal } = App.useApp();
  const { me } = useAuth();
  // 单聊对方的工作状态(通讯录同一份数据;对方不在线则不显示;上线 / 下线 / 改状态时实时刷新)
  const { presence } = useUnread();
  const peer = useApi(
    () => (conv.kind === 'direct' && conv.peerId
      ? api<{ users: DirUser[] }>('/iam/directory').then((d) => d.users.find((u) => u.id === conv.peerId) ?? null)
      : Promise.resolve(null)),
    [conv.id, conv.peerId, presence],
  );
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [membersOpen, setMembersOpen] = useState(false);
  const [docOpen, setDocOpen] = useState(false);
  const [mailOpen, setMailOpen] = useState(false);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [mIdx, setMIdx] = useState(0);
  const taRef = useRef<TextAreaRef>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mentionMap = useRef(new Map<string, string>());
  const box = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ kind: 'bottom' } | { kind: 'prepend'; h: number } | null>({ kind: 'bottom' });
  const readMark = useRef('');
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [progress, setProgress] = useState<{ i: number; n: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);
  // 引用 / 多选 / 转发
  const [quoteMsg, setQuoteMsg] = useState<Msg | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [fwdIds, setFwdIds] = useState<string[] | null>(null);
  const shotBusy = useRef(false);
  const pendingCount = useRef(0);
  useEffect(() => { pendingCount.current = pending.length; }, [pending]);
  const base = `/im/conversations/${conv.id}`;
  const isDirect = conv.kind === 'direct';
  const isOwnGroup = conv.kind === 'group';
  const isOwner = isOwnGroup && conv.role === 'owner';
  const dissolved = conv.dissolved;

  const markRead = useCallback(() => {
    api(`${base}/read`, { method: 'POST', body: {} }).then(onRead).catch(() => {});
  }, [base, onRead]);

  /** 拉最新一页并按 id 合并(撤回等状态变化也会覆盖);有新消息时标已读 */
  const fetchLatest = useCallback(async (forceBottom = false) => {
    const rows = await api<Msg[]>(`${base}/messages`, { query: { limit: PAGE } });
    const el = box.current;
    const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    setMsgs((prev) => {
      if (!prev.length) { setHasMore(rows.length >= PAGE); return rows; }
      const map = new Map(prev.map((m) => [m.id, m]));
      rows.forEach((m) => map.set(m.id, m));
      return [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    });
    if (forceBottom || nearBottom) anchor.current = { kind: 'bottom' };
    const last = rows[rows.length - 1];
    if (last && last.id !== readMark.current) { readMark.current = last.id; markRead(); }
  }, [base, markRead]);

  useEffect(() => {
    setLoaded(false);
    fetchLatest(true).catch((e) => message.error(e.message)).finally(() => setLoaded(true));
    if (!isDirect) api<Member[]>(`${base}/members`).then(setMembers).catch(() => {});
  }, [conv.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 推送 / 轮询信号:拉取新消息
  useEffect(() => { if (signal > 0 && loaded) void fetchLatest().catch(() => {}); }, [signal]); // eslint-disable-line react-hooks/exhaustive-deps

  // 消息变化后的滚动:新消息贴底;加载更早消息保持原位置
  useLayoutEffect(() => {
    const el = box.current;
    const a = anchor.current;
    if (!el || !a) return;
    if (a.kind === 'bottom') el.scrollTop = el.scrollHeight;
    else el.scrollTop = el.scrollHeight - a.h;
    anchor.current = null;
  }, [msgs]);

  const loadOlder = async () => {
    if (loadingOlder || !msgs.length) return;
    setLoadingOlder(true);
    try {
      const rows = await api<Msg[]>(`${base}/messages`, { query: { before: msgs[0].createdAt, limit: PAGE } });
      setHasMore(rows.length >= PAGE);
      anchor.current = { kind: 'prepend', h: box.current?.scrollHeight ?? 0 };
      setMsgs((prev) => { const ids = new Set(prev.map((m) => m.id)); return [...rows.filter((m) => !ids.has(m.id)), ...prev]; });
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setLoadingOlder(false);
    }
  };

  const post = async (body: Record<string, unknown>) => {
    await api(`${base}/messages`, { body });
    await fetchLatest(true);
    onRefresh();
  };

  // 加入待发送区(最多 MAX_PENDING 个)
  const addFiles = (files: File[]) => {
    if (!files.length || dissolved) return;
    // 多选时 beforeUpload 会连续触发,用 ref 累计数量避免读到旧的 pending
    const room = MAX_PENDING - pendingCount.current;
    if (files.length > room) message.warning(t('imx.pendingMax', { n: MAX_PENDING }));
    if (room <= 0) return;
    const take = files.slice(0, room);
    pendingCount.current += take.length;
    setPending((p) => [...p, ...take.map((file) => ({ key: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file }))]);
  };

  // 先发文字(若有),再按顺序逐个上传并发送文件;失败即停,保留未发的
  const send = async () => {
    const content = text.trim();
    if ((!content && !pending.length) || sending) return;
    const mentions = [...mentionMap.current].filter(([name]) => content.includes(`@${name}`)).map(([, id]) => id);
    setSending(true);
    try {
      if (content) {
        await post({ kind: 'text', content, ...(mentions.length ? { mentions } : {}), ...(quoteMsg ? { quoteId: quoteMsg.id } : {}) });
        setText('');
        setQuoteMsg(null);
        setMention(null);
        mentionMap.current.clear();
      }
      const queue = [...pending];
      for (let i = 0; i < queue.length; i++) {
        const { key, file } = queue[i];
        setProgress({ i: i + 1, n: queue.length });
        try {
          const att = await upload<{ id: string }>('/attachments', file, { docType: 'chat', docId: conv.id });
          await post({ kind: 'file', content: file.name, attachmentId: att.id });
        } catch (e) {
          message.error(t('imx.sendFail', { name: file.name, msg: (e as Error).message }));
          return;
        }
        setPending((p) => p.filter((x) => x.key !== key));
      }
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSending(false);
      setProgress(null);
    }
  };

  const sendDoc = async (r: { docType: string; docId: string; content: string }) => {
    try {
      await post({ kind: 'doc', content: r.content, docType: r.docType, docId: r.docId });
      setDocOpen(false);
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const recall = (m: Msg) => {
    modal.confirm({
      title: t('im.recallConfirm'),
      onOk: async () => {
        try { await api(`/im/messages/${m.id}/recall`, { method: 'POST', body: {} }); await fetchLatest(); onRefresh(); } catch (e) { message.error((e as Error).message); }
      },
    });
  };

  // 删除消息:仅自己隐藏 / 群主对所有人删除
  const hideMsg = async (m: Msg) => {
    try {
      await api(`/im/messages/${m.id}/hide`, { method: 'POST', body: {} });
      setMsgs((prev) => prev.filter((x) => x.id !== m.id));
      onRefresh();
    } catch (e) { message.error((e as Error).message); }
  };
  const deleteAll = async (m: Msg) => {
    try { await api(`/im/messages/${m.id}`, { method: 'DELETE' }); await fetchLatest(); onRefresh(); } catch (e) { message.error((e as Error).message); }
  };

  // 引用:输入框顶部显示引用条,聚焦输入框
  const quoteIt = (m: Msg) => { setQuoteMsg(m); requestAnimationFrame(() => taRef.current?.focus()); };
  const quoteSummary = (m: Msg) => (m.kind === 'file' && m.attachment ? t('imx.quoteFile', { name: m.attachment.fileName }) : m.content);

  // 点引用块:滚动到原消息并短暂高亮;不在已加载范围内则忽略
  const jumpTo = (id: string) => {
    const el = box.current?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('erp-im-flash');
    void el.offsetWidth;
    el.classList.add('erp-im-flash');
    setTimeout(() => el.classList.remove('erp-im-flash'), 1700);
  };

  // 多选
  const enterSelect = (m: Msg) => { setSelectMode(true); setSelected([m.id]); };
  const exitSelect = () => { setSelectMode(false); setSelected([]); };
  const toggleSelect = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  // 按时间顺序取已选消息 id
  const selectedIds = () => msgs.filter((m) => selected.includes(m.id)).map((m) => m.id);
  const batchDelete = () => modal.confirm({
    title: t('imx.batchDelTip'), okText: t('imx.ok'), cancelText: t('imx.cancel'), okButtonProps: { danger: true },
    onOk: async () => {
      try {
        const ids = selectedIds();
        for (let i = 0; i < ids.length; i += MAX_HIDE) await api('/im/messages/hide-batch', { body: { ids: ids.slice(i, i + MAX_HIDE) } });
        setMsgs((prev) => prev.filter((x) => !ids.includes(x.id)));
        exitSelect();
        await fetchLatest().catch(() => {});
        onRefresh();
      } catch (e) { message.error((e as Error).message); }
    },
  });
  const batchForward = () => {
    const ids = selectedIds();
    if (ids.length > MAX_FORWARD) { message.warning(t('imx.fwdMax', { n: MAX_FORWARD })); return; }
    setFwdIds(ids);
  };

  // 截图:按需加载库,用浏览器屏幕捕获;结果放进待发送区,不自动发送
  // page = 直接截当前窗口(和微信一样点了就截,不弹选择框);screen = 截其他窗口 / 整个屏幕(浏览器会让你选)
  const startShot = async (mode: 'page' | 'screen' = 'page') => {
    if (dissolved || selectMode || shotBusy.current) return;
    if (mode === 'screen' && !canCaptureScreen) return;
    shotBusy.current = true;
    try {
      const { default: ScreenShot } = await import('js-web-screen-shot');
      const done = () => { shotBusy.current = false; };
      new ScreenShot({
        capture: { source: mode === 'page' ? 'dom' : 'display-media' },
        level: 1500, // 高于弹窗(1000),低于全局提示(2010),框选提示不被遮住
        writeBase64: false,
        completeCallback: async ({ base64 }) => {
          try {
            const blob = await (await fetch(base64.startsWith('data:') ? base64 : `data:image/png;base64,${base64}`)).blob();
            addFiles([new File([blob], `截图_${dayjs().format('YYYYMMDD_HHmmss')}.png`, { type: 'image/png' })]);
          } catch (e) { message.error(t('imx.shotFail', { msg: (e as Error).message })); }
          done();
        },
        closeCallback: done,
        cancelCallback: done,
      });
      message.info({ content: t('imx.shotHint'), key: 'shot-hint', duration: 3 });
    } catch (e) {
      shotBusy.current = false;
      message.error(t('imx.shotFail', { msg: (e as Error).message }));
    }
  };
  // Alt+A 触发截图(监听始终拿最新的 startShot)
  const shotRef = useRef(startShot);
  shotRef.current = startShot;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyA') { e.preventDefault(); void shotRef.current(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // 通话:发起 / 加入都在新窗口打开
  const openUrl = (url: string) => { window.open(url, '_blank', 'noopener'); };
  const startCall = async (media: 'audio' | 'video') => {
    try {
      const r = await api<{ messageId: string; url: string }>(`${base}/call`, { method: 'POST', body: { media } });
      openUrl(r.url);
      await fetchLatest(true);
      onRefresh();
    } catch (e) { message.error((e as Error).message); }
  };
  const joinCall = async (m: Msg) => {
    try { openUrl((await api<{ url: string }>(`/im/calls/${m.id}/join`)).url); } catch (e) { message.error((e as Error).message); }
  };

  // 解散 / 退出自建群
  const groupAction = (kind: 'dissolve' | 'leave') => modal.confirm({
    title: t(kind === 'dissolve' ? 'imx.dissolveTip' : 'imx.leaveTip'), okText: t('imx.ok'), cancelText: t('imx.cancel'), okButtonProps: { danger: kind === 'dissolve' },
    onOk: async () => {
      try {
        await api(`${base}/${kind}`, { method: 'POST', body: {} });
        if (kind === 'leave') onGone(); else onRefresh();
      } catch (e) { message.error((e as Error).message); }
    },
  });

  // @ 成员:光标前是「@关键字」时弹出候选
  const candidates = useMemo(() => {
    if (!mention) return [];
    const k = mention.query.toLowerCase();
    return members.filter((m) => m.id !== me?.id && (!k || m.nameZh.toLowerCase().includes(k) || (m.nameEn ?? '').toLowerCase().includes(k))).slice(0, 8);
  }, [mention, members, me?.id]);

  const onTextChange = (v: string, cursor: number) => {
    setText(v);
    if (isDirect) return;
    const mm = /(^|\s)@([^\s@]*)$/.exec(v.slice(0, cursor));
    setMention(mm ? { start: cursor - mm[2].length - 1, query: mm[2] } : null);
    setMIdx(0);
  };

  const pickMention = (m: Member) => {
    if (!mention) return;
    const name = pickName(m);
    const end = mention.start + 1 + mention.query.length;
    setText(`${text.slice(0, mention.start)}@${name} ${text.slice(end)}`);
    mentionMap.current.set(name, m.id);
    setMention(null);
  };

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files);
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (mention && candidates.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMIdx((i) => (i + 1) % candidates.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMIdx((i) => (i - 1 + candidates.length) % candidates.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(candidates[mIdx]); return; }
      if (e.key === 'Escape') { setMention(null); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); }
  };

  // 切换会话时清空待发送区
  useEffect(() => { setPending([]); setDragOver(false); dragDepth.current = 0; }, [conv.id]);

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  const dropProps = dissolved ? {} : {
    onDragEnter: (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current += 1; setDragOver(true); },
    onDragOver: (e: React.DragEvent) => { if (hasFiles(e)) e.preventDefault(); },
    onDragLeave: (e: React.DragEvent) => { if (!hasFiles(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (dragDepth.current === 0) setDragOver(false); },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragOver(false);
      addFiles(Array.from(e.dataTransfer.files));
    },
  };

  // 在光标位置插入表情,插入后保持焦点并把光标放到表情之后
  const insertEmoji = (emoji: string) => {
    const el = taRef.current?.resizableTextArea?.textArea;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    if (text.length + emoji.length > 2000) return;
    setText(text.slice(0, start) + emoji + text.slice(end));
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const callOff = !caps?.call || dissolved;
  const mailOff = !caps?.mail || dissolved;
  const callTip = (k: 'audioCall' | 'videoCall') => (caps?.call === false ? t('imx.noCall') : t(`imx.${k}`));
  const mailTip = caps?.mail === false ? t('imx.noMail') : t('imx.mail');
  const pickFiles = () => fileInput.current?.click();
  const canSend = !!text.trim() || pending.length > 0;
  const sendLabel = progress ? t('imx.sendingProgress', progress) : t('im.send');

  const title = convName(conv);
  return (
    <div className="flex flex-col h-full relative" {...dropProps}>
      {dragOver && (
        <div
          className="absolute inset-0 flex items-center justify-center text-base pointer-events-none"
          style={{ zIndex: 20, background: 'rgba(255,255,255,.8)', border: `2px dashed ${token.colorPrimary}`, color: token.colorPrimary }}
        >
          {t('imx.dropHere')}
        </div>
      )}
      <div className="px-3 py-2 flex items-center gap-2" style={{ borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
        {mobile && <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack} aria-label={t('im.back')} />}
        {conv.kind === 'direct' && peer.data
          ? <StatusAvatar status={peer.data.workStatus} note={peer.data.workStatusNote}><UserAvatar userId={conv.peerId} name={title} style={{ background: token.colorPrimary }} /></StatusAvatar>
          : <UserAvatar userId={conv.kind === 'direct' ? conv.peerId : null} name={title} style={{ background: token.colorPrimary }} />}
        <div className="min-w-0 flex-1 flex items-center gap-2">
          <b className="truncate">{title}</b>
          {/* 单聊显示对方工作状态,发消息前就知道对方在不在 */}
          {conv.kind === 'direct' && peer.data && <StatusText status={peer.data.workStatus} note={peer.data.workStatusNote} />}
        </div>
        <Tooltip title={callTip('audioCall')}>
          <Button size="small" type="text" icon={<PhoneOutlined />} aria-label={t('imx.audioCall')} disabled={callOff} onClick={() => startCall('audio')} />
        </Tooltip>
        <Tooltip title={callTip('videoCall')}>
          <Button size="small" type="text" icon={<VideoCameraOutlined />} aria-label={t('imx.videoCall')} disabled={callOff} onClick={() => startCall('video')} />
        </Tooltip>
        <Tooltip title={mailTip}>
          <Button size="small" type="text" icon={<MailOutlined />} aria-label={t('imx.mail')} disabled={mailOff} onClick={() => setMailOpen(true)} />
        </Tooltip>
        {!isDirect && <Button size="small" icon={<TeamOutlined />} onClick={() => setMembersOpen(true)}>{t('im.members')} ({members.length || conv.memberCount})</Button>}
        {isOwnGroup && !dissolved && (
          <Dropdown
            trigger={['click']}
            menu={{ items: [isOwner ? { key: 'dissolve', danger: true, label: t('imx.dissolve'), onClick: () => groupAction('dissolve') } : { key: 'leave', label: t('imx.leave'), onClick: () => groupAction('leave') }] }}
          >
            <Button size="small" type="text" icon={<EllipsisOutlined />} aria-label={t('imx.more')} />
          </Dropdown>
        )}
      </div>
      <div
        ref={box} className="flex-1 overflow-auto px-3" style={{ background: token.colorFillQuaternary }}
        onScroll={(e) => { if (e.currentTarget.scrollTop < 40 && hasMore && !loadingOlder) void loadOlder(); }}
      >
        {!loaded ? <div className="text-center p-6"><Spin /></div> : (
          <>
            {hasMore && <div className="text-center py-2"><Button type="link" size="small" loading={loadingOlder} onClick={loadOlder}>{t('im.loadOlder')}</Button></div>}
            {msgs.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('im.noMsg')} className="mt-8" />}
            {msgs.map((m, i) => {
              const prev = msgs[i - 1];
              const gap = !prev || dayjs(m.createdAt).diff(prev.createdAt, 'minute') >= 5;
              return (
                <div key={m.id} data-msg-id={m.id}>
                  {gap && <div className="text-center text-xs mt-2" style={{ color: token.colorTextTertiary }}>{dayjs(m.createdAt).format(dayjs(m.createdAt).isSame(dayjs(), 'day') ? 'HH:mm' : 'MM-DD HH:mm')}</div>}
                  {(() => {
                    const bubble = <MessageBubble m={m} mine={!!me && m.senderId === me.id} showName={!isDirect} onRecall={recall} canDeleteAll={isOwner} onHide={hideMsg} onDeleteAll={deleteAll} onJoin={joinCall} onQuote={quoteIt} onForward={(x) => setFwdIds([x.id])} onMulti={enterSelect} onJump={jumpTo} />;
                    if (!selectMode) return bubble;
                    if (m.kind === 'system') return bubble;
                    const selectable = !m.recalled && !m.deleted;
                    // 多选模式:点整行切换选中,拦截气泡内部的点击(图片预览、文件打开等)
                    return (
                      <div
                        className="flex items-start gap-2 cursor-pointer"
                        onClickCapture={(e) => { if (!selectable) return; e.preventDefault(); e.stopPropagation(); toggleSelect(m.id); }}
                      >
                        <div style={{ width: 22, flexShrink: 0, paddingTop: 14 }}>{selectable && <Checkbox checked={selected.includes(m.id)} style={{ pointerEvents: 'none' }} />}</div>
                        <div className="flex-1 min-w-0">{bubble}</div>
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </>
        )}
      </div>
      {selectMode ? (
        <div className="p-2 flex items-center gap-2" style={{ borderTop: `1px solid ${token.colorBorderSecondary}`, background: '#fff' }}>
          <span className="flex-1">{t('imx.selectedN', { n: selected.length })}</span>
          <Button disabled={!selected.length} onClick={batchForward}>{t('imx.forward')}</Button>
          <Button danger disabled={!selected.length} onClick={batchDelete}>{t('imx.delMsg')}</Button>
          <Button onClick={exitSelect}>{t('imx.cancelMulti')}</Button>
        </div>
      ) : dissolved ? (
        <div className="p-3 text-center text-sm" style={{ borderTop: `1px solid ${token.colorBorderSecondary}`, color: token.colorTextTertiary }}>{t('imx.dissolvedTip')}</div>
      ) : (
      <div className="p-2 relative" style={{ borderTop: `1px solid ${token.colorBorderSecondary}`, background: '#fff' }}>
        {mention && candidates.length > 0 && (
          <div
            className="absolute left-2 right-2 rounded shadow overflow-auto"
            style={{ bottom: '100%', maxHeight: 200, background: token.colorBgElevated, border: `1px solid ${token.colorBorderSecondary}`, zIndex: 5 }}
          >
            {candidates.map((m, i) => (
              <div
                key={m.id} className="px-3 py-1 cursor-pointer" style={{ background: i === mIdx ? token.colorPrimaryBg : undefined }}
                onMouseDown={(e) => { e.preventDefault(); pickMention(m); }}
              >
                {pickName(m)} <span className="text-xs" style={{ color: token.colorTextTertiary }}>{m.position}</span>
              </div>
            ))}
          </div>
        )}
        <input
          ref={fileInput} type="file" multiple hidden
          onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }}
        />
        <div className="flex gap-2 items-end">
          {/* 输入框:左侧「+」、右侧表情都在框内;待发送文件也显示在框内,框随内容自动变高 */}
          <div
            className="erp-composer flex-1 min-w-0"
            style={{ border: `1px solid ${token.colorBorder}`, borderRadius: 10, background: '#fff', padding: '3px 4px' }}
          >
            {quoteMsg && (
              <div className="flex items-center gap-1 mx-1 mt-1 mb-1 text-xs" style={{ background: token.colorFillTertiary, color: token.colorTextSecondary, borderRadius: 6, padding: '3px 4px 3px 8px' }}>
                <span className="truncate flex-1 min-w-0">{t('imx.quoteBar', { name: quoteMsg.sender ? pickName(quoteMsg.sender) : '', text: quoteSummary(quoteMsg) })}</span>
                <Button type="text" size="small" icon={<CloseOutlined />} aria-label={t('imx.quoteCancel')} onClick={() => setQuoteMsg(null)} />
              </div>
            )}
            {pending.length > 0 && (
              <div className="px-1 pt-1">
                <PendingFiles items={pending} disabled={sending} onRemove={(k) => setPending((p) => p.filter((x) => x.key !== k))} />
              </div>
            )}
            <div className="flex items-end gap-1">
              <Dropdown
                trigger={['click']}
                menu={{ items: [
                  { key: 'file', icon: <FileOutlined />, label: t('imx.fileImage'), disabled: sending, onClick: pickFiles },
                  { key: 'doc', icon: <FileAddOutlined />, label: t('imx.document'), onClick: () => setDocOpen(true) },
                  { key: 'shot', icon: <ScissorOutlined />, label: t('imx.shot'), disabled: sending, onClick: () => void startShot('page') },
                  ...(canCaptureScreen ? [{ key: 'shotScreen', icon: <ScissorOutlined />, label: t('imx.shotScreen'), disabled: sending, onClick: () => void startShot('screen') }] : []),
                ] }}
              >
                <Button type="text" shape="circle" icon={<PlusCircleOutlined style={{ fontSize: 20 }} />} aria-label={t('imx.plus')} />
              </Dropdown>
              <Input.TextArea
                ref={taRef} variant="borderless" autoSize={{ minRows: 1, maxRows: mobile ? 4 : 6 }} maxLength={2000} value={text}
                placeholder={mobile ? t('imx.inputShort') : t('im.inputPh')} style={{ padding: '5px 2px' }}
                onChange={(e) => onTextChange(e.target.value, e.target.selectionStart)} onKeyDown={onKeyDown} onPaste={onPaste}
              />
              {/* 剪刀:点一下截当前窗口;旁边小箭头可选截其他窗口 / 整个屏幕 */}
              <span className="inline-flex items-center">
                <Tooltip title={t('imx.shotTip')}>
                  <Button type="text" shape="circle" icon={<ScissorOutlined style={{ fontSize: 20 }} />} aria-label={t('imx.shot')} disabled={sending} onClick={() => void startShot('page')} />
                </Tooltip>
                {canCaptureScreen && (
                  <Dropdown trigger={['click']} menu={{ items: [
                    { key: 'page', label: t('imx.shotPage'), onClick: () => void startShot('page') },
                    { key: 'screen', label: t('imx.shotScreen'), onClick: () => void startShot('screen') },
                  ] }}>
                    <Button type="text" size="small" icon={<DownOutlined style={{ fontSize: 10 }} />} aria-label={t('imx.shotMore')} disabled={sending} style={{ width: 16, minWidth: 16, padding: 0, marginLeft: -4 }} />
                  </Dropdown>
                )}
              </span>
              <Popover trigger="click" placement="topRight" content={<EmojiPanel onPick={insertEmoji} />} styles={{ container: { padding: 8 } }}>
                <Button type="text" shape="circle" icon={<SmileOutlined style={{ fontSize: 20 }} />} aria-label={t('imx.emoji')} />
              </Popover>
            </div>
          </div>
          <Button type="primary" loading={sending} disabled={!canSend} onClick={send} style={{ height: 40 }}>{sendLabel}</Button>
        </div>
      </div>
      )}
      {!isDirect && (
        <MembersModal
          conv={conv} members={members} open={membersOpen} onClose={() => setMembersOpen(false)}
          onChanged={() => { api<Member[]>(`${base}/members`).then(setMembers).catch(() => {}); onRefresh(); }}
        />
      )}
      <MailComposeModal open={mailOpen} conv={conv} members={members} msgs={msgs} caps={caps} onClose={() => setMailOpen(false)} onSent={() => { setMailOpen(false); void fetchLatest(true).catch(() => {}); onRefresh(); }} />
      <ForwardModal
        open={!!fwdIds} messageIds={fwdIds ?? []} onClose={() => setFwdIds(null)}
        onDone={(targets) => { setFwdIds(null); exitSelect(); if (targets.includes(conv.id)) void fetchLatest(true).catch(() => {}); onRefresh(); }}
      />
      <SendDocModal open={docOpen} onClose={() => setDocOpen(false)} onPick={sendDoc} />
    </div>
  );
}
