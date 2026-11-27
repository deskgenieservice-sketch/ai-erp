// 财务设置与对接:科目设置、帐套、财务系统对接方式、主数据对照
import { DeleteOutlined, DownloadOutlined, PlusOutlined, SaveOutlined, SyncOutlined } from '@ant-design/icons';
import {
  Alert, App, Button, Card, Checkbox, Collapse, Form, Input, InputNumber, Modal, Radio, Segmented, Select, Space, Switch, Table, Tabs, Tag, Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CatalogPicker } from '../../components/CatalogPicker';
import { accountItems } from '../../utils/catalog';
import { api, ApiError, download } from '../../api/client';
import { Named, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { useTabParam } from '../../utils/useTabParam';
import { EInvoiceSettings } from './EInvoiceSettings';

type Connector = 'manual' | 'webhook' | 'kingdee' | 'yonyou' | 'sap';
interface Settings {
  accounts: Record<string, string>; projectExpenseToContractCost: boolean; enabledDocTypes: string[];
  autoApprove: boolean; autoPush: boolean; connector: Connector; webhookUrl: string; voucherWord: string; connectorConfig: Record<string, string>; reportWebhookUrl?: string;
  taxDefaults?: { sales: string; purchase: string };
  allowImpairmentReversal?: boolean;
  reportCurrency?: string;
  fxAutoFetch?: boolean; fxAlertPct?: number;
  alerts?: AlertSettings;
  budget?: { deptAction: BudgetAction; projectAction: BudgetAction; docTypes: string[] };
  /** 合同付款超额容差(合同商法):超出部分 ≤ 现行合同额 × percent%(且 ≤ maxAmount)可放行,须填超额说明 */
  contractOverpay?: { percent: number; maxAmount: number | null };
  paymentTermTemplates?: PayTermTemplate[];
}
interface AlertSettings {
  voucherFailureDays: number; cashGapWeeks: number; budgetWarnPct: number; planOverdueDays: number; planCriticalDays: number;
  reconcile: boolean; fxPending: boolean; digestAi: boolean; taxDueDays: number;
}
const DEFAULT_ALERTS: AlertSettings = { voucherFailureDays: 1, cashGapWeeks: 8, budgetWarnPct: 80, planOverdueDays: 0, planCriticalDays: 30, reconcile: true, fxPending: true, digestAi: true, taxDueDays: 7 };
type BudgetAction = 'stop' | 'warn' | 'none';
interface PayTermTemplate { code: string; name: string; terms: { term: string; percent: number; days: number }[] }
// 预算控制可检查的单据类型
const BUDGET_DOC_TYPES = ['expense_claim', 'travel_claim', 'payment_request', 'sub_settlement', 'material_issue', 'labor_timesheet', 'equipment_usage'];
interface FxFetchResult { date: string; inserted: number; updated: number; skippedManual: number; pending: string[]; missing: string[] }
interface SettingsResult {
  settings: Settings; accountKeys: (Named & { key: string; defaultCode: string })[]; docTypes: (Named & { code: string })[];
  secrets: Record<string, { env: string; set: boolean }>;
}
type Gaap = 'CAS' | 'IFRS' | 'IFRS_SME' | 'OHADA' | 'LOCAL';
type EntityType = 'legal' | 'branch' | 'pe' | 'project';
interface BookRow extends Named {
  id: string; code: string; type: 'company' | 'project'; parentId: string | null; isDefault: boolean; externalCode: string | null;
  startPeriod: string; closedPeriod: string | null; projectCode: string | null; voucherCount: number; isActive?: boolean;
  baseCurrency?: string | null; gaap?: Gaap; fiscalStartMonth?: number; jurisdiction?: string | null; entityType?: EntityType; localChart?: string | null;
}
interface AccountOption extends Named { code: string; isLeaf: boolean }
type MapKind = 'partner' | 'dept' | 'project' | 'employee';
interface MapRow { kind: MapKind; localId: string; externalCode: string }

const GAAPS: Gaap[] = ['CAS', 'IFRS', 'IFRS_SME', 'OHADA', 'LOCAL'];
const ENTITY_TYPES: EntityType[] = ['legal', 'branch', 'pe', 'project'];
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const CONNECTORS: { value: Connector; key: string }[] = [
  { value: 'manual', key: 'cManual' }, { value: 'webhook', key: 'cWebhook' },
  { value: 'kingdee', key: 'cKingdee' }, { value: 'yonyou', key: 'cYonyou' }, { value: 'sap', key: 'cSap' },
];
/** 各连接器的参数(非敏感;密码 / 密钥配在服务器环境变量) */
const CONNECTOR_FIELDS: Partial<Record<Connector, { key: string; required?: boolean; placeholder?: string }[]>> = {
  kingdee: [
    { key: 'serverUrl', required: true, placeholder: 'https://xxx.ik3cloud.com/k3cloud/' }, { key: 'acctId', required: true }, { key: 'username', required: true },
    { key: 'voucherGroup', placeholder: 'PRE001' }, { key: 'flexDept', placeholder: 'FFLEX5' }, { key: 'flexProject', placeholder: 'FFLEX9' },
    { key: 'flexPartner', placeholder: 'FFLEX6' }, { key: 'flexEmployee', placeholder: 'FFLEX7' },
  ],
  yonyou: [
    { key: 'baseUrl', placeholder: 'https://api.yonyouup.com' }, { key: 'fromAccount', required: true }, { key: 'toAccount', required: true },
    { key: 'appKey', required: true }, { key: 'enter', placeholder: 'ERP' }, { key: 'itemClass', placeholder: '00' }, { key: 'customerAccounts', placeholder: '1122,2203' },
  ],
  sap: [
    { key: 'endpointUrl', required: true, placeholder: 'https://my000000-api.s4hana.cloud.sap/sap/bc/srt/scs_ext/sap/journalentrycreaterequestconfi' },
    { key: 'username', required: true }, { key: 'baseCurrency', placeholder: 'CNY' }, { key: 'documentType', placeholder: 'SA' },
    { key: 'debtorAccounts', placeholder: '1122' }, { key: 'creditorAccounts', placeholder: '2202.01,2202.02' }, { key: 'logicalSystem', placeholder: 'AIERP' },
  ],
};
// 推送报文示例(与后端 webhook 连接器保持一致)
const SAMPLE_PAYLOAD = JSON.stringify({
  book: 'HQ', voucherNo: '记-HQ-202611-0001', date: '2026-11-19', period: '2026-11',
  lines: [
    { account: '6602.01', debit: 1000, credit: 0, aux: { dept: 'D001', project: 'PJ20260001', partner: null, employee: 'E001', contract: null } },
    { account: '2241.01', debit: 0, credit: 1000, aux: { dept: null, project: null, partner: null, employee: 'E001', contract: null } },
  ],
}, null, 2);

/** 页签 key(顺序即显示顺序,第一个为默认);顶栏搜索的子入口在 nav.tsx 登记,改动时同步 */
const TAB_KEYS = ['accounts', 'budget', 'books', 'connector', 'mapping', 'einvoice'] as const;

export default function FinanceSettingsPage() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const md = useMasterdata();
  const [tab, setTab] = useTabParam(TAB_KEYS);

  const settingsApi = useApi(() => api<SettingsResult>('/finance/settings'), []);
  const books = useApi(() => api<BookRow[]>('/finance/books'), []);
  const accounts = useApi(() => api<{ items: AccountOption[] }>('/masterdata/admin/account', { query: { pageSize: 200, status: 'active' } }), []);

  const [settings, setSettings] = useState<Settings>();
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (settingsApi.data) setSettings(settingsApi.data.settings); }, [settingsApi.data]);

  const currencyOptions = (md?.currencies ?? []).map((c) => ({ value: c.code, label: `${c.code} ${pickName(c)}` }));
  const leafItems = useMemo(() => accountItems(accounts.data?.items ?? [], (a) => a.isLeaf), [accounts.data]);
  const patch = (p: Partial<Settings>) => setSettings((s) => (s ? { ...s, ...p } : s));
  const [testing, setTesting] = useState(false);
  /** 连接测试用的是已保存的设置,改动后先保存 */
  const testConnector = async () => {
    setTesting(true);
    try {
      const r = await api<{ ok: boolean; message: string }>('/finance/connector/test', { method: 'POST' });
      if (r.ok) message.success(`${t('fin.testOk')}:${r.message}`); else message.error(`${t('fin.testFail')}:${r.message}`);
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setTesting(false); }
  };

  const [fetching, setFetching] = useState(false);
  /** 立即抓取汇率:不依赖未保存的开关 / 阈值,按服务器已保存的设置执行 */
  const fetchRates = async () => {
    setFetching(true);
    try {
      const r = await api<FxFetchResult>('/finance/fx/fetch', { method: 'POST' });
      modal.info({
        title: t('fin.fxFetchDone', { date: r.date }),
        content: (
          <Space orientation="vertical" size={4}>
            <span>{t('fin.fxFetchCounts', { inserted: r.inserted, updated: r.updated, skipped: r.skippedManual })}</span>
            {r.pending.length > 0 && <span>{t('fin.fxFetchPending')}{r.pending.join(', ')}</span>}
            {r.missing.length > 0 && <span>{t('fin.fxFetchMissing')}{r.missing.join(', ')}</span>}
          </Space>
        ),
      });
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setFetching(false);
    }
  };

  const saveSettings = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      // 自动推送依赖自动审核:关闭自动审核时一并关闭自动推送
      const tpls = settings.paymentTermTemplates ?? [];
      if (tpls.some((x) => !x.code.trim() || !x.name.trim() || x.terms.some((m) => !m.term.trim()))) { message.warning(t('fplan.tplInvalid')); setSaving(false); return; }
      await api('/finance/settings', { method: 'PUT', body: { ...settings, autoPush: settings.autoApprove && settings.autoPush } });
      message.success(t('fin.saved'));
      await settingsApi.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const saveButton = <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={saveSettings}>{t('common.save')}</Button>;

  // ---------- a) 科目设置 ----------
  const accountTab = settings && settingsApi.data && (
    <Space orientation="vertical" style={{ width: '100%' }} size="middle">
      <Table
        rowKey="key" size="small" bordered pagination={false} dataSource={settingsApi.data.accountKeys}
        columns={[
          { title: t('fin.accountItem'), width: 260, render: (_, r) => pickName(r) },
          { title: t('fin.defaultCode'), dataIndex: 'defaultCode', width: 120 },
          {
            title: t('fin.mappedAccount'),
            render: (_, r) => (
              <CatalogPicker
                style={{ width: 340 }} allowClear={false} title={t('catalog.account')} items={leafItems}
                value={settings.accounts[r.key] ?? r.defaultCode} onChange={(v) => v && patch({ accounts: { ...settings.accounts, [r.key]: v } })}
              />
            ),
          },
        ]}
      />
      <Space><Switch checked={settings.projectExpenseToContractCost} onChange={(v) => patch({ projectExpenseToContractCost: v })} /><span>{t('fin.projectCost')}</span></Space>
      <div>
        <Space><Switch checked={!!settings.allowImpairmentReversal} onChange={(v) => patch({ allowImpairmentReversal: v })} /><span>{t('fin.allowReversal')}</span></Space>
        <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('fin.allowReversalHint')}</Typography.Text></div>
      </div>
      <div>
        <div className="mb-2">{t('fin.reportCurrency')}</div>
        <Select
          showSearch optionFilterProp="label" style={{ width: 280 }} options={currencyOptions}
          value={settings.reportCurrency ?? 'USD'} onChange={(v) => patch({ reportCurrency: v })}
        />
        <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('fin.reportCurrencyHint')}</Typography.Text></div>
      </div>
      <div>
        <div className="mb-2">{t('fin.fxAuto')}</div>
        <Space wrap>
          <Switch checked={settings.fxAutoFetch ?? true} onChange={(v) => patch({ fxAutoFetch: v })} />
          <span>{t('fin.fxAutoFetch')}</span>
          <span>{t('fin.fxAlertPct')}</span>
          <InputNumber min={0.1} max={100} step={0.5} style={{ width: 100 }} addonAfter="%" value={settings.fxAlertPct ?? 5} onChange={(v) => v !== null && patch({ fxAlertPct: v })} />
          <Button icon={<SyncOutlined />} loading={fetching} onClick={fetchRates}>{t('fin.fxFetchNow')}</Button>
        </Space>
        <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('fin.fxAutoHint')}</Typography.Text></div>
        <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>Rates by <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Exchange Rate API</a></Typography.Text></div>
      </div>
      <div>
        <div className="mb-2">{t('falert.setTitle')}</div>
        <Space wrap>
          {([['voucherFailureDays', 0, 365], ['cashGapWeeks', 1, 26], ['budgetWarnPct', 1, 100], ['planOverdueDays', 0, 365], ['planCriticalDays', 0, 3650], ['taxDueDays', 0, 60]] as const).map(([k, min, max]) => (
            <Space key={k} size={4}>
              <span>{t(`falert.${k}`)}</span>
              <InputNumber min={min} max={max} precision={0} style={{ width: 90 }} value={(settings.alerts ?? DEFAULT_ALERTS)[k]} onChange={(v) => v !== null && patch({ alerts: { ...(settings.alerts ?? DEFAULT_ALERTS), [k]: v } })} />
            </Space>
          ))}
        </Space>
        <div className="mt-1">
          <Space wrap>
            {(['reconcile', 'fxPending', 'digestAi'] as const).map((k) => (
              <Space key={k} size={4}>
                <Switch checked={(settings.alerts ?? DEFAULT_ALERTS)[k]} onChange={(v) => patch({ alerts: { ...(settings.alerts ?? DEFAULT_ALERTS), [k]: v } })} />
                <span>{t(`falert.s_${k}`)}</span>
              </Space>
            ))}
          </Space>
        </div>
        <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('falert.setHint')}</Typography.Text></div>
      </div>
      <div>
        <div className="mb-2">{t('fin.docTypes')}</div>
        <Checkbox.Group
          value={settings.enabledDocTypes} onChange={(v) => patch({ enabledDocTypes: v as string[] })}
          options={settingsApi.data.docTypes.map((d) => ({ value: d.code, label: pickName(d) }))}
        />
      </div>
      <div>
        <div className="mb-2">{t('taxDoc.defaults')}</div>
        <Space wrap>
          {(['sales', 'purchase'] as const).map((side) => (
            <Select
              key={side} allowClear showSearch optionFilterProp="label" style={{ width: 280 }} placeholder={t(`taxDoc.default_${side}`)}
              value={settings.taxDefaults?.[side] || undefined}
              onChange={(v) => patch({ taxDefaults: { sales: settings.taxDefaults?.sales ?? '', purchase: settings.taxDefaults?.purchase ?? '', [side]: v ?? '' } })}
              options={(md?.taxCodes ?? []).filter((c) => c.kind === (side === 'sales' ? 'vat_output' : 'vat_input')).map((c) => ({ value: c.code, label: `${c.code} ${pickName(c)}` }))}
            />
          ))}
        </Space>
        <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('taxDoc.defaultsHint')}</Typography.Text></div>
      </div>
      <div>{saveButton}</div>
    </Space>
  );

  // ---------- a2) 预算控制与付款条件模板 ----------
  const budget = settings?.budget ?? { deptAction: 'none' as BudgetAction, projectAction: 'none' as BudgetAction, docTypes: [] as string[] };
  const patchBudget = (p: Partial<NonNullable<Settings['budget']>>) => patch({ budget: { ...budget, ...p } });
  const actionOptions = (['stop', 'warn', 'none'] as const).map((a) => ({ value: a, label: t(`fplan.act${a[0].toUpperCase()}${a.slice(1)}`) }));
  const tpls = settings?.paymentTermTemplates ?? [];
  const patchTpl = (i: number, p: Partial<PayTermTemplate>) => patch({ paymentTermTemplates: tpls.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const patchTerm = (i: number, k: number, p: Partial<PayTermTemplate['terms'][number]>) => patchTpl(i, { terms: tpls[i].terms.map((m, j) => (j === k ? { ...m, ...p } : m)) });
  const budgetTab = settings && (
    <Space orientation="vertical" style={{ width: '100%' }} size="middle">
      <div>
        <div className="mb-2"><b>{t('fplan.budgetSet')}</b></div>
        <Space wrap size="large">
          <Space><span>{t('fplan.deptAction')}</span><Select style={{ width: 120 }} value={budget.deptAction} options={actionOptions} onChange={(v) => patchBudget({ deptAction: v })} /></Space>
          <Space><span>{t('fplan.projectAction')}</span><Select style={{ width: 120 }} value={budget.projectAction} options={actionOptions} onChange={(v) => patchBudget({ projectAction: v })} /></Space>
        </Space>
        <div className="mt-2 mb-1">{t('fplan.docTypes')}</div>
        <Select
          mode="multiple" style={{ width: '100%', maxWidth: 720 }} value={budget.docTypes} onChange={(v) => patchBudget({ docTypes: v })}
          options={BUDGET_DOC_TYPES.map((x) => ({ value: x, label: t(`doctype.${x}`, { defaultValue: x }) }))}
        />
        <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('fplan.budgetSetHint')}</Typography.Text></div>
      </div>
      <div>
        <div className="mb-2"><b>{t('contract.overpayTitle')}</b></div>
        <Space wrap size="large">
          <Space><span>{t('contract.overpayPct')}</span>
            <InputNumber min={0} max={20} step={0.5} precision={2} style={{ width: 110 }} addonAfter="%" value={settings.contractOverpay?.percent ?? 1}
              onChange={(v) => v !== null && patch({ contractOverpay: { percent: v, maxAmount: settings.contractOverpay?.maxAmount ?? null } })} />
          </Space>
          <Space><span>{t('contract.overpayMax')}</span>
            <InputNumber min={0} precision={2} style={{ width: 160 }} placeholder={t('contract.overpayNoMax')} value={settings.contractOverpay?.maxAmount ?? null}
              onChange={(v) => patch({ contractOverpay: { percent: settings.contractOverpay?.percent ?? 1, maxAmount: v ?? null } })} />
          </Space>
        </Space>
        <div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('contract.overpayHint')}</Typography.Text></div>
      </div>
      <div>
        <div className="mb-1"><b>{t('fplan.tplSet')}</b></div>
        <div className="mb-2"><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('fplan.tplHint')}</Typography.Text></div>
        <Space orientation="vertical" style={{ width: '100%' }}>
          {tpls.map((tp, i) => (
            <Card
              key={i} size="small"
              title={<Space>
                <Input style={{ width: 140 }} placeholder={t('fplan.tplCode')} maxLength={30} value={tp.code} status={tp.code.trim() ? undefined : 'error'} onChange={(e) => patchTpl(i, { code: e.target.value })} />
                <Input style={{ width: 240 }} placeholder={t('fplan.tplName')} maxLength={60} value={tp.name} status={tp.name.trim() ? undefined : 'error'} onChange={(e) => patchTpl(i, { name: e.target.value })} />
              </Space>}
              extra={<Button size="small" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} onClick={() => patch({ paymentTermTemplates: tpls.filter((_, j) => j !== i) })} />}
            >
              <Table
                rowKey="_k" size="small" pagination={false} dataSource={tp.terms.map((m, k) => ({ ...m, _k: k }))}
                columns={[
                  { title: t('fplan.termName'), render: (_, m, k) => <Input size="small" maxLength={100} value={m.term} status={m.term.trim() ? undefined : 'error'} onChange={(e) => patchTerm(i, k, { term: e.target.value })} /> },
                  { title: t('fplan.termPercent'), width: 140, render: (_, m, k) => <InputNumber size="small" min={0} max={100} precision={2} value={m.percent} onChange={(v) => patchTerm(i, k, { percent: v ?? 0 })} /> },
                  { title: t('fplan.termDays'), width: 200, render: (_, m, k) => <InputNumber size="small" min={0} max={3650} precision={0} value={m.days} onChange={(v) => patchTerm(i, k, { days: v ?? 0 })} /> },
                  { title: '', width: 50, render: (_, __, k) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} onClick={() => patchTpl(i, { terms: tp.terms.filter((_x, j) => j !== k) })} /> },
                ]}
                summary={() => <Table.Summary.Row><Table.Summary.Cell index={0}>{t('common.total')}</Table.Summary.Cell><Table.Summary.Cell index={1}><Typography.Text type={Math.abs(tp.terms.reduce((a, m) => a + Number(m.percent), 0) - 100) > 0.005 ? 'warning' : undefined}>{tp.terms.reduce((a, m) => a + Number(m.percent), 0)}%</Typography.Text></Table.Summary.Cell><Table.Summary.Cell index={2} colSpan={2} /></Table.Summary.Row>}
              />
              <Button size="small" className="mt-2" icon={<PlusOutlined />} onClick={() => patchTpl(i, { terms: [...tp.terms, { term: '', percent: 0, days: 0 }] })}>{t('fplan.addTerm')}</Button>
            </Card>
          ))}
          <Button icon={<PlusOutlined />} onClick={() => patch({ paymentTermTemplates: [...tpls, { code: '', name: '', terms: [{ term: '', percent: 100, days: 0 }] }] })}>{t('fplan.addTpl')}</Button>
        </Space>
      </div>
      <div>{saveButton}</div>
    </Space>
  );

  // ---------- b) 帐套 ----------
  const [bookEditing, setBookEditing] = useState<BookRow | 'new' | null>(null);
  const [bookSaving, setBookSaving] = useState(false);
  const [bookForm] = Form.useForm();

  const openBook = (b: BookRow | 'new') => {
    bookForm.resetFields();
    if (b === 'new') bookForm.setFieldsValue({ isActive: true, gaap: 'CAS', fiscalStartMonth: 1, entityType: 'legal' });
    else bookForm.setFieldsValue({ ...b, isActive: b.isActive ?? true, baseCurrency: b.baseCurrency ?? undefined, gaap: b.gaap ?? 'CAS', fiscalStartMonth: b.fiscalStartMonth ?? 1, entityType: b.entityType ?? 'legal', jurisdiction: b.jurisdiction ?? undefined, localChart: b.localChart ?? undefined });
    setBookEditing(b);
  };

  const submitBook = async () => {
    const v = await bookForm.validateFields();
    const body = {
      code: v.code, nameZh: v.nameZh, nameEn: v.nameEn, parentId: v.parentId || undefined, externalCode: v.externalCode || undefined,
      startPeriod: v.startPeriod, closedPeriod: v.closedPeriod || null, isActive: !!v.isActive,
      baseCurrency: v.baseCurrency || null, gaap: v.gaap, fiscalStartMonth: v.fiscalStartMonth, jurisdiction: v.jurisdiction?.trim().toUpperCase() || null,
      entityType: v.entityType, localChart: v.localChart?.trim() || null,
    };
    setBookSaving(true);
    try {
      if (bookEditing === 'new') await api('/finance/books', { method: 'POST', body });
      else if (bookEditing) await api(`/finance/books/${bookEditing.id}`, { method: 'PUT', body });
      message.success(t('common.saved'));
      setBookEditing(null);
      await books.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBookSaving(false);
    }
  };

  const bookName = (id: string | null) => { const b = books.data?.find((x) => x.id === id); return b ? `${b.code} ${pickName(b)}` : '-'; };
  const bookColumns: ColumnsType<BookRow> = [
    { title: t('fin.code'), dataIndex: 'code', width: 130 },
    { title: t('fin.name'), ellipsis: true, render: (_, b) => pickName(b) },
    { title: t('fin.type'), width: 100, render: (_, b) => <Tag color={b.type === 'project' ? 'orange' : 'blue'}>{b.type === 'project' ? t('fin.project') : t('fin.company')}</Tag> },
    { title: t('fin.parent'), width: 200, ellipsis: true, render: (_, b) => bookName(b.parentId) },
    { title: t('fin.projectCode'), width: 140, render: (_, b) => b.projectCode || '-' },
    { title: t('fin.externalCode'), width: 130, render: (_, b) => b.externalCode || '-' },
    { title: t('fin.bookCurrency'), width: 90, render: (_, b) => b.baseCurrency || '-' },
    { title: t('fin.bookGaap'), width: 150, render: (_, b) => (b.gaap ? t(`fin.gaap_${b.gaap}`) : '-') },
    { title: t('fin.startPeriod'), dataIndex: 'startPeriod', width: 100 },
    { title: t('fin.closedPeriod'), width: 100, render: (_, b) => b.closedPeriod || '-' },
    { title: t('fin.voucherCount'), dataIndex: 'voucherCount', width: 90, align: 'right' },
    { title: t('common.actions'), width: 80, fixed: 'right', render: (_, b) => <Typography.Link onClick={() => openBook(b)}>{t('common.edit')}</Typography.Link> },
  ];

  const bookTab = (
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Alert type="info" showIcon title={t('fin.bookNote')} />
      <div><Button type="primary" icon={<PlusOutlined />} onClick={() => openBook('new')}>{t('fin.addBook')}</Button></div>
      <Table<BookRow> rowKey="id" size="middle" loading={books.loading} dataSource={books.data} columns={bookColumns} pagination={false} scroll={{ x: 'max-content' }} />
    </Space>
  );

  // ---------- c) 对接 ----------
  const connectorTab = settings && (
    <Space orientation="vertical" style={{ width: '100%' }} size="middle">
      <Form layout="vertical" style={{ maxWidth: 640 }}>
        <Form.Item label={t('fin.connector')}>
          <Radio.Group value={settings.connector} onChange={(e) => patch({ connector: e.target.value })}>
            <Space orientation="vertical">
              {CONNECTORS.map((c) => (
                <Radio key={c.value} value={c.value}>{t(`fin.${c.key}`)}</Radio>
              ))}
            </Space>
          </Radio.Group>
        </Form.Item>
        <Form.Item label={t('fin.webhookUrl')}>
          <Input value={settings.webhookUrl} placeholder="https://" disabled={settings.connector !== 'webhook'} onChange={(e) => patch({ webhookUrl: e.target.value })} />
        </Form.Item>
        {(CONNECTOR_FIELDS[settings.connector] ?? []).map((f) => (
          <Form.Item key={f.key} label={t(`fin.cfg.${f.key}`)} required={f.required}>
            <Input
              value={settings.connectorConfig?.[f.key] ?? ''} placeholder={f.placeholder} maxLength={500}
              onChange={(e) => patch({ connectorConfig: { ...settings.connectorConfig, [f.key]: e.target.value } })}
            />
          </Form.Item>
        ))}
        {settingsApi.data?.secrets[settings.connector] && (
          <Form.Item label={t('fin.secret')}>
            <Space wrap>
              <Typography.Text code>{settingsApi.data.secrets[settings.connector].env}</Typography.Text>
              {settingsApi.data.secrets[settings.connector].set ? <Tag color="green">{t('fin.secretSet')}</Tag> : <Tag color="orange">{t('fin.secretMissing')}</Tag>}
              {settings.connector !== 'webhook' && <Button size="small" loading={testing} onClick={testConnector}>{t('fin.testConnector')}</Button>}
            </Space>
          </Form.Item>
        )}
        <Form.Item label={t('gl.reportWebhookUrl')}>
          <Input value={settings.reportWebhookUrl ?? ''} placeholder="https://" onChange={(e) => patch({ reportWebhookUrl: e.target.value })} />
        </Form.Item>
        <Form.Item label={t('fin.autoApprove')}>
          <Switch checked={settings.autoApprove} onChange={(v) => patch(v ? { autoApprove: v } : { autoApprove: false, autoPush: false })} />
        </Form.Item>
        <Form.Item label={t('fin.autoPush')} extra={t('fin.autoPushHint')}>
          <Switch checked={settings.autoPush} disabled={!settings.autoApprove} onChange={(v) => patch({ autoPush: v })} />
        </Form.Item>
        <Form.Item label={t('fin.voucherWord')}>
          <Input value={settings.voucherWord} maxLength={4} style={{ width: 120 }} onChange={(e) => patch({ voucherWord: e.target.value })} />
        </Form.Item>
      </Form>
      <Collapse
        items={[{
          key: 'payload', label: t('fin.payloadDoc'),
          children: (
            <Space orientation="vertical" style={{ width: '100%' }}>
              <Typography.Text>{t('fin.payloadSign')}</Typography.Text>
              <pre className="m-0 p-3 rounded" style={{ background: 'rgba(0,0,0,0.04)', overflow: 'auto' }}>{SAMPLE_PAYLOAD}</pre>
            </Space>
          ),
        }]}
      />
      <div>{saveButton}</div>
    </Space>
  );

  // ---------- d) 主数据对照 ----------
  const [kind, setKind] = useState<MapKind>('partner');
  const mappings = useApi(() => api<MapRow[]>('/finance/mappings', { query: { kind } }), [kind]);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [mapSaving, setMapSaving] = useState(false);
  useEffect(() => {
    setCodes(Object.fromEntries((mappings.data ?? []).map((m) => [m.localId, m.externalCode])));
  }, [mappings.data]);

  const localRows = useMemo(() => {
    if (!md) return [];
    switch (kind) {
      case 'partner': return md.partners.map((x) => ({ id: x.id, code: x.code, name: pickName(x) }));
      case 'dept': return md.orgs.map((x) => ({ id: x.id, code: x.code, name: pickName(x) }));
      case 'project': return md.projects.map((x) => ({ id: x.id, code: x.code, name: pickName(x) }));
      default: return md.users.map((x) => ({ id: x.id, code: x.username, name: pickName(x) }));
    }
  }, [md, kind]);

  const original = useMemo(() => Object.fromEntries((mappings.data ?? []).map((m) => [m.localId, m.externalCode])), [mappings.data]);
  // 只提交有变化的行(清空 = 删除对照)
  const mapChanges = localRows.filter((r) => (codes[r.id] ?? '').trim() !== (original[r.id] ?? '')).map((r) => ({ localId: r.id, externalCode: (codes[r.id] ?? '').trim() }));

  const saveMapping = async () => {
    if (!mapChanges.length) { message.info(t('fin.noChange')); return; }
    setMapSaving(true);
    try {
      await api('/finance/mappings', { method: 'PUT', body: { kind, items: mapChanges } });
      message.success(t('fin.mapSaved', { n: mapChanges.length }));
      await mappings.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setMapSaving(false);
    }
  };

  const exportInit = async () => {
    try { await download('/finance/export/masterdata', '财务系统初始化数据.xlsx'); } catch (e) { message.error((e as ApiError).message); }
  };

  const mappingTab = (
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}>
        <Segmented<MapKind>
          value={kind} onChange={setKind}
          options={(['partner', 'dept', 'project', 'employee'] as MapKind[]).map((k) => ({ value: k, label: t(`fin.mapKind.${k}`) }))}
        />
        <Space>
          <Button icon={<DownloadOutlined />} onClick={exportInit}>{t('fin.exportInit')}</Button>
          <Button type="primary" icon={<SaveOutlined />} loading={mapSaving} disabled={!mapChanges.length} onClick={saveMapping}>{t('common.save')}</Button>
        </Space>
      </Space>
      <Table
        rowKey="id" size="small" bordered loading={mappings.loading || !md} dataSource={localRows}
        pagination={{ pageSize: 20, showSizeChanger: true, showTotal: (n) => `${t('common.total')} ${n}` }}
        columns={[
          { title: t('fin.localCode'), dataIndex: 'code', width: 200 },
          { title: t('fin.localName'), dataIndex: 'name', ellipsis: true },
          {
            title: t('fin.externalCode'), width: 260,
            render: (_, r) => <Input size="small" allowClear value={codes[r.id] ?? ''} onChange={(e) => setCodes({ ...codes, [r.id]: e.target.value })} />,
          },
        ]}
      />
    </Space>
  );

  return (
    <Card size="small" title={t('fin.title')} loading={settingsApi.loading && !settings}>
      <Tabs
        activeKey={tab} onChange={setTab}
        items={[
          { key: 'accounts', label: t('fin.tabAccounts'), children: accountTab },
          { key: 'budget', label: t('fplan.budgetSet'), children: budgetTab },
          { key: 'books', label: t('fin.tabBooks'), children: bookTab },
          { key: 'connector', label: t('fin.tabConnector'), children: connectorTab },
          { key: 'mapping', label: t('fin.tabMapping'), children: mappingTab },
          { key: 'einvoice', label: t('ngpack.einvProviderTitle'), children: <EInvoiceSettings /> },
        ]}
      />
      <Modal
        open={!!bookEditing} destroyOnHidden width={560} confirmLoading={bookSaving} onCancel={() => setBookEditing(null)} onOk={submitBook}
        title={bookEditing === 'new' ? t('fin.addBook') : t('fin.editBook')}
      >
        <Form form={bookForm} layout="vertical" preserve={false}>
          <Form.Item name="code" label={t('fin.code')} rules={[{ required: true, message: t('common.required') }]} extra={bookEditing !== 'new' ? t('fin.codeLocked') : undefined}>
            <Input disabled={bookEditing !== 'new'} />
          </Form.Item>
          <Form.Item name="nameZh" label={t('fin.nameZh')} rules={[{ required: true, message: t('common.required') }]}><Input /></Form.Item>
          <Form.Item name="nameEn" label={t('fin.nameEn')} rules={[{ required: true, message: t('common.required') }]}><Input /></Form.Item>
          <Form.Item name="parentId" label={t('fin.parent')}>
            <Select
              allowClear showSearch optionFilterProp="label" disabled={typeof bookEditing === 'object' && bookEditing?.type === 'project'}
              options={(books.data ?? []).filter((b) => b.type === 'company').map((b) => ({ value: b.id, label: `${b.code} ${pickName(b)}` }))}
            />
          </Form.Item>
          <Form.Item name="externalCode" label={t('fin.externalCode')}><Input /></Form.Item>
          <Form.Item
            name="startPeriod" label={t('fin.startPeriod')}
            rules={[{ required: true, message: t('common.required') }, { pattern: PERIOD_RE, message: t('fin.periodFmt') }]}
          >
            <Input placeholder="2026-01" />
          </Form.Item>
          <Form.Item name="closedPeriod" label={t('fin.closedPeriod')} rules={[{ pattern: PERIOD_RE, message: t('fin.periodFmt') }]}>
            <Input allowClear placeholder="2026-10" />
          </Form.Item>
          <Form.Item name="baseCurrency" label={t('fin.baseCurrency')} extra={t('fin.baseCurrencyHint')}>
            <Select allowClear showSearch optionFilterProp="label" options={currencyOptions} />
          </Form.Item>
          <Form.Item name="gaap" label={t('fin.gaap')} rules={[{ required: true, message: t('common.required') }]}>
            <Select options={GAAPS.map((g) => ({ value: g, label: t(`fin.gaap_${g}`) }))} />
          </Form.Item>
          <Form.Item name="fiscalStartMonth" label={t('fin.fiscalStartMonth')} extra={t('fin.fiscalStartMonthHint')} rules={[{ required: true, message: t('common.required') }]}>
            <Select options={Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: t('fin.fiscalMonthN', { n: i + 1 }) }))} />
          </Form.Item>
          <Form.Item
            name="jurisdiction" label={t('fin.jurisdiction')} extra={t('fin.jurisdictionHint')}
            normalize={(v) => (typeof v === 'string' ? v.toUpperCase() : v)} rules={[{ pattern: /^[A-Z]{2}$/, message: t('fin.jurisdictionFmt') }]}
          >
            <Input allowClear maxLength={2} placeholder="CN" style={{ width: 120 }} />
          </Form.Item>
          <Form.Item name="entityType" label={t('fin.entityType')} rules={[{ required: true, message: t('common.required') }]}>
            <Select options={ENTITY_TYPES.map((k) => ({ value: k, label: t(`fin.entity_${k}`) }))} />
          </Form.Item>
          <Form.Item name="localChart" label={t('fin.localChart')}><Input allowClear maxLength={50} /></Form.Item>
          <Form.Item name="isActive" label={t('fin.isActive')} valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
