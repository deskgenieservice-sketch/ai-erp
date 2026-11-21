// ============================================================
// 通用单据页(按引擎 meta 渲染,所有引擎单据共用)
//  工具栏:新增 / 编辑 / 取消 / 保存 / 删除 / 提交(可抄送)/ 撤回 / 打印 / 查看流程 / 下推 / 关闭
//  审批面板、执行进度、表头分组、明细子表、附件 / 沟通 / 关联单据 / 审批记录
//  字段权限:隐藏字段显示「无权查看」,只读字段不可编辑(服务端同样校验)
// ============================================================
import {
  ArrowDownOutlined, AuditOutlined, ExportOutlined, ArrowUpOutlined, CloseOutlined, CopyOutlined, DeleteOutlined, DownOutlined, EditOutlined,
  ForkOutlined, PlusOutlined, PrinterOutlined, RollbackOutlined, SaveOutlined, SendOutlined,
} from '@ant-design/icons';
import {
  Alert, App, Button, Card, Col, ConfigProvider, Drawer, Dropdown, Form, Input, Modal, Progress, Row, Select, Space, Spin, Table, Tabs, Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams } from 'react-router';
import { api, ApiError, download } from '../../api/client';
import { ApprovalTimeline } from '../../components/ApprovalTimeline';
import { ApprovePanel } from '../../components/ApprovePanel';
import { DocAttachments, DocComments, DocLinks } from '../../components/DocCollab';
import { DocSection } from '../../components/DocSection';
import { DocStatusTag } from '../../components/StatusTag';
import { useTabs, useTabTitle } from '../../layout/tabs';
import { money, pickName } from '../../utils/format';
import { useFxRates, useMasterdata } from '../../utils/masterdata';
import { useAuth } from '../../auth/AuthProvider';
import { FieldInput, FieldText } from './BizField';
import { ContractReviewDrawer } from './ContractReviewDrawer';
import type { DocDetail, DocLine, DocMeta, FieldMeta } from './types';

