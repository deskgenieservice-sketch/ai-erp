// 质保金台账:按合同列出对上 / 对下的累计扣留、结算调整、已退还、余额与质保期满日;到期红色、30 天内橙色
import { Card, Segmented, Space, Switch, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { money, pickName } from '../../utils/format';
import { refLabel, useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

type Status = 'cleared' | 'none' | 'notDue' | 'soon' | 'overdue';
interface Row {
  kind: 'main' | 'sub'; contractId: string; docNo: string; contractCode: string | null; contractNo: string | null; projectId: string; partnerId: string; currency: string;
  retentionRate: number; held: number; adjust: number; released: number; balance: number; warrantyEndDate: string | null; finalSettled: boolean; status: Status; daysLeft: number | null;
}
const COLOR: Record<Status, string | undefined> = { cleared: undefined, none: undefined, notDue: 'green', soon: 'orange', overdue: 'red' };

export default function RetentionLedgerPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const md = useMasterdata();
  const { data, loading } = useApi(() => api<Row[]>('/eng/retention-ledger'), []);
  const [kind, setKind] = useState<'all' | 'main' | 'sub'>('all');
  const [onlyBalance, setOnlyBalance] = useState(true);

  const rows = useMemo(() => (data ?? []).filter((r) => (kind === 'all' || r.kind === kind) && (!onlyBalance || r.balance > 0)), [data, kind, onlyBalance]);
  const tint = (s: Status) => (s === 'overdue' ? '#cf1322' : s === 'soon' ? '#d46b08' : undefined);
  const project = (id: string) => { const p = md?.projects.find((x) => x.id === id); return p ? `${p.code} ${pickName(p)}` : id; };

  const columns: ColumnsType<Row> = [
    { title: t('closeout.kind'), dataIndex: 'kind', width: 110, render: (v: Row['kind']) => <Tag color={v === 'main' ? 'blue' : 'purple'}>{t(`closeout.${v}`)}</Tag> },
    // 关键列(余额、质保期满日)紧跟往来单位,窄屏不用横向滚动就能看到
    { title: t('closeout.project'), dataIndex: 'projectId', width: 200, render: (v: string) => project(v) },
    {
      title: t('closeout.contract'), width: 170,
      render: (_, r) => (
        <Typography.Link onClick={() => navigate(`/biz/${r.kind === 'main' ? 'main_contract' : 'sub_contract'}/${r.contractId}`)}>{r.contractCode ?? r.docNo}</Typography.Link>
      ),
    },
    { title: t('closeout.partner'), dataIndex: 'partnerId', width: 180, render: (v: string) => refLabel(md, 'partner', v) || v },
    { title: t('closeout.balance'), dataIndex: 'balance', width: 140, align: 'right', render: (v: number, r) => <b style={{ color: tint(r.status) }}>{money(v)} {r.currency}</b> },
    { title: t('closeout.endDate'), dataIndex: 'warrantyEndDate', width: 120, render: (v: string | null, r) => <span style={{ color: tint(r.status) }}>{v ?? '—'}</span> },
    { title: t('closeout.rate'), dataIndex: 'retentionRate', width: 90, align: 'right', render: (v: number) => `${v}%` },
    { title: t('closeout.held'), dataIndex: 'held', width: 130, align: 'right', render: (v: number) => money(v) },
    { title: t('closeout.adjust'), dataIndex: 'adjust', width: 120, align: 'right', render: (v: number) => money(v) },
    { title: t('closeout.released'), dataIndex: 'released', width: 130, align: 'right', render: (v: number) => money(v) },
    {
      title: t('closeout.status'), dataIndex: 'status', width: 190, fixed: 'right',
      render: (s: Status, r) => (
        <Space size={4} wrap>
          <Tag color={COLOR[s]}>{t(`closeout.${s}`)}</Tag>
          {r.daysLeft !== null && s !== 'cleared' && <span className="text-xs text-gray-400">{r.daysLeft >= 0 ? t('closeout.daysLeft', { n: r.daysLeft }) : t('closeout.daysOver', { n: -r.daysLeft })}</span>}
        </Space>
      ),
    },
  ];

  return (
    <Card size="small" title={t('nav.retentionLedger')} extra={(
      <Space wrap>
        <Segmented value={kind} onChange={(v) => setKind(v as typeof kind)} options={[{ value: 'all', label: t('common.all') }, { value: 'main', label: t('closeout.main') }, { value: 'sub', label: t('closeout.sub') }]} />
        <Space size={4}><Switch size="small" checked={onlyBalance} onChange={setOnlyBalance} />{t('closeout.onlyBalance')}</Space>
      </Space>
    )}>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('closeout.ledgerTip')}</Typography.Paragraph>
      {/* 手机宽度:表格整体可横向滚动,状态列固定在右侧 */}
      <Table size="small" rowKey={(r) => `${r.kind}-${r.contractId}`} loading={loading} dataSource={rows} columns={columns} scroll={{ x: 1400 }} pagination={{ pageSize: 20, hideOnSinglePage: true }}
        rowClassName={(r) => (r.status === 'overdue' ? 'bg-red-50' : '')} />
    </Card>
  );
}
