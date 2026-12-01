// 推荐开通:只填公司名称 + 国家 + 行业,一键装好帐套 / 模块 / 部门 / 岗位与权限(后端 POST /setup/quick);
// 装好后在 QuickDone 粘贴名单批量建人,其余基础资料「用到时再设」。全部都能在后台改(组织架构、岗位、编码规则、财务设置)。
import { CheckCircleFilled, DeleteOutlined, FileExcelOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Form, Input, Select, Space, Table, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { useBizCatalog } from '../../utils/bizModules';
import { pickName } from '../../utils/format';
import { BulkImportModal } from '../admin/BulkImportModal';
import { notifySetupChanged, type SetupStatus } from './setupApi';
import { CreatedAccounts, deptsUnder, FinanceChecklist, ThreeAdminsCard, useErr, useList, type Created, type OrgRow, type PositionRow } from './SetupSteps';

/** 常用国家排前面,其余按名称排序 */
const PINNED = ['NG', 'GH', 'GN', 'CN'];

function regionNamer(lang: string) {
  try {
    const dn = new Intl.DisplayNames([lang], { type: 'region' });
    return (code: string) => dn.of(code) ?? code;
  } catch {
    return (code: string) => code;
  }
}

// ---------------- 开通前:一页表单 ----------------

export function QuickStart({ status, onDone, onCustom, onLater }: { status: SetupStatus; onDone: () => void; onCustom: () => void; onLater: () => void }) {
  const { t, i18n } = useTranslation();
  const err = useErr();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const { data: catalog } = useBizCatalog();
  const co = status.company;

  const countryOpts = useMemo(() => {
    const name = regionNamer(i18n.language);
    const list = (status.countries ?? []).map((c) => ({ value: c.code, label: `${name(c.code)} (${c.code}) · ${c.currency}`, sortKey: name(c.code) }));
    const pinned = PINNED.map((code) => list.find((x) => x.value === code)).filter((x): x is NonNullable<typeof x> => !!x);
    const rest = list.filter((x) => !PINNED.includes(x.value)).sort((a, b) => a.sortKey.localeCompare(b.sortKey, i18n.language));
    return [...pinned, ...rest].map(({ value, label }) => ({ value, label }));
  }, [status.countries, i18n.language]);

  const submit = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      await api('/setup/quick', { method: 'POST', body: { nameZh: v.nameZh, nameEn: v.nameEn ?? '', country: v.country, industries: v.industries } });
      onDone();
    } catch (e) { err(e); } finally { setSaving(false); }
  };

  return (
    <div className="mx-auto max-w-3xl py-6">
      <Typography.Title level={3}>{t('setup.welcome')}</Typography.Title>
      <Typography.Paragraph>{t('setup.quickIntro')}</Typography.Paragraph>
      <Card>
        <Form
          form={form} layout="vertical"
          initialValues={{
            nameZh: co?.nameZh === '本公司' ? '' : co?.nameZh,
            nameEn: co?.nameEn === 'Our Company' || co?.nameEn === co?.nameZh ? '' : co?.nameEn,
            country: co?.country ?? undefined,
            industries: co?.industries?.length ? co.industries : ['general'],
          }}
        >
          <Form.Item name="nameZh" label={t('setup.companyName')} rules={[{ required: true }, { max: 100 }]}>
            <Input placeholder={t('setup.companyNamePh')} />
          </Form.Item>
          <Form.Item name="nameEn" label={t('setup.companyNameEn')} rules={[{ max: 200 }]}>
            <Input placeholder={t('setup.enOptional')} />
          </Form.Item>
          <Form.Item name="country" label={t('org3.country')} extra={t('setup.countryHint')} rules={[{ required: true }]}>
            <Select showSearch optionFilterProp="label" options={countryOpts} style={{ maxWidth: 360 }} />
          </Form.Item>
          <Form.Item name="industries" label={t('setup.pickIndustry')} rules={[{ required: true, type: 'array', min: 1 }]}>
            <Checkbox.Group className="!grid w-full gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {(catalog?.industries ?? []).map((ind) => (
                <Checkbox key={ind.key} value={ind.key} className="rounded border border-gray-200 p-2">{pickName(ind)}</Checkbox>
              ))}
            </Checkbox.Group>
          </Form.Item>
        </Form>
        <Typography.Paragraph type="secondary" className="text-xs">{t('setup.quickWhat')}</Typography.Paragraph>
        <Button type="primary" size="large" icon={<ThunderboltOutlined />} loading={saving} onClick={submit}>{t('setup.quickGo')}</Button>
      </Card>
      <div className="mt-4 flex flex-wrap gap-4 text-sm">
        <Typography.Link onClick={onCustom}>{t('setup.quickCustom')}</Typography.Link>
        <Typography.Link type="secondary" onClick={onLater}>{t('setup.mode_later')}</Typography.Link>
      </div>
    </div>
  );
}