let keySeq = 0;
const newKey = () => `l${Date.now()}${keySeq++}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** 引擎内置的表头字段(所有单据都有) */
function builtinFields(t: (k: string) => string, amountFromHeader: boolean): FieldMeta[] {
  const f = (key: string, labelKey: string, rest: Partial<FieldMeta>): FieldMeta => ({ key, labelZh: t(labelKey), labelEn: t(labelKey), type: 'text', ...rest });
  return [
    f('docNo', 'biz.docNo', { readonly: true, section: 'basic' }),
    f('docDate', 'biz.docDate', { type: 'date', required: true, section: 'basic' }),
    f('deptId', 'biz.dept', { type: 'ref', ref: 'dept', required: true, section: 'basic' }),
    f('ownerId', 'biz.owner', { type: 'ref', ref: 'user', required: true, section: 'basic' }),
    f('currency', 'biz.currency', { type: 'ref', ref: 'currency', required: true, section: 'biz' }),
    f('rate', 'biz.rate', { type: 'number', readonly: true, precision: 6, section: 'biz' }),
    f('totalAmount', 'biz.totalAmount', { type: 'money', readonly: !amountFromHeader, required: amountFromHeader, section: 'biz' }),
    f('baseAmount', 'biz.baseAmount', { type: 'money', readonly: true, section: 'biz' }),
  ];
}

export default function BizFormPage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const { docType = '', id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const location = useLocation();
  const { closeTab } = useTabs();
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
  const [ccUserIds, setCcUserIds] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const [taxDefaults, setTaxDefaults] = useState<{ sales: string; purchase: string }>({ sales: '', purchase: '' });

  const draft = (location.state as { draft?: DocDetail } | null)?.draft;
  useTabTitle(meta ? `${pickName(meta)}${doc?.docNo ? ` ${doc.docNo}` : ''}` : undefined);

  const load = useCallback(async () => {
    try {
      const m = await api<DocMeta>(`/biz/${docType}/meta`);
      const d = id ? await api<DocDetail>(`/biz/${docType}/${id}`) : draft ?? await api<DocDetail>(`/biz/${docType}/defaults`);
      setMeta(m);
      setDoc(d);
      setLines((d.lines ?? []).map((l) => ({ ...l, key: String(l.id ?? newKey()) })));
      setEditing(!id);
      setVersion((v) => v + 1);
    } catch (e) {
      message.error((e as ApiError).message);
    }
  }, [docType, id, draft, message]);

  useEffect(() => { void load(); }, [load]);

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
  const allFields = useMemo(
    () => (meta ? [...builtinFields(t, meta.amountFromHeader).filter((f) => !meta.plainLines || !AMOUNT_KEYS.includes(f.key)), ...meta.fields] : []),
    [meta, t], // eslint-disable-line react-hooks/exhaustive-deps
  );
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

  const total = meta?.amountFromHeader ? Number(headerAmount ?? 0) : meta?.tax ? taxTotals.gross : round2(countedLines.reduce((s, l) => s + lineAmount(l), 0));

  // —— 明细操作 ——
  const patchLine = (key: string, patch: Record<string, unknown>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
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
    const v = form.getFieldsValue(true);
    const body: Record<string, unknown> = { ...v, lines: lines.map(({ key: _k, amount: _a, ...l }) => l) };
    if (doc?._source) body._source = doc._source;
    return body;
  };

  const save = async (silent = false): Promise<string | undefined> => {
    setBusy('save');
    try {
      const body = await payload();
      let docId = id;
      if (isNew) docId = (await api<{ id: string }>(`/biz/${docType}`, { body })).id;
      else await api(`/biz/${docType}/${id}`, { method: 'PUT', body });
      if (!silent) message.success(t('common.saved'));
      if (isNew) {
        closeTab(location.pathname, true);
        navigate(`/biz/${docType}/${docId}`, { replace: true, state: null });
      } else {
        await load();
      }
      return docId;
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message + (Array.isArray(e.data) ? `:${(e.data as { path: string }[]).map((x) => x.path).join(', ')}` : ''));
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
      await api(`/biz/${docType}/${docId}/submit`, { body: { ccUserIds } });
      message.success(t('doc.submitted'));
      setCcOpen(false);
      setCcUserIds([]);
      if (docId === id) await load();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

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

  // —— 表头字段 ——
  const renderField = (f: FieldMeta) => {
    const access = fp[f.key];
    const label = pickName({ nameZh: f.labelZh, nameEn: f.labelEn });
    const span = { xs: 24, md: 12, xl: f.span ?? (f.type === 'textarea' ? 24 : 6) };
    if (access === 'hidden') {
      return <Col key={f.key} {...span}><Form.Item label={label}><Input disabled placeholder={t('biz.hiddenByPerm')} /></Form.Item></Col>;
    }
    // 系统计算字段直接显示当前值
    const taxComputed = meta.tax && !meta.amountFromHeader ? (f.key === 'netAmount' ? money(taxTotals.net) : f.key === 'taxAmount' ? money(taxTotals.tax) : null) : null;
    const computed = taxComputed ?? (f.key === 'rate' ? rate.toFixed(6) : f.key === 'baseAmount' ? money(total * rate) : f.key === 'totalAmount' && !meta.amountFromHeader ? money(total) : null);
    if (computed !== null) return <Col key={f.key} {...span}><Form.Item label={label}><Input disabled className="text-right" value={computed} /></Form.Item></Col>;
    if (f.ref?.startsWith('doc:')) {
      const r = doc.refDocs?.[f.key] ?? (doc._source && doc[f.key] === doc._source.id ? { docType: doc._source.type, id: doc._source.id, docNo: doc._source.docNo } : undefined);
      return (
        <Col key={f.key} {...span}>
          <Form.Item label={label}>
            {r ? <Typography.Link onClick={() => navigate(`/biz/${r.docType}/${r.id}`)}>{r.docNo}</Typography.Link> : <Input disabled />}
          </Form.Item>
          <Form.Item name={f.key} hidden><Input /></Form.Item>
        </Col>
      );
    }
    return (
      <Col key={f.key} {...span}>
        <Form.Item name={f.key} label={label} rules={f.required && !f.readonly ? [{ required: true, message: t('common.required') }] : undefined}>
          <FieldInput f={{ ...f, readonly: f.readonly || access === 'readonly' }} md={md} ownDeptIds={f.key === 'deptId' ? me?.deptIds : undefined} />
        </Form.Item>
      </Col>
    );
  };

  const sectionFields = (key: string) => allFields.filter((f) => (f.section ?? 'basic') === key);

  // —— 明细列 ——
  const ro = !editing;
  const cols: ColumnsType<DocLine> = [
    { title: t('common.seq'), width: 56, align: 'center', render: (_, __, i) => i + 1 },
    ...meta.lineColumns.map((c) => ({
      title: <span>{c.required && !c.readonly && <span style={{ color: '#ff4d4f' }}>*</span>}{pickName({ nameZh: c.labelZh, nameEn: c.labelEn })}</span>,
      key: c.key, width: c.width ?? 140, align: (c.type === 'number' || c.type === 'money' ? 'right' : 'left') as 'right' | 'left',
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
        if (ro || c.readonly || fp[c.key] === 'readonly') return <FieldText f={c} value={value} md={md} />;
        return <FieldInput f={c} md={md} size="small" placeholder={taxHint} value={value} onChange={(v) => patchLine(r.key, { [c.key]: v })} status={c.required && (value === null || value === undefined || value === '') ? 'error' : undefined} />;
      },
    })),
  ];
  const amountIdx = meta.lineColumns.findIndex((c) => c.key === 'amount');

  return (
    <Card size="small" styles={{ body: { padding: '8px 16px 16px' } }}>
      {/* 标题 + 工具栏 */}
      <div className="flex flex-wrap items-center gap-2 py-2 erp-no-print" style={{ borderBottom: '1px solid #f0f0f0' }}>
        <Typography.Title level={5} style={{ margin: 0 }} className="flex items-center gap-2">
          {pickName(meta)}
          {doc.docNo && <span className="text-gray-400 font-normal" style={{ fontSize: 13 }}>{doc.docNo}</span>}
          <DocStatusTag status={doc.status} />
        </Typography.Title>
        <div className="flex-1" />
        <Space wrap size={6}>
          <Button icon={<PlusOutlined />} disabled={isNew || !meta.canCreate} onClick={() => navigate(`/biz/${docType}/new`)}>{t('common.add')}</Button>
          <Button icon={<EditOutlined />} disabled={editing || !a?.edit} onClick={() => setEditing(true)}>{t('common.edit')}</Button>
          <Button icon={<CloseOutlined />} disabled={!editing || isNew} onClick={() => load()}>{t('common.cancel')}</Button>
          <Button icon={<SaveOutlined />} disabled={!editing} loading={busy === 'save'} onClick={() => save()}>{t('common.save')}</Button>
          <Button icon={<DeleteOutlined />} danger disabled={!a?.delete}
            onClick={() => confirmThen(t('common.delete'), t('common.confirmDelete'), async () => { await api(`/biz/${docType}/${id}`, { method: 'DELETE' }); closeTab(location.pathname); navigate(`/biz/${docType}`); }, true)}>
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
            <Dropdown disabled={!a?.push} menu={{ items: meta.pushTo.map((p) => ({ key: p.target, label: pickName({ nameZh: p.labelZh, nameEn: p.labelEn }) })), onClick: ({ key }) => push(key) }}>
              <Button icon={<ForkOutlined />} disabled={!a?.push}>{t('biz.push')} <DownOutlined /></Button>
            </Dropdown>
          )}
          <Button onClick={() => closeTab(location.pathname)}>{t('common.close')}</Button>
        </Space>
      </div>

      {doc._source && isNew && <Alert className="mt-3" type="info" showIcon title={t('biz.fromSource', { docNo: doc._source.docNo })} />}
      {a?.approveTaskId && <ApprovePanel taskId={a.approveTaskId} docType={docType} docId={id!} onDone={load} />}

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

      {/* 表头 */}
      <Form form={form} disabled={!editing} labelCol={{ flex: '118px' }} labelWrap colon={false} className="erp-doc-form">
        {meta.sections.map((s) => (
          <DocSection key={s.key} title={pickName({ nameZh: s.titleZh, nameEn: s.titleEn })}>
            <Row gutter={16}>
              {sectionFields(s.key).map(renderField)}
              {s.key === 'basic' && (
                <Col xs={24} md={12} xl={6}><Form.Item label={t('biz.status')}><Input disabled value={t(`doc.status.${doc.status}`)} /></Form.Item></Col>
              )}
              {s.key === meta.sections[meta.sections.length - 1].key && (
                <Col span={24}><Form.Item name="remark" label={t('biz.remark')}><Input.TextArea maxLength={1000} showCount autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item></Col>
              )}
            </Row>
          </DocSection>
        ))}

        {/* 页签 */}
        <Tabs
          className="mt-2"
          items={[
            ...(meta.lineColumns.length ? [{
              key: 'lines', label: t('biz.lines'),
              children: (
                <>
                  {editing && (
                    <Space size={6} className="mb-2 erp-no-print" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <Button size="small" icon={<PlusOutlined />} onClick={addLine}>{t('common.add')}</Button>
                      <Button size="small" icon={<CopyOutlined />} disabled={!selected.length} onClick={copyLines}>{t('common.copy')}</Button>
                      <Button size="small" icon={<DeleteOutlined />} disabled={!selected.length} onClick={removeLines}>{t('common.delete')}</Button>
                      <Button size="small" icon={<ArrowUpOutlined />} disabled={!selected.length} onClick={() => move(-1)}>{t('common.moveUp')}</Button>
                      <Button size="small" icon={<ArrowDownOutlined />} disabled={!selected.length} onClick={() => move(1)}>{t('common.moveDown')}</Button>
                    </Space>
                  )}
                  <Table<DocLine>
                    className="erp-lines" size="small" bordered rowKey="key" pagination={false} dataSource={lines} columns={cols}
                    scroll={{ x: 900 }}
                    rowSelection={editing ? { selectedRowKeys: selected, onChange: (k) => setSelected(k as string[]), columnWidth: 40 } : undefined}
                    summary={() => amountIdx < 0 || fp.amount === 'hidden' ? null : (
                      <Table.Summary.Row>
                        <Table.Summary.Cell index={0} colSpan={amountIdx + 1 + (editing ? 1 : 0)} align="right">{t('common.total')}</Table.Summary.Cell>
                        {/* 带税单据:金额列合计按明细金额(与行口径一致),价税合计看表头 */}
                        <Table.Summary.Cell index={1} align="right">{money(meta.tax ? round2(countedLines.reduce((s, l) => s + lineAmount(l), 0)) : total)}</Table.Summary.Cell>
                        {meta.lineColumns.slice(amountIdx + 1).map((c, i) => (
                          <Table.Summary.Cell key={c.key} index={2 + i} align="right">{meta.tax && c.key === 'taxAmount' && fp.taxAmount !== 'hidden' ? money(taxTotals.tax) : null}</Table.Summary.Cell>
                        ))}
                      </Table.Summary.Row>
                    )}
                  />
                </>
              ),
            }] : []),
            ...(isNew ? [] : [
              // 协同页签不受单据只读状态影响
              { key: 'attachments', label: t('collab.attachments'), children: <ConfigProvider componentDisabled={false}><DocAttachments docType={docType} docId={id!} /></ConfigProvider> },
              { key: 'comments', label: t('collab.comments'), children: <ConfigProvider componentDisabled={false}><DocComments docType={docType} docId={id!} /></ConfigProvider> },
              { key: 'links', label: t('collab.links'), children: <DocLinks docType={docType} docId={id!} /> },
              { key: 'flow', label: t('expense.tabs.flow'), children: <ApprovalTimeline docType={docType} docId={id!} refreshKey={version} /> },
            ]),
          ]}
        />
      </Form>

      {meta.aiReview && id && <ContractReviewDrawer docType={docType} docId={id} open={reviewOpen} onClose={() => setReviewOpen(false)} />}

      <Drawer title={t('flow.viewFlow')} open={flowOpen} onClose={() => setFlowOpen(false)} size={420}>
        {id && <ApprovalTimeline docType={docType} docId={id} refreshKey={version} />}
      </Drawer>

      <Modal title={t('collab.ccTitle')} open={ccOpen} onCancel={() => setCcOpen(false)} onOk={submit} confirmLoading={busy === 'submit'}>
        <Typography.Paragraph>{t('doc.submitConfirm')}</Typography.Paragraph>
        <div className="mb-1">{t('collab.ccLabel')}</div>
        <Select mode="multiple" allowClear className="w-full" value={ccUserIds} onChange={setCcUserIds} showSearch optionFilterProp="label"
          options={md.users.map((u) => ({ value: u.id, label: pickName(u) }))} />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('collab.ccHint')}</Typography.Text>
      </Modal>
    </Card>
  );
}

