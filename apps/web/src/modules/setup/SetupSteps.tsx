// 开通引导的六个步骤(SetupPage 按当前步骤渲染其一)
import { CheckCircleFilled, CopyOutlined, ExclamationCircleFilled, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, DatePicker, Form, Input, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { modulesForIndustries, useBizCatalog } from '../../utils/bizModules';
import { pickName } from '../../utils/format';
import { usePermMeta } from '../../utils/permRecommend';
import { useApi } from '../../utils/useApi';
import ModulePicker from '../admin/ModulePicker';
import { notifySetupChanged } from './setupApi';
import type { SetupMode, SetupStatus, TplDept } from './setupApi';

export interface StepProps {
  status: SetupStatus;
  mode: SetupMode;
  onSaved: () => void;
  onLater: () => void;
  onBack?: () => void;
}

export interface OrgRow { id: string; code: string; nameZh: string; nameEn: string; type: 'company' | 'dept'; parentId: string | null; leaderId: string | null; function?: string | null }
export interface PositionRow { id: string; code: string; nameZh: string; nameEn: string; deptId: string; roleCodes: string[] }
interface UserLite { id: string; username: string; nameZh: string; nameEn: string; deptId?: string | null }
interface RoleLite { code: string; nameZh: string; nameEn: string }

const CODE_RE = /^[A-Za-z0-9_.-]+$/;

const EMPTY: never[] = [];
/** 列表接口:加载前返回同一个空数组(effect 依赖里用 data = [] 默认值会每次渲染都变,导致无限刷新) */
export function useList<T>(fn: () => Promise<T[]>) {
  const q = useApi(fn, []);
  return { list: (q.data ?? EMPTY) as T[], reload: q.reload };
}

/** 每步底部:上一步 / 以后再做 / 保存并下一步 */
function Footer({ onBack, onLater, onSave, saving, saveText }: { onBack?: () => void; onLater: () => void; onSave: () => void; saving?: boolean; saveText?: string }) {
  const { t } = useTranslation();
  return (
    <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-3">
      {onBack && <Button onClick={onBack}>{t('bizmod.prev')}</Button>}
      <Button onClick={onLater}>{t('setup.doLater')}</Button>
      <Button type="primary" loading={saving} onClick={onSave}>{saveText ?? t('setup.saveNext')}</Button>
    </div>
  );
}

export function useErr() {
  const { message } = App.useApp();
  return (e: unknown) => { if (e instanceof ApiError) message.error(e.message); else throw e; };
}

/** 公司下的部门(含多级) */
export function deptsUnder(orgs: OrgRow[], companyId?: string) {
  if (!companyId) return [];
  const ids = new Set([companyId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const o of orgs) if (o.parentId && ids.has(o.parentId) && !ids.has(o.id)) { ids.add(o.id); grew = true; }
  }
  return orgs.filter((o) => o.type === 'dept' && ids.has(o.id));
}

// ---------------- ① 公司信息 ----------------

export function CompanyStep({ status, onSaved, onLater, onBack }: StepProps) {
  const { t } = useTranslation();
  const err = useErr();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const { list: currencies } = useList(() => api<{ code: string; nameZh: string; nameEn: string }[]>('/masterdata/currencies'));
  const co = status.company;

  useEffect(() => {
    form.setFieldsValue({
      nameZh: co?.nameZh === '本公司' ? '' : co?.nameZh, nameEn: co?.nameEn === 'Our Company' ? '' : co?.nameEn, code: co?.code,
      country: co?.country ?? undefined, baseCurrency: status.book?.baseCurrency ?? undefined,
      startPeriod: status.book?.startPeriod ? dayjs(`${status.book.startPeriod}-01`) : dayjs().startOf('month'),
    });
  }, [co, status.book, form]);

  const save = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      await api('/setup/company', { method: 'POST', body: { ...v, startPeriod: v.startPeriod.format('YYYY-MM') } });
      onSaved();
    } catch (e) { err(e); } finally { setSaving(false); }
  };

  return (
    <div className="max-w-xl">
      <Typography.Paragraph type="secondary">{t('setup.companyIntro')}</Typography.Paragraph>
      <Form form={form} layout="vertical" onValuesChange={(c) => {
        const cur = c.country && status.countries?.find((x) => x.code === String(c.country).toUpperCase())?.currency;
        if (cur) form.setFieldValue('baseCurrency', cur);
      }}>
        <Form.Item name="nameZh" label={t('org.nameZh')} rules={[{ required: true }, { max: 100 }]}><Input placeholder={t('setup.companyNamePh')} /></Form.Item>
        <Form.Item name="nameEn" label={t('org.nameEn')} rules={[{ max: 200 }]}><Input placeholder={t('setup.enOptional')} /></Form.Item>
        <Form.Item name="code" label={t('org.code')} rules={[{ pattern: CODE_RE, message: t('setup.codeFmt') }]}><Input style={{ width: 200 }} placeholder={t('setup.codeAuto')} /></Form.Item>
        <Form.Item name="country" label={t('org3.country')} extra={t('org3.countryHint')} normalize={(v) => (typeof v === 'string' ? v.toUpperCase() : v)} rules={[{ required: true }, { pattern: /^[A-Z]{2}$/, message: t('org3.countryFmt') }]}>
          <Input maxLength={2} placeholder="NG" style={{ width: 120 }} />
        </Form.Item>
        <Form.Item name="baseCurrency" label={t('setup.baseCurrency')} extra={t('setup.baseCurrencyHint')} rules={[{ required: true }]}>
          <Select showSearch style={{ width: 240 }} optionFilterProp="label" options={currencies.map((c) => ({ value: c.code, label: `${c.code} ${pickName(c)}` }))} />
        </Form.Item>
        <Form.Item name="startPeriod" label={t('setup.startPeriod')} extra={t('setup.startPeriodHint')} rules={[{ required: true }]}>
          <DatePicker picker="month" allowClear={false} />
        </Form.Item>
      </Form>
      <Footer onBack={onBack} onLater={onLater} onSave={save} saving={saving} />
    </div>
  );
}