// ---------------- 开通后:加人 + 用到再设 ----------------

export function QuickDone({ status, onChanged, onCustom, onFinish }: { status: SetupStatus; onChanged: () => void; onCustom: () => void; onFinish: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [created, setCreated] = useState<Created[]>([]);
  const c = status.counts;
  const link = (path: string, key: string) => <Button size="small" onClick={() => navigate(path)}>{t(key)}</Button>;

  return (
    <div className="mx-auto max-w-4xl py-4">
      <Alert
        type="success" showIcon icon={<CheckCircleFilled />} className="!mb-4"
        title={t('setup.quickDoneTitle', { name: pickName(status.company) })}
        description={(
          <div>
            <div className="mb-2">{t('setup.quickDoneDesc', { cur: status.book?.baseCurrency ?? '-', period: status.book?.startPeriod ?? '-', depts: c?.depts ?? 0, positions: c?.positions ?? 0 })}</div>
            <Space wrap>
              {link('/admin/orgs', 'setup.editOrgs')}
              {link('/admin/positions', 'setup.editPositions')}
              {link('/admin/code-rules', 'setup.editCodeRules')}
              {link('/finance/settings?tab=books', 'setup.editBook')}
            </Space>
          </div>
        )}
      />

      <Card size="small" className="!mb-4" title={t('setup.addPeopleTitle', { n: c?.people ?? 0 })}>
        <CreatedAccounts list={created} />
        <PastePeople status={status} onCreated={(rows) => { setCreated((x) => [...x, ...rows]); onChanged(); }} />
      </Card>

      <Card size="small" className="!mb-4" title={t('setup.laterTitle')}>
        <Typography.Paragraph type="secondary" className="text-xs">{t('setup.laterDesc')}</Typography.Paragraph>
        <FinanceChecklist status={status} />
      </Card>

      <ThreeAdminsCard status={status} onCreated={(rows) => { setCreated((x) => [...x, ...rows]); onChanged(); }} />

      <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-3">
        <Button onClick={onCustom}>{t('setup.quickCustom')}</Button>
        <Button type="primary" icon={<CheckCircleFilled />} onClick={onFinish}>{t('setup.finish')}</Button>
      </div>
    </div>
  );
}

// ---------------- 粘贴名单批量加人 ----------------

interface Row { key: string; nameZh: string; deptId?: string; positionId?: string; raw: string }

const norm = (s: string) => s.trim().toLowerCase();

/**
 * 每行一个人:「姓名 部门 岗位」,岗位可省。从 Excel 复制(Tab 分隔)或用逗号分隔最准;
 * 只用空格分隔时从行尾往前认部门 / 岗位(英文名里有空格也不怕),认不出的留空让人在表里选。
 */
function PastePeople({ status, onCreated }: { status: SetupStatus; onCreated: (rows: Created[]) => void }) {
  const { t } = useTranslation();
  const err = useErr();
  const { message } = App.useApp();
  const { list: orgs, reload: reloadOrgs } = useList(() => api<OrgRow[]>('/iam/orgs'));
  const { list: positions, reload: reloadPositions } = useList(() => api<(PositionRow & { level?: string | null })[]>('/iam/positions'));
  const depts = useMemo(() => deptsUnder(orgs, status.company?.id), [orgs, status.company?.id]);
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);

  const findDept = (tok?: string) => {
    if (!tok) return undefined;
    const k = norm(tok);
    return depts.find((d) => [d.nameZh, d.nameEn, d.code].some((n) => n && norm(n) === k))
      // 「财务」认「财务部」、「Finance」认「Finance Department」
      ?? (k.length >= 2 ? depts.find((d) => norm(d.nameZh).startsWith(k) || norm(d.nameEn).startsWith(k)) : undefined);
  };
  const findPos = (deptId?: string, tok?: string) => {
    if (!deptId || !tok) return undefined;
    const k = norm(tok);
    const mine = positions.filter((p) => p.deptId === deptId);
    return mine.find((p) => [p.nameZh, p.nameEn, p.code].some((n) => n && norm(n) === k))
      ?? (k.length >= 2 ? mine.find((p) => norm(p.nameZh).includes(k) || norm(p.nameEn).includes(k)) : undefined);
  };

  const parse = () => {
    const out: Row[] = [];
    text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
      const delimited = /[\t,，;；|]/.test(line);
      const cells = (delimited ? line.split(/[\t,，;；|]/) : line.split(/\s+/)).map((x) => x.trim()).filter(Boolean);
      let name = line; let dept: OrgRow | undefined; let pos: PositionRow | undefined;
      if (delimited) {
        name = cells[0] ?? '';
        dept = findDept(cells[1]);
        pos = findPos(dept?.id, cells[2]);
      } else {
        const n = cells.length;
        const d2 = n >= 3 ? findDept(cells[n - 2]) : undefined;
        const p2 = d2 ? findPos(d2.id, cells[n - 1]) : undefined;
        if (d2 && p2) { dept = d2; pos = p2; name = cells.slice(0, n - 2).join(' '); }
        else if (n >= 2 && (dept = findDept(cells[n - 1]))) name = cells.slice(0, n - 1).join(' ');
        // 部门认不出:中文姓名不含空格,取第一个词当姓名,部门留空让人选
        else if (n >= 2 && /[一-鿿]/.test(cells[0])) name = cells[0];
      }
      out.push({ key: `${Date.now()}-${i}`, nameZh: name, deptId: dept?.id, positionId: pos?.id, raw: line });
    });
    if (!out.length) { message.warning(t('setup.pasteEmpty')); return; }
    setRows(out);
  };

  const set = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const bad = rows.filter((r) => !r.nameZh.trim() || !r.deptId).length;

  const save = async () => {
    if (bad) { message.error(t('setup.pasteFix', { n: bad })); return; }
    setBusy(true);
    try {
      const r = await api<{ username: string; tempPassword: string; nameZh: string }[]>('/setup/people', {
        method: 'POST', body: { items: rows.map((x) => ({ nameZh: x.nameZh.trim(), deptId: x.deptId, positionId: x.positionId || null })) },
      });
      onCreated(r.map((x) => ({ name: x.nameZh, username: x.username, tempPassword: x.tempPassword })));
      message.success(t('setup.peopleCreated', { n: r.length }));
      setRows([]); setText('');
      reloadOrgs(); reloadPositions();
      notifySetupChanged();
    } catch (e) { err(e); } finally { setBusy(false); }
  };

  if (!depts.length) return <Alert type="warning" showIcon title={t('setup.needDeptsFirst')} />;

  return (
    <div>
      <Typography.Paragraph type="secondary" className="text-sm">{t('setup.pasteIntro', { depts: depts.slice(0, 3).map((d) => pickName(d)).join(t('setup.listSep')) })}</Typography.Paragraph>
      <Input.TextArea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('setup.pastePh')} aria-label={t('setup.pastePh')} />
      <Space className="!mt-2" wrap>
        <Button onClick={parse} disabled={!text.trim()}>{t('setup.pasteParse')}</Button>
        <Button icon={<FileExcelOutlined />} onClick={() => setBulkOpen(true)}>{t('setup.excelImport')}</Button>
      </Space>
      {rows.length > 0 && (
        <div className="mt-3">
          <Table<Row>
            size="small" rowKey="key" pagination={false} dataSource={rows} scroll={{ x: 640 }}
            columns={[
              { title: t('setup.personName'), render: (_, r) => <Input size="small" value={r.nameZh} status={r.nameZh.trim() ? undefined : 'error'} onChange={(e) => set(r.key, { nameZh: e.target.value })} /> },
              {
                title: t('setup.dept'), width: 200,
                render: (_, r) => <Select size="small" style={{ width: 190 }} value={r.deptId} status={r.deptId ? undefined : 'error'} placeholder={t('setup.pickDept')} options={depts.map((d) => ({ value: d.id, label: pickName(d) }))} onChange={(v) => set(r.key, { deptId: v, positionId: undefined })} />,
              },
              {
                title: t('setup.position'), width: 200,
                render: (_, r) => <Select size="small" allowClear style={{ width: 190 }} value={r.positionId} placeholder={t('setup.positionAuto')} options={positions.filter((p) => p.deptId === r.deptId).map((p) => ({ value: p.id, label: pickName(p) }))} onChange={(v) => set(r.key, { positionId: v })} />,
              },
              { width: 40, render: (_, r) => <Button size="small" type="text" danger aria-label={t('common.delete')} icon={<DeleteOutlined />} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} /> },
            ]}
          />
          <Space className="!mt-2" wrap>
            <Button type="primary" loading={busy} onClick={save}>{t('setup.pasteCreate', { n: rows.length })}</Button>
            {bad > 0 && <Typography.Text type="danger">{t('setup.pasteFix', { n: bad })}</Typography.Text>}
          </Space>
        </div>
      )}
      <BulkImportModal open={bulkOpen} onClose={() => setBulkOpen(false)} onDone={() => { reloadOrgs(); reloadPositions(); notifySetupChanged(); }} />
    </div>
  );
}
