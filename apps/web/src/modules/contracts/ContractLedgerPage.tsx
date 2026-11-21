// 合同台账:跨合同类单据的统一查询、统计与导出
import { DownloadOutlined, SearchOutlined } from '@ant-design/icons';
import { App, Button, Card, Col, DatePicker, Input, Row, Select, Space, Statistic, Table, Tag, Typography, theme } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { CatalogPicker } from '../../components/CatalogPicker';
import { RiskTag, useRiskColor } from '../../components/PartnerRisk';
import { DocStatusTag } from '../../components/StatusTag';
import { partnerItems } from '../../utils/catalog';
import { money, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface LedgerItem {
  docType: string; typeNameZh: string; typeNameEn: string; id: string; docNo: string; contractCode: string | null; title: string;
  partner: { id: string; nameZh: string; nameEn: string; riskLevel: string | null } | null;
  direction: 'income' | 'expense' | 'none'; currency: string; totalAmount: string | number; baseAmount: string | number; status: string;
  docDate: string; submittedAt: string | null; approvedAt: string | null; signedDate: string | null; filedAt: string | null; completedAt: string | null;
  endDate: string | null; executedAmount: string | number | null; invoicedAmount: string | number | null;
}
interface Ledger {
  items: LedgerItem[];
  summary: {
    count: number; baseAmount: string | number; income: string | number; expense: string | number; signed: number; unsigned: number;
    byType: { docType: string; typeNameZh: string; typeNameEn: string; count: number; baseAmount: string | number }[];
  };
}
interface Filters { event: string; range: [Dayjs, Dayjs] | null; types: string[]; partnerId: string | null; status: string | undefined; keyword: string }

const CONTRACT_TYPES = ['sales_contract', 'main_contract', 'purchase_order', 'sub_contract', 'contract_approval'];
const EVENTS = [['', 'evDocDate'], ['submitted', 'evSubmitted'], ['approved', 'evApproved'], ['signed', 'evSigned'], ['filed', 'evFiled'], ['completed', 'evCompleted']] as const;
const STATUSES = ['draft', 'approving', 'approved', 'rejected', 'withdrawn'];

const initial = (): Filters => ({ event: '', range: [dayjs().startOf('year'), dayjs().endOf('year')], types: [], partnerId: null, status: undefined, keyword: '' });
const day = (v?: string | null) => (v ? v.slice(0, 10) : '');
const minute = (v?: string | null) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '');
const moneyOrBlank = (v: unknown) => (v === null || v === undefined || v === '' ? '' : money(v));