// ---------------- ② 行业与模块 ----------------

export function ModulesStep({ status, mode, onSaved, onLater, onBack }: StepProps) {
  const { t } = useTranslation();
  const err = useErr();
  const { data: catalog } = useBizCatalog();
  const [industries, setIndustries] = useState<string[]>(status.company?.industries ?? []);
  const [modules, setModules] = useState<string[]>(status.company?.modules ?? []);
  const [saving, setSaving] = useState(false);
  const recommended = catalog ? modulesForIndustries(catalog, industries) : [];

  const changeIndustries = (next: string[]) => {
    setIndustries(next);
    // 推荐设置:行业一变就按推荐重勾;自定义设置:只标「推荐」,不替你勾
    if (mode === 'recommended' && catalog) setModules(modulesForIndustries(catalog, next));
  };

  const save = async () => {
    setSaving(true);
    try {
      await api('/setup/modules', { method: 'POST', body: { industries, modules } });
      onSaved();
    } catch (e) { err(e); } finally { setSaving(false); }
  };

  if (!catalog) return null;
  return (
    <div>
      <Typography.Paragraph type="secondary">{t(mode === 'recommended' ? 'setup.modulesIntroRec' : 'setup.modulesIntroCustom')}</Typography.Paragraph>
      <div className="mb-3 font-medium">{t('setup.pickIndustry')}</div>
      <Checkbox.Group className="!mb-4 !grid w-full gap-2 sm:grid-cols-2 lg:grid-cols-4" value={industries} onChange={(v) => changeIndustries(v as string[])}>
        {catalog.industries.map((ind) => (
          <Checkbox key={ind.key} value={ind.key} className="rounded border border-gray-200 p-2">
            <span className="font-medium">{pickName(ind)}</span>
          </Checkbox>
        ))}
      </Checkbox.Group>
      <ModulePicker catalog={catalog} value={modules} onChange={setModules} recommended={recommended} />
      <Footer onBack={onBack} onLater={onLater} onSave={save} saving={saving} />
    </div>
  );
}

// ---------------- ③ 部门 ----------------

interface DeptDraft { key: string; checked: boolean; code: string; nameZh: string; nameEn: string; function?: string | null }

