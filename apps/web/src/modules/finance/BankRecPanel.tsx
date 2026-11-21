// 银行对账工作台(导入流水、自动 / 手工勾兑、流水生成凭证、已勾兑记录)与余额调节表
import { BulbOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Col, Collapse, DatePicker, Descriptions, Form, Input, InputNumber, Modal, Popconfirm, Row, Select, Space, Table, Tag, Typography, Upload } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, upload } from '../../api/client';
import { CatalogPicker } from '../../components/CatalogPicker';
import { money } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { BankSuggestDrawer } from './BankSuggestDrawer';
import { AUX, AuxInput, BookSelect, useAccounts, useBooks } from './glShared';

interface StmtRow { id: string; txnDate: string; amount: number; summary: string | null; counterparty: string | null; refNo: string | null; balance: number | null }
interface JRow { id: string; date: string; voucherNo: string; sourceNo: string; summary: string; amount: number }
interface Workbench { account: { currency: string; recStartDate: string | null }; statements: StmtRow[]; journal: JRow[] }
interface MatchRow {
  id: string; auto: boolean; createdAt: string;
  statements: { id: string; txnDate: string; amount: number; summary: string | null; refNo: string | null }[];
  journal: { id: string; date: string; voucherNo: string; summary: string; amount: number }[];
}
interface ImportResult { created: number; duplicated: number; beforeStart: number; errors: { row: number; message: string }[] }

const r2 = (v: number) => Math.round(v * 100) / 100;
const amt = (v: number) => <span style={{ color: v < 0 ? '#ff4d4f' : undefined }}>{money(v)}</span>;
const sumOf = (rows: { id: string; amount: number }[], ids: React.Key[]) => r2(rows.filter((r) => ids.includes(r.id)).reduce((s, r) => s + r.amount, 0));

