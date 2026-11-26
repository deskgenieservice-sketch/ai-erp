// ============================================================
// 通用报销单(单据页标准范式,后续所有单据照此结构写)
//  ① 工具栏:新增/编辑/取消/保存/删除/提交/撤回/打印/查看流程/AI 填单/关闭
//  ② 审批面板:当前用户有待办时出现(同意/驳回/AI 审批助手)
//  ③ 表头分组:基本信息 / 业务信息(4 列栅格,可折叠)
//  ④ 页签:费用明细(可编辑子表 + 合计行)/ 支付信息 / 审批记录
// ============================================================
import {
  ArrowDownOutlined, ArrowUpOutlined, AuditOutlined, CloseOutlined, CopyOutlined, DeleteOutlined,
  EditOutlined, InboxOutlined, PlusOutlined, PrinterOutlined, RobotOutlined, RollbackOutlined, SaveOutlined, ScanOutlined, SendOutlined,
} from '@ant-design/icons';
import {
  Alert, App, Button, Card, Col, ConfigProvider, DatePicker, Descriptions, Drawer, Form, Input, InputNumber, Modal, Row, Select, Space, Spin, Table, Tabs, Typography, Upload,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams } from 'react-router';
import { api, ApiError, upload } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { deptSelectOptions } from '../biz/BizField';
import { ApprovalTimeline } from '../../components/ApprovalTimeline';
import { ApprovePanel } from '../../components/ApprovePanel';
import { DocAttachments, DocComments, DocLinks } from '../../components/DocCollab';
import { DocSection } from '../../components/DocSection';
import { CatalogPicker, CatalogItem } from '../../components/CatalogPicker';
import { BankCard, BankCardSelect } from '../../components/BankCards';
import { DocStatusTag } from '../../components/StatusTag';
import { useLeaveGuard, useTabs, useTabTitle } from '../../layout/tabs';
import { clearPageCtx, setPageCtx } from '../../layout/pageContext';
import type { FillReport } from '../../layout/pageContext';
import { useTheme } from '../../theme/ThemeProvider';
import { money, pickName } from '../../utils/format';
import { expenseAccountItems, projectItems } from '../../utils/catalog';
import { BudgetCheckPanel } from '../finance/BudgetCheckPanel';
import { accountNeedsProject, useFxRates, useMasterdata, userLabel } from '../../utils/masterdata';

const DOC_TYPE = 'expense_claim';

interface LineRow {
  key: string;
  accountCode?: string;
  projectId?: string | null;
  costDeptId?: string | null;
  occurDate?: string | null;
  currency: string;
  amount?: number;
  /** 已保存明细的汇率(只读时显示) */
  rate?: string | number;
  description?: string | null;
  /** 发票号码(提交时查重复报销) */
  invoiceNo?: string | null;
}

interface Detail {
  id?: string;
  docNo?: string;
  docDate: string;
  companyId: string | null;
  deptId: string | null;
  claimantId: string;
  handlerId: string;
  currency: string;
  status: string;
  attachmentCount: number;
  reason?: string;
  remark?: string | null;
  payeeName?: string | null;
  payeeBank?: string | null;
  payeeAccount?: string | null;
  payeeCardId?: string | null;
  loanOffset?: string;
  lines: (Omit<LineRow, 'key' | 'amount'> & { id?: string; amount: string | number })[];
  actions?: { edit: boolean; submit: boolean; delete: boolean; withdraw: boolean; approveTaskId: string | null };
}