export function DeptsStep({ status, mode, onSaved, onLater, onBack }: StepProps) {
  const { t } = useTranslation();
  const err = useErr();
  const { data: meta } = usePermMeta();
  const { list: orgs } = useList(() => api<OrgRow[]>('/iam/orgs'));
  const { data: tpl } = useApi(() => api<TplDept[]>('/setup/templates'), []);
  const [rows, setRows] = useState<DeptDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const existing = useMemo(() => deptsUnder(orgs, status.company?.id), [orgs, status.company?.id]);

  useEffect(() => {
    if (!tpl) return;
    setRows(mode === 'recommended'
      ? tpl.filter((d) => !d.exists).map((d) => ({ key: d.code, checked: true, code: d.code, nameZh: d.nameZh, nameEn: d.nameEn, function: d.function }))
      : []);
  }, [tpl, mode]);

  const set = (key: string, patch: Partial<DeptDraft>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => setRows((rs) => [...rs, { key: `new-${Date.now()}`, checked: true, code: '', nameZh: '', nameEn: '', function: null }]);

  const save = async () => {
    const picked = rows.filter((r) => r.checked);
    if (picked.some((r) => (r.code && !CODE_RE.test(r.code)) || !r.nameZh.trim())) { err(new ApiError(t('setup.rowIncomplete'), 400)); return; }
    if (!picked.length) { if (existing.length) onSaved(); else err(new ApiError(t('setup.needOneDept'), 400)); return; }
    setSaving(true);
    try {
      await api('/setup/depts', { method: 'POST', body: { depts: picked.map(({ code, nameZh, nameEn, function: fn }) => ({ code, nameZh, nameEn, function: fn || null })) } });
      onSaved();
    } catch (e) { err(e); } finally { setSaving(false); }
  };

  return (
    <div>
      <Typography.Paragraph type="secondary">{t(mode === 'recommended' ? 'setup.deptsIntroRec' : 'setup.deptsIntroCustom')}</Typography.Paragraph>
      {existing.length > 0 && (
        <div className="mb-3">{t('setup.existingDepts')}:{existing.map((d) => <Tag key={d.id} color="green">{pickName(d)}</Tag>)}</div>
      )}
      <Table<DeptDraft>
        size="small" rowKey="key" pagination={false} dataSource={rows} scroll={{ x: 760 }}
        locale={{ emptyText: t('setup.noNewRows') }}
        columns={[
          { width: 40, render: (_, r) => <Checkbox checked={r.checked} onChange={(e) => set(r.key, { checked: e.target.checked })} /> },
          { title: t('org.code'), width: 130, render: (_, r) => <Input size="small" value={r.code} placeholder={t('setup.codeAuto')} status={r.code && !CODE_RE.test(r.code) ? 'error' : undefined} onChange={(e) => set(r.key, { code: e.target.value.trim() })} /> },
          { title: t('org.nameZh'), render: (_, r) => <Input size="small" value={r.nameZh} onChange={(e) => set(r.key, { nameZh: e.target.value })} /> },
          { title: t('org.nameEn'), render: (_, r) => <Input size="small" value={r.nameEn} placeholder={t('setup.enOptional')} onChange={(e) => set(r.key, { nameEn: e.target.value })} /> },
          {
            title: t('setup.deptFunction'), width: 170,
            render: (_, r) => <Select size="small" allowClear style={{ width: 160 }} value={r.function ?? undefined} options={(meta?.functions ?? []).map((f) => ({ value: f.key, label: pickName(f) }))} onChange={(v) => set(r.key, { function: v ?? null })} />,
          },
        ]}
      />
      <Button className="!mt-2" icon={<PlusOutlined />} onClick={add}>{t('setup.addDept')}</Button>
      <Typography.Paragraph type="secondary" className="!mt-2 text-xs">{t('setup.deptsHint')}</Typography.Paragraph>
      <Footer onBack={onBack} onLater={onLater} onSave={save} saving={saving} />
    </div>
  );
}

// ---------------- ④ 岗位与权限 ----------------

interface PosDraft { key: string; deptId: string; checked: boolean; code: string; nameZh: string; nameEn: string; duty?: string | null; level?: string | null; roles: string[] }

export function PositionsStep({ status, mode, onSaved, onLater, onBack }: StepProps) {
  const { t } = useTranslation();
  const err = useErr();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const { data: meta } = usePermMeta();
  const { list: orgs } = useList(() => api<OrgRow[]>('/iam/orgs'));
  const { list: positions } = useList(() => api<PositionRow[]>('/iam/positions'));
  const { data: tpl } = useApi(() => api<TplDept[]>('/setup/templates'), []);
  const { list: roles } = useList(() => api<RoleLite[]>('/iam/roles'));
  const [rows, setRows] = useState<PosDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const depts = useMemo(() => deptsUnder(orgs, status.company?.id), [orgs, status.company?.id]);
  const roleName = (c: string) => pickName(roles.find((r) => r.code === c)) || c;

  useEffect(() => {
    if (!tpl || mode !== 'recommended') { setRows([]); return; }
    const taken = new Set(positions.map((x) => x.code));
    const out: PosDraft[] = [];
    for (const d of depts) {
      // 同编码的推荐部门优先,其次同职能的
      const tp = tpl.find((x) => x.code === d.code) ?? tpl.find((x) => x.function === d.function);
      for (const x of tp?.positions ?? []) {
        const code = `${d.code}-${x.code.split('-').pop()}`;
        if (taken.has(code) || positions.some((p) => p.deptId === d.id && p.nameZh === x.nameZh)) continue;
        out.push({ key: `${d.id}:${code}`, deptId: d.id, checked: true, code, nameZh: x.nameZh, nameEn: x.nameEn, duty: x.duty, level: x.level, roles: x.roles });
      }
    }
    setRows(out);
  }, [tpl, mode, depts, positions]);

  const set = (key: string, patch: Partial<PosDraft>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch, roles: patch.duty !== undefined || patch.level !== undefined ? [] : r.roles } : r)));
  const add = (deptId: string) => setRows((rs) => [...rs, { key: `new-${Date.now()}`, deptId, checked: true, code: '', nameZh: '', nameEn: '', roles: [] }]);

  const save = async () => {
    const picked = rows.filter((r) => r.checked);
    if (picked.some((r) => (r.code && !CODE_RE.test(r.code)) || !r.nameZh.trim())) { err(new ApiError(t('setup.rowIncomplete'), 400)); return; }
    if (!picked.length) { if (positions.length) onSaved(); else err(new ApiError(t('setup.needOnePosition'), 400)); return; }
    setSaving(true);
    try {
      const r = await api<{ created: number; rolesApplied: boolean }>('/setup/positions', {
        method: 'POST', body: { positions: picked.map(({ deptId, code, nameZh, nameEn, duty, level }) => ({ deptId, code, nameZh, nameEn, duty: duty || null, level: level || null })) },
      });
      if (!r.rolesApplied) message.warning(t('setup.rolesNotApplied'));
      onSaved();
    } catch (e) { err(e); } finally { setSaving(false); }
  };

  if (!depts.length) return (
    <div>
      <Alert type="warning" showIcon title={t('setup.needDeptsFirst')} />
      <Footer onBack={onBack} onLater={onLater} onSave={onBack ?? onLater} saveText={t('bizmod.prev')} />
    </div>
  );

  const opts = (list?: { key: string; nameZh: string; nameEn: string }[]) => (list ?? []).map((x) => ({ value: x.key, label: pickName(x) }));
  return (
    <div>
      <Typography.Paragraph type="secondary">{t(mode === 'recommended' ? 'setup.positionsIntroRec' : 'setup.positionsIntroCustom')}</Typography.Paragraph>
      {depts.map((d) => {
        const mine = rows.filter((r) => r.deptId === d.id);
        const have = positions.filter((p) => p.deptId === d.id);
        return (
          <Card key={d.id} size="small" className="!mb-3" title={pickName(d)} extra={<Button size="small" icon={<PlusOutlined />} onClick={() => add(d.id)}>{t('setup.addPosition')}</Button>}>
            {have.length > 0 && (
              <div className="mb-2">
                {have.map((p) => (
                  <div key={p.id} className="text-sm">
                    <CheckCircleFilled className="mr-1 text-green-600" />{pickName(p)}
                    <span className="ml-2">{p.roleCodes.length ? p.roleCodes.map((c) => <Tag key={c}>{roleName(c)}</Tag>) : <Tag color="orange">{t('setup.noRoles')}</Tag>}</span>
                  </div>
                ))}
              </div>
            )}
            {mine.length > 0 && (
              <Table<PosDraft>
                size="small" rowKey="key" pagination={false} dataSource={mine} scroll={{ x: 860 }}
                columns={[
                  { width: 40, render: (_, r) => <Checkbox checked={r.checked} onChange={(e) => set(r.key, { checked: e.target.checked })} /> },
                  { title: t('org.code'), width: 120, render: (_, r) => <Input size="small" value={r.code} placeholder={t('setup.codeAuto')} onChange={(e) => set(r.key, { code: e.target.value.trim() })} /> },
                  { title: t('org.nameZh'), width: 130, render: (_, r) => <Input size="small" value={r.nameZh} onChange={(e) => set(r.key, { nameZh: e.target.value })} /> },
                  { title: t('org.nameEn'), width: 150, render: (_, r) => <Input size="small" value={r.nameEn} placeholder={t('setup.enOptional')} onChange={(e) => set(r.key, { nameEn: e.target.value })} /> },
                  { title: t('permrec.dutyPh'), width: 140, render: (_, r) => <Select size="small" allowClear style={{ width: 130 }} value={r.duty ?? undefined} options={opts(meta?.duties)} placeholder={t('setup.auto')} onChange={(v) => set(r.key, { duty: v ?? null })} /> },
                  { title: t('setup.level'), width: 120, render: (_, r) => <Select size="small" allowClear style={{ width: 110 }} value={r.level ?? undefined} options={opts(meta?.levels)} placeholder={t('setup.auto')} onChange={(v) => set(r.key, { level: v ?? null })} /> },
                  { title: t('permrec.colRecommended'), render: (_, r) => r.roles.length ? r.roles.map((c) => <Tag key={c} color="green">{roleName(c)}</Tag>) : <span className="text-xs text-gray-400">{t('setup.rolesOnSave')}</span> },
                ]}
              />
            )}
          </Card>
        );
      })}
      <Typography.Paragraph type="secondary" className="text-xs">
        {t('setup.positionsHint')} <Typography.Link onClick={() => navigate('/admin/perm-recommend')}>{t('permrec.menu')}</Typography.Link>
      </Typography.Paragraph>
      <Footer onBack={onBack} onLater={onLater} onSave={save} saving={saving} />
    </div>
  );
}