export function BankRecPanel({ bankId, onChanged }: { bankId: string; onChanged: () => void }) {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const wb = useApi(() => api<Workbench>(`/finance/cashier/${bankId}/workbench`), [bankId]);
  const [showHistory, setShowHistory] = useState(false);
  const history = useApi(() => (showHistory ? api<MatchRow[]>(`/finance/cashier/${bankId}/matches`) : Promise.resolve(undefined)), [bankId, showHistory]);
  const [sSel, setSSel] = useState<React.Key[]>([]);
  const [jSel, setJSel] = useState<React.Key[]>([]);
  const [mSel, setMSel] = useState<React.Key[]>([]);
  const [tolerance, setTolerance] = useState(5);
  const [dateOrder, setDateOrder] = useState<'auto' | 'DMY' | 'MDY' | 'YMD'>('auto');
  const [busy, setBusy] = useState(false);
  const [voucherFor, setVoucherFor] = useState<StmtRow>();
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [aiConfigured, setAiConfigured] = useState(false);
  useEffect(() => {
    api<{ configured: boolean }>('/ai/status').then((s) => setAiConfigured(s.configured)).catch(() => setAiConfigured(false));
  }, []);

  const stmts = wb.data?.statements ?? [];
  const journal = wb.data?.journal ?? [];
  const sSum = sumOf(stmts, sSel);
  const jSum = sumOf(journal, jSel);
  const canMatch = sSel.length > 0 && jSel.length > 0 && sSum === jSum;

  const refresh = async () => {
    setSSel([]); setJSel([]); setMSel([]);
    await Promise.all([wb.reload(), showHistory ? history.reload() : Promise.resolve()]);
    onChanged();
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };

  const doImport = (file: File) => run(async () => {
    const r = await upload<ImportResult>(`/finance/cashier/${bankId}/statements/import`, file, { dateOrder });
    if (r.errors.length) {
      modal.error({
        title: t('cash.importErrors'), width: 560,
        content: <ul className="pl-4 mb-0">{r.errors.map((e) => <li key={e.row}>#{e.row}:{e.message}</li>)}</ul>,
      });
      return;
    }
    message.success(t('cash.importDone', { created: r.created, duplicated: r.duplicated, beforeStart: r.beforeStart }));
    await refresh();
  });

  const stmtCols: ColumnsType<StmtRow> = [
    { title: t('cash.date'), dataIndex: 'txnDate', width: 100 },
    { title: t('cash.summary'), render: (_, r) => <Space orientation="vertical" size={0}><span>{r.summary}</span>{r.counterparty && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.counterparty}</Typography.Text>}</Space> },
    { title: t('cash.refNo'), dataIndex: 'refNo', width: 110, ellipsis: true },
    { title: t('cash.income'), align: 'right', width: 110, render: (_, r) => (r.amount > 0 ? money(r.amount) : '') },
    { title: t('cash.expense'), align: 'right', width: 110, render: (_, r) => (r.amount < 0 ? money(-r.amount) : '') },
  ];
  const jCols: ColumnsType<JRow> = [
    { title: t('cash.date'), dataIndex: 'date', width: 100 },
    { title: t('cash.summary'), render: (_, r) => <Space orientation="vertical" size={0}><span>{r.summary}</span><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.voucherNo}</Typography.Text></Space> },
    { title: t('cash.income'), align: 'right', width: 110, render: (_, r) => (r.amount > 0 ? money(r.amount) : '') },
    { title: t('cash.expense'), align: 'right', width: 110, render: (_, r) => (r.amount < 0 ? money(-r.amount) : '') },
  ];
  const side = (title: string, n: number, sum: number) => (
    <Space size={12}><b>{title}</b><Typography.Text type="secondary">{t('cash.selected')} {n} · {money(sum)}</Typography.Text></Space>
  );

  return (
    <>
      <Space wrap className="mb-2">
        <span>{t('cash.dateOrder')}</span>
        <Select
          value={dateOrder} onChange={setDateOrder} style={{ width: 120 }} aria-label={t('cash.dateOrder')}
          options={(['auto', 'DMY', 'MDY', 'YMD'] as const).map((v) => ({ value: v, label: t(`cash.dateOrder${v === 'auto' ? 'Auto' : v}`) }))}
        />
        <Upload accept=".xlsx,.csv" showUploadList={false} beforeUpload={(f) => { void doImport(f); return false; }}>
          <Button icon={<UploadOutlined />} loading={busy}>{t('cash.import')}</Button>
        </Upload>
        <span>{t('cash.tolerance')}</span>
        <InputNumber min={0} max={31} value={tolerance} onChange={(v) => setTolerance(v ?? 0)} style={{ width: 70 }} />
        <Button loading={busy} onClick={() => run(async () => {
          const r = await api<{ matched: number }>(`/finance/cashier/${bankId}/auto-match`, { method: 'POST', body: { toleranceDays: tolerance } });
          message.success(t('cash.autoDone', { n: r.matched }));
          await refresh();
        })}>{t('cash.autoMatch')}</Button>
        <Button type="primary" disabled={!canMatch} loading={busy} onClick={() => run(async () => {
          await api(`/finance/cashier/${bankId}/match`, { method: 'POST', body: { statementIds: sSel, voucherLineIds: jSel } });
          message.success(t('cash.matchDone'));
          await refresh();
        })}>{t('cash.matchSelected')}</Button>
        {aiConfigured && <Button icon={<BulbOutlined />} onClick={() => setSuggestOpen(true)}>{t('p5.bank.btn')}</Button>}
        <Button disabled={sSel.length !== 1 || jSel.length > 0} onClick={() => setVoucherFor(stmts.find((s) => s.id === sSel[0]))}>{t('cash.toVoucher')}</Button>
        <Popconfirm title={t('cash.deleteConfirm', { n: sSel.length })} disabled={!sSel.length} onConfirm={() => run(async () => {
          const r = await api<{ deleted: number }>(`/finance/cashier/${bankId}/statements/delete`, { method: 'POST', body: { ids: sSel } });
          message.success(t('cash.deleted', { n: r.deleted }));
          await refresh();
        })}>
          <Button danger disabled={!sSel.length}>{t('cash.deleteStmt')}</Button>
        </Popconfirm>
      </Space>
      <Alert
        type="info" showIcon className="mb-2"
        title={<>{t('cash.matchHint')} {t('cash.recStart')}:{wb.data?.account.recStartDate ?? t('cash.notSet')}</>}
        description={<span style={{ fontSize: 12 }}>{t('cash.importHint')}</span>}
      />
      {(sSel.length > 0 || jSel.length > 0) && (
        <Alert className="mb-2" type={canMatch ? 'success' : 'warning'} title={`${t('cash.diff')}:${money(r2(sSum - jSum))}`} />
      )}
      <Row gutter={12}>
        <Col xs={24} lg={12}>
          <Table<StmtRow>
            rowKey="id" size="small" loading={wb.loading} dataSource={stmts} columns={stmtCols} pagination={{ pageSize: 50, hideOnSinglePage: true }}
            title={() => side(t('cash.stmtSide'), sSel.length, sSum)} rowSelection={{ selectedRowKeys: sSel, onChange: setSSel }} scroll={{ x: 560 }}
          />
        </Col>
        <Col xs={24} lg={12}>
          <Table<JRow>
            rowKey="id" size="small" loading={wb.loading} dataSource={journal} columns={jCols} pagination={{ pageSize: 50, hideOnSinglePage: true }}
            title={() => side(t('cash.bookSide'), jSel.length, jSum)} rowSelection={{ selectedRowKeys: jSel, onChange: setJSel }} scroll={{ x: 480 }}
          />
        </Col>
      </Row>
      <Collapse
        className="mt-3" onChange={(k) => setShowHistory(k.length > 0)}
        items={[{
          key: 'h', label: t('cash.history'),
          children: (
            <>
              <Popconfirm title={t('cash.unmatchConfirm', { n: mSel.length })} disabled={!mSel.length} onConfirm={() => run(async () => {
                await api(`/finance/cashier/${bankId}/unmatch`, { method: 'POST', body: { ids: mSel } });
                await refresh();
              })}>
                <Button className="mb-2" disabled={!mSel.length}>{t('cash.unmatch')}</Button>
              </Popconfirm>
              <Table<MatchRow>
                rowKey="id" size="small" loading={history.loading} dataSource={history.data} pagination={{ pageSize: 20, hideOnSinglePage: true }}
                rowSelection={{ selectedRowKeys: mSel, onChange: setMSel }} scroll={{ x: 800 }}
                columns={[
                  { title: t('cash.stmtSide'), render: (_, m) => m.statements.map((s) => <div key={s.id}>{s.txnDate} {s.summary} {amt(s.amount)}</div>) },
                  { title: t('cash.bookSide'), render: (_, m) => m.journal.map((j) => <div key={j.id}>{j.date} {j.voucherNo} {amt(j.amount)}</div>) },
                  { title: t('cash.matchedAt'), width: 170, render: (_, m) => <Space>{dayjs(m.createdAt).format('YYYY-MM-DD HH:mm')}<Tag>{m.auto ? t('cash.auto') : t('cash.manual')}</Tag></Space> },
                ]}
              />
            </>
          ),
        }]}
      />
      {voucherFor && (
        <StatementVoucherModal bankId={bankId} stmt={voucherFor} onClose={(done) => { setVoucherFor(undefined); if (done) void refresh(); }} />
      )}
      <BankSuggestDrawer bankId={bankId} open={suggestOpen} onClose={() => setSuggestOpen(false)} />
    </>
  );
}

