// 个人设置(所有账号都有,含管理员):基本信息 / 银行卡 / 安全 / 签名 / 代理人 / 证件 / 通知
// 本人能改:手机、紧急联系人、工作状态、通知偏好;邮箱和银行卡要输当前密码
// 只读展示:账号、姓名、部门、岗位、角色(由管理员 / 人事维护);证件由人事录入,这里只看
import { App, Button, Card, Descriptions, Form, Input, Modal, Select, Space, Switch, Table, Tabs, Tag } from 'antd';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { api, ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { BankCardsPanel } from '../components/BankCards';
import { reloadAvatars, useAvatarUrl, UserAvatar } from '../components/UserAvatar';
import { StatusText, WORK_STATUSES, STATUS_COLOR } from '../components/WorkStatus';
import { setLang } from '../i18n';
import { pickName } from '../utils/format';
import type { Named } from '../utils/format';
import { useApi } from '../utils/useApi';
import ChangePasswordPage from './ChangePasswordPage';
import ProfilePage from './ProfilePage';

const DelegationPanel = lazy(() => import('../modules/flow/DelegationPanel'));

interface Profile {
  username: string; nameZh: string; nameEn: string; email: string | null; phone: string | null; position: string | null; locale: string;
  lastLoginAt: string | null; emergencyName: string | null; emergencyRelation: string | null; emergencyPhone: string | null;
  workStatus: string; workStatusNote: string | null; notifyPrefs: { todoMail: boolean };
  dept: Named | null; roles: Named[]; positions: (Named & { isPrimary: boolean })[];
}
interface EmpDoc { id: string; kind: string; docNo: string; country: string | null; issuedAt: string | null; expiresAt: string | null; daysLeft: number | null }

const TABS = ['basic', 'cards', 'security', 'signature', 'delegation', 'documents', 'notify'] as const;
const PHONE = /^[+0-9 ()-]{0,30}$/;

export default function PersonalSettingsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? params.get('tab')! : 'basic';
  const profile = useApi(() => api<Profile>('/me/profile'), []);
  const p = profile.data;

  return (
    <Card size="small" title={t('me.title')}>
      <Tabs
        activeKey={tab}
        onChange={(k) => setParams({ tab: k }, { replace: true })}
        items={[
          { key: 'basic', label: t('me.tabBasic'), children: p && <BasicTab p={p} reload={profile.reload} /> },
          { key: 'cards', label: t('me.tabCards'), children: <BankCardsPanel defaultAccountName={p ? p.nameEn || p.nameZh : undefined} /> },
          { key: 'security', label: t('me.tabSecurity'), children: p && <SecurityTab p={p} /> },
          { key: 'signature', label: t('me.tabSignature'), children: <ProfilePage /> },
          { key: 'delegation', label: t('me.tabDelegation'), children: <Suspense fallback={null}><DelegationPanel /></Suspense> },
          { key: 'documents', label: t('me.tabDocuments'), children: <DocumentsTab /> },
          { key: 'notify', label: t('me.tabNotify'), children: p && <NotifyTab p={p} reload={profile.reload} /> },
        ]}
      />
    </Card>
  );
}

// ---------------- 基本信息 + 工作状态 ----------------