// ---------------- ⑤ 人员 ----------------

export interface Created { name: string; username: string; tempPassword: string; role?: string }

/** 本次新建的账号与临时密码(只显示这一次) */
export function CreatedAccounts({ list }: { list: Created[] }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  if (!list.length) return null;
  // 复制成「姓名 账号 临时密码」三列,可直接贴进 Excel / 聊天发给本人
  const copy = () => navigator.clipboard?.writeText(list.map((c) => [c.name, c.username, c.tempPassword].join('\t')).join('\n'))
    .then(() => message.success(t('setup.copied'))).catch(() => undefined);
  return (
    <Alert
      type="success" showIcon className="!mb-3" title={t('setup.createdTitle')}
      action={<Button size="small" icon={<CopyOutlined />} onClick={copy}>{t('setup.copyAll')}</Button>}
      description={(
        <table className="text-sm"><tbody>
          {list.map((c) => <tr key={c.username}><td className="pr-4">{c.name}</td><td className="pr-4">{t('setup.account')}:<Typography.Text copyable>{c.username}</Typography.Text></td><td>{t('setup.tempPwd')}:<Typography.Text copyable>{c.tempPassword}</Typography.Text></td></tr>)}
        </tbody></table>
      )}
    />
  );
}

/** 三员管理账号:一键建系统 / 安全 / 审计管理员(已有人担任的跳过) */
export function ThreeAdminsCard({ status, onCreated }: { status: SetupStatus; onCreated: (rows: Created[]) => void }) {
  const { t } = useTranslation();
  const err = useErr();
  const [busy, setBusy] = useState(false);
  const admins = status.counts?.threeAdmins ?? 0;
  const make = async () => {
    setBusy(true);
    try {
      const r = await api<{ role: string; username: string; tempPassword: string }[]>('/setup/admins', { method: 'POST' });
      onCreated(r.map((x) => ({ name: t(`setup.role_${x.role}`), username: x.username, tempPassword: x.tempPassword, role: x.role })));
      notifySetupChanged();
    } catch (e) { err(e); } finally { setBusy(false); }
  };
  return (
    <Card size="small" className="!mb-3" title={t('setup.threeAdmins')}>
      <Typography.Paragraph className="!mb-2 text-sm">{t('setup.threeAdminsDesc')}</Typography.Paragraph>
      {admins >= 3
        ? <Tag color="green">{t('setup.threeAdminsDone')}</Tag>
        : <Button loading={busy} onClick={make}>{t('setup.makeAdmins', { n: 3 - admins })}</Button>}
    </Card>
  );
}

