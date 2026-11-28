// ============================================================
// 通用单据页(按引擎 meta 渲染,所有引擎单据共用)
//  工具栏:新增 / 编辑 / 取消 / 保存 / 删除 / 提交(可抄送)/ 撤回 / 打印 / 查看流程 / 下推 / 关闭
//  审批面板、执行进度、表头分组、明细子表、附件 / 沟通 / 关联单据 / 审批记录
//  字段权限:隐藏字段显示「无权查看」,只读字段不可编辑(服务端同样校验)
// ============================================================
import {
  ArrowDownOutlined, AuditOutlined, ExportOutlined, ArrowUpOutlined, CloseOutlined, CopyOutlined, DeleteOutlined, DownOutlined, EditOutlined,
  ForkOutlined, ImportOutlined, InsertRowRightOutlined, PlusOutlined, PrinterOutlined, RobotOutlined, RollbackOutlined, SaveOutlined, SendOutlined, SnippetsOutlined,
} from '@ant-design/icons';
import {
  Alert, App, Button, Card, Col, ConfigProvider, Drawer, Dropdown, Form, Input, Modal, Progress, Row, Select, Space, Spin, Table, Tabs, Tag, Typography,
} from 'antd';
import type { FormInstance } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { halfDays } from '../../utils/halfDays';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError, download, uploadFiles } from '../../api/client';
import type { AiField, AiFillResult } from './aiFill';
import type { FillReport } from '../../layout/pageContext';
import { ApprovalTimeline } from '../../components/ApprovalTimeline';
import { ApprovePanel } from '../../components/ApprovePanel';
import { AttachmentGroups } from '../../components/AttachmentGroups';
import { DocCompare } from '../../components/DocCompare';
import { DocAttachments, DocComments, DocLinks } from '../../components/DocCollab';
import { CurrentHandler } from '../../components/CurrentHandler';
import { DocSection } from '../../components/DocSection';
import { DocStatusTag } from '../../components/StatusTag';
import { FlowChart } from '../../components/FlowChart';
import { OpinionBar } from '../../components/OpinionBar';
import type { WfHistory } from '../../components/wf';
import { useLeaveGuard, useTabs, useTabTitle } from '../../layout/tabs';
import { money, pickName } from '../../utils/format';
import { accountNeedsProject, Masterdata, RefName, refLabel, rememberRefNames, useFxRates, useMasterdata, userLabel } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { useAuth } from '../../auth/AuthProvider';
import { PartnerRiskNote } from '../../components/PartnerRisk';
import { FieldInput, FieldText } from './BizField';
import { ChangesTab } from './ChangesTab';
import { ContractReviewDrawer } from './ContractReviewDrawer';
import { HandlePanel } from './HandlePanel';
import { fieldShown, whenHolds } from './types';
import { AiApplyPayload, AiFillDrawer } from './AiFillDrawer';
import { CustomColumnModal, ExtraColumn, LineImportModal } from './LineImportModal';
import { TravelAllocations } from './TravelAllocations';
import { BUDGET_CHECK_DOC_TYPES, BudgetCheckPanel } from '../finance/BudgetCheckPanel';
import { PLAN_DOC_TYPES, PaymentPlanPanel } from '../finance/PaymentPlanPanel';
import { EInvoicePanel } from '../finance/EInvoicePanel';
import { ContractHistoryPanel } from '../contracts/ContractHistoryPanel';
import { SettlementPayments } from './SettlementPayments';
import { DocRefSelect } from './DocRefSelect';
import { clearPageCtx, setPageCtx } from '../../layout/pageContext';
import { IssueBatchesPanel, PlanOverviewPanel, ReceiptBatchesPanel } from '../engineering/MaterialPanels';
import { ShipInfo, ShipmentPanel } from '../trade/ShipmentPanel';
import {
  AiCheck, AiMarks, AiPayload, confirmHeaderKeys, confirmLineFields, emptyMarks, fromAiPayload, hasMarks, lineAllConfirmed, setLineConfirmed, toAiPayload,
} from './aiFill';
import type { DocDetail, DocLine, DocMeta, FieldMeta, ShowWhen } from './types';

let keySeq = 0;
const newKey = () => `l${Date.now()}${keySeq++}`;
/** 新加的空白行(数量 1、单价 0、其余为空) */
const isBlankLine = (l: DocLine) => Object.entries(l).every(([k, v]) => k === 'key' || (k === 'qty' && v === 1) || (k === 'price' && v === 0) || v === undefined || v === null || v === '');
const round2 = (n: number) => Math.round(n * 100) / 100;

/** 引擎内置的表头字段(所有单据都有) */
function builtinFields(t: (k: string) => string, amountFromHeader: boolean, amountLabel?: { zh: string; en: string } | null): FieldMeta[] {
  const f = (key: string, labelKey: string, rest: Partial<FieldMeta>): FieldMeta => ({ key, labelZh: t(labelKey), labelEn: t(labelKey), type: 'text', ...rest });
  return [
    f('docNo', 'biz.docNo', { readonly: true, section: 'basic' }),
    f('docDate', 'biz.docDate', { type: 'date', required: true, section: 'basic' }),
    f('deptId', 'biz.dept', { type: 'ref', ref: 'dept', required: true, section: 'basic' }),
    f('ownerId', 'biz.owner', { type: 'ref', ref: 'user', required: true, section: 'basic' }),
    f('currency', 'biz.currency', { type: 'ref', ref: 'currency', required: true, section: 'biz' }),
    f('rate', 'biz.rate', { type: 'number', readonly: true, precision: 6, section: 'biz' }),
    f('totalAmount', 'biz.totalAmount', { type: 'money', readonly: !amountFromHeader, required: amountFromHeader, section: 'biz', ...(amountLabel ? { labelZh: amountLabel.zh, labelEn: amountLabel.en } : {}) }),
    f('baseAmount', 'biz.baseAmount', { type: 'money', readonly: true, section: 'biz' }),
  ];
}

/** 按 showWhen 条件显示字段:监听条件字段的值,实时随表单变化 */
function WhenShown({ form, f, children }: { form: FormInstance; f: FieldMeta; children: ReactNode }) {
  const v = Form.useWatch(f.showWhen?.field ?? '_', { form, preserve: true });
  return fieldShown(f, { [f.showWhen?.field ?? '_']: v }) ? <>{children}</> : null;
}

/** 表头往来单位字段下方的风险提示(监听字段值) */
function WatchedPartnerRisk({ form, name, md }: { form: FormInstance; name: string; md?: Masterdata }) {
  const v = Form.useWatch(name, form);
  return <PartnerRiskNote partnerId={v as string | undefined} md={md} />;
}

/**
 * 表头项目字段:同表单所选费用科目按项目核算(如合同履约成本各明细)而项目未填时标红提示。
 * 只提示不拦保存(草稿可不填),提交时后端校验;业务支付只有「费用」类按所选科目记账,预付 / 税款不提示
 */
function WatchNeedProject({ form, md, children }: { form: FormInstance; md?: Masterdata; children: (need: boolean) => ReactNode }) {
  const account = Form.useWatch('accountCode', form) as string | undefined;
  const project = Form.useWatch('projectId', form) as string | undefined;
  const payType = Form.useWatch('payType', form) as string | undefined;
  return <>{children(!project && (payType === undefined || payType === 'expense') && accountNeedsProject(md, account))}</>;
}

/** 区块条件显示:监听条件字段(含未渲染成输入框的派生值,如合同栏目组) */
function SectionWhen({ form, w, children }: { form: FormInstance; w?: ShowWhen; children: ReactNode }) {
  const v = Form.useWatch(w?.field ?? '_', { form, preserve: true });
  return whenHolds(w, { [w?.field ?? '_']: v }) ? <>{children}</> : null;
}

/** 字段是否显示:自身 showWhen 与所在区块的 showWhen 都成立 */
function shownIn(sections: { key: string; showWhen?: ShowWhen }[] | undefined, f: FieldMeta, v: Record<string, unknown>) {
  const sec = sections?.find((s) => s.key === (f.section ?? 'basic'));
  return fieldShown(f, v) && whenHolds(sec?.showWhen, v);
}

/** 提交前把当前不显示的字段(自身或所在区块的 showWhen 不成立)置 null;区块隐藏的金额栏不置 null(服务端按规则处理) */
function nullHidden(fields: FieldMeta[], v: Record<string, unknown>, sections?: { key: string; showWhen?: ShowWhen }[]) {
  for (const f of fields) {
    if (shownIn(sections, f, v)) continue;
    if (f.showWhen || !['currency', 'rate', 'totalAmount', 'baseAmount'].includes(f.key)) v[f.key] = null;
  }
  return v;
}

