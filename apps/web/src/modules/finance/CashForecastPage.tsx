// 资金预测:按月 / 按周滚动,每个币种一张表(期初 → 已批待收付 / 应付报销款 / 计划收付 → 期末),另有折合报表币种合计
// 点计划收付单元格看来源单据明细;未排计划的合同余额不计入滚动余额,另行注明
import { Alert, Card, Drawer, Segmented, Space, Spin, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { money } from '../../utils/format';
import { useApi } from '../../utils/useApi';

type Gran = 'month' | 'week';
type RowKey = 'pendingIn' | 'pendingOut' | 'payable' | 'planIn' | 'planOut';
interface Bucket { key: string; from: string | null; to: string | null }
interface Item { kind: string; currency: string; amount: number; bucket: string; docType: string; docId: string; docNo: string | null; term?: string; dueDate?: string; route: string | null }
interface Unscheduled { currency: string; direction: 'in' | 'out'; amount: number; docType: string; docId: string; docNo: string | null; route: string | null }
interface CurrencyBlock {
  currency: string; opening: number; rows: Record<RowKey, number[]>; net: number[]; closing: number[]; firstNegative: string | null;
  laterIn: number; laterOut: number; unscheduledIn: number; unscheduledOut: number;
}
interface Forecast {
  granularity: Gran; today: string; reportCurrency: string; buckets: Bucket[]; currencies: CurrencyBlock[];
  total: { opening: number; net: number[]; closing: number[] }; missingRate: string[]; items: Item[]; unscheduled: Unscheduled[];
}
interface Detail { title: string; rows: { key: string; docType: string; docNo: string | null; docId: string; route: string | null; term?: string; dueDate?: string; amount: number; dir?: 'in' | 'out' }[]; withTerm: boolean }

const PERIOD_OPTIONS: Record<Gran, number[]> = { month: [3, 6, 12], week: [8, 13, 26] };
const ROW_KEYS: RowKey[] = ['pendingIn', 'pendingOut', 'payable', 'planIn', 'planOut'];

export default function CashForecastPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [gran, setGran] = useState<Gran>('month');
  const [n, setN] = useState(6);
  const q = useApi(() => api<Forecast>('/finance/cash-forecast', { query: { granularity: gran, n } }), [gran, n]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const f = q.data;

  const changeGran = (g: Gran) => { setGran(g); setN(g === 'month' ? 6 : 13); };
  /** 栏标题:第 0 栏 = 逾期 / 马上;月 = YYYY-MM;周 = MM-DD 起 */
  const bucketLabel = (b: Bucket) => {
    if (b.key === 'overdue') return t('fplan.overdueCol');
    return gran === 'week' ? t('fplan.weekFrom', { d: (b.from ?? b.key).slice(5, 10) }) : b.key.slice(0, 7);
  };
  const labelOfKey = (key: string) => { const b = f?.buckets.find((x) => x.key === key); return b ? bucketLabel(b) : key; };
  const neg = (v: number) => Number(v) < -0.005;

  const openItems = (cur: string, key: RowKey, bi: number) => {
    if (!f) return;
    const b = f.buckets[bi];
    const rows = f.items.filter((i) => i.currency === cur && i.kind === key && i.bucket === b.key).map((i, k) => ({ ...i, key: `${i.docId}${k}` }));
    setDetail({ title: t('fplan.detailTitle', { ccy: cur, col: bucketLabel(b), row: t(`fplan.${key}`) }), rows, withTerm: key === 'planIn' || key === 'planOut' });
  };
  const openUnscheduled = (cur: string) => {
    if (!f) return;
    const rows = f.unscheduled.filter((u) => u.currency === cur).map((u, k) => ({ ...u, key: `${u.docId}${k}`, dir: u.direction }));
    setDetail({ title: t('fplan.unschedTitle', { ccy: cur }), rows, withTerm: false });
  };

  const amountCell = (v: number, onClick?: () => void) => {
    if (!onClick || Math.abs(Number(v)) < 0.005) return <span className="text-gray-400">{money(v)}</span>;
    return <Typography.Link onClick={onClick}>{money(v)}</Typography.Link>;
  };

  /** 一个币种的预测表 */
  const currencyTable = (c: CurrencyBlock) => {
    type TRow = { key: string; label: string; kind: 'opening' | RowKey | 'net' | 'closing' };
    const rows: TRow[] = [
      { key: 'opening', label: t('fplan.opening'), kind: 'opening' },
      ...ROW_KEYS.map((k) => ({ key: k, label: t(`fplan.${k}`), kind: k })),
      { key: 'net', label: t('fplan.net'), kind: 'net' as const },
      { key: 'closing', label: t('fplan.closing'), kind: 'closing' as const },
    ];
    return (
      <Table<TRow>
        rowKey="key" size="small" bordered pagination={false} dataSource={rows} scroll={{ x: 'max-content' }}
        rowClassName={(r) => (r.kind === 'closing' || r.kind === 'net' ? 'font-semibold' : '')}
        columns={[
          { title: c.currency, dataIndex: 'label', fixed: 'left', width: 180 },
          ...f!.buckets.map((b, bi) => ({
            title: bucketLabel(b), align: 'right' as const, width: 130,
            render: (_: unknown, r: TRow) => {
              if (r.kind === 'opening') { const v = bi === 0 ? c.opening : c.closing[bi - 1]; return <span style={neg(v) ? { color: '#cf1322' } : undefined}>{money(v)}</span>; }
              if (r.kind === 'net') return <span style={neg(c.net[bi]) ? { color: '#cf1322' } : undefined}>{money(c.net[bi])}</span>;
              if (r.kind === 'closing') return <span style={neg(c.closing[bi]) ? { color: '#cf1322', background: '#fff1f0', padding: '0 4px', borderRadius: 2 } : undefined}>{money(c.closing[bi])}</span>;
              return amountCell(c.rows[r.kind][bi], () => openItems(c.currency, r.kind as RowKey, bi));
            },
          })),
        ]}
      />
    );
  };

  /** 折合报表币种合计:期初、净额、期末 */
  const totalTable = () => {
    if (!f) return null;
    type TRow = { key: string; label: string; vals: number[] };
    const rows: TRow[] = [
      { key: 'opening', label: t('fplan.opening'), vals: f.buckets.map((_, i) => (i === 0 ? f.total.opening : f.total.closing[i - 1])) },
      { key: 'net', label: t('fplan.net'), vals: f.total.net },
      { key: 'closing', label: t('fplan.closing'), vals: f.total.closing },
    ];
    return (
      <Table<TRow>
        rowKey="key" size="small" bordered pagination={false} dataSource={rows} scroll={{ x: 'max-content' }}
        columns={[
          { title: f.reportCurrency, dataIndex: 'label', fixed: 'left', width: 180 },
          ...f.buckets.map((b, bi) => ({
            title: bucketLabel(b), align: 'right' as const, width: 130,
            render: (_: unknown, r: TRow) => <span style={neg(r.vals[bi]) ? { color: '#cf1322' } : undefined} className={r.key === 'opening' ? undefined : 'font-semibold'}>{money(r.vals[bi])}</span>,
          })),
        ]}
      />
    );
  };

  return (
    <Card size="small" title={t('fplan.fcTitle')}>
      <Space wrap className="mb-3">
        <Segmented<Gran> value={gran} onChange={changeGran} options={[{ value: 'month', label: t('fplan.monthly') }, { value: 'week', label: t('fplan.weekly') }]} />
        <span>{t('fplan.periods')}</span>
        <Segmented<number> value={n} onChange={setN} options={PERIOD_OPTIONS[gran].map((x) => ({ value: x, label: t('fplan.periodUnit', { n: x }) }))} />
        {f && <Typography.Text type="secondary">{f.today}</Typography.Text>}
      </Space>

      <Spin spinning={q.loading}>
        {f && (
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            {f.currencies.map((c) => (
              <div key={c.currency}>
                {c.firstNegative && <Alert type="error" showIcon className="mb-2" title={t('fplan.gap', { ccy: c.currency, at: labelOfKey(c.firstNegative) })} />}
                {currencyTable(c)}
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
                  {t('fplan.beyond', { laterIn: money(c.laterIn), laterOut: money(c.laterOut), unIn: money(c.unscheduledIn), unOut: money(c.unscheduledOut) })}
                  {(c.unscheduledIn > 0.005 || c.unscheduledOut > 0.005) && <Typography.Link className="ml-2" onClick={() => openUnscheduled(c.currency)}>{t('common.viewAll')}</Typography.Link>}
                </Typography.Paragraph>
              </div>
            ))}
            {!f.currencies.length && <Typography.Text type="secondary">{t('common.empty')}</Typography.Text>}
            {f.currencies.length > 0 && (
              <div>
                <div className="mb-1"><b>{t('fplan.totalIn', { ccy: f.reportCurrency })}</b></div>
                {!!f.missingRate.length && <Alert type="warning" showIcon className="mb-2" title={t('fplan.missingRate', { list: f.missingRate.join(', ') })} />}
                {totalTable()}
              </div>
            )}
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('fplan.clickHint')}</Typography.Text>
          </Space>
        )}
      </Spin>

      <Drawer open={!!detail} title={detail?.title} size={720} onClose={() => setDetail(null)} destroyOnHidden>
        <Table<Detail['rows'][number]>
          rowKey="key" size="small" pagination={{ pageSize: 20, hideOnSinglePage: true }} dataSource={detail?.rows ?? []}
          columns={[
            {
              title: t('fplan.detailDoc'),
              render: (_, r) => {
                const label = `${t(`doctype.${r.docType}`, { defaultValue: r.docType })} ${r.docNo ?? r.docId}`;
                return r.route ? <Typography.Link onClick={() => navigate(r.route!)}>{label}</Typography.Link> : <span>{label}</span>;
              },
            },
            ...(detail?.withTerm ? [
              { title: t('fplan.detailTerm'), dataIndex: 'term' },
              { title: t('fplan.detailDue'), dataIndex: 'dueDate', width: 110 },
            ] : [{ title: t('fplan.detailDir'), width: 70, render: (_: unknown, r: Detail['rows'][number]) => (r.dir ? <Tag color={r.dir === 'in' ? 'green' : 'orange'}>{t(r.dir === 'in' ? 'fplan.dirIn' : 'fplan.dirOut')}</Tag> : null) }]),
            { title: t('fplan.detailAmount'), dataIndex: 'amount', width: 140, align: 'right', render: (v: number) => money(v) },
          ]}
        />
      </Drawer>
    </Card>
  );
}
