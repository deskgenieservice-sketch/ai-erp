// 数据查询(只给超级管理员):先定公司 → 部门 → 经办人 → 期间,再选查询主题,出「明细台账」或「汇总」
// - 与「自然语言查数」共用服务端同一个白名单查询器(/ask/run),口径一致;这里不经过 AI,条件全部看得见
// - 明细台账:逐张单据列出,点单据号打开原单;汇总:按经办人 / 项目 / 客户 / 月份等分组合计
// - 查询主题按管理口径预设在 TOPICS 里;要加主题只改这张表(字段名见 /ask/catalog)
import { DownloadOutlined, FilterOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Col, DatePicker, Empty, Row, Segmented, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { Dayjs } from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { ChartOption, EChart } from '../../components/EChart';
import { useTheme } from '../../theme/ThemeProvider';
import { money, pickName } from '../../utils/format';
import { useMasterdata, userLabel } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

type L = { zh: string; en: string };
interface Topic {
  key: string; label: L; dataset: string;
  /** 金额(汇总时合计这个字段) */
  amount: string;
  /** 原币金额与币种字段:选了币种时按原币合计;没有则该主题不能按币种筛选 */
  origAmount?: string;
  currencyField?: string;
  /** 汇总时额外合计的字段,如已收款 */
  extra?: string[];
  /** 期间按哪个日期字段 */
  dateField: string;
  /** 「经办人」对应的字段 */
  userField: string;
  /** 明细台账显示的列 */
  list: string[];
  /** 可选的汇总维度 */
  dims: string[];
  /** 主题固定条件(如里程碑只取「提交」) */
  fixed?: { field: string; op: 'eq'; value: string }[];
}
interface Group { key: string; label: L; topics: Topic[] }

// 单据类数据集的通用前 8 列:docNo docDate status deptId ownerId currency totalAmount baseAmount
const DOC_COLS = ['docNo', 'docDate', 'ownerId', 'deptId'];
const t3 = (zh: string, en: string): L => ({ zh, en });
const docTopic = (key: string, label: L, dataset: string, middle: string[], dims: string[], extra: string[] = [], dateField = 'docDate'): Topic => ({
  key, label, dataset, amount: 'baseAmount', origAmount: 'totalAmount', currencyField: 'currency', extra, dateField, userField: 'ownerId',
  list: [...DOC_COLS.slice(0, 2), ...middle, 'ownerId', 'currency', 'totalAmount', 'baseAmount', ...extra, 'status'],
  dims: ['ownerId', ...dims, 'deptId'],
});

export const TOPICS: Group[] = [
  {
    key: 'all', label: t3('综合', 'General'), topics: [
      {
        key: 'handled', label: t3('经办事项(全部单据)', 'Handled items (all documents)'), dataset: 'doc_event', amount: 'baseAmount', origAmount: 'amount', currencyField: 'currency', dateField: 'at', userField: 'userId',
        list: ['at', 'docType', 'docNo', 'userId', 'deptId', 'currency', 'amount', 'baseAmount'], dims: ['userId', 'docType', 'deptId'],
        fixed: [{ field: 'event', op: 'eq', value: 'submitted' }],
      },
      {
        key: 'approvals', label: t3('审批处理记录', 'Approval handling'), dataset: 'wf_task', amount: 'hours', dateField: 'createdAt', userField: 'assigneeId',
        list: ['createdAt', 'docType', 'docNo', 'stepNameZh', 'assigneeId', 'status', 'actedAt', 'hours', 'remindCount'], dims: ['assigneeId', 'docType'],
      },
    ],
  },
  {
    key: 'market', label: t3('市场', 'Market'), topics: [
      docTopic('bid', t3('投标', 'Bids'), 'bid', ['bidName', 'clientId', 'bidResult'], ['clientId', 'bidResult']),
      docTopic('opp', t3('商机', 'Opportunities'), 'opportunity', ['oppName', 'customerId', 'oppStage', 'winRate'], ['customerId', 'oppStage']),
    ],
  },
  {
    key: 'eng', label: t3('工程', 'Engineering'), topics: [
      docTopic('mc', t3('主合同额', 'Main contracts'), 'main_contract', ['contractNo', 'projectId', 'clientId', 'signedDate'], ['projectId', 'clientId']),
      docTopic('om', t3('业主计量(产值)', 'Owner measurements'), 'owner_measurement', ['projectId', 'period'], ['projectId', 'period'], ['receivedAmount']),
      docTopic('sc', t3('分包合同', 'Subcontracts'), 'sub_contract', ['contractNo', 'projectId', 'subcontractorId'], ['projectId', 'subcontractorId']),
      docTopic('ss', t3('分包结算', 'Subcontract settlements'), 'sub_settlement', ['projectId', 'subcontractorId', 'period'], ['projectId', 'subcontractorId'], ['paidAmount']),
      docTopic('mi', t3('工程领料', 'Material issues'), 'material_issue', ['projectId', 'warehouseId', 'receiverId'], ['projectId', 'receiverId']),
    ],
  },
  {
    key: 'trade', label: t3('贸易', 'Trade'), topics: [
      docTopic('so', t3('销售合同', 'Sales contracts'), 'sales_contract', ['contractNo', 'customerId', 'signedDate'], ['customerId', 'projectId'], ['receivedAmount']),
      docTopic('qt', t3('报价与毛利', 'Quotations & margin'), 'quotation', ['customerId', 'quoteResult', 'marginRate'], ['customerId', 'quoteResult'], ['costAmount']),
      docTopic('po', t3('采购订单', 'Purchase orders'), 'purchase_order', ['contractNo', 'supplierId', 'projectId'], ['supplierId', 'projectId'], ['paidAmount']),
    ],
  },
  {
    key: 'fin', label: t3('财务', 'Finance'), topics: [
      {
        key: 'exp', label: t3('报销费用', 'Expense claims'), dataset: 'expense_claim_line', amount: 'baseAmount', origAmount: 'amount', currencyField: 'currency', dateField: 'docDate', userField: 'claimantId',
        list: ['docNo', 'docDate', 'claimantId', 'deptId', 'accountCode', 'projectId', 'currency', 'amount', 'baseAmount', 'status'], dims: ['claimantId', 'accountCode', 'deptId', 'projectId'],
      },
      docTopic('loan', t3('借款', 'Loans'), 'loan_bill', ['purpose', 'repayDate'], ['projectId'], ['offsetAmount']),
      docTopic('travel', t3('差旅报销', 'Travel claims'), 'travel_claim', ['tripReason', 'projectId'], ['projectId'], ['payAmount']),
      docTopic('rcv', t3('收款', 'Receipts'), 'receipt', ['partnerId', 'method'], ['partnerId']),
      docTopic('pay', t3('付款', 'Payments'), 'payment', ['partnerId', 'method'], ['partnerId']),
    ],
  },
  {
    key: 'hr', label: t3('人事行政', 'HR & Admin'), topics: [
      { ...docTopic('leave', t3('请假', 'Leave'), 'leave_request', ['leaveType', 'startDate', 'endDate', 'leaveDays'], ['leaveType']), amount: 'leaveDays', origAmount: undefined, currencyField: undefined },
      docTopic('seal', t3('用印', 'Seal usage'), 'seal_request', ['sealType', 'docName', 'copies'], ['sealType']),
    ],
  },
];

/** 人员字段在这里统一叫「经办人」(目录里单据字段叫「业务员」) */
const LABEL_OVERRIDE: Record<string, L> = {
  ownerId: t3('经办人', 'Handled by'), userId: t3('经办人', 'Handled by'), assigneeId: t3('处理人', 'Assignee'), claimantId: t3('报销人', 'Claimant'),
};

interface Result {
  columns: { key: string; labelZh: string; labelEn: string; kind: 'dimension' | 'metric' }[];
  rows: Record<string, string | number | null>[];
}
type Row = Record<string, string | number | null>;

const DOC_ROUTE = (type: string, id: string) => (type === 'expense_claim' ? `/expense/claims/${id}` : `/biz/${type}/${id}`);

export default function DataQueryPage() {
  const { t, i18n } = useTranslation();
  const { message } = App.useApp();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const md = useMasterdata();
  const en = i18n.language === 'en-US';
  const L = (l: L) => (en ? l.en : l.zh);

  const [companyId, setCompanyId] = useState<string>();
  const [deptId, setDeptId] = useState<string>();
  const [userId, setUserId] = useState<string>();
  const [currency, setCurrency] = useState<string>();
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>([dayjs().startOf('year'), dayjs()]);
  const [allStatus, setAllStatus] = useState(false);
  const [topicKey, setTopicKey] = useState('handled');
  const [view, setView] = useState<string>('list');
  const [chart, setChart] = useState<'table' | 'bar' | 'pie'>('table');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ r: Result; spec: { columns: string[]; groupBy: { field: string }[] } } | null>(null);

  const topic = useMemo(() => TOPICS.flatMap((g) => g.topics).find((x) => x.key === topicKey)!, [topicKey]);
  const companies = (md?.orgs ?? []).filter((o) => o.type === 'company');
  /** 某公司下的全部部门(含下级) */
  const depts = useMemo(() => {
    const all = (md?.orgs ?? []);
    if (!companyId) return all.filter((o) => o.type === 'dept');
    const ids = new Set([companyId]);
    for (let grew = true; grew;) { grew = false; for (const o of all) if (o.parentId && ids.has(o.parentId) && !ids.has(o.id)) { ids.add(o.id); grew = true; } }
    return all.filter((o) => o.type === 'dept' && ids.has(o.id));
  }, [md, companyId]);
  const people = useMemo(() => {
    const deptIds = new Set(depts.map((d) => d.id));
    return (md?.users ?? []).filter((u) => !deptId ? (!companyId || (u.deptId && deptIds.has(u.deptId))) : u.deptId === deptId);
  }, [md, depts, deptId, companyId]);

  const fieldLabel = (key: string, fallback: L) => L(LABEL_OVERRIDE[key] ?? fallback);

  const run = async (v = view, tp = topic) => {
    const filters: { field: string; op: string; value: string | string[] }[] = [...(tp.fixed ?? [])];
    if (range) filters.push({ field: tp.dateField, op: 'between', value: [range[0].format('YYYY-MM-DD'), range[1].format('YYYY-MM-DD')] });
    if (userId) filters.push({ field: tp.userField, op: 'eq', value: userId });
    // 币种:只看该币种的单据,汇总改按原币合计(本位币合计在单一币种下意义不大)
    const cur = currency && tp.currencyField ? currency : undefined;
    if (cur) filters.push({ field: tp.currencyField!, op: 'eq', value: cur });
    // 选了币种或按币种汇总时用原币金额合计;其余用本位币(不同币种才能相加)
    const amount = (cur || v === 'currency') && tp.origAmount ? tp.origAmount : tp.amount;
    const base = { dataset: tp.dataset, filters, includeAllStatus: allStatus, orgId: deptId ?? companyId ?? null };
    const spec = v === 'list'
      ? { ...base, mode: 'list', columns: tp.list, limit: 500 }
      : {
        ...base, mode: 'summary', limit: 200,
        metrics: [{ field: '*', agg: 'count' }, { field: amount, agg: 'sum' }, ...(tp.extra ?? []).map((f) => ({ field: f, agg: 'sum' }))].slice(0, 4),
        groupBy: v === 'month' ? [{ field: tp.dateField, granularity: 'month' }] : [{ field: v === 'currency' ? tp.currencyField! : v }],
        orderBy: v === 'month' ? null : { target: 'metric', index: 1, dir: 'desc' },
      };
    setBusy(true);
    try {
      const r = await api<Result>('/ask/run', { body: { spec } });
      setResult({ r, spec: { columns: v === 'list' ? tp.list : [], groupBy: v === 'list' ? [] : (spec as { groupBy: { field: string }[] }).groupBy } });
      if (v === 'list' || chart === 'table') setChart('table');
    } catch (e) {
      message.error((e as ApiError).message);
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const pickTopic = (k: string) => {
    setTopicKey(k);
    setView('list');
    // 新主题没有币种字段时清掉币种筛选,免得条件标签误导
    if (!TOPICS.flatMap((g) => g.topics).find((x) => x.key === k)?.currencyField) setCurrency(undefined);
    setResult(null);
  };

  // 结果表:列名按「经办人」等口径改写;单据号可点开原单;数值列合计
  const r = result?.r;
  const colKeyToField = (key: string) => {
    if (!result) return key;
    const m = /^c(\d+)$/.exec(key);
    if (m) return result.spec.columns[Number(m[1])];
    const g = /^g(\d+)$/.exec(key);
    if (g) return result.spec.groupBy[Number(g[1])]?.field ?? key;
    return key;
  };
  // 汇总时第一个指标是「数量」(m0),按整数显示
  const isCount = (key: string) => !!result && result.spec.columns.length === 0 && key === 'm0';
  const fmt = (key: string, v: number) => (isCount(key) ? v.toLocaleString('en-US') : money(v));
  const tableCols: ColumnsType<Row> = (r?.columns ?? []).map((c) => {
    const field = colKeyToField(c.key);
    return {
      title: fieldLabel(field, { zh: c.labelZh, en: c.labelEn }), dataIndex: c.key, key: c.key,
      align: c.kind === 'metric' ? 'right' : 'left',
      sorter: (a, b) => (c.kind === 'metric' ? Number(a[c.key] ?? 0) - Number(b[c.key] ?? 0) : String(a[c.key] ?? '').localeCompare(String(b[c.key] ?? ''))),
      render: (v: string | number | null, row) => {
        if (c.kind === 'metric') return v === null ? '—' : fmt(c.key, Number(v));
        if (field === 'docNo' && row._docType && row._docId) return <Typography.Link onClick={() => navigate(DOC_ROUTE(String(row._docType), String(row._docId)))}>{v}</Typography.Link>;
        return v ?? '—';
      },
    };
  });
  const metricCols = (r?.columns ?? []).filter((c) => c.kind === 'metric');
  const dims = (r?.columns ?? []).filter((c) => c.kind === 'dimension');

  const option = useMemo<ChartOption | null>(() => {
    if (!r || view === 'list' || chart === 'table' || !dims.length || metricCols.length < 2) return null;
    const cats = r.rows.map((x) => String(x[dims[0].key] ?? '—'));
    const m = metricCols[1];
    if (chart === 'pie') {
      return { tooltip: { trigger: 'item', valueFormatter: (v: number) => money(v) }, legend: { type: 'scroll', bottom: 0 }, series: [{ type: 'pie', radius: ['40%', '68%'], data: r.rows.map((x, i) => ({ name: cats[i], value: Number(x[m.key] ?? 0) })) }] };
    }
    return {
      color: [theme.primaryColor], tooltip: { trigger: 'axis', valueFormatter: (v: number) => money(v) },
      grid: { left: 80, right: 20, top: 20, bottom: 60 }, xAxis: { type: 'category', data: cats, axisLabel: { rotate: cats.length > 6 ? 30 : 0 } }, yAxis: { type: 'value' },
      series: [{ type: 'bar', data: r.rows.map((x) => Number(x[m.key] ?? 0)), barMaxWidth: 36 }],
    };
  }, [r, view, chart, dims, metricCols, theme.primaryColor]);

  /** 导出 CSV(带 BOM,Excel 直接打开不乱码) */
  const exportCsv = () => {
    if (!r) return;
    const head = tableCols.map((c) => String(c.title));
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const body = r.rows.map((row) => (r.columns.map((c) => esc(row[c.key]))).join(','));
    const blob = new Blob(['﻿' + [head.map(esc).join(','), ...body].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${L(topic.label)}-${dayjs().format('YYYYMMDD-HHmm')}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // 维度名称取自查询目录(与服务端字段名一致)
  const catalog = useApi(() => api<{ code: string; columns: { key: string; labelZh: string; labelEn: string }[] }[]>('/ask/catalog'), []);
  const nameOf = (field: string) => {
    const c = catalog.data?.find((d) => d.code === topic.dataset)?.columns.find((x) => x.key === field);
    return fieldLabel(field, c ? { zh: c.labelZh, en: c.labelEn } : { zh: field, en: field });
  };
  const viewOpts = [
    { value: 'list', label: t('dq.viewList') },
    ...topic.dims.map((d) => ({ value: d, label: t('dq.viewBy', { name: nameOf(d) }) })),
    ...(topic.currencyField ? [{ value: 'currency', label: t('dq.viewCurrency') }] : []),
    { value: 'month', label: t('dq.viewMonth') },
  ];

  return (
    <Card size="small" title={<span><FilterOutlined /> {t('dq.title')}</span>}>
      {/* ① 公司 → ② 部门 → ③ 经办人 → ④ 期间 */}
      <Row gutter={[12, 12]} className="mb-3">
        <Col xs={24} sm={12} lg={4}>
          <div className="text-xs mb-1" style={{ color: 'rgba(0,0,0,.55)' }}>① {t('dq.company')}</div>
          <Select className="w-full" allowClear placeholder={t('dq.allCompanies')} value={companyId} onChange={(v) => { setCompanyId(v); setDeptId(undefined); setUserId(undefined); }}
            options={companies.map((c) => ({ value: c.id, label: pickName(c) }))} />
        </Col>
        <Col xs={24} sm={12} lg={4}>
          <div className="text-xs mb-1" style={{ color: 'rgba(0,0,0,.55)' }}>② {t('dq.dept')}</div>
          <Select className="w-full" allowClear showSearch optionFilterProp="label" placeholder={t('dq.allDepts')} value={deptId} onChange={(v) => { setDeptId(v); setUserId(undefined); }}
            options={depts.map((d) => ({ value: d.id, label: pickName(d) }))} />
        </Col>
        <Col xs={24} sm={12} lg={4}>
          <div className="text-xs mb-1" style={{ color: 'rgba(0,0,0,.55)' }}>③ {t('dq.handler')}</div>
          <Select className="w-full" allowClear showSearch optionFilterProp="label" placeholder={t('dq.allPeople')} value={userId} onChange={setUserId}
            options={people.map((u) => ({ value: u.id, label: userLabel(u, md) }))} />
        </Col>
        <Col xs={24} sm={12} lg={3}>
          <div className="text-xs mb-1" style={{ color: 'rgba(0,0,0,.55)' }}>④ {t('dq.currency')}</div>
          <Select className="w-full" allowClear showSearch optionFilterProp="label" placeholder={t('dq.allCurrencies')} value={currency} onChange={setCurrency}
            disabled={!topic.currencyField} title={!topic.currencyField ? t('dq.noCurrency') : undefined}
            options={(md?.currencies ?? []).map((c) => ({ value: c.code, label: `${c.code} ${pickName(c)}` }))} />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <div className="text-xs mb-1" style={{ color: 'rgba(0,0,0,.55)' }}>⑤ {t('dq.period')}</div>
          <DatePicker.RangePicker className="w-full" value={range} onChange={(v) => setRange(v && v[0] && v[1] ? [v[0], v[1]] : null)} allowEmpty={[false, false]} />
        </Col>
        <Col xs={24} lg={3} className="flex items-end">
          <Checkbox checked={allStatus} onChange={(e) => setAllStatus(e.target.checked)}>{t('dq.allStatus')}</Checkbox>
        </Col>
      </Row>

      <Row gutter={16}>
        {/* ⑤ 查询主题 */}
        <Col xs={24} md={6} lg={5}>
          <div className="text-xs mb-1" style={{ color: 'rgba(0,0,0,.55)' }}>⑥ {t('dq.topic')}</div>
          <div style={{ border: '1px solid #f0f0f0', borderRadius: 8, padding: 8, maxHeight: 560, overflow: 'auto' }}>
            {TOPICS.map((g) => (
              <div key={g.key} className="mb-2">
                <div style={{ fontWeight: 600, fontSize: 13, margin: '4px 4px' }}>{L(g.label)}</div>
                {g.topics.map((tp) => (
                  <div
                    key={tp.key} role="button" tabIndex={0} onClick={() => pickTopic(tp.key)} onKeyDown={(e) => e.key === 'Enter' && pickTopic(tp.key)}
                    className="cursor-pointer erp-app-tile"
                    style={{ padding: '5px 10px', borderRadius: 6, fontSize: 13, background: tp.key === topicKey ? 'var(--ant-color-primary-bg, #e6f4ff)' : undefined, color: tp.key === topicKey ? theme.primaryColor : undefined }}
                  >
                    {L(tp.label)}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Col>

        <Col xs={24} md={18} lg={19}>
          <Space wrap className="mb-3">
            <span style={{ fontWeight: 600 }}>{L(topic.label)}</span>
            <Segmented value={view} onChange={(v) => { setView(String(v)); void run(String(v)); }} options={viewOpts} />
            <Button type="primary" loading={busy} onClick={() => run()}>{t('dq.run')}</Button>
            {r && <Button icon={<DownloadOutlined />} onClick={exportCsv}>{t('dq.export')}</Button>}
          </Space>
          {/* 本次查询条件,口径一目了然 */}
          <Space wrap size={[6, 6]} className="mb-3">
            <Tag color="blue">{companyId ? pickName(companies.find((c) => c.id === companyId)) : t('dq.allCompanies')}</Tag>
            {deptId && <Tag color="blue">{pickName(depts.find((d) => d.id === deptId))}</Tag>}
            {userId && <Tag color="purple">{t('dq.handler')}:{userLabel(md?.users.find((u) => u.id === userId), md)}</Tag>}
            {currency && topic.currencyField && <Tag color="gold">{t('dq.currency')}:{currency}{t('dq.origSum')}</Tag>}
            {range && <Tag>{range[0].format('YYYY-MM-DD')} ~ {range[1].format('YYYY-MM-DD')}</Tag>}
            {!['doc_event', 'wf_task'].includes(topic.dataset) && <Tag>{allStatus ? t('dq.allStatus') : t('dq.approvedOnly')}</Tag>}
          </Space>

          {!r ? <Alert type="info" showIcon title={t('dq.hint')} /> : !r.rows.length ? <Empty description={t('ask.noData')} /> : (
            <>
              {view !== 'list' && (
                <Segmented className="mb-3" value={chart} onChange={(v) => setChart(v as 'table' | 'bar' | 'pie')}
                  options={[{ value: 'table', label: t('ask.chart.table') }, { value: 'bar', label: t('ask.chart.bar') }, { value: 'pie', label: t('ask.chart.pie') }]} />
              )}
              {option ? <EChart option={option} height={360} /> : (
                <Table<Row>
                  rowKey={(_, i) => String(i)} size="small" columns={tableCols} dataSource={r.rows} scroll={{ x: 'max-content' }}
                  pagination={r.rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false}
                  summary={(rows) => (
                    <Table.Summary.Row>
                      {r.columns.map((c, i) => (
                        <Table.Summary.Cell key={c.key} index={i} align={c.kind === 'metric' ? 'right' : 'left'}>
                          {i === 0 ? <b>{t('dq.total', { n: rows.length })}</b> : c.kind === 'metric' && !/hours|rate/i.test(colKeyToField(c.key))
                            ? <b>{fmt(c.key, rows.reduce((s, x) => s + Number(x[c.key] ?? 0), 0))}</b> : null}
                        </Table.Summary.Cell>
                      ))}
                    </Table.Summary.Row>
                  )}
                />
              )}
              {view === 'list' && r.rows.length >= 500 && <Alert className="mt-2" type="warning" showIcon title={t('dq.limited')} />}
            </>
          )}
        </Col>
      </Row>
    </Card>
  );
}