let keySeq = 0;
const newKey = () => `l${Date.now()}${keySeq++}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

export default function ExpenseFormPage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { closeTab, releaseTab } = useTabs();
  const { companyName } = useTheme();
  const { message, modal } = App.useApp();
  const md = useMasterdata();
  const [form] = Form.useForm();

  const [doc, setDoc] = useState<Detail | null>(null);
  const [lines, setLines] = useState<LineRow[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState(isNew);
  // 有没有未保存的填写(离开页面时提示):表单由用户改动、明细增删改都算;加载 / 保存后清零
  const dirtyRef = useRef(false);
  const baseLines = useRef<LineRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [flowOpen, setFlowOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [version, setVersion] = useState(0);

  useTabTitle(doc?.docNo ? `${t('expense.title')} ${doc.docNo}` : t('expense.title'));

  const load = useCallback(async () => {
    try {
      const d = id ? await api<Detail>(`/expense/claims/${id}`) : await api<Detail>('/expense/claims/defaults');
      setDoc(d);
      const ls = d.lines.map((l) => ({ ...l, key: l.id ?? newKey(), amount: Number(l.amount) }));
      setLines(ls);
      baseLines.current = ls;
      dirtyRef.current = false;
      setEditing(!id);
      setVersion((v) => v + 1);
    } catch (e) {
      message.error((e as ApiError).message);
    }
  }, [id, form, message]);

  useEffect(() => { void load(); }, [load]);

  // Form 挂载后再回填(加载期间渲染的是 Spin,Form 尚未挂载)
  const ready = Boolean(doc && md);
  useEffect(() => {
    if (!ready || !doc) return;
    form.resetFields();
    form.setFieldsValue({ ...doc, docDate: dayjs(doc.docDate), payeeUserId: null });
    // 收款卡属于谁:新建默认是报销人本人;已有单据按所选卡反查(卡的主人才有下拉选项)
    if (doc.payeeCardId) {
      if (!id) form.setFieldsValue({ payeeUserId: doc.claimantId });
      else void api<BankCard>(`/bank-card-options/${doc.payeeCardId}`).then((c) => form.setFieldsValue({ payeeUserId: c.userId ?? null })).catch(() => {});
    }
  }, [ready, doc, form]);

  // —— 计算 ——
  const docDate = Form.useWatch('docDate', form);
  const fx = useFxRates(docDate);
  // 编辑中按报销日期取汇率预览;只读时显示保存时的汇率
  const rateOf = useCallback((l: LineRow) => Number(!editing && l.rate !== undefined ? l.rate : fx?.get(l.currency)?.rate ?? 0), [fx, editing]);
  const baseOf = useCallback((l: LineRow) => round2((l.amount ?? 0) * rateOf(l)), [rateOf]);
  const total = useMemo(() => round2(lines.reduce((s, l) => s + baseOf(l), 0)), [lines, baseOf]);
  const loanOffset = Number(doc?.loanOffset ?? 0);

  // —— 明细操作 ——
  useEffect(() => {
    if (baseLines.current && lines !== baseLines.current) dirtyRef.current = true;
  }, [lines]);

  const patchLine = (key: string, patch: Partial<LineRow>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = () => setLines((ls) => [...ls, { key: newKey(), currency: 'CNY', costDeptId: form.getFieldValue('deptId') }]);
  const copyLines = () => setLines((ls) => [...ls, ...ls.filter((l) => selected.includes(l.key)).map((l) => ({ ...l, key: newKey() }))]);
  const removeLines = () => { setLines((ls) => ls.filter((l) => !selected.includes(l.key))); setSelected([]); };
  const move = (dir: -1 | 1) => setLines((ls) => {
    const arr = [...ls];
    const idxs = arr.map((l, i) => (selected.includes(l.key) ? i : -1)).filter((i) => i >= 0);
    const order = dir === -1 ? idxs : idxs.reverse();
    for (const i of order) {
      const j = i + dir;
      if (j < 0 || j >= arr.length || selected.includes(arr[j].key)) continue;
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  });

  // —— AI 助手:登记本页上下文,让助手能在报销单上对话式填单、检查缺项、回答时结合本单 ——
  const [lastFill, setLastFill] = useState<{ at: number; filled: number; missing: string[] } | null>(null);
  /** 必填但还空着的项(表头 + 明细),与保存 / 提交时的校验同口径 */
  const missingOf = (ls: LineRow[]) => {
    const v = form.getFieldsValue(true) as Record<string, unknown>;
    const miss: string[] = [];
    if (!v.deptId) miss.push(t('expense.dept'));
    if (!v.claimantId) miss.push(t('expense.claimant'));
    if (v.attachmentCount === null || v.attachmentCount === undefined) miss.push(t('expense.attachments'));
    if (!String(v.reason ?? '').trim()) miss.push(t('expense.reason'));
    if (!ls.length) miss.push(t('aia.expenseLines'));
    ls.forEach((l, i) => {
      if (!l.accountCode) miss.push(`${t('aia.lineN', { n: i + 1 })}${t('expense.line.subject')}`);
      if (!(Number(l.amount) > 0)) miss.push(`${t('aia.lineN', { n: i + 1 })}${t('expense.line.amount')}`);
      if (!l.projectId && accountNeedsProject(md, l.accountCode)) miss.push(`${t('aia.lineN', { n: i + 1 })}${t('expense.line.project')}`);
    });
    return miss;
  };
  /**
   * 对话式填单:发票图片 / PDF 逐张识别成明细(重复报销会提示);文字交给报销解析,拆成明细并补事由。
   * 只追加明细、不改已有明细;事由已填时不覆盖(onlyEmpty 或用户没说要改)
   */
  const autoFill = async (files: File[], text: string, opts: { onlyEmpty?: boolean } = {}): Promise<FillReport> => {
    const report: FillReport = { filled: [], lines: 0, ambiguous: [], missing: [], skipped: [], warnings: [], highlighted: false };
    const deptId = form.getFieldValue('deptId') as string | undefined;
    const add: LineRow[] = [];
    for (const f of files) {
      if (!/^image\/|pdf$/.test(f.type) && !/\.(pdf|jpe?g|png|webp)$/i.test(f.name)) { report.warnings.push(t('aia.expenseOnlyInvoice', { name: f.name })); continue; }
      const r = await upload<InvoiceResult>('/ai/invoice/recognize', f);
      if (r.duplicate) report.warnings.push(t('aia.invoiceDup', { no: r.invoice.invoiceNo ?? f.name, doc: r.duplicate.docNo }));
      if (r.line) add.push({ ...r.line, accountCode: r.line.accountCode ?? undefined, key: newKey(), costDeptId: deptId });
    }
    if (text.trim()) {
      const r = await api<{ reason: string; lines: ParsedLine[] }>('/ai/expense/parse', { body: { text: text.slice(0, 4000) } });
      add.push(...r.lines.map((l) => ({ ...l, key: newKey(), costDeptId: deptId })));
      const cur = String(form.getFieldValue('reason') ?? '').trim();
      if (r.reason && (!cur || !opts.onlyEmpty) && r.reason !== cur) {
        form.setFieldValue('reason', r.reason.slice(0, 100));
        dirtyRef.current = true;
        report.filled.push(`${t('expense.reason')}:${r.reason}`);
      }
    }
    const next = [...lines, ...add];
    if (add.length) setLines(next);
    report.lines = add.length;
    report.missing = missingOf(next);
    return report;
  };
  useEffect(() => {
    if (!doc || !md) return;
    const name = t('expense.title');
    setPageCtx({
      title: `${name}${doc.docNo ? ` ${doc.docNo}` : ''}${editing ? `(${isNew ? t('aia.ctxNew') : t('aia.ctxEditing')})` : ''}`,
      docType: DOC_TYPE, fillable: editing,
      // 助手面板里选了文件 / 写了说明再点「开始识别」:直接识别填入,结果回到助手里报告
      openFill: (files, text) => {
        void autoFill(files ?? [], text ?? '')
          .then((r) => {
            setLastFill({ at: Date.now(), filled: r.filled.length + r.lines, missing: r.missing });
            // 采纳统计:识别结果已填入报销单
            if (r.filled.length || r.lines) void api('/ai/adopt', { body: { kind: 'fill', docType: DOC_TYPE } }).catch(() => undefined);
          })
          .catch((e: ApiError) => message.error(e.message));
      },
      autoFill,
      missing: () => missingOf(lines),
      lastFill: lastFill ?? undefined,
      summary: () => {
        const v = form.getFieldsValue(true) as Record<string, unknown>;
        const acc = (code?: string) => (code ? `${code} ${pickName(md.expenseAccounts.find((a) => a.code === code))}` : '-');
        return [
          `单据:${name}${doc.docNo ? ` ${doc.docNo}` : ''};状态:${t(`doc.status.${doc.status}`, { defaultValue: doc.status })}${editing ? (isNew ? '(新建中)' : '(编辑中)') : ''}`,
          `事由:${String(v.reason ?? '') || '-'};附件张数:${v.attachmentCount ?? '-'};合计(本位币):${total}`,
          `明细 ${lines.length} 行:${lines.slice(0, 30).map((l, i) => `#${i + 1} ${acc(l.accountCode)} ${l.amount ?? '-'} ${l.currency} ${l.occurDate ?? ''} ${l.description ?? ''}`).join(';')}`,
          (() => { const m = missingOf(lines); return m.length ? `必填未填:${m.join('、')}` : '必填项已填齐'; })(),
        ].join('\n').slice(0, 5500);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, md, editing, lines, lastFill, total, version]);
  useEffect(() => () => clearPageCtx(DOC_TYPE), []);

  // —— 保存 / 提交 / 撤回 / 删除 ——
  const buildPayload = async () => {
    await form.validateFields();
    const v = form.getFieldsValue(true);
    if (!lines.length) throw new ApiError(t('doc.lineInvalid', { row: 1, field: t('expense.line.subject') }), 400);
    lines.forEach((l, i) => {
      const missing = !l.accountCode ? 'subject' : !l.currency ? 'currency' : !(Number(l.amount) > 0) ? 'amount' : null;
      if (missing) throw new ApiError(t('doc.lineInvalid', { row: i + 1, field: t(`expense.line.${missing}`) }), 400);
    });
    return {
      docDate: (v.docDate as Dayjs).format('YYYY-MM-DD'),
      deptId: v.deptId,
      claimantId: v.claimantId,
      attachmentCount: v.attachmentCount ?? 0,
      reason: v.reason,
      remark: v.remark || null,
      payeeName: v.payeeName || null,
      payeeBank: v.payeeBank || null,
      payeeAccount: v.payeeAccount || null,
      payeeCardId: v.payeeCardId || null,
      lines: lines.map((l) => ({
        accountCode: l.accountCode, projectId: l.projectId || null, costDeptId: l.costDeptId || null,
        occurDate: l.occurDate || null, currency: l.currency, amount: Number(l.amount), description: l.description || null, invoiceNo: l.invoiceNo || null,
      })),
    };
  };

  /** 只保存不跳转,返回单据 id(离开拦截里也用它) */
  const persist = async (silent: boolean): Promise<string | undefined> => {
    const body = await buildPayload();
    let docId = id;
    if (isNew) {
      const r = await api<{ id: string }>('/expense/claims', { body });
      docId = r.id;
    } else {
      await api(`/expense/claims/${id}`, { method: 'PUT', body });
    }
    if (!silent) message.success(t('common.saved'));
    baseLines.current = lines;
    dirtyRef.current = false;
    return docId;
  };

  /** 保存,返回单据 id */
  const save = async (silent = false): Promise<string | undefined> => {
    setBusy('save');
    try {
      const docId = await persist(silent);
      if (isNew) {
        closeTab(pathname, true);
        navigate(`/expense/claims/${docId}`, { replace: true });
      } else {
        await load();
      }
      return docId;
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  const [ccOpen, setCcOpen] = useState(false);
  const [ccUserIds, setCcUserIds] = useState<string[]>([]);

  /** 提交审批:可选抄送人;编辑中的单据先保存 */
  const submit = async () => {
    const docId = editing ? await save(true) : id;
    if (!docId) return;
    setBusy('submit');
    try {
      const r = await api<{ warnings?: string[] } | undefined>(`/expense/claims/${docId}/submit`, { body: { ccUserIds } });
      message.success(t('doc.submitted'));
      // 预算「提醒」模式:已提交,逐条提示超支情况
      if (Array.isArray(r?.warnings) && r.warnings.length) {
        modal.warning({ title: t('fplan.warnTitle'), content: <div><div>{t('fplan.warnHint')}</div>{r.warnings.map((w, i) => <div key={i}>· {w}</div>)}</div> });
      }
      releaseTab(pathname);
      setCcOpen(false);
      setCcUserIds([]);
      if (docId === id) await load();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  // 离开拦截:报销单没有暂存稿,「保存为未完成」= 按草稿状态保存单据(必填项要填齐,否则留在本页)
  useLeaveGuard(editing ? {
    isDirty: () => dirtyRef.current,
    saveDraft: async () => {
      try {
        const docId = await persist(false);
        return docId ? `/expense/claims/${docId}` : undefined;
      } catch (e) {
        if (e instanceof ApiError) message.error(e.message);
        return undefined;
      }
    },
  } : null);

  const withdraw = () => modal.confirm({
    title: t('common.withdraw'),
    content: t('doc.withdrawConfirm'),
    onOk: async () => {
      try {
        await api(`/expense/claims/${id}/withdraw`, { method: 'POST' });
        message.success(t('doc.withdrawn'));
        await load();
      } catch (e) {
        message.error((e as ApiError).message);
      }
    },
  });

  const remove = () => modal.confirm({
    title: t('common.delete'),
    content: t('common.confirmDelete'),
    okButtonProps: { danger: true },
    onOk: async () => {
      try {
        await api(`/expense/claims/${id}`, { method: 'DELETE' });
        message.success(t('common.deleted'));
        dirtyRef.current = false;
        closeTab(pathname);
        navigate('/expense/claims');
      } catch (e) {
        message.error((e as ApiError).message);
      }
    },
  });

  if (!doc || !md) return <Card><Spin /></Card>;

  const a = doc.actions;
  const deptOptions = md.orgs.filter((o) => o.type === 'dept').map((o) => ({ value: o.id, label: pickName(o) }));
  const userOptions = md.users.map((u) => ({ value: u.id, label: userLabel(u, md) }));
  const handler = md.users.find((u) => u.id === doc.handlerId);
  const company = md.orgs.find((o) => o.id === doc.companyId);
  const baseCur = md.currencies.find((c) => c.isBase);

  // —— 明细表列 ——
  const ro = !editing;
  const cols: ColumnsType<LineRow> = [
    { title: t('common.seq'), width: 56, align: 'center', render: (_, __, i) => i + 1 },
    {
      title: <Req>{t('expense.line.subject')}</Req>, width: 210, dataIndex: 'accountCode',
      render: (v, r) => ro ? (v ? `${v} ${pickName(md.expenseAccounts.find((s) => s.code === v))}` : '')
        : <CatalogPicker size="small" title={t('catalog.expenseAccount')} items={expenseAccountItems(md)} value={v ?? null} status={v ? undefined : 'error'} onChange={(x) => patchLine(r.key, { accountCode: x ?? undefined })} />,
    },
    {
      title: t('expense.line.project'), width: 200, dataIndex: 'projectId',
      render: (v, r) => ro ? pickName(md.projects.find((p) => p.id === v))
        // 科目按项目核算(如合同履约成本各明细)时项目必填:先标红提示,提交时由后端拦截(草稿可不填)
        : <CatalogPicker size="small" title={t('catalog.project')} items={projectItems(md)} value={v ?? null}
          status={!v && accountNeedsProject(md, r.accountCode) ? 'error' : undefined}
          onChange={(x) => patchLine(r.key, { projectId: x })} />,
    },
    {
      title: t('expense.line.costDept'), width: 150, dataIndex: 'costDeptId',
      render: (v, r) => ro ? pickName(md.orgs.find((o) => o.id === v))
        : <Select size="small" className="w-full" allowClear value={v ?? undefined} onChange={(x) => patchLine(r.key, { costDeptId: x ?? null })} options={deptOptions} />,
    },
    {
      title: t('expense.line.occurDate'), width: 130, dataIndex: 'occurDate',
      render: (v, r) => ro ? v : <DatePicker size="small" className="w-full" value={v ? dayjs(v) : null} onChange={(d) => patchLine(r.key, { occurDate: d ? d.format('YYYY-MM-DD') : null })} />,
    },
    {
      title: <Req>{t('expense.line.currency')}</Req>, width: 130, dataIndex: 'currency',
      render: (v, r) => ro ? `${v}-${pickName(md.currencies.find((c) => c.code === v))}`
        : <Select size="small" className="w-full" value={v} onChange={(x) => patchLine(r.key, { currency: x })} options={md.currencies.map((c) => ({ value: c.code, label: `${c.code}-${pickName(c)}` }))} />,
    },
    { title: t('expense.line.rate'), width: 100, align: 'right', render: (_, r) => rateOf(r).toFixed(6) },
    {
      title: <Req>{t('expense.line.amount')}</Req>, width: 140, dataIndex: 'amount', align: 'right',
      render: (v, r) => ro ? money(v)
        : <InputNumber size="small" className="w-full" min={0} precision={2} value={v} status={Number(v) > 0 ? undefined : 'error'} onChange={(x) => patchLine(r.key, { amount: x ?? undefined })} />,
    },
    { title: t('expense.line.baseAmount'), width: 130, align: 'right', render: (_, r) => money(baseOf(r)) },
    {
      title: t('expense.line.description'), dataIndex: 'description', width: 220,
      render: (v, r) => ro ? v : <Input size="small" value={v ?? ''} maxLength={200} onChange={(e) => patchLine(r.key, { description: e.target.value })} />,
    },
    {
      title: t('invoice.no'), dataIndex: 'invoiceNo', width: 140,
      render: (v, r) => ro ? v : <Input size="small" value={v ?? ''} maxLength={40} onChange={(e) => patchLine(r.key, { invoiceNo: e.target.value })} />,
    },
  ];

  const colSpan = { xs: 24, md: 12, xl: 6 };

  return (
    <Card size="small" styles={{ body: { padding: '8px 16px 16px' } }}>
      {/* ① 标题 + 工具栏 */}
      <div className="flex flex-wrap items-center gap-2 py-2 erp-no-print" style={{ borderBottom: '1px solid #f0f0f0' }}>
        <Typography.Title level={5} style={{ margin: 0 }} className="flex items-center gap-2">
          <span style={{ width: 24, height: 24, borderRadius: 6, background: 'var(--erp-primary)', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 13 }}><AuditOutlined /></span>
          {t('expense.title')}
          {doc.docNo && <span className="text-gray-400 font-normal" style={{ fontSize: 13 }}>{doc.docNo}</span>}
          <DocStatusTag status={doc.status} />
        </Typography.Title>
        <div className="flex-1" />
        <Space wrap size={6}>
          <Button icon={<PlusOutlined />} onClick={() => navigate('/expense/claims/new')} disabled={isNew}>{t('common.add')}</Button>
          <Button icon={<EditOutlined />} disabled={editing || !a?.edit} onClick={() => setEditing(true)}>{t('common.edit')}</Button>
          <Button icon={<CloseOutlined />} disabled={!editing || isNew} onClick={() => load()}>{t('common.cancel')}</Button>
          <Button icon={<SaveOutlined />} disabled={!editing} loading={busy === 'save'} onClick={() => save()}>{t('common.save')}</Button>
          <Button icon={<DeleteOutlined />} disabled={!a?.delete} danger onClick={remove}>{t('common.delete')}</Button>
          <Button type="primary" icon={<SendOutlined />} disabled={!(isNew || a?.submit)} onClick={() => setCcOpen(true)}>{t('common.submit')}</Button>
          <Button icon={<RollbackOutlined />} disabled={!a?.withdraw} onClick={withdraw}>{t('common.withdraw')}</Button>
          <Button icon={<PrinterOutlined />} disabled={isNew} onClick={() => window.print()}>{t('common.print')}</Button>
          <Button disabled={isNew} onClick={() => setFlowOpen(true)}>{t('flow.viewFlow')}</Button>
          <Button icon={<RobotOutlined />} disabled={!editing} onClick={() => setAiOpen(true)}>{t('ai.fill')}</Button>
          <Button icon={<ScanOutlined />} disabled={!editing} onClick={() => setInvoiceOpen(true)}>{t('invoice.scan')}</Button>
          <Button onClick={() => closeTab(pathname)}>{t('common.close')}</Button>
        </Space>
      </div>

      {/* ② 审批面板 */}
      {a?.approveTaskId && <ApprovePanel taskId={a.approveTaskId} docType={DOC_TYPE} docId={doc.id!} onDone={load} />}

      {/* ③ 表头 */}
      <Form form={form} disabled={!editing} labelCol={{ flex: '118px' }} labelWrap colon={false} className="erp-doc-form" onValuesChange={() => { dirtyRef.current = true; }}>
        <DocSection title={t('doc.basicInfo')}>
          <Row gutter={16}>
            <Col {...colSpan}><Form.Item label={t('expense.docNo')}><Input disabled value={doc.docNo ?? ''} placeholder={t('doc.autoNo')} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item label={t('expense.company')} required><Input disabled value={pickName(company) || companyName} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item name="deptId" label={t('expense.dept')} rules={[{ required: true, message: t('common.required') }]}><Select options={deptSelectOptions(md, me?.deptIds)} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item name="claimantId" label={t('expense.claimant')} rules={[{ required: true, message: t('common.required') }]}><Select showSearch optionFilterProp="label" options={userOptions} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item name="docDate" label={t('expense.docDate')} rules={[{ required: true, message: t('common.required') }]}><DatePicker className="w-full" allowClear={false} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item label={t('expense.status')} required><Input disabled value={t(`doc.status.${doc.status}`)} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item label={t('expense.handler')} required><Input disabled value={pickName(handler)} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item label={t('expense.source')} required><Input disabled value={t('expense.sourceManual')} /></Form.Item></Col>
          </Row>
        </DocSection>
        <DocSection title={t('doc.bizInfo')}>
          <Row gutter={16}>
            <Col {...colSpan}><Form.Item label={t('expense.currency')} required><Input disabled value={baseCur ? `${baseCur.code}-${pickName(baseCur)}` : 'CNY'} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item label={t('expense.totalAmount')}><Input disabled className="text-right" value={money(total)} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item label={t('expense.loanOffset')}><Input disabled className="text-right" value={money(loanOffset)} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item label={t('expense.payAmount')}><Input disabled className="text-right" value={money(total - loanOffset)} /></Form.Item></Col>
            <Col {...colSpan}><Form.Item name="attachmentCount" label={t('expense.attachments')} rules={[{ required: true, message: t('common.required') }]}><InputNumber className="w-full" min={0} max={999} precision={0} /></Form.Item></Col>
            <Col span={24}><Form.Item name="reason" label={t('expense.reason')} rules={[{ required: true, whitespace: true, message: t('common.required') }]}><Input maxLength={100} showCount /></Form.Item></Col>
            <Col span={24}><Form.Item name="remark" label={t('expense.remark')}><Input.TextArea maxLength={400} showCount autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item></Col>
          </Row>
        </DocSection>

        {/* ④ 页签 */}
        <Tabs
          className="mt-2"
          items={[
            {
              key: 'lines', label: t('expense.tabs.lines'),
              children: (
                <>
                  {editing && (
                    <Space size={6} className="mb-2 erp-no-print flex justify-end" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <Button size="small" icon={<PlusOutlined />} onClick={addLine}>{t('common.add')}</Button>
                      <Button size="small" icon={<CopyOutlined />} disabled={!selected.length} onClick={copyLines}>{t('common.copy')}</Button>
                      <Button size="small" icon={<DeleteOutlined />} disabled={!selected.length} onClick={removeLines}>{t('common.delete')}</Button>
                      <Button size="small" icon={<ArrowUpOutlined />} disabled={!selected.length} onClick={() => move(-1)}>{t('common.moveUp')}</Button>
                      <Button size="small" icon={<ArrowDownOutlined />} disabled={!selected.length} onClick={() => move(1)}>{t('common.moveDown')}</Button>
                      <Button size="small" type="primary" ghost icon={<RobotOutlined />} onClick={() => setAiOpen(true)}>{t('ai.fill')}</Button>
                      <Button size="small" type="primary" ghost icon={<ScanOutlined />} onClick={() => setInvoiceOpen(true)}>{t('invoice.scan')}</Button>
                    </Space>
                  )}
                  <Table<LineRow>
                    className="erp-lines"
                    size="small"
                    bordered
                    rowKey="key"
                    pagination={false}
                    dataSource={lines}
                    columns={cols}
                    scroll={{ x: 1400 }}
                    rowSelection={editing ? { selectedRowKeys: selected, onChange: (k) => setSelected(k as string[]), columnWidth: 40 } : undefined}
                    summary={() => (
                      <Table.Summary.Row>
                        <Table.Summary.Cell index={0} colSpan={editing ? 9 : 8} align="right">{t('common.total')}</Table.Summary.Cell>
                        <Table.Summary.Cell index={1} align="right">{money(total)}</Table.Summary.Cell>
                        <Table.Summary.Cell index={2} />
                      </Table.Summary.Row>
                    )}
                  />
                </>
              ),
            },
            {
              key: 'payment', label: t('expense.tabs.payment'), forceRender: true,
              children: (
                <Row gutter={16}>
                  <Col xs={24} md={8}><Form.Item name="payeeName" label={t('expense.payeeName')}><PayeePicker /></Form.Item></Col>
                  <Col xs={24} md={8}><Form.Item name="payeeBank" label={t('expense.payeeBank')}><PayeeTextInput maxLength={100} /></Form.Item></Col>
                  <Col xs={24} md={8}><Form.Item name="payeeAccount" label={t('expense.payeeAccount')}><PayeeTextInput maxLength={64} /></Form.Item></Col>
                  <Form.Item name="payeeUserId" hidden><Input /></Form.Item>
                  <PayeeCardRow />
                </Row>
              ),
            },
            ...(isNew ? [] : [
              // 协同页签不受单据只读状态影响:审批中也要能传附件、沟通
              { key: 'attachments', label: t('collab.attachments'), children: <ConfigProvider componentDisabled={false}><DocAttachments docType={DOC_TYPE} docId={id!} /></ConfigProvider> },
              { key: 'comments', label: t('collab.comments'), children: <ConfigProvider componentDisabled={false}><DocComments docType={DOC_TYPE} docId={id!} /></ConfigProvider> },
              { key: 'links', label: t('collab.links'), children: <DocLinks docType={DOC_TYPE} docId={id!} /> },
              { key: 'flow', label: t('expense.tabs.flow'), children: <ApprovalTimeline docType={DOC_TYPE} docId={id!} refreshKey={version} /> },
            ]),
          ]}
        />
      </Form>

      {/* 审批中:预算占用 */}
      {!isNew && doc?.status === 'approving' && <BudgetCheckPanel docType={DOC_TYPE} id={id!} refreshKey={version} />}

      <Drawer title={t('flow.viewFlow')} open={flowOpen} onClose={() => setFlowOpen(false)} size={420}>
        {id && <ApprovalTimeline docType={DOC_TYPE} docId={id} refreshKey={version} />}
      </Drawer>

      <Modal title={t('collab.ccTitle')} open={ccOpen} onCancel={() => setCcOpen(false)} onOk={submit} confirmLoading={busy === 'submit'}>
        <Typography.Paragraph>{t('doc.submitConfirm')}</Typography.Paragraph>
        <div className="mb-1">{t('collab.ccLabel')}</div>
        <Select
          mode="multiple" allowClear className="w-full" value={ccUserIds} onChange={setCcUserIds} showSearch optionFilterProp="label"
          options={md.users.map((u) => ({ value: u.id, label: userLabel(u, md) }))}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('collab.ccHint')}</Typography.Text>
      </Modal>

      <InvoiceScanModal
        open={invoiceOpen}
        onClose={() => setInvoiceOpen(false)}
        onApply={(l) => {
          setLines((ls) => [...ls, { ...l, accountCode: l.accountCode ?? undefined, key: newKey(), costDeptId: form.getFieldValue('deptId') }]);
          setInvoiceOpen(false);
        }}
      />

      <AiFillModal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        onApply={(r) => {
          setLines((ls) => [...ls, ...r.lines.map((l) => ({ ...l, key: newKey(), costDeptId: form.getFieldValue('deptId') }))]);
          if (r.reason && !form.getFieldValue('reason')) form.setFieldValue('reason', r.reason);
          setAiOpen(false);
        }}
      />
    </Card>
  );
}

/** 必填列头的红星 */
function Req({ children }: { children: React.ReactNode }) {
  return <span><span style={{ color: '#ff4d4f' }}>*</span>{children}</span>;
}

interface ParsedLine { accountCode: string; projectId: string | null; occurDate: string | null; currency: string; amount: number; description: string }

/** AI 智能填单弹窗 */
function AiFillModal({ open, onClose, onApply }: { open: boolean; onClose: () => void; onApply: (r: { reason: string; lines: ParsedLine[] }) => void }) {
  const { t } = useTranslation();
  const md = useMasterdata();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ reason: string; lines: ParsedLine[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parse = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api('/ai/expense/parse', { body: { text } }));
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={<span><RobotOutlined style={{ color: 'var(--erp-primary)' }} /> {t('ai.fillTitle')}</span>}
      open={open}
      onCancel={onClose}
      width={760}
      destroyOnHidden
      afterClose={() => { setText(''); setResult(null); setError(null); }}
      footer={[
        <Button key="c" onClick={onClose}>{t('common.cancel')}</Button>,
        <Button key="p" loading={busy} disabled={!text.trim()} onClick={parse}>{t('ai.parse')}</Button>,
        <Button key="a" type="primary" disabled={!result?.lines.length} onClick={() => result && onApply(result)}>{t('ai.appendLines')}</Button>,
      ]}
    >
      <Typography.Paragraph type="secondary">{t('ai.fillHint')}</Typography.Paragraph>
      <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 4, maxRows: 10 }} maxLength={4000} showCount />
      {error && <Alert className="mt-3" type="warning" showIcon title={error} />}
      {result && (
        <div className="mt-3">
          <div className="mb-2">{t('ai.parsed', { n: result.lines.length })}{result.reason && ` · ${t('expense.reason')}:${result.reason}`}</div>
          <Table<ParsedLine>
            size="small"
            rowKey={(_, i) => String(i)}
            pagination={false}
            dataSource={result.lines}
            columns={[
              { title: t('expense.line.subject'), render: (_, l) => pickName(md?.expenseAccounts.find((s) => s.code === l.accountCode)) },
              { title: t('expense.line.occurDate'), dataIndex: 'occurDate' },
              { title: t('expense.line.currency'), dataIndex: 'currency' },
              { title: t('expense.line.amount'), dataIndex: 'amount', align: 'right', render: (v) => money(v) },
              { title: t('expense.line.description'), dataIndex: 'description' },
            ]}
          />
        </div>
      )}
    </Modal>
  );
}

interface InvoiceResult {
  invoice: {
    invoiceNo: string | null; invoiceCode: string | null; date: string | null; sellerName: string | null; sellerTaxNo: string | null; buyerName: string | null;
    currency: string | null; amount: number | null; taxAmount: number | null; totalAmount: number | null; items: { name: string; amount: number | null }[];
  };
  duplicate: { id: string; docNo: string; status: string } | null;
  line: { accountCode: string | null; occurDate: string | null; currency: string; amount: number; invoiceNo: string | null; description: string } | null;
}

/** 发票识别:上传发票图片 / PDF,核对识别结果后追加为一行明细;发票已被报销过时给出提示 */
function InvoiceScanModal({ open, onClose, onApply }: {
  open: boolean; onClose: () => void; onApply: (l: NonNullable<InvoiceResult['line']>) => void;
}) {
  const { t } = useTranslation();
  const md = useMasterdata();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<InvoiceResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scan = async (file: File) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try { setResult(await upload<InvoiceResult>('/ai/invoice/recognize', file)); } catch (e) { setError((e as ApiError).message); } finally { setBusy(false); }
    return false;
  };
  const inv = result?.invoice;
  return (
    <Modal
      title={<span><ScanOutlined style={{ color: 'var(--erp-primary)' }} /> {t('invoice.title')}</span>}
      open={open} onCancel={onClose} width={720} destroyOnHidden afterClose={() => { setResult(null); setError(null); }}
      footer={[
        <Button key="c" onClick={onClose}>{t('common.cancel')}</Button>,
        <Button key="a" type="primary" disabled={!result?.line} onClick={() => result?.line && onApply(result.line)}>{t('ai.appendLines')}</Button>,
      ]}
    >
      <Typography.Paragraph type="secondary">{t('invoice.hint')}</Typography.Paragraph>
      <Upload.Dragger accept="image/jpeg,image/png,image/webp,application/pdf" showUploadList={false} beforeUpload={(f) => { void scan(f); return false; }} disabled={busy}>
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p>{busy ? t('invoice.recognizing') : t('invoice.drop')}</p>
      </Upload.Dragger>
      {error && <Alert className="mt-3" type="warning" showIcon title={error} />}
      {result?.duplicate && <Alert className="mt-3" type="error" showIcon title={t('invoice.duplicate', { docNo: result.duplicate.docNo })} />}
      {inv && (
        <Descriptions className="mt-3" size="small" bordered column={2}>
          <Descriptions.Item label={t('invoice.no')}>{inv.invoiceNo ?? '—'}</Descriptions.Item>
          <Descriptions.Item label={t('invoice.date')}>{inv.date ?? '—'}</Descriptions.Item>
          <Descriptions.Item label={t('invoice.seller')} span={2}>{inv.sellerName ?? '—'} {inv.sellerTaxNo ? `(${inv.sellerTaxNo})` : ''}</Descriptions.Item>
          <Descriptions.Item label={t('invoice.amount')}>{inv.amount === null ? '—' : money(inv.amount)}</Descriptions.Item>
          <Descriptions.Item label={t('invoice.tax')}>{inv.taxAmount === null ? '—' : money(inv.taxAmount)}</Descriptions.Item>
          <Descriptions.Item label={t('invoice.total')}>{inv.totalAmount === null ? '—' : `${inv.currency ?? ''} ${money(inv.totalAmount)}`}</Descriptions.Item>
          <Descriptions.Item label={t('expense.line.subject')}>{result?.line?.accountCode ? pickName(md?.expenseAccounts.find((s) => s.code === result.line!.accountCode)) : t('invoice.pickSubject')}</Descriptions.Item>
          {!!inv.items.length && <Descriptions.Item label={t('invoice.items')} span={2}>{inv.items.map((x) => `${x.name}${x.amount !== null ? ` ${money(x.amount)}` : ''}`).join(';')}</Descriptions.Item>}
        </Descriptions>
      )}
      {result && !result.line && <Alert className="mt-3" type="info" showIcon title={t('invoice.noAmount')} />}
    </Modal>
  );
}

/**
 * 收款人:目录弹窗选员工或往来单位,自动带出开户银行与账号(仍可手改)。
 * 员工的收款账户只有本人、财务、人员管理员看得到,其他人只带出姓名。
 */
function PayeePicker({ value, onChange }: { value?: string | null; onChange?: (v: string | null) => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const form = Form.useFormInstance();
  const items = useMemo<CatalogItem[]>(() => [
    { value: 'g:emp', name: t('catalog.employees'), selectable: false },
    ...(md?.users ?? []).map((u) => ({ value: `u:${u.id}`, code: u.username, name: userLabel(u, md), parent: 'g:emp' })),
    { value: 'g:ptn', name: t('catalog.partners'), selectable: false },
    ...(md?.partners ?? []).map((p) => ({ value: `p:${p.id}`, code: p.code, name: pickName(p), parent: 'g:ptn' })),
  ], [md, t]);
  const pick = async (v: string | null) => {
    if (!v) { form.setFieldsValue({ payeeName: null, payeeBank: null, payeeAccount: null, payeeUserId: null, payeeCardId: null }); onChange?.(null); return; }
    const [kind, id] = v.split(':');
    if (kind === 'p') {
      const p = md?.partners.find((x) => x.id === id);
      form.setFieldsValue({ payeeName: p?.nameZh ?? null, payeeBank: p?.bankName ?? null, payeeAccount: p?.bankAccount ?? null, payeeUserId: null, payeeCardId: null });
      return;
    }
    // 员工:下方出现「收款银行卡」下拉,自动选该员工本币种的默认卡并带出户名、开户行、账号
    try {
      const r = await api<{ nameZh: string; cards: BankCard[]; visible: boolean }>(`/expense/claims/payee-bank/${id}`);
      form.setFieldsValue({ payeeName: r.nameZh, payeeBank: null, payeeAccount: null, payeeUserId: id, payeeCardId: null });
      if (!r.cards.length) message.info(t('bankcard.noneForPerson'));
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); }
  };
  return <CatalogPicker items={items} title={t('catalog.payee')} value={value ?? null} onChange={(v) => void pick(v)} />;
}

/** 选了员工银行卡时,开户行 / 账号由卡带出,不能手改(服务端也按卡覆盖) */
function PayeeTextInput(props: { value?: string | null; onChange?: (v: string) => void; maxLength: number }) {
  const form = Form.useFormInstance();
  const cardId = Form.useWatch('payeeCardId', form) as string | null | undefined;
  return <Input value={props.value ?? ''} onChange={(e) => props.onChange?.(e.target.value)} maxLength={props.maxLength} readOnly={!!cardId} />;
}

/** 收款人是员工时:选该员工的哪张银行卡(按币种默认,可换卡) */
function PayeeCardRow() {
  const { t } = useTranslation();
  const form = Form.useFormInstance();
  const userId = Form.useWatch('payeeUserId', form) as string | null | undefined;
  const currency = Form.useWatch('currency', form) as string | undefined;
  if (!userId) return <Form.Item name="payeeCardId" hidden><Input /></Form.Item>;
  return (
    <Col xs={24} md={16}>
      <Form.Item name="payeeCardId" label={t('bankcard.payeeCard')} extra={t('bankcard.payeeCardTip')}>
        <BankCardSelect
          userId={userId} currency={currency}
          onChange={(v, card) => form.setFieldsValue({
            payeeCardId: v,
            ...(card ? { payeeName: card.accountName, payeeBank: [card.bankName, card.bankCode].filter(Boolean).join(' / '), payeeAccount: card.accountNo } : {}),
          })}
        />
      </Form.Item>
    </Col>
  );
}
