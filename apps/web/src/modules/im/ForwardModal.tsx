// 转发弹窗:搜索 + 会话列表(复选,最多 10 个),确定后把所选消息发到各会话
import { SearchOutlined } from '@ant-design/icons';
import { App, Avatar, Checkbox, Empty, Input, Modal, Spin, Tag, theme } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { Conv, convName, firstChar } from './types';

const MAX_TARGETS = 10;
const KIND_TAG: Record<string, string> = { direct: 'default', group: 'blue', dept: 'green', project: 'orange' };

export function ForwardModal({ open, messageIds, onClose, onDone }: { open: boolean; messageIds: string[]; onClose: () => void; onDone: (targetIds: string[]) => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const [convs, setConvs] = useState<Conv[]>([]);
  const [loading, setLoading] = useState(false);
  const [kw, setKw] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPicked([]);
    setKw('');
    setLoading(true);
    api<Conv[]>('/im/conversations').then(setConvs).catch((e) => { setConvs([]); void message.error((e as Error).message); }).finally(() => setLoading(false));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // 已解散的不显示
  const list = useMemo(() => {
    const k = kw.trim().toLowerCase();
    return convs.filter((c) => !c.dissolved && (!k || `${c.name ?? ''} ${c.nameEn ?? ''}`.toLowerCase().includes(k)));
  }, [convs, kw]);

  const toggle = (id: string) => {
    if (picked.includes(id)) { setPicked(picked.filter((x) => x !== id)); return; }
    if (picked.length >= MAX_TARGETS) { void message.warning(t('imx.fwdLimit', { n: MAX_TARGETS })); return; }
    setPicked([...picked, id]);
  };

  const submit = async () => {
    if (!picked.length) { void message.warning(t('imx.fwdPick')); return; }
    setBusy(true);
    try {
      await api('/im/messages/forward', { body: { messageIds, conversationIds: picked } });
      void message.success(t('imx.fwdDone'));
      onDone(picked);
    } catch (e) {
      void message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('imx.fwdTitle')} open={open} onCancel={onClose} onOk={submit} okText={t('imx.ok')} cancelText={t('imx.cancel')} okButtonProps={{ disabled: !picked.length }} confirmLoading={busy} destroyOnHidden>
      <Input allowClear prefix={<SearchOutlined />} placeholder={t('imx.fwdSearch')} value={kw} onChange={(e) => setKw(e.target.value)} className="mb-2" />
      {loading ? <div className="text-center p-6"><Spin /></div> : (
        <div className="erp-plain-list" style={{ maxHeight: 360, overflow: 'auto' }}>
          {!list.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('imx.fwdEmpty')} />}
          {list.map((c) => {
            const name = convName(c);
            const on = picked.includes(c.id);
            return (
              <div key={c.id} className="erp-plain-row cursor-pointer erp-app-tile" role="button" tabIndex={0} onClick={() => toggle(c.id)} onKeyDown={(e) => { if (e.key === 'Enter') toggle(c.id); }}>
                <div className="flex items-center gap-2 w-full min-w-0">
                  <Checkbox checked={on} tabIndex={-1} />
                  <Avatar size={28} style={{ background: token.colorPrimary, flexShrink: 0 }}>{firstChar(name)}</Avatar>
                  <span className="truncate flex-1">{name}</span>
                  <Tag color={KIND_TAG[c.kind]} className="!m-0">{t(`im.kind.${c.kind}`)}</Tag>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
