// 成本预算执行:选项目 → 当前成本预算按成本项对比总账实际(本位币),超预算标红;「已承诺未发生」仅作参考
import { Card, Empty, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface Row { costItem: string; nameZh: string; nameEn: string; budget: number; actual: number; diff: number; rate: number | null; over: boolean; hasBudget: boolean; committed: number | null }
interface Exec {
  budget: { id: string; docNo: string; version: string | null; currency: string; rate: number } | null;
  rows: Row[];
  totals: { budget: number; actual: number; diff: number; rate: number | null; committed: number };
}

export default function CostBudgetPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const md = useMasterdata();
  const [params, setParams] = useSearchParams();
  const projectId = params.get('project') ?? undefined;
  const { data, loading } = useApi(() => (projectId ? api<Exec>(`/eng/projects/${projectId}/cost-budget`) : Promise.resolve(null)), [projectId]);
  const engProjects = (md?.projects ?? []).filter((p) => p.kind !== 'trade');
  const RED = '#cf1322';
  const zh = i18n.language.startsWith('zh');

  const columns: ColumnsType<Row> = [
    { title: t('closeout.costItem'), width: 260, fixed: 'left', render: (_, r) => <span>{r.costItem} {zh ? r.nameZh : r.nameEn}</span> },
    { title: t('closeout.budget'), dataIndex: 'budget', width: 140, align: 'right', render: (v: number, r) => (r.hasBudget ? money(v) : '—') },
    { title: t('closeout.actual'), dataIndex: 'actual', width: 140, align: 'right', render: (v: number, r) => <span style={{ color: r.over ? RED : undefined }}>{money(v)}</span> },
    { title: t('closeout.diff'), dataIndex: 'diff', width: 150, align: 'right', render: (v: number, r) => <span style={{ color: r.over ? RED : undefined }}>{money(v)}</span> },
    {
      title: t('closeout.execRate'), dataIndex: 'rate', width: 120, align: 'right',
      render: (v: number | null, r) => (r.over ? <Tag color="red">{v === null ? t('closeout.over') : `${v}%`}</Tag> : v === null ? '—' : `${v}%`),
    },
    { title: t('closeout.committed'), dataIndex: 'committed', width: 150, align: 'right', render: (v: number | null) => (v === null ? '' : <span className="text-gray-500">{money(v)}</span>) },
  ];

  return (
    <Card size="small" title={t('nav.costBudget')} extra={(
      <Select showSearch optionFilterProp="label" placeholder={t('closeout.pickProject')} style={{ width: 280 }} value={projectId}
        options={engProjects.map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }))} onChange={(v) => setParams({ project: v })} />
    )}>
      {!projectId && <Empty description={t('closeout.pickProject')} />}
      {projectId && data && (
        <>
          <Space className="mb-2" wrap>
            {data.budget
              ? <Typography.Text>{t('closeout.currentBudget')}:<Typography.Link onClick={() => navigate(`/biz/cost_budget/${data.budget!.id}`)}>{data.budget.version || data.budget.docNo}</Typography.Link></Typography.Text>
              : <Typography.Text type="warning">{t('closeout.noBudget')}</Typography.Text>}
          </Space>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('closeout.budgetTip')}</Typography.Paragraph>
          {/* 手机宽度:横向滚动,成本项列固定在左侧 */}
          <Table size="small" rowKey="costItem" loading={loading} pagination={false} dataSource={data.rows} columns={columns} scroll={{ x: 800 }}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0}><b>{t('common.total')}</b></Table.Summary.Cell>
                <Table.Summary.Cell index={1} align="right"><b>{money(data.totals.budget)}</b></Table.Summary.Cell>
                <Table.Summary.Cell index={2} align="right"><b style={{ color: data.totals.actual > data.totals.budget ? RED : undefined }}>{money(data.totals.actual)}</b></Table.Summary.Cell>
                <Table.Summary.Cell index={3} align="right"><b style={{ color: data.totals.diff < 0 ? RED : undefined }}>{money(data.totals.diff)}</b></Table.Summary.Cell>
                <Table.Summary.Cell index={4} align="right">{data.totals.rate === null ? '—' : `${data.totals.rate}%`}</Table.Summary.Cell>
                <Table.Summary.Cell index={5} align="right"><span className="text-gray-500">{money(data.totals.committed)}</span></Table.Summary.Cell>
              </Table.Summary.Row>
            )} />
        </>
      )}
    </Card>
  );
}
