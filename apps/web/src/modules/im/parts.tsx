// 内部通信的子组件:消息气泡、新建聊天、成员管理、发送单据
import { CloseOutlined, EllipsisOutlined, MailOutlined, PhoneOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { Alert, App, Avatar, Button, Dropdown, Empty, Image, Input, List, Modal, Popconfirm, Select, Spin, Tabs, Tag, Tooltip, Typography, theme } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, Paged } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { DOC_ROUTES } from '..';
import { fileIconOf, getFileLink, peekFileLink } from './fileLink';
import { Conv, firstChar, fmtSize, Member, Msg, RECALL_MS } from './types';

/** 拖出保存:Chrome / Edge 支持 DownloadURL;链接未就绪时提示稍候 */
function useDragOut(id: string, fileName: string, mime: string) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  return {
    onMouseEnter: () => { getFileLink(id).catch(() => {}); },
    onDragStart: (e: React.DragEvent) => {
      const link = peekFileLink(id);
      if (!link) { e.preventDefault(); void message.info(t('imx.dragWait')); getFileLink(id).catch(() => {}); return; }
      e.dataTransfer.setData('DownloadURL', `${mime}:${fileName}:${location.origin}${link.download}`);
    },
  };
}

/** 图片附件缩略图:地址取自短时效链接(不需要登录头),点击预览放大,可拖出保存 */
function ImageThumb({ id, fileName, mime }: { id: string; fileName: string; mime: string }) {
  const { t } = useTranslation();
  const [src, setSrc] = useState<string>();
  const [failed, setFailed] = useState(false);
  const dragProps = useDragOut(id, fileName, mime);
  useEffect(() => {
    let alive = true;
    getFileLink(id).then((l) => { if (alive) setSrc(l.url); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [id]);
  if (failed) return <span className="text-xs">{t('imx.linkFail')}</span>;
  if (!src) return <div style={{ width: 120, height: 90, borderRadius: 8, background: 'rgba(0,0,0,.06)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Spin size="small" /></div>;
  return (
    <span draggable {...dragProps} style={{ display: 'inline-block', lineHeight: 0 }}>
      <Image src={src} alt={fileName} style={{ maxWidth: 240, maxHeight: 240, borderRadius: 8, objectFit: 'cover' }} />
    </span>
  );
}

/** 微信式文件卡片:单击打开(能内联显示就新窗口,否则下载),悬停有「打开 / 下载」,可拖到桌面保存 */
function FileCard({ id, fileName, mime, size }: { id: string; fileName: string; mime: string; size: number }) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const { message } = App.useApp();
  const dragProps = useDragOut(id, fileName, mime);
  const { Icon, color } = fileIconOf(fileName, mime);

  const trigger = (href: string) => {
    const a = document.createElement('a');
    a.href = href;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  const run = async (mode: 'open' | 'download') => {
    try {
      const l = await getFileLink(id);
      if (mode === 'open' && l.inline) window.open(l.url, '_blank');
      else trigger(l.download);
    } catch (e) {
      void message.error((e as Error).message || t('imx.linkFail'));
    }
  };
  const stopRun = (mode: 'open' | 'download') => (e: React.MouseEvent) => { e.stopPropagation(); void run(mode); };

  return (
    <Tooltip title={t('imx.fileTip')} mouseEnterDelay={0.8}>
      <div
        className="erp-file-card flex items-center gap-3 cursor-pointer relative" role="button" tabIndex={0} draggable {...dragProps}
        style={{ width: 260, maxWidth: '100%', padding: '10px 12px', background: '#fff', border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 8, color: token.colorText }}
        onClick={() => void run('open')}
        onKeyDown={(e) => { if (e.key === 'Enter') void run('open'); }}
      >
        <div className="min-w-0 flex-1">
          <div style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', wordBreak: 'break-all', lineHeight: 1.35 }}>{fileName}</div>
          <div className="text-xs mt-1" style={{ color: token.colorTextTertiary }}>{fmtSize(size)}</div>
        </div>
        <Icon style={{ fontSize: 40, color }} />
        <div className="erp-file-actions absolute flex gap-1" style={{ right: 6, bottom: 4 }}>
          <Button size="small" type="link" style={{ padding: '0 4px', height: 20 }} onClick={stopRun('open')}>{t('imx.open')}</Button>
          <Button size="small" type="link" style={{ padding: '0 4px', height: 20 }} onClick={stopRun('download')}>{t('imx.download')}</Button>
        </div>
      </div>
    </Tooltip>
  );
}

export function MessageBubble({ m, mine, showName, onRecall, canDeleteAll, onHide, onDeleteAll, onJoin }: {
  m: Msg; mine: boolean; showName: boolean; onRecall: (m: Msg) => void; canDeleteAll: boolean; onHide: (m: Msg) => void; onDeleteAll: (m: Msg) => void; onJoin: (m: Msg) => void;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const { modal } = App.useApp();
  const navigate = useNavigate();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  if (m.kind === 'system') return <div className="text-center text-xs my-2" style={{ color: token.colorTextTertiary }}>{m.content}</div>;
  if (m.recalled) return <div className="text-center text-xs my-2" style={{ color: token.colorTextTertiary }}>{t('im.recalled')}</div>;
  if (m.deleted) return <div className="text-center text-xs my-2" style={{ color: token.colorTextTertiary }}>{t('imx.msgDeleted')}</div>;

  const name = m.sender ? pickName(m.sender) : '';
  const canRecall = mine && Date.now() - new Date(m.createdAt).getTime() < RECALL_MS;
  const stop = () => clearTimeout(timer.current);
  const isImage = m.attachment?.mime.startsWith('image/');

  // 删除类操作统一二次确认
  const confirm = (title: string, danger: boolean, fn: () => void) => modal.confirm({ title, okText: t('imx.ok'), cancelText: t('imx.cancel'), okButtonProps: { danger }, onOk: fn });
  const menuItems = [
    ...(canRecall ? [{ key: 'recall', label: t('imx.recall'), onClick: () => onRecall(m) }] : []),
    { key: 'hide', label: t('imx.delMsg'), onClick: () => confirm(t('imx.delMsgTip'), false, () => onHide(m)) },
    ...(canDeleteAll ? [{ key: 'all', danger: true, label: t('imx.delAll'), onClick: () => confirm(t('imx.delAllTip'), true, () => onDeleteAll(m)) }] : []),
  ];

  const body = (() => {
    if (m.kind === 'call') {
      const video = m.meta?.media === 'video';
      const Icon = video ? VideoCameraOutlined : PhoneOutlined;
      return (
        <div className="flex items-center gap-2" style={{ minWidth: 200 }}>
          <Icon style={{ fontSize: 22, color: token.colorPrimary }} />
          <div className="min-w-0 flex-1">
            <div>{t(video ? 'imx.videoCall' : 'imx.audioCall')}</div>
            <div className="text-xs" style={{ color: token.colorTextTertiary }}>{name} · {dayjs(m.createdAt).format('HH:mm')}</div>
          </div>
          <Button size="small" type="primary" onClick={() => onJoin(m)}>{t('imx.join')}</Button>
        </div>
      );
    }
    if (m.kind === 'mail') {
      const to = m.meta?.to ?? [];
      const list = to.slice(0, 3).join(', ') + (to.length > 3 ? ` ${t('imx.mailMore', { n: to.length - 3 })}` : '');
      return (
        <div className="flex items-start gap-2" style={{ minWidth: 200 }}>
          <MailOutlined style={{ fontSize: 22, color: token.colorPrimary, marginTop: 2 }} />
          <div className="min-w-0">
            <div style={{ wordBreak: 'break-word' }}>{t('imx.mailSent', { subject: m.meta?.subject ?? '' })}</div>
            <div className="text-xs" style={{ color: token.colorTextTertiary, wordBreak: 'break-word' }}>{t('imx.mailTo', { list })}</div>
          </div>
        </div>
      );
    }
    if (m.kind === 'file' && m.attachment) {
      const a = m.attachment;
      if (isImage) return <ImageThumb id={a.id} fileName={a.fileName} mime={a.mime} />;
      return <FileCard id={a.id} fileName={a.fileName} mime={a.mime} size={a.size} />;
    }
    if (m.kind === 'doc' && m.doc) {
      const d = m.doc;
      return (
        <div style={{ minWidth: 200 }}>
          <Tag color="blue">{t(`doctype.${d.docType}`, { defaultValue: d.nameZh })}</Tag>
          <div className="my-1" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.content}</div>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => navigate(d.route)}>{t('im.openDoc')}</Button>
        </div>
      );
    }
    return <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.content}</span>;
  })();

  return (
    <div className={`group flex gap-2 my-2 ${mine ? 'flex-row-reverse' : ''}`}>
      <Avatar size={32} style={{ flexShrink: 0, background: token.colorPrimary }}>{firstChar(name)}</Avatar>
      <div style={{ maxWidth: '75%' }} className={mine ? 'items-end flex flex-col' : ''}>
        {showName && !mine && <div className="text-xs mb-0.5" style={{ color: token.colorTextTertiary }}>{name}</div>}
        <div
          style={{
            background: mine ? token.colorPrimaryBg : token.colorBgContainer, border: `1px solid ${mine ? token.colorPrimaryBorder : token.colorBorderSecondary}`,
            borderRadius: 8, padding: '6px 10px', color: token.colorText,
          }}
          onContextMenu={canRecall ? (e) => { e.preventDefault(); onRecall(m); } : undefined}
          onTouchStart={canRecall ? () => { timer.current = setTimeout(() => onRecall(m), 600); } : undefined}
          onTouchEnd={stop} onTouchMove={stop} onTouchCancel={stop}
        >
          {body}
        </div>
      </div>
      <Dropdown trigger={['click']} menu={{ items: menuItems }}>
        <Button
          type="text" size="small" icon={<EllipsisOutlined />} aria-label={t('imx.more')}
          className="self-center !opacity-0 group-hover:!opacity-100 focus:!opacity-100"
        />
      </Dropdown>
    </div>
  );
}

/** 发起聊天:选 1 人 = 单聊;选多人并填群名 = 群聊 */
export function NewChatModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { me } = useAuth();
  const md = useMasterdata();
  const [ids, setIds] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setIds([]); setName(''); } }, [open]);

  const submit = async () => {
    if (!ids.length) return message.warning(t('im.pickPeople'));
    if (ids.length > 1 && !name.trim()) return message.warning(t('im.needGroupName'));
    setBusy(true);
    try {
      const r = ids.length === 1
        ? await api<{ id: string }>('/im/direct', { body: { userId: ids[0] } })
        : await api<{ id: string }>('/im/groups', { body: { name: name.trim(), memberIds: ids } });
      onCreated(r.id);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('im.newChat')} open={open} onCancel={onClose} onOk={submit} confirmLoading={busy} destroyOnHidden>
      <Select
        mode="multiple" showSearch optionFilterProp="label" style={{ width: '100%' }} placeholder={t('im.pickPeople')} value={ids} onChange={setIds}
        options={(md?.users ?? []).filter((u) => u.id !== me?.id).map((u) => ({ value: u.id, label: `${pickName(u)} (${u.username})` }))}
      />
      <div className="text-xs text-gray-500 mt-1">{t('im.newChatTip')}</div>
      {ids.length > 1 && <Input className="mt-3" maxLength={50} placeholder={t('im.groupName')} value={name} onChange={(e) => setName(e.target.value)} />}
    </Modal>
  );
}

