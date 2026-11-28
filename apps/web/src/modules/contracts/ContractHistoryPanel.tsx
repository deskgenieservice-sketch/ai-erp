// 合同的「补充 / 停止记录」面板:挂在合同审批单详情页(生效中 / 已停止的合同)。
// 按时间先后列出补充合同(调增 / 调减 / 不变,合同额与到期日的变更)与停止合同(终止结算金额、差额处理),
// 点单号进入对应单据;没有记录时不显示
import { Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { DocSection } from '../../components/DocSection';
import { DocStatusTag } from '../../components/StatusTag';
import { money } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface HistoryRow {
  kind: 'supplement' | 'termination'; docType: string; id: string; docNo: string; status: string; currency: string; totalAmount: string | null;
  reason: string; createdAt: string; approvedAt: string | null;
  // 补充合同
  changeType?: 'increase' | 'decrease' | 'none'; origAmount?: string | null; newAmount?: string | null; origEndDate?: string | null; newEndDate?: string | null; termChanges?: string | null;
  // 停止合同
  origSettled?: string | null; stopDate?: string | null; diffNote?: string | null;
}

const ymd = (v?: string | null) => (v ? dayjs(v).format('YYYY-MM-DD') : '-');

export function ContractHistoryPanel({ id, hasAmount, refreshKey }: { id: string; hasAmount: boolean; refreshKey?: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const q = useApi(() => api<HistoryRow[]>(`/contracts/history/${id}`), [id, refreshKey]);
  const rows = q.data ?? [];
  if (!rows.length) return null;

  // 变更内容:补充合同写金额 / 到期日变化;停止合同写停止日期、结算金额与差额处理
  const change = (r: HistoryRow) => {
    if (r.kind === 'supplement') {
      const parts: string[] = [];
      if (hasAmount && r.changeType !== 'none') {
        const sign = r.changeType === 'increase' ? '+' : '−';
        const to = r.status === 'approved' && r.newAmount != null ? ` → ${money(r.newAmount)}` : '';
        parts.push(t('ctrh.amountChange', { sign, amount: `${r.currency} ${money(r.totalAmount ?? 0)}`, to }));
      }
      if (r.newEndDate) parts.push(t('ctrh.endChange', { from: ymd(r.origEndDate), to: ymd(r.newEndDate) }));
      if (!parts.length) parts.push(t('ctrh.termsOnly'));
      return <div>{parts.map((p) => <div key={p}>{p}</div>)}{r.termChanges && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.termChanges}</Typography.Text>}</div>;
    }
    return (
      <div>
        <div>{t('ctrh.stopDate', { date: ymd(r.stopDate) })}</div>
        {hasAmount && <div>{t('ctrh.settlement', { amount: `${r.currency} ${money(r.totalAmount ?? 0)}`, settled: money(r.origSettled ?? 0) })}</div>}
        {hasAmount && r.diffNote && <Tag color={Math.abs(Number(r.totalAmount ?? 0) - Number(r.origSettled ?? 0)) < 0.005 ? 'default' : 'orange'}>{r.diffNote}</Tag>}
      </div>
    );
  };

  return (
    <DocSection title={t('ctrh.title')}>
      <Table<HistoryRow>
        size="small" rowKey="id" dataSource={rows} pagination={false} scroll={{ x: 900 }}
        columns={[
          { title: t('ctrh.kind'), key: 'kind', width: 100, render: (_, r) => <Tag color={r.kind === 'supplement' ? 'green' : 'red'}>{t(`doctype.${r.docType}`)}</Tag> },
          { title: t('ctrh.docNo'), key: 'no', width: 150, render: (_, r) => <a onClick={() => navigate(`/biz/${r.docType}/${r.id}`)}>{r.docNo}</a> },
          { title: t('ctrh.status'), dataIndex: 'status', width: 90, render: (v: string) => <DocStatusTag status={v} /> },
          { title: t('ctrh.change'), key: 'chg', width: 300, render: (_, r) => change(r) },
          { title: t('ctrh.reason'), dataIndex: 'reason', ellipsis: true },
          { title: t('ctrh.date'), key: 'date', width: 110, render: (_, r) => (r.approvedAt ? ymd(r.approvedAt) : <Typography.Text type="secondary">{ymd(r.createdAt)}</Typography.Text>) },
        ]}
      />
      <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 6 }}>{t('ctrh.tip')}</Typography.Paragraph>
    </DocSection>
  );
}
