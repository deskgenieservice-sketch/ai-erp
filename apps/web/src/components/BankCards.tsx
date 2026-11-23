// 个人收款银行卡:列表维护(本人 / 管理员代录共用)+ 单据里的选卡下拉 + 单据详情里的卡显示
// - 本人维护:新增 / 修改 / 设默认 / 删除都要输当前密码(防冒用账号改收款卡),服务端会通知出纳
// - 管理员代录(传 userId):走 /iam/users/:userId/bank-cards,不需要本人密码
// - 每个币种一张默认卡;报销 / 借款 / 差旅新建时自动带出单据币种的默认卡,也可下拉换卡
import { Button, Checkbox, Form, Input, Modal, Popconfirm, Select, Space, Table, Tag, Tooltip, App } from 'antd';
import { WarningOutlined } from '@ant-design/icons';
import DisabledContext from 'antd/es/config-provider/DisabledContext';
import { useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api/client';
import { pickName } from '../utils/format';
import { useMasterdata } from '../utils/masterdata';
import { useApi } from '../utils/useApi';

export interface BankCard {
  id: string; currency: string; bankName: string; accountName: string; accountNo: string; bankCode: string | null;
  isDefault: boolean; remark: string | null; recentChange: boolean; label: string; updatedAt: string; isActive?: boolean;
  /** 仅单卡查询(/bank-card-options/:id)返回:卡属于谁 */
  userId?: string;
}

/** 「近期变更」提示:付款前核对 */
function RecentTag() {
  const { t } = useTranslation();
  return (
    <Tooltip title={t('bankcard.recentTip')}>
      <Tag color="orange" icon={<WarningOutlined />} style={{ marginInlineEnd: 0 }}>{t('bankcard.recent')}</Tag>
    </Tooltip>
  );
}

// ---------------- 列表维护 ----------------

export function BankCardsPanel({ userId, defaultAccountName }: { userId?: string; defaultAccountName?: string }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const self = !userId;
  const base = self ? '/me/bank-cards' : `/iam/users/${userId}/bank-cards`;
  const list = useApi(() => api<BankCard[]>(base), [base]);
  const [editing, setEditing] = useState<BankCard | 'new' | null>(null);
  const [pwdAction, setPwdAction] = useState<{ title: string; path: string } | null>(null);
  const [form] = Form.useForm();
  const [pwdForm] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const openEdit = (c: BankCard | 'new') => {
    setEditing(c);
    form.resetFields();
    form.setFieldsValue(c === 'new'
      ? { currency: 'NGN', accountName: defaultAccountName ?? '', isDefault: !(list.data ?? []).length }
      : { ...c, password: undefined });
  };

  const save = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      if (editing === 'new') await api(base, { body: v });
      else if (editing) await api(`${base}/${editing.id}`, { method: 'PUT', body: v });
      message.success(t('common.saved'));
      setEditing(null);
      await list.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  };

  /** 设默认 / 删除:本人要输密码,管理员直接执行 */
  const act = async (path: string, title: string) => {
    if (self) { pwdForm.resetFields(); setPwdAction({ title, path }); return; }
    try { await api(path, { body: {} }); message.success(t('common.saved')); await list.reload(); } catch (e) { message.error((e as ApiError).message); }
  };
  const confirmPwd = async () => {
    const v = await pwdForm.validateFields();
    try {
      await api(pwdAction!.path, { body: v });
      message.success(t('common.saved'));
      setPwdAction(null);
      await list.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2 flex-wrap">
        <span style={{ color: 'rgba(0,0,0,.55)', fontSize: 13 }}>{t(self ? 'bankcard.selfTip' : 'bankcard.adminTip')}</span>
        <Button type="primary" onClick={() => openEdit('new')}>{t('bankcard.add')}</Button>
      </div>
      <Table<BankCard>
        rowKey="id" size="small" pagination={false} loading={list.loading} dataSource={list.data ?? []} scroll={{ x: 760 }}
        locale={{ emptyText: t('bankcard.empty') }}
        columns={[
          { title: t('bankcard.currency'), dataIndex: 'currency', width: 90, render: (v: string, r) => <Space size={4}>{v}{r.isDefault && <Tag color="blue" style={{ marginInlineEnd: 0 }}>{t('bankcard.default')}</Tag>}</Space> },
          { title: t('bankcard.bankName'), dataIndex: 'bankName', render: (v: string, r) => (r.bankCode ? `${v} / ${r.bankCode}` : v) },
          { title: t('bankcard.accountName'), dataIndex: 'accountName', width: 150 },
          { title: t('bankcard.accountNo'), dataIndex: 'accountNo', width: 200, render: (v: string, r) => <Space size={4}><span style={{ fontFamily: 'monospace' }}>{v}</span>{r.recentChange && <RecentTag />}</Space> },
          {
            title: t('common.actions'), width: 200, fixed: 'right',
            render: (_: unknown, r) => (
              <Space size={0} wrap>
                <Button type="link" size="small" onClick={() => openEdit(r)}>{t('common.edit')}</Button>
                {!r.isDefault && <Button type="link" size="small" onClick={() => act(`${base}/${r.id}/default`, t('bankcard.setDefault'))}>{t('bankcard.setDefault')}</Button>}
                {self
                  ? <Button type="link" size="small" danger onClick={() => act(`${base}/${r.id}/remove`, t('common.delete'))}>{t('common.delete')}</Button>
                  : <Popconfirm title={t('bankcard.removeConfirm')} onConfirm={() => act(`${base}/${r.id}/remove`, t('common.delete'))}><Button type="link" size="small" danger>{t('common.delete')}</Button></Popconfirm>}
              </Space>
            ),
          },
        ]}
      />

      <Modal open={!!editing} title={t(editing === 'new' ? 'bankcard.add' : 'bankcard.edit')} onCancel={() => setEditing(null)} onOk={save} confirmLoading={saving} destroyOnHidden>
        <Form form={form} layout="vertical" requiredMark>
          <Form.Item name="currency" label={t('bankcard.currency')} rules={[{ required: true }]}>
            <Select showSearch optionFilterProp="label" options={(md?.currencies ?? []).map((c) => ({ value: c.code, label: `${c.code} ${pickName(c)}` }))} />
          </Form.Item>
          <Form.Item name="bankName" label={t('bankcard.bankName')} rules={[{ required: true, whitespace: true, max: 100 }]}><Input placeholder="GTBank / Zenith / 中国银行…" /></Form.Item>
          <Form.Item name="accountName" label={t('bankcard.accountName')} rules={[{ required: true, whitespace: true, max: 100 }]} extra={t('bankcard.accountNameTip')}><Input /></Form.Item>
          <Form.Item name="accountNo" label={t('bankcard.accountNo')} rules={[{ required: true }, { pattern: /^[0-9A-Za-z -]{4,40}$/, message: t('bankcard.accountNoRule') }]}><Input inputMode="numeric" /></Form.Item>
          <Form.Item name="bankCode" label={t('bankcard.bankCode')} rules={[{ max: 40 }]}><Input placeholder="SWIFT / sort code / 支行" /></Form.Item>
          <Form.Item name="remark" label={t('bankcard.remark')} rules={[{ max: 200 }]}><Input /></Form.Item>
          <Form.Item name="isDefault" valuePropName="checked"><Checkbox>{t('bankcard.makeDefault')}</Checkbox></Form.Item>
          {self && (
            <Form.Item name="password" label={t('bankcard.password')} rules={[{ required: true }]} extra={t('bankcard.passwordTip')}>
              <Input.Password autoComplete="current-password" />
            </Form.Item>
          )}
        </Form>
      </Modal>

      <Modal open={!!pwdAction} title={pwdAction?.title} onCancel={() => setPwdAction(null)} onOk={confirmPwd} destroyOnHidden>
        <Form form={pwdForm} layout="vertical">
          <Form.Item name="password" label={t('bankcard.password')} rules={[{ required: true }]} extra={t('bankcard.passwordTip')}>
            <Input.Password autoComplete="current-password" autoFocus />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

// ---------------- 单据里选卡 ----------------

/**
 * 收款银行卡下拉:列出 userId(借款人 / 报销人 / 收款员工)的有效卡。
 * - 换人后原来选的卡不属于新的人,自动清空
 * - 没选卡时自动选该币种的默认卡(没有就选任一默认卡),与服务端保存时的规则一致
 */
export function BankCardSelect({ userId, currency, value, onChange, disabled, size, status }: {
  userId?: string | null; currency?: string | null; value?: string | null; onChange?: (v: string | null, card?: BankCard) => void;
  disabled?: boolean; size?: 'small' | 'middle'; status?: 'error';
}) {
  const { t } = useTranslation();
  // 只读表单(查看单据)里不自动选卡 / 清空,只显示
  const ctxDisabled = useContext(DisabledContext);
  const off = disabled ?? ctxDisabled;
  const opts = useApi(() => (userId ? api<BankCard[]>('/bank-card-options', { query: { userId } }) : Promise.resolve([] as BankCard[])), [userId]);
  const cards = useMemo(() => opts.data ?? [], [opts.data]);

  useEffect(() => {
    if (off || opts.loading || !opts.data) return;
    if (value && !cards.some((c) => c.id === value)) { onChange?.(null); return; }
    if (!value) {
      const d = cards.find((c) => c.isDefault && c.currency === currency) ?? cards.find((c) => c.isDefault);
      if (d) onChange?.(d.id, d);
    }
    // 只在卡列表或人变化时处理;onChange 每次渲染都是新函数,不放进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, opts.loading, off]);

  return (
    <Select
      className="w-full" size={size} status={status} disabled={off} allowClear showSearch optionFilterProp="search"
      loading={opts.loading} value={value ?? undefined} placeholder={userId ? t('bankcard.pick') : t('bankcard.pickPersonFirst')}
      notFoundContent={userId ? t('bankcard.noneForPerson') : null}
      onChange={(v) => onChange?.((v as string) ?? null, cards.find((c) => c.id === v))}
      options={cards.map((c) => ({
        value: c.id, search: c.label,
        label: (
          <Space size={4}>
            <span>{c.label}</span>
            {c.isDefault && <Tag color="blue" style={{ marginInlineEnd: 0 }}>{t('bankcard.default')}</Tag>}
            {c.recentChange && <RecentTag />}
          </Space>
        ),
      }))}
    />
  );
}

/** 单据详情只读显示所选卡(含已删除的卡、近期变更提示,给出纳核对) */
export function BankCardText({ id }: { id?: string | null }) {
  const { t } = useTranslation();
  const card = useApi(() => (id ? api<BankCard>(`/bank-card-options/${id}`) : Promise.resolve(null)), [id]);
  if (!id) return null;
  if (!card.data) return <span>…</span>;
  const c = card.data;
  return (
    <Space size={4} wrap>
      <span>{c.label}</span>
      {c.isActive === false && <Tag style={{ marginInlineEnd: 0 }}>{t('bankcard.removed')}</Tag>}
      {c.recentChange && <RecentTag />}
    </Space>
  );
}