function BasicTab({ p, reload }: { p: Profile; reload: () => Promise<void> }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { me, reloadMe } = useAuth();
  const [form] = Form.useForm();
  const [statusForm] = Form.useForm();
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailForm] = Form.useForm();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    form.setFieldsValue({ phone: p.phone, emergencyName: p.emergencyName, emergencyRelation: p.emergencyRelation, emergencyPhone: p.emergencyPhone });
  }, [p, form]);
  // 工作状态只认当前登录用户(me)这一份:顶栏头像菜单切换后,这里跟着变
  useEffect(() => {
    if (me) statusForm.setFieldsValue({ workStatus: me.workStatus, workStatusNote: me.workStatusNote });
  }, [me, statusForm]);

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setSaving(true);
    try { await fn(); message.success(t('common.saved')); after?.(); await reload(); await reloadMe(); } catch (e) { message.error((e as ApiError).message); } finally { setSaving(false); }
  };
  const saveInfo = async () => { const v = await form.validateFields(); await run(() => api('/me/profile', { method: 'PUT', body: v })); };
  const saveStatus = async () => { const v = await statusForm.validateFields(); await run(() => api('/me/status', { method: 'PUT', body: v })); };
  const saveEmail = async () => { const v = await emailForm.validateFields(); await run(() => api('/me/email', { method: 'PUT', body: v }), () => setEmailOpen(false)); };

  const primaryPos = p.positions.find((x) => x.isPrimary) ?? p.positions[0];
  return (
    <div style={{ maxWidth: 760 }}>
      <AvatarSetting name={pickName(p)} />
      <Descriptions size="small" bordered column={{ xs: 1, sm: 2 }} className="mb-2"
        items={[
          { key: 'u', label: t('me.username'), children: <Space size={4} align="start"><b style={{ whiteSpace: 'nowrap' }}>{p.username}</b><span style={{ color: 'rgba(0,0,0,.45)', fontSize: 12 }}>{t('me.usernameTip')}</span></Space> },
          { key: 'n', label: t('me.name'), children: `${p.nameZh} / ${p.nameEn}` },
          { key: 'd', label: t('me.dept'), children: pickName(p.dept) || '-' },
          { key: 'p', label: t('me.position'), children: primaryPos ? pickName(primaryPos) : (p.position || '-') },
          { key: 'r', label: t('me.roles'), span: 2, children: p.roles.map((r) => <Tag key={r.nameZh}>{pickName(r)}</Tag>) },
        ]}
      />
      <div style={{ color: 'rgba(0,0,0,.45)', fontSize: 12 }} className="mb-4">{t('me.readonlyTip')}</div>

      <h4 className="mb-2" style={{ fontWeight: 600 }}>{t('me.workStatus')}</h4>
      <Form form={statusForm} layout="inline" className="mb-5" style={{ rowGap: 8 }}>
        <Form.Item name="workStatus">
          {/* 选中即保存(与顶栏头像菜单一致):否则用户点页面底部「保存」时状态没存,reloadMe 又把下拉框刷回旧值 */}
          <Select style={{ width: 150 }} onChange={() => void saveStatus()} disabled={saving} options={WORK_STATUSES.map((s) => ({ value: s, label: <Space size={6}><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: STATUS_COLOR[s] }} />{t(`wstatus.${s}`)}</Space> }))} />
        </Form.Item>
        <Form.Item name="workStatusNote" rules={[{ max: 60 }]}><Input placeholder={t('me.statusNoteHint')} style={{ width: 240 }} allowClear /></Form.Item>
        <Button onClick={saveStatus} loading={saving}>{t('me.saveStatusNote')}</Button>
      </Form>

      <h4 className="mb-2" style={{ fontWeight: 600 }}>{t('me.contact')}</h4>
      <Form form={form} layout="vertical" style={{ maxWidth: 520 }}>
        <Form.Item name="phone" label={t('me.phone')} rules={[{ pattern: PHONE, message: t('me.phoneRule') }]}><Input placeholder="+234 803 000 0000" inputMode="tel" /></Form.Item>
        <Form.Item label={t('me.email')}>
          <Space.Compact className="w-full">
            <Input value={p.email ?? ''} readOnly placeholder={t('me.noEmail')} />
            <Button onClick={() => { emailForm.setFieldsValue({ email: p.email ?? '', password: '' }); setEmailOpen(true); }}>{t('me.changeEmail')}</Button>
          </Space.Compact>
        </Form.Item>
        <Space.Compact className="w-full" style={{ display: 'flex', gap: 8 }}>
          <Form.Item name="emergencyName" label={t('me.emergencyName')} rules={[{ max: 50 }]} style={{ flex: 2 }}><Input /></Form.Item>
          <Form.Item name="emergencyRelation" label={t('me.emergencyRelation')} rules={[{ max: 30 }]} style={{ flex: 1 }}><Input placeholder={t('me.relationHint')} /></Form.Item>
        </Space.Compact>
        <Form.Item name="emergencyPhone" label={t('me.emergencyPhone')} rules={[{ pattern: PHONE, message: t('me.phoneRule') }]}><Input inputMode="tel" /></Form.Item>
        <Button type="primary" onClick={saveInfo} loading={saving}>{t('common.save')}</Button>
      </Form>

      <Modal open={emailOpen} title={t('me.changeEmail')} onCancel={() => setEmailOpen(false)} onOk={saveEmail} confirmLoading={saving} destroyOnHidden>
        <Form form={emailForm} layout="vertical">
          <Form.Item name="email" label={t('me.email')} rules={[{ type: 'email', message: t('me.emailRule') }]}><Input /></Form.Item>
          <Form.Item name="password" label={t('bankcard.password')} rules={[{ required: true }]} extra={t('me.emailPwdTip')}><Input.Password autoComplete="current-password" /></Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