/** 成员列表;群主可加减成员,部门群 / 项目群随组织自动同步 */
export function MembersModal({ conv, members, open, onClose, onChanged }: { conv: Conv; members: Member[]; open: boolean; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const [add, setAdd] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const owner = conv.kind === 'group' && conv.role === 'owner';
  useEffect(() => { if (open) setAdd([]); }, [open]);

  const change = async (body: { add: string[]; remove: string[] }) => {
    setBusy(true);
    try {
      await api(`/im/groups/${conv.id}/members`, { method: 'PUT', body });
      setAdd([]);
      onChanged();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`${t('im.members')} (${members.length})`} open={open} onCancel={onClose} footer={null} destroyOnHidden>
      {(conv.kind === 'dept' || conv.kind === 'project') && <Alert type="info" showIcon className="mb-3" title={t('im.autoSync')} />}
      {owner && (
        <div className="flex gap-2 mb-3">
          <Select
            mode="multiple" showSearch optionFilterProp="label" style={{ flex: 1, minWidth: 0 }} placeholder={t('im.addMembers')} value={add} onChange={setAdd}
            options={(md?.users ?? []).filter((u) => !members.some((m) => m.id === u.id)).map((u) => ({ value: u.id, label: `${pickName(u)} (${u.username})` }))}
          />
          <Button type="primary" disabled={!add.length} loading={busy} onClick={() => change({ add, remove: [] })}>{t('im.add')}</Button>
        </div>
      )}
      <List
        size="small" dataSource={members} style={{ maxHeight: 360, overflow: 'auto' }}
        renderItem={(m) => (
          <List.Item
            actions={owner && m.role !== 'owner' ? [
              <Popconfirm key="rm" title={t('im.confirmRemove')} onConfirm={() => change({ add: [], remove: [m.id] })}>
                <Button type="text" size="small" danger icon={<CloseOutlined />} aria-label={t('im.remove')} />
              </Popconfirm>,
            ] : undefined}
          >
            <List.Item.Meta
              avatar={<Avatar size={28}>{firstChar(pickName(m))}</Avatar>}
              title={<span>{pickName(m)} {m.role === 'owner' && <Tag color="gold" className="!ml-1">{t('im.owner')}</Tag>}</span>}
              description={m.position}
            />
          </List.Item>
        )}
      />
    </Modal>
  );
}

interface DocRow { docType: string; docId: string; docNo: string; title: string; docTypeNameZh?: string }

/** 发送单据:从我的待办 / 我发起的单据里选,可按单据号 / 标题过滤 */
export function SendDocModal({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (r: { docType: string; docId: string; content: string }) => Promise<void> }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'todo' | 'mine'>('todo');
  const [kw, setKw] = useState('');
  const [rows, setRows] = useState<DocRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    api<Paged<DocRow>>(`/workflow/${mode}`, { query: { page: 1, pageSize: 50 } }).then((r) => setRows(r.items)).catch(() => setRows([])).finally(() => setLoading(false));
  }, [open, mode]);

  const k = kw.trim().toLowerCase();
  const list = rows.filter((r) => r.docId && DOC_ROUTES[r.docType] && (!k || `${r.docNo} ${r.title}`.toLowerCase().includes(k)));

  const pick = async (r: DocRow) => {
    setSending(true);
    try { await onPick({ docType: r.docType, docId: r.docId, content: `${r.docNo} ${r.title}`.trim() }); } finally { setSending(false); }
  };

  return (
    <Modal title={t('im.sendDoc')} open={open} onCancel={onClose} footer={null} destroyOnHidden>
      <Tabs size="small" activeKey={mode} onChange={(v) => setMode(v as 'todo' | 'mine')} items={[{ key: 'todo', label: t('im.docTodo') }, { key: 'mine', label: t('im.docMine') }]} />
      <Input allowClear placeholder={t('im.docSearch')} value={kw} onChange={(e) => setKw(e.target.value)} className="mb-2" />
      <List
        size="small" loading={loading || sending} dataSource={list} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} /> }} style={{ maxHeight: 360, overflow: 'auto' }}
        renderItem={(r) => (
          <List.Item className="cursor-pointer erp-app-tile" onClick={() => pick(r)}>
            <div className="min-w-0">
              <div className="truncate"><Tag color="blue">{t(`doctype.${r.docType}`, { defaultValue: r.docTypeNameZh ?? r.docType })}</Tag>{r.title}</div>
              <Typography.Text type="secondary" className="text-xs">{r.docNo}</Typography.Text>
            </div>
          </List.Item>
        )}
      />
    </Modal>
  );
}
