// 财务报表:资产负债表(期末 / 年初)、利润表(本期 / 本年累计)、现金流量表(直接法);导出 Excel;报送包(预留给上级 / 集团报送)
import { CloudUploadOutlined, DownloadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Col, DatePicker, Row, Segmented, Select, Space, Switch, Table, Tabs, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, download } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { money, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { CashFlowTab } from './CashFlowTab';
import { BookSelect, useBooks } from './glShared';

interface BsRow { code: string; nameZh: string; nameEn: string; total: boolean; closing: number; yearStart: number }
interface IsRow { code: string; nameZh: string; nameEn: string; total: boolean; current: number; ytd: number }
interface Bs { assets: BsRow[]; liabilities: BsRow[]; balanced: boolean; diff: number; unmapped: { code: string; balance: number }[] }
interface Is { rows: IsRow[]; unmapped: { code: string; balance: number }[] }

const RED = '#ff4d4f';
type Standard = 'cas' | 'ifrs';
/** 报表准则 / 展示币种记在本机,下次打开沿用 */
const loadPref = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const savePref = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const amt = (v: number) => <span style={{ color: v < 0 ? RED : undefined }}>{money(v)}</span>;
const name = (r: { total: boolean } & Parameters<typeof pickName>[0]) => (r.total ? <b>{pickName(r)}</b> : <span style={{ paddingLeft: 16 }}>{pickName(r)}</span>);

export default function StatementsPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const [bookId, setBookId] = useState<string>();
  const books = useBooks((id) => setBookId((v) => v ?? id));
  const book = books.data?.find((b) => b.id === bookId);
  const [period, setPeriod] = useState(dayjs().format('YYYY-MM'));
  const [children, setChildren] = useState(true);
  const md = useMasterdata();
  const [standard, setStandard] = useState<Standard>(() => (loadPref('erp_stmt_standard') === 'ifrs' ? 'ifrs' : 'cas'));
  const [presentCurrency, setPresentCurrency] = useState<string | undefined>(() => loadPref('erp_stmt_ccy') || undefined);
  const changeStandard = (v: Standard) => { setStandard(v); savePref('erp_stmt_standard', v); };
  const changeCurrency = (v?: string) => { setPresentCurrency(v); savePref('erp_stmt_ccy', v ?? ''); };
  const q = bookId ? { bookId, period, includeChildren: book?.type === 'company' && children ? 1 : 0, standard, ...(standard === 'ifrs' && presentCurrency ? { presentCurrency } : {}) } : null;
  const key = JSON.stringify(q);
  const bs = useApi(() => (q ? api<Bs>('/finance/statements/balance-sheet', { query: q }) : Promise.resolve(undefined)), [key]);
  const is = useApi(() => (q ? api<Is>('/finance/statements/income', { query: q }) : Promise.resolve(undefined)), [key]);
  const [pushing, setPushing] = useState(false);
  const qs = q ? new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])).toString() : '';

  const exportExcel = async () => { try { await download(`/finance/statements/export?${qs}`, `财务报表-${period}.xlsx`); } catch (e) { message.error(String(e)); } };
  /** 报送包 JSON 下载(给上级或外部系统) */
  const downloadPackage = async () => {
    try {
      const pkg = await api<unknown>('/finance/report-package', { query: q ?? {} });
      const url = URL.createObjectURL(new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url; a.download = `report-package-${book?.code ?? ''}-${period}.json`; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); }
  };
  const pushPackage = async () => {
    setPushing(true);
    try { await api('/finance/report-package/push', { body: q }); message.success(t('gl.pushOk')); } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setPushing(false); }
  };

  const bsCols: ColumnsType<BsRow> = [
    { title: t('gl.item'), render: (_, r) => name(r) },
    { title: t('gl.closingBal'), dataIndex: 'closing', align: 'right', width: 150, render: amt },
    { title: t('gl.yearStartBal'), dataIndex: 'yearStart', align: 'right', width: 150, render: amt },
  ];
  const isCols: ColumnsType<IsRow> = [
    { title: t('gl.item'), render: (_, r) => name(r) },
    { title: t('gl.current'), dataIndex: 'current', align: 'right', width: 160, render: amt },
    { title: t('gl.ytd'), dataIndex: 'ytd', align: 'right', width: 160, render: amt },
  ];
  const unmapped = [...(bs.data?.unmapped ?? []), ...(is.data?.unmapped ?? [])];

  return (
    <Card
      size="small" title={t('menu.statements')}
      extra={(
        <Space wrap>
          <BookSelect books={books.data} value={bookId} onChange={setBookId} />
          <Segmented<Standard> value={standard} onChange={changeStandard} options={[{ value: 'cas', label: t('ifrs.cas') }, { value: 'ifrs', label: t('ifrs.ifrs') }]} />
          {standard === 'ifrs' && (
            <Select
              allowClear showSearch style={{ width: 170 }} placeholder={t('ifrs.presentCurrency')} title={t('ifrs.presentCurrencyTip')} aria-label={t('ifrs.presentCurrency')}
              value={presentCurrency} onChange={(v) => changeCurrency(v)}
              options={(md?.currencies ?? []).filter((c) => !c.isBase).map((c) => ({ value: c.code, label: `${c.code} ${pickName(c)}` }))}
            />
          )}
          <DatePicker picker="month" allowClear={false} value={dayjs(`${period}-01`)} onChange={(d) => d && setPeriod(d.format('YYYY-MM'))} />
          {book?.type === 'company' && <span>{t('gl.includeChildren')} <Switch size="small" checked={children} onChange={setChildren} /></span>}
          <Button icon={<DownloadOutlined />} onClick={exportExcel}>{t('vch.exportExcel')}</Button>
          <Button onClick={downloadPackage}>{t('gl.package')}</Button>
          {can('finance:settings') && <Button icon={<CloudUploadOutlined />} loading={pushing} onClick={pushPackage}>{t('gl.pushPackage')}</Button>}
        </Space>
      )}
    >
      {!!unmapped.length && <Alert className="mb-3" type="warning" showIcon title={t('gl.unmapped', { list: unmapped.map((u) => `${u.code}(${money(u.balance)})`).join('、') })} />}
      <Tabs
        items={[
          {
            key: 'bs', label: (
              <span>{t('gl.balanceSheet')} {bs.data && (bs.data.balanced ? <Tag color="green">{t('gl.balanced')}</Tag> : <Tag color="red">{t('gl.diff')} {money(bs.data.diff)}</Tag>)}</span>
            ),
            children: (
              <Row gutter={12}>
                <Col xs={24} xl={12}><Table<BsRow> rowKey="code" size="small" bordered loading={bs.loading} dataSource={bs.data?.assets} columns={bsCols} pagination={false} /></Col>
                <Col xs={24} xl={12}><Table<BsRow> rowKey="code" size="small" bordered loading={bs.loading} dataSource={bs.data?.liabilities} columns={bsCols} pagination={false} /></Col>
              </Row>
            ),
          },
          { key: 'is', label: t('gl.incomeStatement'), children: <Table<IsRow> rowKey="code" size="small" bordered loading={is.loading} dataSource={is.data?.rows} columns={isCols} pagination={false} style={{ maxWidth: 820 }} /> },
          {
            key: 'cf', label: t('cf.title'),
            children: (
              <>
                {standard === 'ifrs' && presentCurrency && <Alert className="mb-3" type="info" showIcon title={t('ifrs.cashFlowBase')} />}
                <CashFlowTab q={q ? { bookId: q.bookId, period: q.period, includeChildren: q.includeChildren } : null} />
              </>
            ),
          },
        ]}
      />
    </Card>
  );
}
