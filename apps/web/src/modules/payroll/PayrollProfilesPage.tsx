// 工资档案:员工固定薪酬与税务方案维护;按档案生成工资表草稿;已审批工资表的发放与银行文件
import { PlusOutlined } from '@ant-design/icons';
import { App, Button, DatePicker, Drawer, Form, Input, InputNumber, Modal, Select, Space, Switch, Table, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError, download, Paged } from '../../api/client';
import { CatalogPicker } from '../../components/CatalogPicker';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Profile {
  id: string; userId: string; empNo: string; userName: string; userNameEn: string; deptName: string | null; deptNameEn: string | null;
  joinDate: string | null; leaveDate: string | null; taxScheme: 'NG_PAYE' | 'CN_IIT' | 'NONE'; payCurrency: string;
  basic: string; housing: string; transport: string; otherAllowance: string; annualRent: string; cnSocialEE: string; cnSpecialDeduction: string;
  pensionEnabled: boolean; nhfEnabled: boolean; tin: string | null; pensionPin: string | null; pfaName: string | null; costProjectId: string | null;
  isActive: boolean; remark: string | null;
}
interface PayrollRow { id: string; docNo: string; period: string; currency: string; netTotal: string; paidAt: string | null }
interface UserLite { id: string; nameZh: string; nameEn: string; username: string }
interface Bank { id: string; code: string; nameZh: string; nameEn: string; currency: string }
interface ProjectLite { id: string; code: string; nameZh: string; nameEn: string }

const SCHEMES = ['NG_PAYE', 'CN_IIT', 'NONE'] as const;
const CURRENCIES = ['NGN', 'CNY'];
const MONEY_FIELDS = ['basic', 'housing', 'transport', 'otherAllowance', 'annualRent', 'cnSocialEE', 'cnSpecialDeduction'] as const;
const dayOrNull = (v?: Dayjs | null) => (v ? v.format('YYYY-MM-DD') : null);