export function PeopleStep({ status, onSaved, onLater, onBack }: StepProps) {
  const { t } = useTranslation();
  const err = useErr();
  const navigate = useNavigate();
  const { list: orgs, reload: reloadOrgs } = useList(() => api<OrgRow[]>('/iam/orgs'));
  const { list: positions } = useList(() => api<PositionRow[]>('/iam/positions'));
  const { list: users, reload: reloadUsers } = useList(() => api<UserLite[]>('/masterdata/users'));
  const [leaders, setLeaders] = useState<Record<string, string | null>>({});
  const [drafts, setDrafts] = useState<Record<string, { nameZh: string; nameEn: string; positionId?: string; asLeader: boolean }>>({});
  const [created, setCreated] = useState<Created[]>([]);
  const [busy, setBusy] = useState('');
  const depts = useMemo(() => deptsUnder(orgs, status.company?.id), [orgs, status.company?.id]);

  useEffect(() => { setLeaders(Object.fromEntries(depts.map((d) => [d.id, d.leaderId]))); }, [depts]);

  const addPerson = async (deptId: string) => {
    const d = drafts[deptId];
    if (!d?.nameZh?.trim()) { err(new ApiError(t('setup.personIncomplete'), 400)); return; }
    setBusy(deptId);
    try {
      const r = await api<{ id: string; username: string; tempPassword: string }>('/setup/person', { method: 'POST', body: { ...d, deptId } });
      setCreated((c) => [...c, { name: d.nameZh, username: r.username, tempPassword: r.tempPassword }]);
      setDrafts((x) => ({ ...x, [deptId]: { nameZh: '', nameEn: '', asLeader: false } }));
      if (d.asLeader) setLeaders((l) => ({ ...l, [deptId]: r.id }));
      await Promise.all([reloadUsers(), reloadOrgs()]);
      notifySetupChanged();
    } catch (e) { err(e); } finally { setBusy(''); }
  };

  const save = async () => {
    setBusy('save');
    try {
      if (depts.length) await api('/setup/leaders', { method: 'POST', body: { items: depts.map((d) => ({ deptId: d.id, leaderId: leaders[d.id] ?? null })) } });
      onSaved();
    } catch (e) { err(e); } finally { setBusy(''); }
  };

  const userOpts = users.map((u) => ({ value: u.id, label: `${pickName(u)} (${u.username})` }));
  return (
    <div>
      <Typography.Paragraph type="secondary">{t('setup.peopleIntro')}</Typography.Paragraph>
      <ThreeAdminsCard status={status} onCreated={(rows) => { setCreated((c) => [...c, ...rows]); reloadUsers(); }} />
      <CreatedAccounts list={created} />
      {!depts.length && <Alert type="warning" showIcon className="!mb-3" title={t('setup.needDeptsFirst')} />}
      {depts.map((d) => {
        const dr = drafts[d.id] ?? { nameZh: '', nameEn: '', asLeader: false };
        const setDr = (patch: Partial<typeof dr>) => setDrafts((x) => ({ ...x, [d.id]: { ...dr, ...patch } }));
        const deptUsers = users.filter((u) => u.deptId === d.id);
        return (
          <Card key={d.id} size="small" className="!mb-3" title={pickName(d)}
            extra={leaders[d.id] ? <Tag color="green">{t('setup.hasLeader')}</Tag> : <Tag color="orange" icon={<ExclamationCircleFilled />}>{t('setup.noLeader')}</Tag>}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span>{t('org.leader')}:</span>
              <Select allowClear showSearch optionFilterProp="label" style={{ width: 240 }} value={leaders[d.id] ?? undefined} options={userOpts} onChange={(v) => setLeaders((l) => ({ ...l, [d.id]: v ?? null }))} />
              <span className="text-xs text-gray-400">{t('setup.members', { n: deptUsers.length })}</span>
            </div>
            <Space wrap>
              <Input size="small" placeholder={t('org.nameZh')} style={{ width: 120 }} value={dr.nameZh} onChange={(e) => setDr({ nameZh: e.target.value })} />
              <Input size="small" placeholder={t('setup.nameEnOpt')} style={{ width: 140 }} value={dr.nameEn} onChange={(e) => setDr({ nameEn: e.target.value })} />
              <Select size="small" allowClear placeholder={t('setup.positionAuto')} style={{ width: 150 }} value={dr.positionId} options={positions.filter((p) => p.deptId === d.id).map((p) => ({ value: p.id, label: pickName(p) }))} onChange={(v) => setDr({ positionId: v })} />
              <Checkbox checked={dr.asLeader} onChange={(e) => setDr({ asLeader: e.target.checked })}>{t('setup.asLeader')}</Checkbox>
              <Button size="small" type="primary" ghost icon={<PlusOutlined />} loading={busy === d.id} onClick={() => addPerson(d.id)}>{t('setup.addPerson')}</Button>
            </Space>
          </Card>
        );
      })}
      <Typography.Paragraph type="secondary" className="text-xs">
        {t('setup.peopleHint')} <Typography.Link onClick={() => navigate('/admin/users')}>{t('menu.users')}</Typography.Link>
      </Typography.Paragraph>
      <Footer onBack={onBack} onLater={onLater} onSave={save} saving={busy === 'save'} />
    </div>
  );
}