/** 银行流水 → 手工凭证(待审核) */
function StatementVoucherModal({ bankId, stmt, onClose }: { bankId: string; stmt: StmtRow; onClose: (done: boolean) => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const acc = useAccounts();
  const [form] = Form.useForm();
  const [bookId, setBookId] = useState<string>();
  const books = useBooks((id) => setBookId((v) => v ?? id));
  const [aux, setAux] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);
  const accountCode = Form.useWatch('accountCode', form) as string | undefined;
  const need = useMemo(() => {
    const a = accountCode ? acc.byCode.get(accountCode) : undefined;
    return AUX.filter((k) => k.key !== 'employeeId' && k.key !== 'contractCode').map((k) => ({ k, required: !!a?.[k.need] }));
  }, [accountCode, acc.byCode]);

  const submit = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const r = await api<{ voucherNo: string }>(`/finance/cashier/${bankId}/statements/${stmt.id}/voucher`, { method: 'POST', body: { ...v, bookId, ...aux } });
      message.success(t('cash.voucherCreated', { no: r.voucherNo }));
      onClose(true);
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={t('cash.toVoucherTitle')} onCancel={() => onClose(false)} onOk={submit} confirmLoading={busy} width={560} destroyOnHidden>
      <Alert type="info" className="mb-3" title={t('cash.toVoucherHint')} />
      <Descriptions size="small" column={2} className="mb-3" items={[
        { key: 'd', label: t('cash.date'), children: stmt.txnDate },
        { key: 'a', label: stmt.amount > 0 ? t('cash.income') : t('cash.expense'), children: money(Math.abs(stmt.amount)) },
      ]} />
      <Form form={form} layout="vertical" initialValues={{ summary: stmt.summary ?? '' }}>
        <Form.Item label={t('cash.book')} required><BookSelect books={books.data} value={bookId} onChange={setBookId} width={480} /></Form.Item>
        <Form.Item name="accountCode" label={t('cash.counterAccount')} rules={[{ required: true }]}>
          <CatalogPicker title={t('catalog.account')} items={acc.leafItems} />
        </Form.Item>
        <Form.Item name="summary" label={t('cash.summary')} rules={[{ required: true, whitespace: true, max: 200 }]}><Input /></Form.Item>
        <Space wrap>
          {need.map(({ k, required }) => (
            <Space key={k.key} size={4}>
              <span>{t(`gl.aux.${k.key}`)}</span>
              <AuxInput md={md} k={k} required={required} value={aux[k.key]} onChange={(v) => setAux((x) => ({ ...x, [k.key]: v }))} />
            </Space>
          ))}
        </Space>
      </Form>
    </Modal>
  );
}