export default function PayrollProfilesPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [keyword, setKeyword] = useState('');
  const profiles = useApi(() => api<Profile[]>('/payroll/profiles', { query: { keyword } }), [keyword]);
  const approved = useApi(() => api<Paged<PayrollRow>>('/biz/payroll', { query: { status: 'approved', pageSize: 100 } }), []);
  const { data: users = [] } = useApi(() => api<UserLite[]>('/masterdata/users'), []);
  const { data: projects = [] } = useApi(() => api<ProjectLite[]>('/masterdata/projects'), []);
  const { data: banks = [] } = useApi(() => api<Bank[]>('/masterdata/bank-accounts'), []);

  const [editing, setEditing] = useState<Profile | 'new'>();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [gen, setGen] = useState<{ period: Dayjs; currency: string }>({ period: dayjs().subtract(1, 'month'), currency: 'NGN' });
  const [paying, setPaying] = useState<PayrollRow>();
  const [payForm] = Form.useForm();

  const openEdit = (p: Profile | 'new') => {
    setEditing(p);
    form.resetFields();
    form.setFieldsValue(p === 'new'
      ? { taxScheme: 'NG_PAYE', payCurrency: 'NGN', pensionEnabled: true, nhfEnabled: true, isActive: true, ...Object.fromEntries(MONEY_FIELDS.map((k) => [k, 0])) }
      : {
        ...p, joinDate: p.joinDate ? dayjs(p.joinDate) : null, leaveDate: p.leaveDate ? dayjs(p.leaveDate) : null,
        ...Object.fromEntries(MONEY_FIELDS.map((k) => [k, Number(p[k])])),
      });
  };

  const save = async () => {
    const v = await form.validateFields();
    const body = { ...v, joinDate: dayOrNull(v.joinDate), leaveDate: dayOrNull(v.leaveDate), costProjectId: v.costProjectId ?? null };
    setSaving(true);
    try {
      if (editing === 'new') await api('/payroll/profiles', { method: 'POST', body });
      else await api(`/payroll/profiles/${(editing as Profile).id}`, { method: 'PUT', body: { ...body, userId: undefined } });
      message.success(t('payroll.saved'));
      setEditing(undefined);
      void profiles.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  };

  // 税务方案决定发薪币种
  const onSchemeChange = (s: string) => {
    if (s === 'CN_IIT') form.setFieldValue('payCurrency', 'CNY');
    if (s === 'NG_PAYE') form.setFieldValue('payCurrency', 'NGN');
  };

  const generate = async () => {
    try {
      const draft = await api<Record<string, unknown> & { lines: unknown[] }>('/payroll/draft', { query: { period: gen.period.format('YYYY-MM'), currency: gen.currency } });
      if (!draft.lines.length) { message.warning(t('payroll.noLines')); return; }
      setGenOpen(false);
      navigate('/biz/payroll/new', { state: { draft } });
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };

  const pay = async () => {
    const v = await payForm.validateFields();
    try {
      await api(`/payroll/${paying!.id}/pay`, { method: 'POST', body: { paidAt: v.paidAt.format('YYYY-MM-DD'), bankAccountId: v.bankAccountId } });
      message.success(t('payroll.paid'));
      setPaying(undefined);
      void approved.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };

  const cols: ColumnsType<Profile> = [
    { title: t('payroll.empNo'), dataIndex: 'empNo', width: 110 },
    { title: t('payroll.employee'), render: (_, r) => (r.userName ? pickName({ nameZh: r.userName, nameEn: r.userNameEn }) : '') },
    { title: t('payroll.dept'), render: (_, r) => pickName({ nameZh: r.deptName ?? '', nameEn: r.deptNameEn ?? '' }) },
    { title: t('payroll.taxScheme'), dataIndex: 'taxScheme', render: (v: string) => t(`payroll.scheme.${v}`) },
    { title: t('payroll.payCurrency'), dataIndex: 'payCurrency', width: 80 },
    { title: t('payroll.basic'), dataIndex: 'basic', align: 'right', render: (v: string) => money(v) },
    { title: t('payroll.housing'), dataIndex: 'housing', align: 'right', render: (v: string) => money(v) },
    { title: t('payroll.transport'), dataIndex: 'transport', align: 'right', render: (v: string) => money(v) },
    { title: t('payroll.isActive'), dataIndex: 'isActive', width: 80, render: (v: boolean) => <Tag color={v ? 'green' : 'default'}>{v ? t('payroll.active') : t('payroll.inactive')}</Tag> },
    { title: '', width: 70, render: (_, r) => <Typography.Link onClick={() => openEdit(r)}>{t('common.edit')}</Typography.Link> },
  ];

  const approvedCols: ColumnsType<PayrollRow> = [
    { title: t('payroll.docNo'), dataIndex: 'docNo', render: (v: string, r) => <Typography.Link onClick={() => navigate(`/biz/payroll/${r.id}`)}>{v}</Typography.Link> },
    { title: t('payroll.period'), dataIndex: 'period', width: 100 },
    { title: t('payroll.currency'), dataIndex: 'currency', width: 80 },
    { title: t('payroll.netTotal'), dataIndex: 'netTotal', align: 'right', render: (v: string) => money(v) },
    { title: t('payroll.paidAt'), dataIndex: 'paidAt', render: (v: string | null) => (v ? v.slice(0, 10) : <Tag>{t('payroll.unpaid')}</Tag>) },
    {
      title: '', width: 260, render: (_, r) => (
        <Space>
          {!r.paidAt && <Typography.Link onClick={() => { setPaying(r); payForm.resetFields(); payForm.setFieldsValue({ paidAt: dayjs() }); }}>{t('payroll.pay')}</Typography.Link>}
          <Typography.Link onClick={() => download(`/payroll/${r.id}/bank-file`, `${r.docNo}.xlsx`).catch((e: ApiError) => message.error(e.message))}>{t('payroll.bankFile')}</Typography.Link>
        </Space>
      ),
    },
  ];

  const num = <InputNumber min={0} style={{ width: '100%' }} precision={2} />;

  return (
    <div>
      <Tabs
        items={[
          {
            key: 'profiles', label: t('payroll.tabProfiles'), children: (
              <>
                <Space style={{ marginBottom: 12 }} wrap>
                  <Input.Search allowClear placeholder={t('payroll.keyword')} onSearch={setKeyword} style={{ width: 240 }} />
                  <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit('new')}>{t('payroll.addProfile')}</Button>
                  <Button onClick={() => setGenOpen(true)}>{t('payroll.generate')}</Button>
                </Space>
                <Table rowKey="id" size="small" loading={profiles.loading} dataSource={profiles.data} columns={cols} pagination={{ pageSize: 20 }} scroll={{ x: 'max-content' }} />
              </>
            ),
          },
          {
            key: 'approved', label: t('payroll.tabApproved'), children: (
              <Table rowKey="id" size="small" loading={approved.loading} dataSource={approved.data?.items} columns={approvedCols} pagination={{ pageSize: 20 }} />
            ),
          },
        ]}
      />

      <Drawer
        open={!!editing} width={560} destroyOnHidden onClose={() => setEditing(undefined)}
        title={editing === 'new' ? t('payroll.addProfile') : t('payroll.editProfile')}
        extra={<Button type="primary" loading={saving} onClick={save}>{t('payroll.save')}</Button>}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="userId" label={t('payroll.employee')} rules={[{ required: true }]}>
            <CatalogPicker
              disabled={editing !== 'new'} title={t('payroll.pickUser')} placeholder={t('payroll.pickUser')}
              items={users.map((u) => ({ value: u.id, name: pickName(u), code: u.username }))}
            />
          </Form.Item>
          <Form.Item name="empNo" label={t('payroll.empNo')} rules={[{ required: true, max: 30 }]}><Input /></Form.Item>
          <Space style={{ width: '100%' }} size="middle" align="start">
            <Form.Item name="joinDate" label={t('payroll.joinDate')}><DatePicker /></Form.Item>
            <Form.Item name="leaveDate" label={t('payroll.leaveDate')}><DatePicker /></Form.Item>
          </Space>
          <Space style={{ width: '100%' }} size="middle" align="start">
            <Form.Item name="taxScheme" label={t('payroll.taxScheme')} rules={[{ required: true }]}>
              <Select style={{ width: 220 }} onChange={onSchemeChange} options={SCHEMES.map((s) => ({ value: s, label: t(`payroll.scheme.${s}`) }))} />
            </Form.Item>
            <Form.Item name="payCurrency" label={t('payroll.payCurrency')} rules={[{ required: true }]}>
              <Select style={{ width: 120 }} options={CURRENCIES.map((c) => ({ value: c, label: c }))} />
            </Form.Item>
          </Space>
          <Form.Item name="basic" label={t('payroll.basic')}>{num}</Form.Item>
          <Form.Item name="housing" label={t('payroll.housing')}>{num}</Form.Item>
          <Form.Item name="transport" label={t('payroll.transport')}>{num}</Form.Item>
          <Form.Item name="otherAllowance" label={t('payroll.otherAllowance')}>{num}</Form.Item>
          <Form.Item name="annualRent" label={t('payroll.annualRent')}>{num}</Form.Item>
          <Form.Item name="cnSocialEE" label={t('payroll.cnSocialEE')}>{num}</Form.Item>
          <Form.Item name="cnSpecialDeduction" label={t('payroll.cnSpecialDeduction')}>{num}</Form.Item>
          <Space size="large">
            <Form.Item name="pensionEnabled" label={t('payroll.pensionEnabled')} valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="nhfEnabled" label={t('payroll.nhfEnabled')} valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="isActive" label={t('payroll.isActive')} valuePropName="checked"><Switch /></Form.Item>
          </Space>
          <Form.Item name="tin" label={t('payroll.tin')}><Input maxLength={40} /></Form.Item>
          <Form.Item name="pensionPin" label={t('payroll.pensionPin')}><Input maxLength={40} /></Form.Item>
          <Form.Item name="pfaName" label={t('payroll.pfaName')}><Input maxLength={100} /></Form.Item>
          <Form.Item name="costProjectId" label={t('payroll.costProject')}>
            <CatalogPicker
              title={t('payroll.pickProject')} placeholder={t('payroll.noProject')}
              items={projects.map((p) => ({ value: p.id, name: pickName(p), code: p.code }))}
            />
          </Form.Item>
          <Form.Item name="remark" label={t('payroll.remark')}><Input.TextArea rows={2} maxLength={200} /></Form.Item>
        </Form>
      </Drawer>

      <Modal open={genOpen} title={t('payroll.generateTitle')} onCancel={() => setGenOpen(false)} onOk={generate} destroyOnHidden>
        <Space orientation="vertical" style={{ width: '100%' }}>
          <Typography.Text type="secondary">{t('payroll.generateHint')}</Typography.Text>
          <Space>
            <DatePicker picker="month" allowClear={false} value={gen.period} onChange={(v) => v && setGen({ ...gen, period: v })} />
            <Select style={{ width: 100 }} value={gen.currency} onChange={(c) => setGen({ ...gen, currency: c })} options={CURRENCIES.map((c) => ({ value: c, label: c }))} />
          </Space>
        </Space>
      </Modal>

      <Modal open={!!paying} title={t('payroll.payTitle')} onCancel={() => setPaying(undefined)} onOk={pay} destroyOnHidden>
        <Typography.Paragraph type="secondary">{t('payroll.payHint')}</Typography.Paragraph>
        <Form form={payForm} layout="vertical">
          <Form.Item name="paidAt" label={t('payroll.payDate')} rules={[{ required: true }]}><DatePicker /></Form.Item>
          <Form.Item name="bankAccountId" label={t('payroll.bankAccount')} rules={[{ required: true }]} extra={paying && !banks.some((b) => b.currency === paying.currency) ? t('payroll.noBank', { currency: paying.currency }) : undefined}>
            <Select options={banks.filter((b) => b.currency === paying?.currency).map((b) => ({ value: b.id, label: `${b.code} ${pickName(b)} · ${b.currency}` }))} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