export default function BizFormPage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const { docType = '', id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const location = useLocation();
  const { closeTab, releaseTab } = useTabs();
  const { message, modal } = App.useApp();
  const md = useMasterdata();
  const [form] = Form.useForm();

  const [meta, setMeta] = useState<DocMeta | null>(null);
  const [doc, setDoc] = useState<DocDetail | null>(null);
  const [lines, setLines] = useState<DocLine[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState(isNew);
  const [busy, setBusy] = useState<string | null>(null);
  const [flowOpen, setFlowOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [ccOpen, setCcOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [colOpen, setColOpen] = useState(false);
  const [ccUserIds, setCcUserIds] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const [taxDefaults, setTaxDefaults] = useState<{ sales: string; purchase: string }>({ sales: '', purchase: '' });
  // 暂存稿:URL 的 ?draft=id 打开;首次暂存后写回 URL
  const [searchParams] = useSearchParams();
  const urlDraft = isNew ? searchParams.get('draft') : null;
  const [draftId, setDraftId] = useState<string | null>(urlDraft);
  const loadedDraft = useRef<string | null>(null);
  // AI 填表:抽屉开关、服务是否已配置、「待核对」标记、当前页签
  const [aiOpen, setAiOpen] = useState(false);
  const [aiInit, setAiInit] = useState<{ files: File[]; text: string; seq: number } | null>(null);
  const [lastFill, setLastFill] = useState<{ at: number; filled: number; missing: string[] } | null>(null);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [aiMarks, setAiMarks] = useState<AiMarks>(emptyMarks);
  // 流程历史:意见栏与流程图共用
  const history = useApi(() => (id ? api<WfHistory | null>(`/workflow/history/${docType}/${id}`).catch(() => null) : Promise.resolve(null)), [docType, id, version]);

  const draft = (location.state as { draft?: DocDetail } | null)?.draft;
  // 有没有未保存的填写(离开页面时提示):表单由用户改动、明细增删改、AI 填入都算;加载 / 保存 / 暂存后清零
  const dirtyRef = useRef(false);
  const baseLines = useRef<DocLine[] | null>(null);
  useTabTitle(meta ? `${pickName(meta)}${doc?.docNo ? ` ${doc.docNo}` : ''}` : undefined);

  const load = useCallback(async () => {
    try {
      const m = await api<DocMeta>(`/biz/${docType}/meta`);
      let d: DocDetail;
      if (id) {
        d = await api<DocDetail>(`/biz/${docType}/${id}`);
        rememberRefNames((d as { refNames?: Record<string, RefName> }).refNames);
      } else if (urlDraft) {
        const defaults = await api<DocDetail>(`/biz/${docType}/defaults`);
        try {
          const dr = await api<{ data: Record<string, unknown> }>(`/drafts/${urlDraft}`);
          d = { ...defaults, ...dr.data, lines: (dr.data.lines as DocDetail['lines'] | undefined) ?? defaults.lines } as DocDetail;
          setDraftId(urlDraft);
        } catch {
          message.error(t('p2.draftNotFound'));
          d = defaults;
          setDraftId(null);
        }
        loadedDraft.current = urlDraft;
      } else {
        d = draft ?? await api<DocDetail>(`/biz/${docType}/defaults`);
        setDraftId(null);
      }
      // 暂存稿里带着 AI 标记:取出还原,不让它混进表单值
      const aiRaw = d._ai as Partial<AiPayload> | undefined;
      delete d._ai;
      const ls = (d.lines ?? []).map((l) => ({ ...l, key: String(l.id ?? newKey()) }));
      setMeta(m);
      setDoc(d);
      setLines(ls);
      baseLines.current = ls;
      dirtyRef.current = false;
      setAiMarks(fromAiPayload(aiRaw, ls.map((l) => l.key)));
      setEditing(!id);
      setVersion((v) => v + 1);
    } catch (e) {
      message.error((e as ApiError).message);
    }
  }, [docType, id, draft, urlDraft, message, t]);

  useEffect(() => {
    // 刚暂存完把 ?draft= 写回 URL 时,内容已在页面上,不必重新加载
    if (isNew && urlDraft && urlDraft === loadedDraft.current) return;
    void load();
  }, [load, isNew, urlDraft]);

  // AI 服务未配置时隐藏「AI 填表」
  useEffect(() => {
    api<{ configured: boolean }>('/ai/status').then((s) => setAiConfigured(s.configured)).catch(() => setAiConfigured(false));
  }, []);

  // 带税单据:取财务设置里的默认税码(用于行税码留空时的预览)
  const taxSide = meta?.tax?.side;
  useEffect(() => {
    if (!taxSide) return;
    api<{ sales: string; purchase: string }>('/masterdata/tax-defaults').then(setTaxDefaults).catch(() => {});
  }, [taxSide]);

  // Form 挂载后回填
  const ready = Boolean(doc && meta && md);
  useEffect(() => {
    if (!ready || !doc) return;
    form.resetFields();
    form.setFieldsValue(doc);
  }, [ready, doc, form]);

  const fp = meta?.fieldPerms ?? {};
  // 无金额明细的单据(进度计划等)不显示币种与金额;值仍保留在表单里随保存提交
  const AMOUNT_KEYS = ['currency', 'rate', 'totalAmount', 'baseAmount'];
  // 明细按表头条件启用(如合同性质为经营合同才有明细);不启用时明细隐藏、金额手填
  const linesWhenVal = Form.useWatch(meta?.linesWhen?.field ?? '_lw', { form, preserve: true });
  const linesTitleVal = Form.useWatch(meta?.linesTitleWhen?.[0]?.field ?? '_lt', { form, preserve: true });
  const extraColumns = (Form.useWatch('extraColumns', { form, preserve: true }) ?? []) as ExtraColumn[];
  const linesOn = !meta?.linesWhen || meta.linesWhen.in.includes(String(linesWhenVal ?? doc?.[meta.linesWhen.field] ?? ''));
  const allFields = useMemo(
    // 无数量单价明细的单据不显示金额栏;但金额取表头的(如到岸费用分摊填费用金额)仍要显示币种与金额
    () => (meta ? [...builtinFields(t, meta.amountFromHeader || !linesOn, meta.amountLabel).filter((f) => !meta.plainLines || meta.amountFromHeader || !AMOUNT_KEYS.includes(f.key)), ...meta.fields] : []),
    [meta, t, linesOn], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // 序号按整张明细算(明细多时分页显示)
  const seqOf = useMemo(() => new Map(lines.map((l, i) => [l.key, i])), [lines]);
  const currency = Form.useWatch('currency', form);
  const headerAmount = Form.useWatch('totalAmount', form);
  const docDate = Form.useWatch('docDate', form);
  const fx = useFxRates(docDate);
  // 编辑中按单据日期取汇率预览;只读时显示单据保存时的汇率
  const rate = editing ? Number(fx?.get(currency)?.rate ?? doc?.rate ?? 1) : Number(doc?.rate ?? 1);

  // —— 金额计算(与服务端规则一致,服务端会重算)——
  const lineAmount = (l: DocLine) => round2(Number(l.qty ?? 0) * Number(l.price ?? 0));
  const countedLines = lines.filter((l) => !meta?.totalFlag || l[meta.totalFlag]);

  // —— 自动带税(与服务端 doc-tax.ts 同口径):行税码 → 物料默认 → 财务设置默认 → 不计税 ——
  const taxInclusive = Boolean(Form.useWatch('taxInclusive', form));
  const lineTaxCode = (l: DocLine): string => {
    if (!meta?.tax) return '';
    if (l.taxCode) return String(l.taxCode);
    const item = md?.items.find((i) => i.id === l.itemId);
    const itemCode = meta.tax.side === 'sales' ? item?.salesTaxCode : item?.purchaseTaxCode;
    return itemCode || taxDefaults[meta.tax.side] || '';
  };
  const lineTaxCalc = (l: DocLine) => {
    const amount = lineAmount(l);
    const rate = Number(md?.taxCodes.find((c) => c.code === lineTaxCode(l))?.rate ?? 0);
    const tax = round2(taxInclusive ? (amount * rate) / (100 + rate) : (amount * rate) / 100);
    const net = taxInclusive ? round2(amount - tax) : amount;
    return { tax, net, gross: round2(net + tax) };
  };
  const taxSum = countedLines.reduce((s, l) => { const c = lineTaxCalc(l); return { tax: s.tax + c.tax, net: s.net + c.net, gross: s.gross + c.gross }; }, { tax: 0, net: 0, gross: 0 });
  const taxTotals = { tax: round2(taxSum.tax), net: round2(taxSum.net), gross: round2(taxSum.gross) };

  const total = meta?.amountFromHeader || !linesOn ? Number(headerAmount ?? 0) : meta?.tax ? taxTotals.gross : round2(countedLines.reduce((s, l) => s + lineAmount(l), 0));

  useEffect(() => {
    if (baseLines.current && lines !== baseLines.current) dirtyRef.current = true;
  }, [lines]);

  /** 日结单选了商品:按门店与营业日取价格表(含促销价)预填单价(单价还没填时);服务端保存时同样按价格表补,以服务端为准 */
  const prefillPrice = async (key: string, itemId: string) => {
    if (docType !== 'daily_settlement') return;
    const storeId = form.getFieldValue('storeId') as string | undefined;
    const date = form.getFieldValue('docDate') as { format?: (f: string) => string } | string | undefined;
    const day = date && typeof date === 'object' && date.format ? date.format('YYYY-MM-DD') : String(date ?? '').slice(0, 10);
    if (!storeId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    try {
      const r = await api<Record<string, { price: string | null }>>('/retail/prices', { query: { storeId, date: day, itemIds: itemId } });
      const p = r[itemId]?.price;
      if (p !== null && p !== undefined) setLines((ls) => ls.map((l) => (l.key === key && !Number(l.price) ? { ...l, price: Number(p) } : l)));
    } catch { /* 取价失败不影响填写 */ }
  };

  // —— 明细操作 ——
  const patchLine = (key: string, patch: Record<string, unknown>) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setAiMarks((m) => confirmLineFields(m, key, Object.keys(patch))); // 手动改过视为已核对
  };
  const addLine = () => setLines((ls) => [...ls, { key: newKey(), qty: 1, price: 0 }]);
  const copyLines = () => setLines((ls) => [...ls, ...ls.filter((l) => selected.includes(l.key)).map(({ id: _i, sourceLine: _s, ...l }) => ({ ...l, key: newKey() }))]);
  const removeLines = () => { setLines((ls) => ls.filter((l) => !selected.includes(l.key))); setSelected([]); };
  const move = (dir: -1 | 1) => setLines((ls) => {
    const arr = [...ls];
    const idxs = arr.map((l, i) => (selected.includes(l.key) ? i : -1)).filter((i) => i >= 0);
    for (const i of dir === -1 ? idxs : idxs.reverse()) {
      const j = i + dir;
      if (j < 0 || j >= arr.length || selected.includes(arr[j].key)) continue;
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  });

  // —— 保存 / 提交 / 撤回 / 删除 / 下推 ——
  const payload = async () => {
    await form.validateFields();
    const v = nullHidden(allFields, { ...form.getFieldsValue(true) }, meta?.sections);
    const body: Record<string, unknown> = { ...v, lines: linesOn ? lines.map(({ key: _k, amount: _a, ...l }) => l) : [] };
    if (doc?._source) body._source = doc._source;
    if (isNew && draftId) body._draftId = draftId;
    if (hasMarks(aiMarks)) body._ai = toAiPayload(aiMarks, lines);
    return body;
  };

  const labelOf = (key: string) => {
    const f = allFields.find((x) => x.key === key) ?? meta?.lineColumns.find((x) => x.key === key);
    return f ? pickName({ nameZh: f.labelZh, nameEn: f.labelEn }) : key;
  };

  /** 保存 / 提交前拦截:还有 AI 填写的字段没核对 → 提示并滚动到第一个 */
  const guardAi = (): boolean => {
    const names: string[] = [];
    const headerKeys = Object.entries(aiMarks.header).filter(([, ok]) => !ok).map(([k]) => k);
    headerKeys.forEach((k) => names.push(labelOf(k)));
    let firstLine: string | undefined;
    lines.forEach((l, i) => {
      const bad = Object.entries(aiMarks.lines[l.key] ?? {}).filter(([, ok]) => !ok).map(([k]) => k);
      if (!bad.length) return;
      firstLine ??= l.key;
      names.push(`${t('biz.lines')}#${i + 1}:${bad.map(labelOf).join('/')}`);
    });
    if (!names.length) return true;
    message.warning(t('p5.ai.unconfirmed', { fields: names.join('、') }));
    setTimeout(() => {
      if (headerKeys.length) form.scrollToField(headerKeys[0], { behavior: 'smooth', block: 'center' });
      else if (firstLine) document.querySelector(`[data-ai-row="${firstLine}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
    return false;
  };

  /** 把 AI 抽屉里勾选的结果填进表单,并标「待核对」 */
  const applyAi = (p: AiApplyPayload, opts: { silent?: boolean } = {}): string[] => {
    if (!meta) return [];
    const editable = (key: string) => fp[key] !== 'hidden' && fp[key] !== 'readonly';
    const okHeader = new Set(allFields.filter((f) => !f.readonly && !f.ref?.startsWith('doc:') && editable(f.key)).map((f) => f.key));
    // 「内容简介 / 备注」是每张单据都有的公共字段,不在 meta.fields 里,AI 填的说明放这里
    if (editable('remark')) okHeader.add('remark');
    const okLine = new Set(meta.lineColumns.filter((c) => !c.readonly && editable(c.key)).map((c) => c.key));
    const hv: Record<string, unknown> = {};
    const skipped: string[] = [];
    for (const h of p.header) { if (okHeader.has(h.key)) hv[h.key] = h.value; else skipped.push(labelOf(h.key)); }
    form.setFieldsValue(hv);
    dirtyRef.current = true;
    // 采纳统计:用户确认把 AI 识别结果填进表单(只计数,不影响填单)
    if (Object.keys(hv).length || p.lines.length) void api('/ai/adopt', { body: { kind: 'fill', docType, ...(id ? { docId: id } : {}) } }).catch(() => undefined);
    // 空白行(只有默认数量 / 单价)被替换,有内容的行保留,识别出的行追加在后
    const isBlank = (l: DocLine) => Object.entries(l).every(([k, v]) => k === 'key' || (k === 'qty' && v === 1) || (k === 'price' && v === 0) || v === undefined || v === null || v === '');
    const added: DocLine[] = [];
    const lineMarks: Record<string, Record<string, boolean>> = {};
    for (const obj of p.lines) {
      const kept = Object.entries(obj).filter(([k]) => okLine.has(k));
      if (!kept.length) continue;
      const key = newKey();
      added.push({ key, qty: 1, price: 0, ...Object.fromEntries(kept) });
      lineMarks[key] = Object.fromEntries(kept.map(([k]) => [k, false]));
    }
    if (added.length) setLines((ls) => [...ls.filter((l) => !isBlank(l)), ...added]);
    setAiMarks((m) => ({ header: { ...m.header, ...Object.fromEntries(Object.keys(hv).map((k) => [k, false])) }, lines: { ...m.lines, ...lineMarks } }));
    setComputeTick((n) => n + 1); // AI 填入后重新试算派生金额
    // 对话式填报由 AI 助手在对话里报告结果并追问,这里不再弹提示
    if (opts.silent) return skipped;
    message.success(t('p5.ai.applied', { n: Object.keys(hv).length + added.length }));
    if (skipped.length) message.warning(t('p5.ai.skipped', { fields: skipped.join('、') }));
    // 提醒人工补充:必填但仍空着的字段标红,并告诉 AI 助手
    setTimeout(() => {
      const miss = missingFields();
      setLastFill({ at: Date.now(), filled: Object.keys(hv).length + added.length, missing: miss.map((m) => m.label) });
      if (miss.length) {
        message.warning(t('p5.ai.needManual', { fields: miss.map((m) => m.label).join('、') }), 6);
        form.validateFields(miss.filter((m) => m.key).map((m) => m.key!)).catch(() => undefined);
      }
    }, 50);
    return skipped;
  };

  /**
   * 天数字段(daysFrom):起止日期都有时自动填「结束 − 开始 + 1」。
   * 只在天数为空、或仍是上次自动算出的值时才改,用户手改过(如 1.5 天)就不覆盖。
   */
  const autoDaysRef = useRef<Record<string, number>>({});
  const autoDays = (changedKeys: string[]) => {
    for (const f of allFields) {
      if (!f.daysFrom || !f.daysFrom.some((k) => changedKeys.includes(k))) continue;
      const [a, b] = f.daysFrom.map((k) => form.getFieldValue(k));
      if (!a || !b) continue;
      // 起止带时间(datetime)按半天计;纯日期按日历天
      const src = allFields.find((x) => x.key === f.daysFrom![0]);
      const n = src?.type === 'datetime' ? halfDays(a, b) : dayjs(b).startOf('day').diff(dayjs(a).startOf('day'), 'day') + 1;
      if (n < 0.5) continue;
      const cur = form.getFieldValue(f.key);
      if (cur === undefined || cur === null || cur === '' || cur === autoDaysRef.current[f.key]) {
        form.setFieldValue(f.key, n);
        autoDaysRef.current[f.key] = n;
      }
    }
  };

  /** 对话式填报:识别 → 直接填入「识别确定」的字段(标黄待核对)→ 报告还缺什么、哪些要用户选 */
  const autoFill = async (files: File[], text: string, opts: { onlyEmpty?: boolean } = {}): Promise<FillReport> => {
    const r = await uploadFiles<AiFillResult>('/ai/fill', files, { docType, ...(text.trim() ? { text: text.trim() } : {}) });
    // 追问后的补充回答只填还空着的项,不推翻已填的(如回答「回国探亲」不该把假别从年假改成探亲假)
    const cur = form.getFieldsValue(true) as Record<string, unknown>;
    const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    const ok = (f: AiField) => f.status === 'filled' && f.value !== null && f.value !== undefined && f.value !== ''
      && (!opts.onlyEmpty || isEmpty(cur[f.key]));
    // 可由起止自动算的天数(daysFrom)不用 AI 给的值,填完日期后按规则重算,口径统一
    const derived = new Set(allFields.filter((x) => x.daysFrom).map((x) => x.key));
    const header = r.header.filter(ok).filter((f) => !derived.has(f.key)).map((f) => ({ key: f.key, value: f.value }));
    const lines = r.lines.map((row) => Object.fromEntries(row.filter(ok).map((f) => [f.key, f.value]))).filter((o) => Object.keys(o).length);
    const skipped = header.length || lines.length ? applyAi({ header, lines }, { silent: true }) : [];
    autoDays(header.map((h) => h.key));
    await new Promise((res) => setTimeout(res, 80)); // 等表单值与明细落定再查缺项
    const miss = missingFields();
    if (miss.length) form.validateFields(miss.filter((m) => m.key).map((m) => m.key!)).catch(() => undefined);
    return {
      filled: [
        ...r.header.filter(ok).filter((f) => !derived.has(f.key) && !skipped.includes(f.label)).map((f) => `${f.label}:${f.display ?? String(f.value)}`),
        // 自动算的天数报表单里的实际值(按半天规则算出的),不报 AI 自己给的数
        ...allFields.filter((x) => derived.has(x.key) && form.getFieldValue(x.key) !== undefined && form.getFieldValue(x.key) !== null && form.getFieldValue(x.key) !== '')
          .map((x) => `${pickName({ nameZh: x.labelZh, nameEn: x.labelEn })}:${form.getFieldValue(x.key)}`),
      ],
      lines: lines.length,
      ambiguous: r.header.filter((f) => f.status === 'ambiguous').map((f) => ({ label: f.label, options: (f.candidates ?? []).map((c) => c.label).slice(0, 5) })),
      missing: miss.map((m) => m.label),
      skipped,
      warnings: r.warnings ?? [],
    };
  };

  /** 必填但还空着的表头字段与明细单元格(按当前显示条件) */
  const missingFields = (): { key?: string; label: string }[] => {
    if (!meta) return [];
    const v = form.getFieldsValue(true) as Record<string, unknown>;
    const empty = (x: unknown) => x === undefined || x === null || x === '' || (Array.isArray(x) && !x.length);
    const out: { key?: string; label: string }[] = allFields
      .filter((f) => (f.required || (f.requiredWhenShown && f.showWhen)) && !f.readonly && fp[f.key] !== 'hidden' && shownIn(meta.sections, f, v) && empty(v[f.key]))
      .map((f) => ({ key: f.key, label: pickName({ nameZh: f.labelZh, nameEn: f.labelEn }) }));
    if (linesOn && meta.lineColumns.length) {
      if (!lines.length && !meta.plainLines) out.push({ label: t('biz.lines') });
      lines.forEach((l, i) => {
        const cols = meta.lineColumns.filter((c) => c.required && !c.readonly && empty(l[c.key]));
        if (cols.length) out.push({ label: `${t('biz.lines')}#${i + 1}:${cols.map((c) => pickName({ nameZh: c.labelZh, nameEn: c.labelEn })).join('/')}` });
      });
    }
    return out;
  };

  /** 校验失败是否全部是「必填未填」 */
  const onlyRequiredMissing = (e: unknown) => {
    const fields = (e as { errorFields?: { errors: string[] }[] }).errorFields;
    return !!fields?.length && fields.every((f) => f.errors.every((m) => m === t('common.required')));
  };

  /** 暂存(不做必填校验):已有暂存稿则更新,否则新建;只保存不跳转,成功返回暂存稿 id */
  const persistDraft = async (): Promise<string | undefined> => {
    setBusy('draft');
    try {
      const v = nullHidden(allFields, { ...form.getFieldsValue(true) }, meta?.sections);
      const data: Record<string, unknown> = { ...v, lines: lines.map(({ key: _k, amount: _a, ...l }) => l) };
      if (doc?._source) data._source = doc._source;
      if (hasMarks(aiMarks)) data._ai = toAiPayload(aiMarks, lines);
      const r = draftId
        ? await api<{ id: string; missing: string[] }>(`/drafts/${draftId}`, { method: 'PUT', body: { data } })
        : await api<{ id: string; missing: string[] }>('/drafts', { body: { docType, data } });
      message.success(r.missing.length ? t('p2.draftMissing', { n: r.missing.length, fields: r.missing.join('、') }) : t('p2.draftSaved'));
      setDraftId(r.id);
      loadedDraft.current = r.id;
      baseLines.current = lines;
      dirtyRef.current = false;
      return r.id;
    } catch (e) {
      message.error((e as ApiError).message);
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  /** 暂存按钮:保存后把 URL 换成 ?draft=id(刷新 / 页签回来都能接着填) */
  const saveDraft = async () => {
    const draftKey = await persistDraft();
    if (draftKey && draftKey !== urlDraft) navigate(`/biz/${docType}/new?draft=${draftKey}`, { replace: true, state: location.state });
  };

  // 新建页首次上传附件:后台自动暂存一份草稿挂附件(不提示),正式保存时附件随草稿转到单据;并发上传只建一份
  const draftPromise = useRef<Promise<string> | null>(null);
  const ensureDraft = (): Promise<string> => {
    if (draftId) return Promise.resolve(draftId);
    draftPromise.current ??= (async () => {
      const v = nullHidden(allFields, { ...form.getFieldsValue(true) }, meta?.sections);
      const data: Record<string, unknown> = { ...v, lines: lines.map(({ key: _k, amount: _a, ...l }) => l) };
      if (doc?._source) data._source = doc._source;
      const r = await api<{ id: string }>('/drafts', { body: { docType, data } });
      setDraftId(r.id);
      loadedDraft.current = r.id;
      navigate(`/biz/${docType}/new?draft=${r.id}`, { replace: true, state: location.state });
      return r.id;
    })().finally(() => { draftPromise.current = null; });
    return draftPromise.current;
  };

  // 登记当前页面上下文:AI 助手据此知道用户在看哪张单据、能否填写、还缺什么
  useEffect(() => {
    if (!meta || !doc) return;
    const name = pickName(meta);
    setPageCtx({
      title: `${name}${doc.docNo ? ` ${doc.docNo}` : ''}${editing ? `(${isNew ? t('aia.ctxNew') : t('aia.ctxEditing')})` : ''}`,
      docType, fillable: editing,
      openFill: (files, text) => { setAiInit({ files: files ?? [], text: text ?? '', seq: Date.now() }); setAiOpen(true); },
      autoFill,
      missing: () => missingFields().map((m) => m.label),
      lastFill: lastFill ?? undefined,
      summary: () => {
        const v = form.getFieldsValue(true) as Record<string, unknown>;
        const show = (f: FieldMeta) => {
          const x = v[f.key];
          if (x === undefined || x === null || x === '') return '';
          if (f.type === 'ref') return refLabel(md, f.ref, x) || String(x);
          if (f.type === 'select') { const o = (f.options ?? []).find((y) => y.value === x); return o ? pickName({ nameZh: o.labelZh, nameEn: o.labelEn }) : String(x); }
          if (f.type === 'boolean') return x ? '是' : '否';
          return String(x).slice(0, 300);
        };
        const filled = allFields.filter((f) => fp[f.key] !== 'hidden').map((f) => [pickName({ nameZh: f.labelZh, nameEn: f.labelEn }), show(f)]).filter(([, x]) => x);
        const miss = missingFields().map((m) => m.label);
        return [
          `单据:${name}${doc.docNo ? ` ${doc.docNo}` : ''};状态:${t(`doc.status.${doc.status}`, { defaultValue: doc.status })}${editing ? (isNew ? '(新建中)' : '(编辑中)') : ''}`,
          `已填:${filled.map(([k, x]) => `${k}=${x}`).join(';')}`,
          linesOn && meta.lineColumns.length ? `明细 ${lines.length} 行` : '',
          miss.length ? `必填未填:${miss.join('、')}` : '必填项已填齐',
          doc.wf?.handling ? `当前办理:${pickName(doc.wf.handling)}` : '',
        ].filter(Boolean).join('\n').slice(0, 5500);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, doc, editing, lines, lastFill, version]);
  useEffect(() => () => clearPageCtx(docType), [docType]);

  // 编辑中实时试算:表头或明细变化后 0.5 秒,按服务端同一套公式算出派生金额(实付、扣质保金、应收净额、毛利率等)填回只读字段
  const computeSeq = useRef(0);
  const [computeTick, setComputeTick] = useState(0);
  useEffect(() => {
    if (!editing || !meta) return;
    const derived = new Set(meta.fields.filter((f) => f.readonly && (f.type === 'money' || f.type === 'number') && !f.ref).map((f) => f.key));
    if (!derived.size) return;
    const seq = ++computeSeq.current;
    const timer = setTimeout(async () => {
      try {
        const v = nullHidden(allFields, { ...form.getFieldsValue(true) }, meta?.sections);
        const body: Record<string, unknown> = { ...v, lines: linesOn ? lines.map(({ key: _k, amount: _a, ...l }) => l) : [] };
        const r = await api<Record<string, unknown> | null>(`/biz/${docType}/compute`, { body });
        if (!r || seq !== computeSeq.current) return;
        form.setFieldsValue(Object.fromEntries(Object.entries(r).filter(([k]) => derived.has(k))));
      } catch { /* 试算失败不影响填写 */ }
    }, 500);
    return () => clearTimeout(timer);
  }, [computeTick, lines, editing, meta, linesOn]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (silent = false): Promise<string | undefined> => {
    if (!guardAi()) return undefined;
    setBusy('save');
    try {
      const body = await payload();
      let docId = id;
      if (isNew) docId = (await api<{ id: string }>(`/biz/${docType}`, { body })).id;
      else await api(`/biz/${docType}/${id}`, { method: 'PUT', body });
      if (!silent) message.success(t('common.saved'));
      dirtyRef.current = false;
      if (isNew) {
        closeTab(location.pathname, true);
        navigate(`/biz/${docType}/${docId}`, { replace: true, state: null });
      } else {
        await load();
      }
      return docId;
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message + (Array.isArray(e.data) ? `:${(e.data as { path: string }[]).map((x) => x.path).join(', ')}` : ''));
      else if (isNew && onlyRequiredMissing(e)) {
        modal.confirm({ title: t('p2.askDraftTitle'), content: t('p2.askDraftContent'), okText: t('p2.askDraftOk'), onOk: saveDraft });
      }
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    const docId = editing ? await save(true) : id;
    if (!docId) return;
    setBusy('submit');
    try {
      const r = await api<{ warnings?: string[] } | undefined>(`/biz/${docType}/${docId}/submit`, { body: { ccUserIds } });
      message.success(t('doc.submitted'));
      // 预算「提醒」模式:已提交,逐条提示超支情况
      if (Array.isArray(r?.warnings) && r.warnings.length) {
        modal.warning({ title: t('fplan.warnTitle'), content: <div><div>{t('fplan.warnHint')}</div>{r.warnings.map((w, i) => <div key={i}>· {w}</div>)}</div> });
      }
      releaseTab(location.pathname);
      setCcOpen(false);
      setCcUserIds([]);
      if (docId === id) await load();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  useLeaveGuard(editing ? {
    isDirty: () => dirtyRef.current,
    saveDraft: async () => {
      if (isNew) {
        const draftKey = await persistDraft();
        return draftKey ? `/biz/${docType}/new?draft=${draftKey}` : undefined;
      }
      if (!guardAi()) return undefined;
      try {
        await api(`/biz/${docType}/${id}`, { method: 'PUT', body: await payload() });
        dirtyRef.current = false;
        message.success(t('common.saved'));
        return `/biz/${docType}/${id}`;
      } catch (e) {
        if (e instanceof ApiError) message.error(e.message);
        return undefined;
      }
    },
  } : null);

  const confirmThen = (title: string, content: string, fn: () => Promise<unknown>, danger = false) => modal.confirm({
    title, content, okButtonProps: { danger },
    onOk: async () => { try { await fn(); } catch (e) { message.error((e as ApiError).message); } },
  });

  const push = async (target: string) => {
    try {
      const d = await api<DocDetail>(`/biz/${docType}/${id}/push/${target}`, { method: 'POST' });
      navigate(`/biz/${target}/new`, { state: { draft: d } });
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };

  if (!doc || !meta || !md) return <Card><Spin /></Card>;
  const a = doc.actions;
  const myTask = doc.wf?.myTask;
  const attachTypes = meta.attachmentTypes ?? [];
  // 新建页的附件先挂在暂存稿上,保存后转挂到单据
  const attachDocType = isNew ? 'doc_draft' : docType;
  const attachDocId = (isNew ? draftId : id) ?? '';
  // 里程碑 data 的键显示名:取各办理阶段的字段定义
  const dataLabels = Object.fromEntries((meta.stages ?? []).flatMap((x) => (x.fields ?? []).map((f) => [f.key, pickName({ nameZh: f.labelZh, nameEn: f.labelEn })])));

  // —— 表头字段 ——
  const renderFieldInner = (f: FieldMeta) => {
    const access = fp[f.key];
    const label = pickName({ nameZh: f.labelZh, nameEn: f.labelEn });
    const span = { xs: 24, md: 12, xl: f.span ?? (f.type === 'textarea' ? 24 : 6) };
    if (access === 'hidden') {
      return <Col key={f.key} {...span}><Form.Item label={label}><Input disabled placeholder={t('biz.hiddenByPerm')} /></Form.Item></Col>;
    }
    // 结构化数据字段:按「单据.字段」用专用组件编辑(值由 Form.Item 注入)
    if (f.type === 'json') {
      const editor = docType === 'travel_claim' && f.key === 'allocations'
        ? <TravelAllocations editing={editing && access !== 'readonly'} total={total} currency={currency ?? ''} md={md} form={form} claimId={id} />
        : docType === 'daily_settlement' && f.key === 'payments'
          ? <SettlementPayments editing={editing && access !== 'readonly'} total={total} md={md} />
          : null;
      return <Col key={f.key} span={24}><Form.Item name={f.key} noStyle>{editor ?? <span />}</Form.Item></Col>;
    }
    // 系统计算字段直接显示当前值
    const taxComputed = meta.tax && !meta.amountFromHeader ? (f.key === 'netAmount' ? money(taxTotals.net) : f.key === 'taxAmount' ? money(taxTotals.tax) : null) : null;
    const computed = taxComputed ?? (f.key === 'rate' ? rate.toFixed(6) : f.key === 'baseAmount' ? money(total * rate) : f.key === 'totalAmount' && !meta.amountFromHeader && linesOn ? money(total) : null);
    if (computed !== null) return <Col key={f.key} {...span}><Form.Item label={label}><Input disabled className="text-right" value={computed} /></Form.Item></Col>;
    if (f.ref?.startsWith('doc:')) {
      const r = doc.refDocs?.[f.key] ?? (doc._source && doc[f.key] === doc._source.id ? { docType: doc._source.type, id: doc._source.id, docNo: doc._source.docNo } : undefined);
      // 可编辑的单据引用:下拉选已审批单据,旁边可点开查看
      if (!f.readonly && editing && access !== 'readonly') {
        return (
          <Col key={f.key} {...span}>
            <Form.Item label={label} required={!!(f.required || f.requiredWhenShown)} extra={r ? <Typography.Link style={{ fontSize: 12 }} onClick={() => navigate(`/biz/${r.docType}/${r.id}`)}>{r.docNo}</Typography.Link> : undefined}>
              <Space.Compact className="w-full">
                {/* 单据引用也要按必填 / 显示即必填校验(如差旅报销的关联出差申请) */}
                <Form.Item name={f.key} noStyle rules={f.required || f.requiredWhenShown ? [{ required: true, message: t('common.required') }] : undefined}><DocRefSelect f={f} form={form} /></Form.Item>
              </Space.Compact>
            </Form.Item>
          </Col>
        );
      }
      return (
        <Col key={f.key} {...span}>
          <Form.Item label={label}>
            {r ? <Typography.Link onClick={() => navigate(`/biz/${r.docType}/${r.id}`)}>{r.docNo}</Typography.Link> : <Input disabled />}
          </Form.Item>
          <Form.Item name={f.key} hidden><Input /></Form.Item>
        </Col>
      );
    }
    const aiState = aiMarks.header[f.key]; // undefined 未经 AI 填写;false 待核对;true 已核对
    const risk = f.type === 'ref' && f.ref === 'partner' ? <WatchedPartnerRisk form={form} name={f.key} md={md} /> : null;
    const item = (needProject = false) => (
      <Form.Item
        name={f.key} label={label} rules={(f.required || f.requiredWhenShown) && !f.readonly ? [{ required: true, message: t('common.required') }] : undefined}
        className={aiState === undefined ? undefined : aiState ? 'erp-ai-confirmed' : 'erp-ai-filled'}
        validateStatus={needProject ? 'error' : undefined} help={needProject ? t('alloc.needProject') : undefined}
        extra={risk || aiState !== undefined ? <>{risk}{aiState !== undefined && <AiCheck checked={aiState} onChange={(v) => setAiMarks((m) => ({ ...m, header: { ...m.header, [f.key]: v } }))} />}</> : undefined}
      >
        <FieldInput f={{ ...f, readonly: f.readonly || access === 'readonly' }} md={md} ownDeptIds={f.key === 'deptId' ? me?.deptIds : undefined} />
      </Form.Item>
    );
    // 表头同时有可见的费用科目与项目时(如业务支付),项目按所选科目提示必填
    const watchProject = editing && f.key === 'projectId' && allFields.some((x) => x.key === 'accountCode' && !x.hidden);
    return (
      <Col key={f.key} {...span}>
        {watchProject ? <WatchNeedProject form={form} md={md}>{item}</WatchNeedProject> : item()}
      </Col>
    );
  };

  const renderField = (f: FieldMeta) => (f.showWhen ? <WhenShown key={f.key} form={form} f={f}>{renderFieldInner(f)}</WhenShown> : renderFieldInner(f));

  const sectionFields = (key: string) => allFields.filter((f) => !f.hidden && (f.section ?? 'basic') === key);
  // 排在明细之后的区块(如差旅报销的费用摊销);内容简介放在明细之前的最后一个区块
  const mainSections = meta.sections.filter((s) => !s.afterLines);
  const tailSections = meta.sections.filter((s) => s.afterLines);

  // —— 明细列 ——
  const ro = !editing;
  const hasCreditCol = meta.lineColumns.some((c) => c.key === 'creditNote');
  const hasAiLines = lines.some((l) => aiMarks.lines[l.key]);
  const cols: ColumnsType<DocLine> = [
    { title: t('common.seq'), width: 56, align: 'center', render: (_, r) => (seqOf.get(r.key) ?? 0) + 1 },
    ...(hasAiLines ? [{
      title: t('p5.ai.checkCol'), key: '_ai', width: 100,
      render: (_: unknown, r: DocLine) => (aiMarks.lines[r.key]
        ? <AiCheck checked={lineAllConfirmed(aiMarks, r.key)} onChange={(v) => setAiMarks((m) => setLineConfirmed(m, r.key, v))} />
        : null),
    }] : []),
    ...meta.lineColumns.map((c) => ({
      title: <span>{c.required && !c.readonly && <span style={{ color: '#ff4d4f' }}>*</span>}{pickName({ nameZh: c.labelZh, nameEn: c.labelEn })}</span>,
      key: c.key, width: c.width ?? 140, align: (c.type === 'number' || c.type === 'money' ? 'right' : 'left') as 'right' | 'left',
      onCell: (r: DocLine) => {
        const st = aiMarks.lines[r.key]?.[c.key];
        return st === undefined ? {} : { className: st ? 'erp-ai-cell erp-ai-cell-ok' : 'erp-ai-cell' };
      },
      render: (_: unknown, r: DocLine) => {
        if (fp[c.key] === 'hidden') return <span className="text-gray-400">{t('biz.hiddenByPerm')}</span>;
        const value = c.key === 'amount' ? lineAmount(r) : meta.tax && c.key === 'taxAmount' ? lineTaxCalc(r).tax : r[c.key];
        // 税码留空:灰色提示实际生效的默认税码
        let taxHint: string | undefined;
        if (meta.tax && c.key === 'taxCode' && !r.taxCode) {
          const code = lineTaxCode(r);
          const tc = md.taxCodes.find((x) => x.code === code);
          taxHint = code ? t('taxDoc.defaultHint', { code, rate: tc ? Number(tc.rate) : 0 }) : t('taxDoc.noTax');
        }
        if (taxHint && (ro || c.readonly || fp[c.key] === 'readonly')) return <span className="text-gray-400">{taxHint}</span>;
        // 往来单位列:下方带风险提示与履约概况;有「资信情况」列时可一键填入
        const partnerNote = c.type === 'ref' && c.ref === 'partner'
          ? <PartnerRiskNote partnerId={value as string | undefined} md={md} onFill={!ro && hasCreditCol ? (text) => patchLine(r.key, { creditNote: text }) : undefined} />
          : null;
        if (ro || c.readonly || fp[c.key] === 'readonly') return <><FieldText f={c} value={value} md={md} />{partnerNote}</>;
        return (
          <>
            <FieldInput f={c} md={md} size="small" placeholder={taxHint} value={value} onChange={(v) => { patchLine(r.key, { [c.key]: v }); if (c.key === 'itemId' && v) void prefillPrice(r.key, String(v)); }} status={c.required && (value === null || value === undefined || value === '') ? 'error' : undefined} />
            {partnerNote}
          </>
        );
      },
    })),
  ];
  // 自定义列(合同清单等):表头 extraColumns 定义,值存在明细 extra 里
  if (meta.customColumns) {
    for (const x of extraColumns) {
      cols.push({
        title: <span>{x.label}{!ro && <CloseOutlined className="ml-1 erp-no-print" style={{ fontSize: 10, cursor: 'pointer' }} onClick={() => form.setFieldValue('extraColumns', extraColumns.filter((c) => c.key !== x.key))} />}</span>,
        key: x.key, width: 140,
        render: (_: unknown, r: DocLine) => {
          const v = String((r.extra as Record<string, string> | undefined)?.[x.key] ?? '');
          return ro ? v : <Input size="small" value={v} maxLength={500} onChange={(e) => patchLine(r.key, { extra: { ...((r.extra as object) ?? {}), [x.key]: e.target.value } })} />;
        },
      });
    }
  }
  const amountIdx = meta.lineColumns.findIndex((c) => c.key === 'amount');
  // 表格宽度 = 各列宽之和:列多时横向滚动,保持每列宽度不被压缩
  const linesWidth = cols.reduce((s, c) => s + Number(c.width ?? 140), editing ? 40 : 0);
  const linesTitleHit = meta.linesTitleWhen?.find((x) => String(linesTitleVal ?? doc[x.field] ?? '') === x.equals);
  const linesTitleMeta = linesTitleHit ?? meta.linesTitle;

  return (
    <Card size="small" styles={{ body: { padding: '8px 16px 16px' } }}>
      {/* 标题 + 工具栏 */}
      <div className="flex flex-wrap items-center gap-2 py-2 erp-no-print" style={{ borderBottom: '1px solid #f0f0f0' }}>
        <Typography.Title level={5} style={{ margin: 0 }} className="flex items-center gap-2">
          {pickName(meta)}
          {doc.docNo && <span className="text-gray-400 font-normal" style={{ fontSize: 13 }}>{doc.docNo}</span>}
          {doc.wf?.handling
            ? <Tag color="processing" className="!m-0">{t('p2.handling', { name: pickName(doc.wf.handling) })}</Tag>
            : <DocStatusTag status={doc.status} />}
        </Typography.Title>
        <div className="flex-1" />
        <Space wrap size={6}>
          <Button icon={<PlusOutlined />} disabled={isNew || !meta.canCreate} onClick={() => navigate(`/biz/${docType}/new`)}>{t('common.add')}</Button>
          <Button icon={<EditOutlined />} disabled={editing || !a?.edit} onClick={() => setEditing(true)}>{t('common.edit')}</Button>
          <Button icon={<CloseOutlined />} disabled={!editing || isNew} onClick={() => load()}>{t('common.cancel')}</Button>
          {isNew && editing && <Button icon={<SnippetsOutlined />} loading={busy === 'draft'} onClick={saveDraft}>{t('p2.draftBtn')}</Button>}
          {editing && aiConfigured && <Button icon={<RobotOutlined />} onClick={() => setAiOpen(true)}>{t('p5.ai.btn')}</Button>}
          <Button icon={<SaveOutlined />} disabled={!editing} loading={busy === 'save'} onClick={() => save()}>{t('common.save')}</Button>
          <Button icon={<DeleteOutlined />} danger disabled={!a?.delete}
            onClick={() => confirmThen(t('common.delete'), t('common.confirmDelete'), async () => { await api(`/biz/${docType}/${id}`, { method: 'DELETE' }); dirtyRef.current = false; closeTab(location.pathname); navigate(`/biz/${docType}`); }, true)}>
            {t('common.delete')}
          </Button>
          <Button type="primary" icon={<SendOutlined />} disabled={!(isNew ? meta.canCreate : a?.submit)} onClick={() => setCcOpen(true)}>{t('common.submit')}</Button>
          <Button icon={<RollbackOutlined />} disabled={!a?.withdraw}
            onClick={() => confirmThen(t('common.withdraw'), t('doc.withdrawConfirm'), async () => { await api(`/biz/${docType}/${id}/withdraw`, { method: 'POST' }); await load(); })}>
            {t('common.withdraw')}
          </Button>
          <Button icon={<PrinterOutlined />} disabled={isNew} onClick={() => window.open(`/print/${docType}/${id}`, '_blank')}>{t('biz.print')}</Button>
          <Button disabled={isNew} onClick={() => setFlowOpen(true)}>{t('flow.viewFlow')}</Button>
          {meta.aiReview && !isNew && <Button icon={<AuditOutlined />} onClick={() => setReviewOpen(true)}>{t('aitrade.review')}</Button>}
          {docType === 'delivery_note' && !isNew && (
            <Button icon={<ExportOutlined />} onClick={() => download(`/trade/delivery-notes/${id}/customs-draft`, `customs-draft-${doc.docNo}.xlsx`).catch((e) => message.error((e as ApiError).message))}>
              {t('aitrade.customsDraft')}
            </Button>
          )}
          {!!meta.pushTo.length && (
            <Dropdown disabled={!a?.push} menu={{ items: meta.pushTo.filter((p) => !a?.pushTargets || a.pushTargets.includes(p.target)).map((p) => ({ key: p.target, label: pickName({ nameZh: p.labelZh, nameEn: p.labelEn }) })), onClick: ({ key }) => push(key) }}>
              <Button icon={<ForkOutlined />} disabled={!a?.push}>{t('biz.push')} <DownOutlined /></Button>
            </Dropdown>
          )}
          <Button onClick={() => closeTab(location.pathname)}>{t('common.close')}</Button>
        </Space>
      </div>

      {doc._source && isNew && <Alert className="mt-3" type="info" showIcon title={t('biz.fromSource', { docNo: doc._source.docNo })} />}
      <OpinionBar history={history.data} />
      {myTask && myTask.kind !== 'approve'
        ? <HandlePanel task={myTask} stage={meta.stages?.find((x) => x.key === myTask.stage)} stages={meta.stages} attachmentTypes={meta.attachmentTypes ?? []} docType={docType} docId={id!} onDone={load} />
        : a?.approveTaskId && <ApprovePanel taskId={a.approveTaskId} docType={docType} docId={id!} onDone={load} />}

      {/* 执行进度 */}
      {!!doc.progress?.length && (
        <Row gutter={16} className="mt-3">
          {doc.progress.map((p) => (
            <Col key={p.labelZh} xs={24} md={12} xl={6}>
              <div className="text-xs text-gray-500">{pickName({ nameZh: p.labelZh, nameEn: p.labelEn })}:{money(p.done)} / {money(p.total)}</div>
              <Progress percent={p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0} size="small" />
            </Col>
          ))}
        </Row>
      )}

      {/* 一张单据一整页:表单(含明细与明细附件)→ 附件 → 审批记录;修改记录 / 沟通 / 关联单据放在最底部 */}
      <div className="mt-2">
      <Form form={form} disabled={!editing} onValuesChange={(changed) => { dirtyRef.current = true; autoDays(Object.keys(changed)); setAiMarks((m) => confirmHeaderKeys(m, Object.keys(changed))); setComputeTick((n) => n + 1); }} labelCol={{ flex: '118px' }} labelWrap colon={false} className="erp-doc-form">
        {mainSections.map((s) => (
          <SectionWhen key={s.key} form={form} w={s.showWhen}>
          <DocSection title={pickName({ nameZh: s.titleZh, nameEn: s.titleEn })}>
            <Row gutter={16}>
              {sectionFields(s.key).map(renderField)}
              {s.key === 'basic' && (
                <Col xs={24} md={12} xl={6}><Form.Item label={t('biz.status')}><Input disabled value={doc.wf?.handling ? t('p2.handling', { name: pickName(doc.wf.handling) }) : t(`doc.status.${doc.status}`)} /></Form.Item></Col>
              )}
              {s.key === mainSections[mainSections.length - 1]?.key && (
                <Col span={24}>
                  <Form.Item name="remark" label={t('biz.remark')}>
                    <Input.TextArea maxLength={1000} showCount autoSize={{ minRows: 3, maxRows: 12 }}
                      placeholder={editing && meta.summaryHint ? pickName({ nameZh: meta.summaryHint.zh, nameEn: meta.summaryHint.en }) : undefined} />
                  </Form.Item>
                </Col>
              )}
            </Row>
          </DocSection>
          </SectionWhen>
        ))}
        {meta.lineColumns.length > 0 && linesOn && (
          <DocSection title={linesTitleMeta ? pickName({ nameZh: linesTitleMeta.titleZh, nameEn: linesTitleMeta.titleEn }) : t('biz.lines')}>
            {/* lineEdit:none = 行由系统生成不显示工具栏;removeOnly = 下推带来的行只能删 / 排序 */}
            {editing && meta.lineEdit !== 'none' && (
              <Space size={6} className="mb-2 erp-no-print" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                {!meta.lineEdit && <Button size="small" icon={<PlusOutlined />} onClick={addLine}>{t('common.add')}</Button>}
                {!meta.lineEdit && <Button size="small" icon={<CopyOutlined />} disabled={!selected.length} onClick={copyLines}>{t('common.copy')}</Button>}
                <Button size="small" icon={<DeleteOutlined />} disabled={!selected.length} onClick={removeLines}>{t('common.delete')}</Button>
                <Button size="small" icon={<ArrowUpOutlined />} disabled={!selected.length} onClick={() => move(-1)}>{t('common.moveUp')}</Button>
                <Button size="small" icon={<ArrowDownOutlined />} disabled={!selected.length} onClick={() => move(1)}>{t('common.moveDown')}</Button>
                {!meta.plainLines && !meta.lineEdit && <Button size="small" icon={<ImportOutlined />} onClick={() => setImportOpen(true)}>{t('li.btn')}</Button>}
                {meta.customColumns && <Button size="small" icon={<InsertRowRightOutlined />} onClick={() => setColOpen(true)}>{t('li.addCol')}</Button>}
              </Space>
            )}
            <Table<DocLine>
              className="erp-lines" size="small" bordered rowKey="key" dataSource={lines} columns={cols}
              pagination={lines.length > 100 ? { pageSize: 50, size: 'small', showSizeChanger: false, showTotal: (n) => t('li.rows', { n }) } : false}
              scroll={{ x: Math.max(900, linesWidth) }} onRow={(r) => ({ 'data-ai-row': r.key } as React.HTMLAttributes<HTMLElement>)}
              rowSelection={editing && meta.lineEdit !== 'none' ? { selectedRowKeys: selected, onChange: (k) => setSelected(k as string[]), columnWidth: 40 } : undefined}
              summary={() => amountIdx < 0 || fp.amount === 'hidden' ? null : (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={amountIdx + 1 + (editing && meta.lineEdit !== 'none' ? 1 : 0) + (hasAiLines ? 1 : 0)} align="right">{t('common.total')}</Table.Summary.Cell>
                  {/* 带税单据:金额列合计按明细金额(与行口径一致),价税合计看表头 */}
                  <Table.Summary.Cell index={1} align="right">{money(meta.tax ? round2(countedLines.reduce((s, l) => s + lineAmount(l), 0)) : total)}</Table.Summary.Cell>
                  {meta.lineColumns.slice(amountIdx + 1).map((c, i) => (
                    <Table.Summary.Cell key={c.key} index={2 + i} align="right">{meta.tax && c.key === 'taxAmount' && fp.taxAmount !== 'hidden' ? money(taxTotals.tax) : null}</Table.Summary.Cell>
                  ))}
                </Table.Summary.Row>
              )}
            />
            {/* 明细附件:明细只列大项时,详细清单(Excel / PDF 扫描件)放这里 */}
            <ConfigProvider componentDisabled={false}>
              <div className="mt-3">
                <div className="mb-1" style={{ fontWeight: 600 }}>{t('dp.linesDetail')}<Typography.Text type="secondary" className="ml-2" style={{ fontWeight: 400, fontSize: 12 }}>{t('dp.linesDetailHint')}</Typography.Text></div>
                <DocAttachments docType={attachDocType} docId={attachDocId} category="lines_detail" compact readOnly={!isNew && !a?.edit} ensureDocId={isNew ? ensureDraft : undefined} />
              </div>
            </ConfigProvider>
          </DocSection>
        )}
        {tailSections.map((s) => (
          <SectionWhen key={s.key} form={form} w={s.showWhen}>
            <DocSection title={pickName({ nameZh: s.titleZh, nameEn: s.titleEn })}>
              <Row gutter={16}>{sectionFields(s.key).map(renderField)}</Row>
            </DocSection>
          </SectionWhen>
        ))}
      </Form>
      </div>

      {/* 物资追溯:需用计划全貌 / 领料批次来源 / 入库批次去向 */}
      {!isNew && docType === 'material_plan' && doc.status === 'approved' && <PlanOverviewPanel id={id!} refreshKey={version} />}
      {!isNew && docType === 'material_issue' && <IssueBatchesPanel id={id!} editable={!!a?.edit && !editing} refreshKey={version} />}
      {!isNew && docType === 'goods_receipt' && doc.status === 'approved' && <ReceiptBatchesPanel id={id!} refreshKey={version} />}
      {/* 合同收付款计划(草稿也能排)/ 审批中单据的预算占用 */}
      {/* 合同审批单只有直进财务的(租赁 / 服务 / 用工等)才有收付款计划;经业务单进财务的在主合同等上排计划 */}
      {!isNew && PLAN_DOC_TYPES.includes(docType) && (docType !== 'contract_approval' || doc.financeMode === 'direct') && <PaymentPlanPanel docType={docType} id={id!} refreshKey={version} />}
      {/* 合同的补充 / 停止记录(生效中或已停止的合同审批单) */}
      {!isNew && docType === 'contract_approval' && ['approved', 'terminated'].includes(doc.status) && <ContractHistoryPanel id={id!} hasAmount={!!doc.hasAmount} refreshKey={version} />}
      {/* 销项发票的电子发票(NRS):只提示、不阻断审批 */}
      {!isNew && docType === 'sales_invoice' && <EInvoicePanel invoiceId={id!} refreshKey={version} />}
      {!isNew && doc.status === 'approving' && BUDGET_CHECK_DOC_TYPES.includes(docType) && <BudgetCheckPanel docType={docType} id={id!} refreshKey={version} />}
      {/* 物流节点:进口挂采购订单、出口挂发货单,审批通过后登记 */}
      {!isNew && (docType === 'purchase_order' || docType === 'delivery_note') && doc.status === 'approved' && (
        <ShipmentPanel docType={docType} id={id!} refreshKey={version} info={doc as unknown as ShipInfo} onChanged={() => void load()} />
      )}

      <DocSection title={t('p2.tabAttach')}>
        {!isNew && <DocCompare docType={docType} docId={id!} />}
        <AttachmentGroups
          docType={attachDocType} docId={attachDocId} types={attachTypes.filter((x) => x.key !== 'lines_detail')}
          signedCopy={meta.signedCopy} activeStage={myTask && myTask.kind !== 'approve' ? myTask.stage : null} activeTaskId={myTask?.id}
          stageName={(k) => { const st = meta.stages?.find((x) => x.key === k); return st ? pickName(st) : k; }}
          ensureDocId={isNew ? ensureDraft : undefined}
        />
      </DocSection>

      {!isNew && (
        <DocSection title={t('p2.approvalRecord')}>
          <CurrentHandler history={history.data} />
          <FlowChart history={history.data} milestones={doc.milestones} dataLabels={dataLabels} />
          <ApprovalTimeline docType={docType} docId={id!} refreshKey={version} />
        </DocSection>
      )}

      {!isNew && (
        <Tabs
          className="mt-2" size="small"
          items={[
            { key: 'changes', label: t('p2.tabChanges'), children: <ChangesTab docType={docType} docId={id!} refreshKey={version} /> },
            { key: 'comments', label: t('collab.comments'), children: <DocComments docType={docType} docId={id!} /> },
            { key: 'links', label: t('collab.links'), children: <DocLinks docType={docType} docId={id!} /> },
          ]}
        />
      )}

      {meta.aiReview && id && <ContractReviewDrawer docType={docType} docId={id} open={reviewOpen} onClose={() => setReviewOpen(false)} />}

      <LineImportModal
        open={importOpen} onClose={() => setImportOpen(false)} docType={docType} docName={pickName(meta)} labelOf={labelOf}
        onApply={(rows, extra, replace) => {
          // 导入带来的自定义列:同名列沿用已有的 key,新列顺延编号
          const cur = [...extraColumns];
          const rename = new Map<string, string>();
          for (const c of extra) {
            const hit = cur.find((x) => x.label === c.label);
            if (hit) { rename.set(c.key, hit.key); continue; }
            let n = cur.length + 1;
            while (cur.some((x) => x.key === `x${n}`)) n++;
            cur.push({ key: `x${n}`, label: c.label });
            rename.set(c.key, `x${n}`);
          }
          if (extra.length) form.setFieldValue('extraColumns', cur);
          const added = rows.map((r) => ({
            ...r, key: newKey(),
            ...(r.extra ? { extra: Object.fromEntries(Object.entries(r.extra as Record<string, string>).map(([k, v]) => [rename.get(k) ?? k, v])) } : {}),
          })) as DocLine[];
          setLines((ls) => (replace ? added : [...ls.filter((l) => !isBlankLine(l)), ...added]));
          message.success(t('li.applied', { n: added.length }));
        }}
      />
      <CustomColumnModal open={colOpen} onClose={() => setColOpen(false)} existing={extraColumns} onAdd={(c) => form.setFieldValue('extraColumns', [...extraColumns, c])} />

      <AiFillDrawer open={aiOpen} onClose={() => { setAiOpen(false); setAiInit(null); }} docType={docType} onApply={applyAi} initial={aiInit} />

      <Drawer title={t('flow.viewFlow')} open={flowOpen} onClose={() => setFlowOpen(false)} size={420}>
        {id && <ApprovalTimeline docType={docType} docId={id} refreshKey={version} />}
      </Drawer>

      <Modal title={t('collab.ccTitle')} open={ccOpen} onCancel={() => setCcOpen(false)} onOk={submit} confirmLoading={busy === 'submit'}>
        <Typography.Paragraph>{t('doc.submitConfirm')}</Typography.Paragraph>
        <div className="mb-1">{t('collab.ccLabel')}</div>
        <Select mode="multiple" allowClear className="w-full" value={ccUserIds} onChange={setCcUserIds} showSearch optionFilterProp="label"
          options={md.users.map((u) => ({ value: u.id, label: userLabel(u, md) }))} />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('collab.ccHint')}</Typography.Text>
      </Modal>
    </Card>
  );
}