// ---------------- 安全 ----------------

function SecurityTab({ p }: { p: Profile }) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const { logout } = useAuth();
  const logoutAll = () => modal.confirm({
    title: t('me.logoutAll'), content: t('me.logoutAllTip'), okButtonProps: { danger: true },
    onOk: async () => {
      try { await api('/me/logout-all', { body: {} }); logout(); } catch (e) { message.error((e as ApiError).message); }
    },
  });
  return (
    <Space orientation="vertical" size="large" className="w-full">
      <ChangePasswordPage embedded />
      <Card size="small" title={t('me.sessions')} style={{ maxWidth: 520 }}>
        <p className="mb-3">{t('me.lastLogin')}:{p.lastLoginAt ? new Date(p.lastLoginAt).toLocaleString() : '-'}</p>
        <Button danger onClick={logoutAll}>{t('me.logoutAll')}</Button>
        <div style={{ color: 'rgba(0,0,0,.45)', fontSize: 12, marginTop: 8 }}>{t('me.logoutAllTip')}</div>
      </Card>
    </Space>
  );
}

// ---------------- 证件(只读) ----------------

function DocumentsTab() {
  const { t } = useTranslation();
  const docs = useApi(() => api<EmpDoc[]>('/hr/employee-documents'), []);
  const days = (d: EmpDoc) => {
    if (d.daysLeft === null || d.daysLeft === undefined) return '-';
    if (d.daysLeft < 0) return <Tag color="error">{t('org2.docExpired')}</Tag>;
    if (d.daysLeft <= 90) return <Tag color={d.daysLeft <= 30 ? 'error' : 'warning'}>{t('org2.docDays', { n: d.daysLeft })}</Tag>;
    return t('org2.docDays', { n: d.daysLeft });
  };
  return (
    <>
      <div style={{ color: 'rgba(0,0,0,.55)', fontSize: 13 }} className="mb-3">{t('me.docsTip')}</div>
      <Table<EmpDoc>
        rowKey="id" size="small" pagination={false} loading={docs.loading} dataSource={docs.data ?? []} scroll={{ x: 640 }}
        columns={[
          { title: t('org2.docKind'), width: 130, render: (_, d) => t(`org2.docKinds.${d.kind}`) },
          { title: t('org2.docNo'), dataIndex: 'docNo', width: 160 },
          { title: t('org2.docCountry'), dataIndex: 'country', width: 100, render: (v: string | null) => v || '-' },
          { title: t('org2.docExpiresAt'), dataIndex: 'expiresAt', width: 120, render: (v: string | null) => v?.slice(0, 10) || '-' },
          { title: t('org2.docDaysLeft'), width: 120, render: (_, d) => days(d) },
        ]}
      />
    </>
  );
}

// ---------------- 通知与语言 ----------------

