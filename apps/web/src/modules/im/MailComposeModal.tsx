// 发邮件弹窗:收件人 / 抄送可输入任意邮箱;单聊默认填对方邮箱,群聊可一键添加全部成员邮箱;附件只能选当前会话里的文件
import { Alert, App, Button, Form, Input, Modal, Select } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { Named } from '../../utils/format';
import { Capabilities, Conv, EMAIL_RE, Member, Msg } from './types';

interface DirEntry extends Named { id: string; email: string | null }

export function MailComposeModal({ open, conv, members, msgs, caps, onClose, onSent }: {
  open: boolean; conv: Conv; members: Member[]; msgs: Msg[]; caps: Capabilities | null; onClose: () => void; onSent: () => void;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachmentIds, setAttachmentIds] = useState<string[]>([]);
  const [emails, setEmails] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState(false);

  // 通讯录里取成员邮箱(没有邮箱的人由用户手填)
  useEffect(() => {
    if (!open) return;
    setCc([]); setSubject(''); setBody(''); setAttachmentIds([]); setTo([]);
    api<{ users: DirEntry[] }>('/iam/directory').then((d) => {
      const map = new Map<string, string>();
      d.users.forEach((u) => { if (u.email) map.set(u.id, u.email); });
      setEmails(map);
      if (conv.kind === 'direct' && conv.peerId && map.get(conv.peerId)) setTo([map.get(conv.peerId)!]);
    }).catch(() => {});
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const addAll = () => {
    const list = members.map((m) => emails.get(m.id)).filter((x): x is string => !!x);
    setTo((prev) => [...new Set([...prev, ...list])]);
  };

  const files = msgs.filter((m) => m.kind === 'file' && m.attachment && !m.recalled && !m.deleted);

  const submit = async () => {
    const subj = subject.trim();
    if (!to.length) return message.warning(t('imx.needTo'));
    const bad = [...to, ...cc].find((x) => !EMAIL_RE.test(x));
    if (bad) return message.warning(t('imx.badEmail', { v: bad }));
    if (!subj) return message.warning(t('imx.needSubject'));
    setBusy(true);
    try {
      await api('/im/mail', { body: { conversationId: conv.id, to, cc, subject: subj, body, attachmentIds } });
      message.success(t('imx.mailOk'));
      onSent();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('imx.mail')} open={open} onCancel={onClose} onOk={submit} okText={t('imx.sendMail')} confirmLoading={busy} destroyOnHidden width={560}>
      {caps?.mailTest && <Alert type="info" showIcon className="mb-3" title={t('imx.testMode')} />}
      <Form layout="vertical">
        <Form.Item label={t('imx.to')} required>
          <Select mode="tags" tokenSeparators={[',', ';', ' ']} value={to} onChange={setTo} placeholder={t('imx.mailPh')} open={false} suffix={null} />
          {conv.kind !== 'direct' && <Button type="link" size="small" className="!px-0" onClick={addAll}>{t('imx.addAll')}</Button>}
        </Form.Item>
        <Form.Item label={t('imx.cc')}>
          <Select mode="tags" tokenSeparators={[',', ';', ' ']} value={cc} onChange={setCc} placeholder={t('imx.mailPh')} open={false} suffix={null} />
        </Form.Item>
        <Form.Item label={t('imx.subject')} required>
          <Input maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
        </Form.Item>
        <Form.Item label={t('imx.body')}>
          <Input.TextArea autoSize={{ minRows: 4, maxRows: 10 }} maxLength={20000} value={body} onChange={(e) => setBody(e.target.value)} />
        </Form.Item>
        <Form.Item label={t('imx.attach')} className="!mb-0">
          <Select
            mode="multiple" optionFilterProp="label" value={attachmentIds} onChange={setAttachmentIds} notFoundContent={t('imx.noAttach')}
            options={files.map((m) => ({ value: m.attachment!.id, label: m.attachment!.fileName }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
