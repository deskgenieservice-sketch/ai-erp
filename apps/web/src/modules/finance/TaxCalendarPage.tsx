// 税务日历:公司选择 + 公司税务档案卡(自动判断 + 依据 + 编辑)+ 截止日清单(标记已申报 / 撤销)
// 申报只是标记,不阻断任何业务流程;预警规则 tax_deadline 读同一份日历
import { WarningOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Descriptions, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { dateTime, money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

type Tri = 'auto' | 'yes' | 'no';
type Tier = 'large' | 'medium' | 'emerging' | 'none';
type FilingStatus = 'filed' | 'upcoming' | 'due_soon' | 'overdue';
interface CalItem {
  companyId: string; item: string; nameZh: string; nameEn: string; period: string; dueDate: string; status: FilingStatus; daysLeft: number;
  filing: { id: string; filedAt: string; reference: string | null; note: string | null } | null;
}
interface CalCompany { companyId: string; nameZh: string; nameEn: string; country: string | null; packAvailable: boolean; items: CalItem[] }
interface CalResult { today: string; taxDueDays: number; companies: CalCompany[] }
interface ProfileResult {
  companyId: string; packAvailable: boolean;
  profile: {
    exists: boolean; country: string | null; vatRegistered: Tri; smallCompany: Tri; professionalServices: boolean; einvoiceTier: Tri | 'large' | 'medium' | 'emerging' | 'none' | 'auto'; minEtr: Tri;
    turnoverOverride: number | null; fixedAssetsOverride: number | null; note: string | null;
    tin: string | null; rcNumber: string | null; vatNo: string | null; registeredAddress: string | null;
  };
  auto: { smallCompany: boolean; vatRegistered: boolean; einvoiceTier: Tier; minEtr: boolean } | null;
  effective: { smallCompany: boolean; vatRegistered: boolean; einvoiceTier: Tier; einvoiceFrom: string | null; minEtr: boolean; hasPayeStaff: boolean } | null;
  basis: {
    periodFrom: string; periodTo: string;
    turnover: { auto: number; override: number | null; used: number }; fixedAssets: { auto: number; override: number | null; used: number };
  } | null;
  params: { key: string; value: number | string; status: 'pending' | 'confirmed' }[];
}
interface PackLite { code: string; nameZh: string; nameEn: string }
type ProfileForm = {
  country: string; vatRegistered: Tri; smallCompany: Tri; professionalServices: boolean; einvoiceTier: string; minEtr: Tri;
  turnoverOverride: number | null; fixedAssetsOverride: number | null; note?: string;
  tin?: string; rcNumber?: string; vatNo?: string; registeredAddress?: string;
};
const STATUS_COLOR: Record<FilingStatus, string> = { filed: 'green', upcoming: 'default', due_soon: 'orange', overdue: 'red' };

export default function TaxCalendarPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const canEdit = can('finance:settings');
  const [companyId, setCompanyId] = useState<string>();
  const cal = useApi(() => api<CalResult>('/finance/country/calendar'), []);
  const packs = useApi(() => api<PackLite[]>('/finance/country/packs'), []);
  const companies = cal.data?.companies ?? [];
  const cid = companyId ?? companies.find((c) => c.packAvailable)?.companyId ?? companies[0]?.companyId;
  const current = companies.find((c) => c.companyId === cid);
  const prof = useApi(() => (cid ? api<ProfileResult>(`/finance/country/profile/${cid}`) : Promise.resolve(undefined)), [cid, cal.data]);

  const [filing, setFiling] = useState<CalItem>();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fileForm] = Form.useForm<{ reference?: string; note?: string }>();
  const [profForm] = Form.useForm<ProfileForm>();

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    try {
      await fn();
      message.success(okMsg);
      await cal.reload();
      return true;
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
      return false;
    }
  };
  const mark = async () => {
    if (!filing) return;
    const v = await fileForm.validateFields();
    setSaving(true);
    const done = await run(() => api('/finance/country/filings', { method: 'POST', body: { companyId: filing.companyId, item: filing.item, period: filing.period, reference: v.reference?.trim() || null, note: v.note?.trim() || null } }), t('ngpack.filedOk'));
    setSaving(false);
    if (done) setFiling(undefined);
  };
  const openProfile = () => {
    const p = prof.data?.profile;
    profForm.setFieldsValue({
      country: p?.country ?? packs.data?.[0]?.code ?? 'NG', vatRegistered: p?.vatRegistered ?? 'auto', smallCompany: p?.smallCompany ?? 'auto', professionalServices: p?.professionalServices ?? false,
      einvoiceTier: p?.einvoiceTier ?? 'auto', minEtr: p?.minEtr ?? 'auto', turnoverOverride: p?.turnoverOverride ?? null, fixedAssetsOverride: p?.fixedAssetsOverride ?? null, note: p?.note ?? '',
      tin: p?.tin ?? '', rcNumber: p?.rcNumber ?? '', vatNo: p?.vatNo ?? '', registeredAddress: p?.registeredAddress ?? '',
    });
    setEditing(true);
  };
  const saveProfile = async () => {
    if (!cid) return;
    const v = await profForm.validateFields();
    setSaving(true);
    const done = await run(() => api(`/finance/country/profile/${cid}`, { method: 'PUT', body: { ...v, turnoverOverride: v.turnoverOverride ?? null, fixedAssetsOverride: v.fixedAssetsOverride ?? null, note: v.note?.trim() || null, tin: v.tin?.trim() || null, rcNumber: v.rcNumber?.trim() || null, vatNo: v.vatNo?.trim() || null, registeredAddress: v.registeredAddress?.trim() || null } }), t('ngpack.saved'));
    setSaving(false);
    if (done) setEditing(false);
  };

  const triOptions = (['auto', 'yes', 'no'] as Tri[]).map((v) => ({ value: v, label: v === 'auto' ? t('ngpack.auto_') : t(`ngpack.${v}`) }));
  const tierOptions = ['auto', 'large', 'medium', 'emerging', 'none'].map((v) => ({ value: v, label: t(`ngpack.tier_${v}`) }));
  const yn = (v: boolean) => <Tag color={v ? 'blue' : 'default'}>{v ? t('ngpack.yes') : t('ngpack.no')}</Tag>;
  const triText = (v: string) => (v === 'auto' ? t('ngpack.auto_') : v === 'yes' ? t('ngpack.yes') : v === 'no' ? t('ngpack.no') : t(`ngpack.tier_${v}`));
  const p = prof.data;
  const hasPending = !!p?.params.some((x) => x.status === 'pending');

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card size="small" title={t('ngpack.calendarTitle')} extra={
        <Space>
          <span>{t('ngpack.company')}</span>
          <Select style={{ width: 240 }} value={cid} onChange={setCompanyId} options={companies.map((c) => ({ value: c.companyId, label: `${pickName(c)}${c.country ? ` (${c.country})` : ''}` }))} />
        </Space>
      }>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>{t('ngpack.calendarTip')}</Typography.Paragraph>
      </Card>

      <Card size="small" title={t('ngpack.profileTitle')} loading={prof.loading && !p} extra={canEdit && cid && <Button size="small" onClick={openProfile}>{t('ngpack.profileEdit')}</Button>}>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('ngpack.profileTip')}</Typography.Paragraph>
        {p && !p.packAvailable && <Alert type="info" showIcon title={t('ngpack.noPack')} />}
        {p?.packAvailable && p.auto && p.effective && p.basis && (
          <>
            {hasPending && <Alert className="mb-2" type="warning" showIcon icon={<WarningOutlined />} title={t('ngpack.confirmWarn')} />}
            <Table
              size="small" bordered pagination={false} rowKey="k" className="mb-2"
              columns={[
                { title: '', dataIndex: 'name', width: 190 },
                { title: t('ngpack.setting'), dataIndex: 'setting', width: 110 },
                { title: t('ngpack.auto'), dataIndex: 'auto', width: 130 },
                { title: t('ngpack.effective'), dataIndex: 'eff' },
              ]}
              dataSource={[
                { k: 'small', name: t('ngpack.smallCompany'), setting: triText(p.profile.smallCompany), auto: yn(p.auto.smallCompany), eff: yn(p.effective.smallCompany) },
                { k: 'vat', name: t('ngpack.vatRegistered'), setting: triText(p.profile.vatRegistered), auto: yn(p.auto.vatRegistered), eff: yn(p.effective.vatRegistered) },
                { k: 'einv', name: t('ngpack.einvoiceTier'), setting: triText(p.profile.einvoiceTier), auto: <Tag>{t(`ngpack.tier_${p.auto.einvoiceTier}`)}</Tag>, eff: <Space><Tag color="blue">{t(`ngpack.tier_${p.effective.einvoiceTier}`)}</Tag>{p.effective.einvoiceFrom && <span>{t('ngpack.einvFrom')} {p.effective.einvoiceFrom}</span>}</Space> },
                { k: 'etr', name: t('ngpack.minEtr'), setting: triText(p.profile.minEtr), auto: yn(p.auto.minEtr), eff: yn(p.effective.minEtr) },
              ]}
            />
            <Descriptions
              size="small" column={2} bordered title={t('ngpack.basis')}
              items={[
                { key: 'fy', label: t('ngpack.fiscalYear'), children: `${p.basis.periodFrom} ~ ${p.basis.periodTo}` },
                { key: 'ps', label: t('ngpack.professionalServices'), children: yn(p.profile.professionalServices) },
                { key: 'to', label: t('ngpack.turnover'), children: `${t('ngpack.fromBooks')} ${money(p.basis.turnover.auto)} / ${t('ngpack.override')} ${p.basis.turnover.override === null ? '-' : money(p.basis.turnover.override)} / ${t('ngpack.used')} ${money(p.basis.turnover.used)}` },
                { key: 'fa', label: t('ngpack.fixedAssets'), children: `${t('ngpack.fromBooks')} ${money(p.basis.fixedAssets.auto)} / ${t('ngpack.override')} ${p.basis.fixedAssets.override === null ? '-' : money(p.basis.fixedAssets.override)} / ${t('ngpack.used')} ${money(p.basis.fixedAssets.used)}` },
                { key: 'paye', label: t('ngpack.hasPayeStaff'), children: yn(p.effective.hasPayeStaff) },
                { key: 'tin', label: t('ngpack.tin'), children: p.profile.tin || '-' },
                { key: 'rc', label: t('ngpack.rcNumber'), children: p.profile.rcNumber || '-' },
                { key: 'vatno', label: t('ngpack.vatNo'), children: p.profile.vatNo || '-' },
                { key: 'addr', label: t('ngpack.registeredAddress'), children: p.profile.registeredAddress || '-' },
                { key: 'pm', label: t('ngpack.usedParams'), children: <Space wrap size={[4, 4]}>{p.params.map((x) => <Tag key={x.key} color={x.status === 'confirmed' ? 'green' : 'gold'}>{x.key} = {String(x.value)}</Tag>)}</Space> },
                ...(p.profile.note ? [{ key: 'note', label: t('ngpack.note'), children: p.profile.note }] : []),
              ]}
            />
          </>
        )}
      </Card>

      <Card size="small" title={t('ngpack.calendarTitle')} loading={cal.loading && !cal.data}>
        <Table<CalItem>
          rowKey={(r) => `${r.item}:${r.period}`} size="small" bordered dataSource={current?.items ?? []} pagination={{ pageSize: 30, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
          locale={{ emptyText: current && !current.packAvailable ? t('ngpack.noPack') : undefined }}
          columns={[
            { title: t('ngpack.item'), render: (_, r) => pickName(r) },
            { title: t('ngpack.period'), dataIndex: 'period', width: 100 },
            { title: t('ngpack.dueDate'), dataIndex: 'dueDate', width: 110 },
            { title: t('ngpack.daysLeft'), dataIndex: 'daysLeft', width: 80, align: 'right', render: (v: number, r) => (r.status === 'filed' ? '-' : v) },
            {
              title: t('ngpack.status'), dataIndex: 'status', width: 100,
              render: (v: FilingStatus, r) => <Tag color={STATUS_COLOR[v]} title={r.filing ? `${t('ngpack.filedAt')} ${dateTime(r.filing.filedAt)}${r.filing.reference ? ` · ${r.filing.reference}` : ''}` : undefined}>{t(`ngpack.st_${v}`)}</Tag>,
            },
            { title: t('ngpack.remark'), render: (_, r) => [r.filing?.reference, r.filing?.note].filter(Boolean).join(' / ') || '-' },
            {
              title: t('ngpack.actions'), width: 130, fixed: 'right',
              render: (_, r) => canEdit && (r.filing ? (
                <Popconfirm title={t('ngpack.undoTitle')} okText={t('common.ok')} cancelText={t('common.cancel')} onConfirm={() => void run(() => api(`/finance/country/filings/${r.filing!.id}`, { method: 'DELETE' }), t('ngpack.undoOk'))}>
                  <Typography.Link>{t('ngpack.undo')}</Typography.Link>
                </Popconfirm>
              ) : (
                <Typography.Link onClick={() => { fileForm.resetFields(); setFiling(r); }}>{t('ngpack.markFiled')}</Typography.Link>
              )),
            },
          ]}
        />
      </Card>

      <Modal open={!!filing} title={`${t('ngpack.filedTitle')}:${filing ? `${pickName(filing)} ${filing.period}` : ''}`} onCancel={() => setFiling(undefined)} onOk={() => void mark()} confirmLoading={saving} okText={t('common.ok')} cancelText={t('common.cancel')} destroyOnHidden>
        <Form form={fileForm} layout="vertical">
          <Form.Item name="reference" label={t('ngpack.reference')}><Input maxLength={100} /></Form.Item>
          <Form.Item name="note" label={t('ngpack.note')}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
        </Form>
      </Modal>

      <Modal open={editing} title={t('ngpack.profileTitle')} onCancel={() => setEditing(false)} onOk={() => void saveProfile()} confirmLoading={saving} okText={t('common.ok')} cancelText={t('common.cancel')} destroyOnHidden>
        <Form form={profForm} layout="vertical">
          <Form.Item name="country" label={t('ngpack.taxCountry')} rules={[{ required: true }]}>
            <Select options={(packs.data ?? []).map((x) => ({ value: x.code, label: `${x.code} ${pickName(x)}` }))} />
          </Form.Item>
          <Space wrap size="middle" align="start">
            <Form.Item name="smallCompany" label={t('ngpack.smallCompany')}><Select style={{ width: 120 }} options={triOptions} /></Form.Item>
            <Form.Item name="vatRegistered" label={t('ngpack.vatRegistered')}><Select style={{ width: 120 }} options={triOptions} /></Form.Item>
            <Form.Item name="minEtr" label={t('ngpack.minEtr')}><Select style={{ width: 120 }} options={triOptions} /></Form.Item>
            <Form.Item name="einvoiceTier" label={t('ngpack.einvoiceTier')}><Select style={{ width: 120 }} options={tierOptions} /></Form.Item>
          </Space>
          <Form.Item name="professionalServices" label={t('ngpack.professionalServices')} valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="turnoverOverride" label={t('ngpack.turnoverOverride')} extra={t('ngpack.overrideHint')}><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="fixedAssetsOverride" label={t('ngpack.fixedAssetsOverride')} extra={t('ngpack.overrideHint')}><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Typography.Text strong>{t('ngpack.einvSupplierInfo')}</Typography.Text>
          <Space wrap size="middle" align="start" className="mt-2">
            <Form.Item name="tin" label={t('ngpack.tin')}><Input maxLength={40} style={{ width: 180 }} /></Form.Item>
            <Form.Item name="rcNumber" label={t('ngpack.rcNumber')}><Input maxLength={40} style={{ width: 180 }} /></Form.Item>
            <Form.Item name="vatNo" label={t('ngpack.vatNo')}><Input maxLength={40} style={{ width: 180 }} /></Form.Item>
          </Space>
          <Form.Item name="registeredAddress" label={t('ngpack.registeredAddress')}><Input maxLength={300} /></Form.Item>
          <Form.Item name="note" label={t('ngpack.note')}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