interface Rec {
  account: { currency: string; recStartDate: string | null; stmtOpening: number };
  asOf: string; bookBalance: number; bankBalance: number; bankInBookNot: number; bankOutBookNot: number; bookInBankNot: number; bookOutBankNot: number;
  adjustedBook: number; adjustedBank: number; balanced: boolean; difference: number; statementBalance: { date: string; balance: number } | null;
  bankOnly: { id: string; date: string; summary: string | null; counterparty: string | null; refNo: string | null; amount: number }[];
  bookOnly: { id: string; date: string; voucherNo: string; summary: string; amount: number }[];
}

/** 余额调节表:左企业、右银行,下方列未达账项明细 */
export function ReconciliationPanel({ bankId }: { bankId: string }) {
  const { t } = useTranslation();
  const [asOf, setAsOf] = useState<Dayjs>(dayjs());
  const rec = useApi(() => api<Rec>(`/finance/cashier/${bankId}/reconciliation`, { query: { asOf: asOf.format('YYYY-MM-DD') } }), [bankId, asOf.format('YYYY-MM-DD')]);
  const d = rec.data;
  const line = (label: string, v: number, bold = false) => (
    <div className="flex justify-between py-1" style={{ borderBottom: '1px solid var(--erp-border, #f0f0f0)', fontWeight: bold ? 600 : undefined }}>
      <span>{label}</span><span>{money(v)}</span>
    </div>
  );
  const mismatch = d?.statementBalance && r2(d.statementBalance.balance) !== d.bankBalance;

  return (
    <>
      <Space wrap className="mb-3">
        <span>{t('cash.asOf')}</span>
        <DatePicker allowClear={false} value={asOf} onChange={(v) => v && setAsOf(v)} />
        <Button onClick={() => window.print()}>{t('cash.print')}</Button>
      </Space>
      {d && (
        <>
          <Row gutter={24}>
            <Col xs={24} md={12}>
              {line(t('cash.bookBalance'), d.bookBalance, true)}
              {line(t('cash.bankIn'), d.bankInBookNot)}
              {line(t('cash.bankOut'), d.bankOutBookNot)}
              {line(t('cash.adjusted'), d.adjustedBook, true)}
            </Col>
            <Col xs={24} md={12}>
              {line(t('cash.bankBalance'), d.bankBalance, true)}
              {line(t('cash.bookIn'), d.bookInBankNot)}
              {line(t('cash.bookOut'), d.bookOutBankNot)}
              {line(t('cash.adjusted'), d.adjustedBank, true)}
            </Col>
          </Row>
          <Alert
            className="mt-3" showIcon type={d.balanced ? 'success' : 'error'}
            title={d.balanced ? t('cash.balanced') : t('cash.notBalanced', { diff: money(d.difference) })}
            description={`${t('cash.currency')} ${d.account.currency} · ${t('cash.recStart')}:${d.account.recStartDate ?? t('cash.notSet')} · ${t('cash.stmtOpening')}:${money(d.account.stmtOpening)}`}
          />
          {mismatch && (
            <Alert className="mt-2" showIcon type="warning" title={t('cash.stmtCheck', { balance: money(d.statementBalance!.balance), date: d.statementBalance!.date, calc: money(d.bankBalance) })} />
          )}
          <Row gutter={12} className="mt-3">
            <Col xs={24} lg={12}>
              <Typography.Title level={5}>{t('cash.bankSideTitle')}</Typography.Title>
              <Table
                rowKey="id" size="small" dataSource={d.bankOnly} pagination={false} locale={{ emptyText: t('cash.none') }}
                columns={[
                  { title: t('cash.date'), dataIndex: 'date', width: 100 },
                  { title: t('cash.summary'), render: (_, r) => [r.summary, r.counterparty].filter(Boolean).join(' · ') },
                  { title: t('cash.income'), align: 'right', width: 110, render: (_, r) => (r.amount > 0 ? money(r.amount) : '') },
                  { title: t('cash.expense'), align: 'right', width: 110, render: (_, r) => (r.amount < 0 ? money(-r.amount) : '') },
                ]}
              />
            </Col>
            <Col xs={24} lg={12}>
              <Typography.Title level={5}>{t('cash.bookSideTitle')}</Typography.Title>
              <Table
                rowKey="id" size="small" dataSource={d.bookOnly} pagination={false} locale={{ emptyText: t('cash.none') }}
                columns={[
                  { title: t('cash.date'), dataIndex: 'date', width: 100 },
                  { title: t('cash.summary'), render: (_, r) => <>{r.summary} <Typography.Text type="secondary">{r.voucherNo}</Typography.Text></> },
                  { title: t('cash.income'), align: 'right', width: 110, render: (_, r) => (r.amount > 0 ? money(r.amount) : '') },
                  { title: t('cash.expense'), align: 'right', width: 110, render: (_, r) => (r.amount < 0 ? money(-r.amount) : '') },
                ]}
              />
            </Col>
          </Row>
        </>
      )}
    </>
  );
}
