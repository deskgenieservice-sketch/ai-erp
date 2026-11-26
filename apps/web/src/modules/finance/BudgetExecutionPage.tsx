// 预算执行:按部门 × 科目看全年预算、截至本期预算、已发生、在途、可用与执行率
import { Card, DatePicker, InputNumber, Space, Table, Typography } from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface ExecRow {
  budgetId: string; docNo: string; deptId: string; deptNameZh: string; deptNameEn: string; accountCode: string; control: 'year' | 'month';
  yearBudget: number; budgetToDate: number; actual: number; committed: number; available: number; rate: number | null; currency: string;
}
interface ExecResult { fiscalYear: number; period: string; rows: ExecRow[] }

export default function BudgetExecutionPage() {
  const { t } = useTranslation();
  const md = useMasterdata();
  const [year, setYear] = useState<number>(dayjs().year());
  const [period, setPeriod] = useState<Dayjs | null>(dayjs());
  const periodStr = period && period.year() === year ? period.format('YYYY-MM') : undefined;
  const q = useApi(() => api<ExecResult>('/finance/budget/execution', { query: { fiscalYear: year, ...(periodStr ? { period: periodStr } : {}) } }), [year, periodStr]);

  const changeYear = (y: number | null) => {
    if (!y) return;
    setYear(y);
    setPeriod((p) => (p ? p.year(y) : p));
  };
  const accName = (code: string) => `${code} ${pickName(md?.expenseAccounts.find((a) => a.code === code))}`.trim();
  const red = (v: number) => (Number(v) < -0.005 ? { color: '#cf1322' } : undefined);

  return (
    <Card size="small" title={t('fplan.beTitle')}>
      <Space wrap className="mb-2">
        <span>{t('fplan.fiscalYear')}</span>
        <InputNumber min={2000} max={2100} precision={0} style={{ width: 100 }} value={year} onChange={changeYear} />
        <span>{t('fplan.asOf')}</span>
        <DatePicker picker="month" allowClear={false} value={period} onChange={(v) => v && setPeriod(v)} />
        {q.data && <Typography.Text type="secondary">{q.data.period}</Typography.Text>}
      </Space>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('fplan.beTip')}</Typography.Paragraph>
      <Table<ExecRow>
        rowKey={(r) => `${r.budgetId}${r.accountCode}`} size="small" bordered loading={q.loading} dataSource={q.data?.rows ?? []}
        pagination={{ pageSize: 20, hideOnSinglePage: true, showTotal: (n) => `${t('common.total')} ${n}` }} scroll={{ x: 'max-content' }}
        columns={[
          { title: t('fplan.dept'), width: 160, render: (_, r) => pickName({ nameZh: r.deptNameZh, nameEn: r.deptNameEn }) },
          { title: t('fplan.account'), render: (_, r) => accName(r.accountCode) },
          { title: t('fplan.control'), width: 90, render: (_, r) => t(r.control === 'year' ? 'fplan.ctlYear' : 'fplan.ctlMonth') },
          { title: t('fplan.yearBudget'), dataIndex: 'yearBudget', width: 130, align: 'right', render: (v: number) => money(v) },
          { title: t('fplan.budgetToDate'), dataIndex: 'budgetToDate', width: 130, align: 'right', render: (v: number) => money(v) },
          { title: t('fplan.actual'), dataIndex: 'actual', width: 130, align: 'right', render: (v: number) => money(v) },
          { title: t('fplan.committed'), dataIndex: 'committed', width: 130, align: 'right', render: (v: number) => money(v) },
          { title: t('fplan.available'), dataIndex: 'available', width: 130, align: 'right', render: (v: number) => <span style={red(v)}>{money(v)}</span> },
          {
            title: t('fplan.rate'), dataIndex: 'rate', width: 100, align: 'right',
            render: (v: number | null) => (v === null || v === undefined ? '-' : <span style={v >= 100 ? { color: '#cf1322' } : v >= 80 ? { color: '#fa8c16' } : undefined}>{money(v, 1)}%</span>),
          },
        ]}
      />
    </Card>
  );
}
