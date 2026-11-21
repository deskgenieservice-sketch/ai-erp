// 税务台账:申报汇总(增值税 / VAT 应纳与留抵、月末结转;WHT 代扣、缴纳与被扣缴)、按税码台账与明细、WHT 清单;导出 Excel
import { DownloadOutlined } from '@ant-design/icons';
import { App, Button, Card, Col, DatePicker, Descriptions, Empty, Modal, Popconfirm, Radio, Row, Space, Switch, Table, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError, download } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { BookSelect, useBooks } from './glShared';

type Named = { nameZh: string; nameEn: string };
interface Jur {
  jurisdiction: 'CN' | 'NG'; dueDate: string;
  vat: { output: number; input: number; broughtForward: number; payable: number; carriedForward: number; transfer: { id: string; voucherNo: string; status: string } | null; netAccount: string; netBalance: number; paid: number };
  wht: { withheld: number; remitted: number; outstanding: number; credits: number; creditBalance: number };
}
interface LedgerRow extends Named { code: string; jurisdiction: string; kind: string; rate: number; glAccountCode: string; base: number; tax: number; count: number; estimated: boolean }
interface DetailRow { id: string; date: string; voucherNo: string; summary: string; base: number; tax: number; estimated: boolean; partner: (Named & { code: string; taxNo: string | null }) | null }
interface ReconRow extends Named { code: string; kind: string; bookTax: number; invoiceTax: number; diff: number }
interface UninvoicedRow { docType: string; id: string; docNo: string; docDate: string; partnerNameZh: string | null; partnerNameEn: string | null; currency: string; totalAmount: number; invoicedAmount: number; uninvoiced: number }
interface WhtRow { partnerId: string | null; partner: (Named & { code: string; taxNo: string | null }) | null; base: number; tax: number; count: number; codes: string[] }

const amt = (v: number) => <span style={{ color: v < 0 ? '#ff4d4f' : undefined }}>{money(v)}</span>;