export default function ContractLedgerPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const md = useMasterdata();
  const { token } = theme.useToken();
  const colorOf = useRiskColor();
  const [draft, setDraft] = useState<Filters>(initial);
  const [applied, setApplied] = useState<Filters>(initial);
  const baseCode = md?.currencies.find((c) => c.isBase)?.code ?? '';

  const { data, loading, error } = useApi(() => api<Ledger>('/contracts/ledger', {
    query: {
      event: applied.event, from: applied.range?.[0].format('YYYY-MM-DD'), to: applied.range?.[1].format('YYYY-MM-DD'),
      types: applied.types.join(','), partnerId: applied.partnerId, status: applied.status, keyword: applied.keyword.trim(),
    },
  }), [JSON.stringify({ ...applied, range: applied.range?.map((d) => d.format('YYYY-MM-DD')) })]);

  useEffect(() => { if (error) message.error(error.message); }, [error, message]);

  const typeName = (r: { typeNameZh: string; typeNameEn: string }) => pickName({ nameZh: r.typeNameZh, nameEn: r.typeNameEn });
  const today = dayjs().startOf('day');
  // 到期日:已过期标红,30 天内到期标橙;已完结的不再提醒
  const endCell = (r: LedgerItem) => {
    if (!r.endDate) return '';
    const d = day(r.endDate);
    const left = dayjs(d).diff(today, 'day');
    if (r.completedAt) return d;
    if (left < 0) return <span style={{ color: token.colorError }}>{d} ({t('ctr.expired')})</span>;
    if (left <= 30) return <span style={{ color: token.colorWarning }}>{d} ({t('ctr.expiring', { n: left })})</span>;
    return d;
  };

  const columns: ColumnsType<LedgerItem> = [
    { title: t('ctr.colType'), width: 110, render: (_, r) => typeName(r) },
    { title: t('ctr.colDocNo'), dataIndex: 'docNo', width: 150, fixed: 'left', render: (v: string, r) => <Typography.Link onClick={() => navigate(`/biz/${r.docType}/${r.id}`)}>{v}</Typography.Link> },
    { title: t('ctr.colCode'), dataIndex: 'contractCode', width: 130 },
    { title: t('ctr.colTitle'), dataIndex: 'title', width: 220, ellipsis: true },
    {
      title: t('ctr.colPartner'), width: 200,
      render: (_, r) => r.partner && (
        <Space size={4} wrap>
          <span style={{ color: colorOf(r.partner.riskLevel) }}>{pickName(r.partner)}</span>
          <RiskTag level={r.partner.riskLevel} />
        </Space>
      ),
    },
    { title: t('ctr.colDirection'), dataIndex: 'direction', width: 80, render: (v: LedgerItem['direction']) => <Tag color={v === 'income' ? 'green' : v === 'expense' ? 'orange' : 'default'}>{t(`ctr.dir.${v}`)}</Tag> },
    { title: t('ctr.colAmount'), width: 150, align: 'right', render: (_, r) => `${r.currency} ${money(r.totalAmount)}` },
    { title: t('ctr.colBase'), dataIndex: 'baseAmount', width: 130, align: 'right', render: (v) => money(v) },
    { title: t('ctr.colStatus'), dataIndex: 'status', width: 90, render: (v: string) => <DocStatusTag status={v} /> },
    { title: t('ctr.colApproved'), dataIndex: 'approvedAt', width: 140, render: minute },
    { title: t('ctr.colSigned'), dataIndex: 'signedDate', width: 110, render: day },
    { title: t('ctr.colFiled'), dataIndex: 'filedAt', width: 140, render: minute },
    { title: t('ctr.colEnd'), dataIndex: 'endDate', width: 170, render: (_, r) => endCell(r) },
    { title: t('ctr.colExecuted'), dataIndex: 'executedAmount', width: 120, align: 'right', render: moneyOrBlank },
    { title: t('ctr.colInvoiced'), dataIndex: 'invoicedAmount', width: 120, align: 'right', render: moneyOrBlank },
  ];

  /** 前端按当前结果生成 CSV(带 BOM,Excel 打开中文不乱码);项目内无 xlsx 库,沿用 CSV 导出 */
  const exportCsv = () => {
    if (!data) return;
    // 文本以 = + - @ 开头时加前缀,避免被 Excel 当公式执行
    const esc = (v: unknown) => {
      let s = v === null || v === undefined ? '' : String(v);
      if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const head = [t('ctr.colType'), t('ctr.colDocNo'), t('ctr.colCode'), t('ctr.colTitle'), t('ctr.colPartner'), t('ctr.riskLabel'), t('ctr.colDirection'), t('ctr.colCurrency'),
      t('ctr.colAmount'), t('ctr.colBase'), t('ctr.colStatus'), t('ctr.colApproved'), t('ctr.colSigned'), t('ctr.colFiled'), t('ctr.colEnd'), t('ctr.colExecuted'), t('ctr.colInvoiced')];
    const rows = data.items.map((r) => [
      typeName(r), r.docNo, r.contractCode, r.title, r.partner ? pickName(r.partner) : '', r.partner ? t(`ctr.riskLevel.${r.partner.riskLevel ?? 'normal'}`) : '',
      t(`ctr.dir.${r.direction}`), r.currency, Number(r.totalAmount), Number(r.baseAmount), t(`doc.status.${r.status}`),
      minute(r.approvedAt), day(r.signedDate), minute(r.filedAt), day(r.endDate),
      r.executedAmount === null || r.executedAmount === undefined ? '' : Number(r.executedAmount),
      r.invoicedAmount === null || r.invoicedAmount === undefined ? '' : Number(r.invoicedAmount),
    ]);
    const csv = [head, ...rows].map((row) => row.map(esc).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${t('ctr.title')}-${dayjs().format('YYYYMMDD')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const s = data?.summary;
  const stats: { key: string; label: string; value: string | number; suffix?: string }[] = s ? [
    { key: 'count', label: t('ctr.statCount'), value: s.count },
    { key: 'total', label: `${t('ctr.statTotal')}`, value: money(s.baseAmount), suffix: baseCode },
    { key: 'income', label: t('ctr.statIncome'), value: money(s.income), suffix: baseCode },
    { key: 'expense', label: t('ctr.statExpense'), value: money(s.expense), suffix: baseCode },
    { key: 'signed', label: t('ctr.statSigned'), value: s.signed },
    { key: 'unsigned', label: t('ctr.statUnsigned'), value: s.unsigned },
  ] : [];
  const partnerPicker = useMemo(() => partnerItems(md), [md]);
  const run = () => {
    if (draft.event && !draft.range) { message.warning(t('ctr.rangeNeeded')); return; }
    setApplied(draft);
  };

  return (
    <Card size="small" title={t('ctr.title')} extra={<Button icon={<DownloadOutlined />} disabled={!data?.items.length} onClick={exportCsv}>{t('ctr.exportExcel')}</Button>}>
      <Row gutter={[8, 8]} className="mb-3">
        <Col xs={24} sm={12} lg={5}>
          <Select className="w-full" aria-label={t('ctr.eventDim')} value={draft.event} onChange={(v) => setDraft({ ...draft, event: v })} options={EVENTS.map(([v, k]) => ({ value: v, label: t(`ctr.${k}`) }))} />
        </Col>
        <Col xs={24} sm={12} lg={7}>
          <DatePicker.RangePicker className="w-full" value={draft.range} onChange={(v) => setDraft({ ...draft, range: v && v[0] && v[1] ? [v[0], v[1]] : null })} />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Select mode="multiple" allowClear className="w-full" maxTagCount="responsive" placeholder={t('ctr.types')} value={draft.types} onChange={(v) => setDraft({ ...draft, types: v })}
            options={CONTRACT_TYPES.map((c) => ({ value: c, label: t(`doctype.${c}`) }))} />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <CatalogPicker items={partnerPicker} title={t('catalog.partner')} placeholder={t('ctr.partner')} value={draft.partnerId} onChange={(v) => setDraft({ ...draft, partnerId: v })} />
        </Col>
        <Col xs={24} sm={12} lg={5}>
          <Select allowClear className="w-full" placeholder={t('ctr.status2')} value={draft.status} onChange={(v) => setDraft({ ...draft, status: v })} options={STATUSES.map((x) => ({ value: x, label: t(`doc.status.${x}`) }))} />
        </Col>
        <Col xs={24} sm={12} lg={9}>
          <Input allowClear placeholder={t('ctr.keywordPh')} value={draft.keyword} onChange={(e) => setDraft({ ...draft, keyword: e.target.value })} onPressEnter={run} maxLength={100} />
        </Col>
        <Col xs={24} lg={4}><Button type="primary" icon={<SearchOutlined />} loading={loading} onClick={run}>{t('ctr.query')}</Button></Col>
      </Row>

      {s && (
        <>
          <Row gutter={[8, 8]}>
            {stats.map((x) => (
              <Col key={x.key} xs={12} md={8} xl={4}>
                <Card size="small"><Statistic title={x.label} value={x.value} suffix={x.suffix} styles={{ content: { fontSize: 18 } }} /></Card>
              </Col>
            ))}
          </Row>
          {!!s.byType.length && (
            <div className="my-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-gray-500">{t('ctr.byTypeTotal')}</span>
              {s.byType.map((x) => <Tag key={x.docType} color="blue" className="!m-0">{typeName(x)} {x.count}{t('ctr.unit')} / {money(x.baseAmount)}</Tag>)}
            </div>
          )}
        </>
      )}

      <Table<LedgerItem>
        className="mt-2" size="small" bordered rowKey={(r) => `${r.docType}:${r.id}`} loading={loading}
        dataSource={data?.items ?? []} columns={columns} scroll={{ x: 2000 }}
        pagination={{ pageSize: 20, showSizeChanger: true, showTotal: (n) => `${n}` }}
      />
    </Card>
  );
}