// ---------------- ⑥ 财务底座 ----------------

export function FinanceStep({ status, onLater, onBack, onFinish }: StepProps & { onFinish: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="max-w-3xl">
      <Typography.Paragraph type="secondary">{t('setup.financeIntro')}</Typography.Paragraph>
      <FinanceChecklist status={status} />
      <Typography.Paragraph type="secondary" className="!mt-3 text-xs">{t('setup.financeHint')}</Typography.Paragraph>
      <Footer onBack={onBack} onLater={onLater} onSave={onFinish} saveText={t('setup.finish')} />
    </div>
  );
}

/** 财务底座与基础资料清单:帐套已就绪打勾,其余都是「用到时再设」,点「去设置」打开对应页面 */
export function FinanceChecklist({ status }: { status: SetupStatus }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const m = status.company?.modules ?? [];
  const c = status.counts;
  const item = (ok: boolean | null, title: string, desc: string, path?: string, optional = false) => (
    <div className="flex items-start gap-2 border-b border-gray-100 py-2">
      {ok ? <CheckCircleFilled className="mt-1 text-green-600" /> : <ExclamationCircleFilled className={`mt-1 ${optional ? 'text-gray-400' : 'text-orange-500'}`} />}
      <div className="flex-1">
        <div className="font-medium">{title}{optional && <Tag className="!ml-2">{t('setup.optional')}</Tag>}</div>
        <div className="text-xs text-gray-500">{desc}</div>
      </div>
      {path && <Button size="small" onClick={() => navigate(path)}>{t('setup.goTo')}</Button>}
    </div>
  );
  return (
    <div>
      {item(!!status.book?.baseCurrency, t('setup.fBook'), t('setup.fBookDesc', { cur: status.book?.baseCurrency ?? '-', period: status.book?.startPeriod ?? '-' }), '/finance/settings?tab=books')}
      {item((c?.bankAccounts ?? 0) > 0, t('setup.fBank'), t('setup.fBankDesc', { n: c?.bankAccounts ?? 0 }), '/masterdata/bank-account', true)}
      {item(null, t('setup.fFx'), t('setup.fFxDesc'), '/masterdata/exchange-rate', true)}
      {item(null, t('setup.fPartner'), t('setup.fPartnerDesc'), '/masterdata/partner', true)}
      {m.includes('scm') && item(null, t('setup.fItem'), t('setup.fItemDesc'), '/masterdata/item', true)}
      {m.includes('scm') && item(null, t('setup.fWarehouse'), t('setup.fWarehouseDesc'), '/masterdata/warehouse', true)}
      {m.includes('eng_project') && item(null, t('setup.fProject'), t('setup.fProjectDesc'), '/masterdata/project', true)}
      {item(null, t('setup.fOpening'), t('setup.fOpeningDesc'), '/finance/opening', true)}
    </div>
  );
}