export default function TaxPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [bookId, setBookId] = useState<string>();
  const books = useBooks((id) => setBookId((v) => v ?? id));
  const book = books.data?.find((b) => b.id === bookId);
  const [children, setChildren] = useState(true);
  const [period, setPeriod] = useState<Dayjs>(dayjs().subtract(1, 'month'));
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('year'), dayjs()]);
  const [side, setSide] = useState<'payable' | 'receivable'>('payable');
  const [detail, setDetail] = useState<LedgerRow>();
  const [busy, setBusy] = useState(false);
  const inc = book?.type === 'company' && children ? 1 : 0;
  const p = period.format('YYYY-MM');
  const rq = bookId ? { bookId, from: range[0].format('YYYY-MM'), to: range[1].format('YYYY-MM'), includeChildren: inc } : null;
  const rkey = JSON.stringify(rq);

  const summary = useApi(() => (bookId ? api<{ jurisdictions: Jur[] }>('/finance/tax/summary', { query: { bookId, period: p, includeChildren: inc } }) : Promise.resolve(undefined)), [bookId, p, inc]);
  const ledger = useApi(() => (rq ? api<{ rows: LedgerRow[] }>('/finance/tax/ledger', { query: rq }) : Promise.resolve(undefined)), [rkey]);
  const wht = useApi(() => (rq ? api<{ rows: WhtRow[] }>('/finance/tax/wht', { query: { ...rq, side } }) : Promise.resolve(undefined)), [rkey, side]);

  const recon = useApi(() => (rq ? api<{ rows: ReconRow[]; uninvoiced: UninvoicedRow[]; uninvoicedCount: number }>('/finance/tax/invoice-reconcile', { query: rq }) : Promise.resolve(undefined)), [rkey]);

  const transfer = (jur: 'CN' | 'NG') => async () => {
    setBusy(true);
    try {
      const r = await api<{ ids: string[]; existing?: string }>('/finance/tax/vat-transfer', { method: 'POST', body: { bookId, period: p, jurisdiction: jur } });
      message.success(r.ids.length ? t('tax.transferDone') : t('tax.transferExists', { no: r.existing }));
      await summary.reload();
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };

  const jurCard = (j: Jur) => (
    <Col xs={24} xl={12} key={j.jurisdiction}>
      <Card size="small" title={<Space>{t(`tax.jur.${j.jurisdiction}`)}<Tag>{t('tax.due', { date: j.dueDate })}</Tag></Space>}
        extra={can('finance:voucher:manage') && (
          j.vat.transfer
            ? <Tag color={j.vat.transfer.status === 'pending' ? 'orange' : 'green'} className="cursor-pointer" onClick={() => navigate('/finance/vouchers')}>{t('tax.transferred')} {j.vat.transfer.voucherNo}</Tag>
            : <Popconfirm title={t('tax.transferConfirm', { period: p })} onConfirm={transfer(j.jurisdiction)}><Button size="small" loading={busy} disabled={!j.vat.output}>{t('tax.transfer')}</Button></Popconfirm>
        )}
      >
        <Descriptions size="small" column={1} bordered title={j.jurisdiction === 'CN' ? t('tax.vatCN') : t('tax.vatNG')} items={[
          { key: 'o', label: t('tax.output'), children: money(j.vat.output) },
          { key: 'i', label: t('tax.input'), children: money(j.vat.input) },
          { key: 'b', label: t('tax.broughtForward'), children: money(j.vat.broughtForward) },
          { key: 'p', label: <b>{t('tax.payable')}</b>, children: <b>{money(j.vat.payable)}</b> },
          { key: 'c', label: t('tax.carriedForward'), children: money(j.vat.carriedForward) },
          { key: 'n', label: t('tax.netBalance', { account: j.vat.netAccount }), children: money(j.vat.netBalance) },
          { key: 'd', label: t('tax.paid'), children: money(j.vat.paid) },
        ]} />
        {j.jurisdiction === 'NG' && (
          <Descriptions className="mt-3" size="small" column={1} bordered title={t('tax.wht')} items={[
            { key: 'w', label: t('tax.withheld'), children: money(j.wht.withheld) },
            { key: 'r', label: t('tax.remitted'), children: money(j.wht.remitted) },
            { key: 'o', label: <b>{t('tax.outstanding')}</b>, children: <b>{money(j.wht.outstanding)}</b> },
            { key: 'c', label: t('tax.credits'), children: money(j.wht.credits) },
            { key: 'b', label: t('tax.creditBalance'), children: money(j.wht.creditBalance) },
          ]} />
        )}
      </Card>
    </Col>
  );

  const ledgerCols: ColumnsType<LedgerRow> = [
    { title: t('tax.code'), width: 150, render: (_, r) => <Typography.Link onClick={() => setDetail(r)}>{r.code}</Typography.Link> },
    { title: t('tax.name'), render: (_, r) => <Space>{pickName(r)}<Tag>{t(`tax.jur.${r.jurisdiction}`)}</Tag></Space> },
    { title: t('tax.rate'), dataIndex: 'rate', width: 80, align: 'right', render: (v: number) => `${v}%` },
    { title: t('tax.account'), dataIndex: 'glAccountCode', width: 100 },
    { title: t('tax.base'), dataIndex: 'base', width: 150, align: 'right', render: (v: number, r) => <Space size={4}>{amt(v)}{r.estimated && <Tag color="gold">{t('tax.est')}</Tag>}</Space> },
    { title: t('tax.tax'), dataIndex: 'tax', width: 140, align: 'right', render: amt },
    { title: t('tax.count'), dataIndex: 'count', width: 70, align: 'right' },
  ];
  const whtCols: ColumnsType<WhtRow> = [
    { title: t('tax.party'), render: (_, r) => (r.partner ? `${r.partner.code} ${pickName(r.partner)}` : <span className="text-gray-400">{t('tax.noParty')}</span>) },
    { title: t('tax.tin'), width: 150, render: (_, r) => r.partner?.taxNo ?? <span className="text-gray-400">{t('tax.noTin')}</span> },
    { title: t('tax.code'), width: 200, render: (_, r) => r.codes.join(', ') },
    { title: t('tax.base'), dataIndex: 'base', width: 140, align: 'right', render: amt },
    { title: side === 'payable' ? t('tax.withheld') : t('tax.credits'), dataIndex: 'tax', width: 140, align: 'right', render: amt },
    { title: t('tax.count'), dataIndex: 'count', width: 70, align: 'right' },
  ];
  const reconCols: ColumnsType<ReconRow> = [
    { title: t('invrec.code'), dataIndex: 'code', width: 150 },
    { title: t('invrec.name'), render: (_, r) => pickName(r) },
    { title: t('invrec.kind'), dataIndex: 'kind', width: 110, render: (v: string) => t(`invrec.kinds.${v}`) },
    { title: t('invrec.bookTax'), dataIndex: 'bookTax', width: 150, align: 'right', render: amt },
    { title: t('invrec.invoiceTax'), dataIndex: 'invoiceTax', width: 150, align: 'right', render: amt },
    { title: t('invrec.diff'), dataIndex: 'diff', width: 150, align: 'right', render: (v: number) => <span style={{ color: v ? '#fa8c16' : undefined, fontWeight: v ? 600 : undefined }}>{money(v)}</span> },
  ];
  const uninvoicedCols: ColumnsType<UninvoicedRow> = [
    { title: t('invrec.docNo'), width: 170, render: (_, r) => <Typography.Link onClick={() => navigate(`/biz/${r.docType}/${r.id}`)}>{r.docNo}</Typography.Link> },
    { title: t('invrec.docType'), dataIndex: 'docType', width: 100, render: (v: string) => t(`invrec.types.${v}`) },
    { title: t('invrec.partner'), render: (_, r) => pickName({ nameZh: r.partnerNameZh ?? '', nameEn: r.partnerNameEn ?? '' }) },
    { title: t('invrec.date'), dataIndex: 'docDate', width: 110 },
    { title: t('invrec.total'), dataIndex: 'totalAmount', width: 140, align: 'right', render: (v: number, r) => `${r.currency} ${money(v)}` },
    { title: t('invrec.invoiced'), dataIndex: 'invoicedAmount', width: 140, align: 'right', render: (v: number) => money(v) },
    { title: t('invrec.left'), dataIndex: 'uninvoiced', width: 140, align: 'right', render: (v: number) => <b>{money(v)}</b> },
  ];
  const rangePicker = <DatePicker.RangePicker picker="month" allowClear={false} value={range} onChange={(v) => v?.[0] && v[1] && setRange([v[0], v[1]])} />;

  return (
    <Card
      size="small" title={t('menu.tax')}
      extra={(
        <Space wrap>
          <BookSelect books={books.data} value={bookId} onChange={setBookId} />
          {book?.type === 'company' && <span>{t('gl.includeChildren')} <Switch size="small" checked={children} onChange={setChildren} /></span>}
        </Space>
      )}
    >
      <Tabs items={[
        {
          key: 'sum', label: t('tax.tabSummary'),
          children: (
            <>
              <Space className="mb-3"><span>{t('tax.period')}</span><DatePicker picker="month" allowClear={false} value={period} onChange={(v) => v && setPeriod(v)} /></Space>
              {summary.data?.jurisdictions.length ? <Row gutter={[12, 12]}>{summary.data.jurisdictions.map(jurCard)}</Row> : <Empty />}
              <Typography.Paragraph type="secondary" className="mt-2 mb-0" style={{ fontSize: 12 }}>{t('tax.sumNote')}</Typography.Paragraph>
            </>
          ),
        },
        {
          key: 'ledger', label: t('tax.tabLedger'),
          children: (
            <>
              <Space className="mb-3" wrap>
                {rangePicker}
                <Button icon={<DownloadOutlined />} disabled={!rq} onClick={() => rq && download(`/finance/tax/export?${new URLSearchParams(Object.entries(rq).map(([k, v]) => [k, String(v)]))}`, `tax-${rq.from}-${rq.to}.xlsx`).catch((e) => message.error(String(e)))}>{t('tax.export')}</Button>
              </Space>
              <Table<LedgerRow> rowKey="code" size="small" loading={ledger.loading} dataSource={ledger.data?.rows} columns={ledgerCols} pagination={false} scroll={{ x: 900 }} />
              <Typography.Paragraph type="secondary" className="mt-2 mb-0" style={{ fontSize: 12 }}>{t('tax.ledgerNote')}</Typography.Paragraph>
            </>
          ),
        },
        {
          key: 'wht', label: t('tax.tabWht'),
          children: (
            <>
              <Space className="mb-3" wrap>
                {rangePicker}
                <Radio.Group optionType="button" value={side} onChange={(e) => setSide(e.target.value)} options={[{ value: 'payable', label: t('tax.whtPayable') }, { value: 'receivable', label: t('tax.whtReceivable') }]} />
              </Space>
              <Table<WhtRow> rowKey={(r) => r.partnerId ?? '-'} size="small" loading={wht.loading} dataSource={wht.data?.rows} columns={whtCols} pagination={false} scroll={{ x: 900 }} />
              <Typography.Paragraph type="secondary" className="mt-2 mb-0" style={{ fontSize: 12 }}>{side === 'payable' ? t('tax.whtPayableNote') : t('tax.whtReceivableNote')}</Typography.Paragraph>
            </>
          ),
        },
        {
          key: 'invrec', label: t('invrec.tab'),
          children: (
            <>
              <Space className="mb-3" wrap>{rangePicker}</Space>
              <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('invrec.note')}</Typography.Paragraph>
              <Table<ReconRow> rowKey="code" size="small" loading={recon.loading} dataSource={recon.data?.rows} columns={reconCols} pagination={false} scroll={{ x: 800 }} />
              <Typography.Title level={5} className="mt-4">{t('invrec.uninvoiced')}</Typography.Title>
              {(recon.data?.uninvoicedCount ?? 0) > (recon.data?.uninvoiced.length ?? 0) && <Typography.Text type="secondary">{t('invrec.truncated', { n: recon.data?.uninvoicedCount, shown: recon.data?.uninvoiced.length })}</Typography.Text>}
              <Table<UninvoicedRow> rowKey="id" size="small" loading={recon.loading} dataSource={recon.data?.uninvoiced} columns={uninvoicedCols} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 900 }} />
              <Typography.Paragraph type="secondary" className="mt-2 mb-0" style={{ fontSize: 12 }}>{t('invrec.limit')}</Typography.Paragraph>
            </>
          ),
        },
      ]} />
      {detail && rq && <DetailModal q={rq} row={detail} onClose={() => setDetail(undefined)} />}
    </Card>
  );
}