function NotifyTab({ p, reload }: { p: Profile; reload: () => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const { message } = App.useApp();
  const { me } = useAuth();
  const setMail = async (v: boolean) => {
    try { await api('/me/notify-prefs', { method: 'PUT', body: { todoMail: v } }); message.success(t('common.saved')); await reload(); } catch (e) { message.error((e as ApiError).message); }
  };
  const changeLang = (lang: 'zh-CN' | 'en-US') => {
    setLang(lang);
    void api('/auth/locale', { method: 'PUT', body: { locale: lang } }).catch(() => {});
  };
  return (
    <Descriptions size="small" bordered column={1} style={{ maxWidth: 620 }}
      items={[
        { key: 'mail', label: t('me.todoMail'), children: <Space orientation="vertical" size={2}><Switch checked={p.notifyPrefs.todoMail} onChange={setMail} /><span style={{ color: 'rgba(0,0,0,.45)', fontSize: 12 }}>{t('me.todoMailTip')}</span></Space> },
        { key: 'lang', label: t('me.language'), children: <Select style={{ width: 160 }} value={i18n.language as 'zh-CN' | 'en-US'} onChange={changeLang} options={[{ value: 'zh-CN', label: '中文' }, { value: 'en-US', label: 'English' }]} /> },
        { key: 'status', label: t('me.workStatus'), children: <StatusText status={me?.workStatus} note={me?.workStatusNote} size={13} /> },
      ]}
    />
  );
}

// ---------------- 头像 ----------------

/** 选图 → 居中裁成正方形 → 压到 256px JPEG(超过约 90KB 就降质量),再上传 */
async function toAvatarDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('bad image'));
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const out = Math.min(256, side);
    const canvas = document.createElement('canvas');
    canvas.width = out; canvas.height = out;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; // 透明 PNG 转 JPEG 时底色用白色
    ctx.fillRect(0, 0, out, out);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
    let q = 0.88;
    let data = canvas.toDataURL('image/jpeg', q);
    while (data.length > 90_000 && q > 0.4) { q -= 0.12; data = canvas.toDataURL('image/jpeg', q); }
    return data;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function AvatarSetting({ name }: { name: string }) {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const { me } = useAuth();
  const hasPhoto = !!useAvatarUrl(me?.id);
  const [busy, setBusy] = useState(false);

  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { message.error(t('me.avatarType')); return; }
      if (f.size > 10 * 1024 * 1024) { message.error(t('me.avatarTooBig')); return; }
      setBusy(true);
      try {
        await api('/me/avatar', { method: 'PUT', body: { dataUrl: await toAvatarDataUrl(f) } });
        await reloadAvatars();
        message.success(t('common.saved'));
      } catch (e) {
        message.error(e instanceof ApiError ? e.message : t('me.avatarType'));
      } finally {
        setBusy(false);
      }
    };
    input.click();
  };
  const reset = () => modal.confirm({
    title: t('me.avatarReset'), content: t('me.avatarResetTip'),
    onOk: async () => {
      try { await api('/me/avatar', { method: 'DELETE' }); await reloadAvatars(); message.success(t('common.saved')); } catch (e) { message.error((e as ApiError).message); }
    },
  });

  return (
    <div className="flex items-center gap-4 mb-4">
      <UserAvatar userId={me?.id} name={name} size={72} style={{ fontSize: 30 }} />
      <div>
        <div style={{ fontWeight: 600 }} className="mb-1">{t('me.avatar')}</div>
        <Space wrap>
          <Button onClick={pick} loading={busy}>{t(hasPhoto ? 'me.avatarChange' : 'me.avatarUpload')}</Button>
          {hasPhoto && <Button onClick={reset}>{t('me.avatarReset')}</Button>}
        </Space>
        <div style={{ color: 'rgba(0,0,0,.45)', fontSize: 12, marginTop: 6 }}>{t('me.avatarTip')}</div>
      </div>
    </div>
  );
}
