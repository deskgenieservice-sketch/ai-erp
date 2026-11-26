// 审批中单据的「预算占用」小面板:部门 / 项目预算的预算、已发生、在途、本单、可用;超支标红。无预算项时不显示
import { Table, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { DocSection } from '../../components/DocSection';
import { money } from '../../utils/format';
import { useApi } from '../../utils/useApi';

/** 审批时看预算的单据类型(引擎单据;报销单在 expense 模块单独接入) */
export const BUDGET_CHECK_DOC_TYPES = ['expense_claim', 'travel_claim', 'payment_request', 'sub_settlement', 'material_issue', 'labor_timesheet', 'equipment_usage'];

interface CheckRow {
  kind: 'dept' | 'project'; label: string; budget: number; actual: number; committed: number; current: number; available: number; over: number;
  action: 'stop' | 'warn' | 'none';
}

export function BudgetCheckPanel({ docType, id, refreshKey }: { docType: string; id: string; refreshKey?: number }) {
  const { t } = useTranslation();
  // 查询失败(无权限等)时按无预算项处理,不打扰审批
  const q = useApi(() => api<CheckRow[]>(`/finance/budget/check/${docType}/${id}`).catch(() => [] as CheckRow[]), [docType, id, refreshKey]);
  const rows = q.data ?? [];
  if (!rows.length) return null;
  return (
    <DocSection title={t('fplan.bcTitle')}>
      <div className="px-4 py-2">
        <Table<CheckRow>
          rowKey={(r) => `${r.kind}${r.label}`} size="small" pagination={false} dataSource={rows} scroll={{ x: 'max-content' }}
          columns={[
            { title: t('fplan.bcLabel'), dataIndex: 'label', render: (v: string, r) => (
              <span>{v} {r.action !== 'none' && <Tag color={r.action === 'stop' ? 'red' : 'orange'}>{t(r.action === 'stop' ? 'fplan.bcStop' : 'fplan.bcWarn')}</Tag>}</span>
            ) },
            { title: t('fplan.bcBudget'), dataIndex: 'budget', width: 130, align: 'right', render: (v: number) => money(v) },
            { title: t('fplan.bcActual'), dataIndex: 'actual', width: 130, align: 'right', render: (v: number) => money(v) },
            { title: t('fplan.bcCommitted'), dataIndex: 'committed', width: 130, align: 'right', render: (v: number) => money(v) },
            { title: t('fplan.bcCurrent'), dataIndex: 'current', width: 130, align: 'right', render: (v: number) => money(v) },
            { title: t('fplan.bcAvailable'), dataIndex: 'available', width: 160, align: 'right', render: (v: number, r) => (
              <span>
                <Typography.Text type={Number(v) < 0 ? 'danger' : undefined}>{money(v)}</Typography.Text>
                {Number(r.over) > 0 && <Typography.Text type="danger" className="ml-2">{t('fplan.bcOver', { n: money(r.over) })}</Typography.Text>}
              </span>
            ) },
          ]}
        />
      </div>
    </DocSection>
  );
}