function DetailModal({ q, row, onClose }: { q: { bookId: string; from: string; to: string; includeChildren: number }; row: LedgerRow; onClose: () => void }) {
  const { t } = useTranslation();
  const d = useApi(() => api<DetailRow[]>('/finance/tax/detail', { query: { ...q, code: row.code } }), []);
  return (
    <Modal open title={`${row.code} ${pickName(row)}(${q.from} ~ ${q.to})`} footer={null} onCancel={onClose} width={960}>
      <Table<DetailRow>
        rowKey="id" size="small" loading={d.loading} dataSource={d.data} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 880 }}
        columns={[
          { title: t('vch.date'), dataIndex: 'date', width: 100 },
          { title: t('vch.voucherNo'), dataIndex: 'voucherNo', width: 180 },
          { title: t('vch.summary'), dataIndex: 'summary' },
          { title: t('tax.party'), width: 180, render: (_, r) => (r.partner ? <Space orientation="vertical" size={0}><span>{pickName(r.partner)}</span>{r.partner.taxNo && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.partner.taxNo}</Typography.Text>}</Space> : '') },
          { title: t('tax.base'), dataIndex: 'base', width: 130, align: 'right', render: (v: number, r) => <Space size={4}>{amt(v)}{r.estimated && <Tag color="gold">{t('tax.est')}</Tag>}</Space> },
          { title: t('tax.tax'), dataIndex: 'tax', width: 120, align: 'right', render: amt },
        ]}
      />
    </Modal>
  );
}
