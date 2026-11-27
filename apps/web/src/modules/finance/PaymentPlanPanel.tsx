// 合同收付款计划面板:挂在销售合同 / 采购订单 / 主合同 / 分包合同详情页(任何状态都可排计划)
// 计划不走审批;已收付按到期先后自动冲抵。可套用付款条件模板(模板在财务设置里维护)
import { DeleteOutlined, EditOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import { App, Button, DatePicker, Descriptions, Input, InputNumber, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs, { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { DocSection } from '../../components/DocSection';
import { money } from '../../utils/format';
import { useApi } from '../../utils/useApi';

export const PLAN_DOC_TYPES = ['sales_contract', 'purchase_order', 'main_contract', 'sub_contract', 'contract_approval'];

type LineStatus = 'settled' | 'partial' | 'overdue' | 'open';
interface PlanLine { id: string; seq: number; term: string; dueDate: string; percent: number | null; amount: number; remark: string | null; settled: number; remaining: number; status: LineStatus }
interface PlanResult {
  contract: { id: string; type: string; docNo: string; status: string; docDate: string; currency: string; totalAmount: number; direction: 'in' | 'out'; actual: number };
  lines: PlanLine[]; planned: number; unplanned: number; canEdit: boolean;
}
interface TplResult { code: string; name: string; terms: { term: string; percent: number; days: number }[] }
/** 编辑行(到期日用 dayjs) */
interface EditRow { key: string; term: string; dueDate: Dayjs | null; percent: number | null; amount: number | null; remark: string }

const STATUS_COLOR: Record<LineStatus, string> = { settled: 'green', partial: 'blue', overdue: 'red', open: 'default' };
const round2 = (n: number) => Math.round(n * 100) / 100;
let seqKey = 0;
const newKey = () => `r${++seqKey}`;

export function PaymentPlanPanel({ docType, id, refreshKey }: { docType: string; id: string; refreshKey?: number }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const plan = useApi(() => api<PlanResult>(`/finance/payment-plans/${docType}/${id}`), [docType, id, refreshKey]);
  const [rows, setRows] = useState<EditRow[] | null>(null);
  const [templates, setTemplates] = useState<TplResult[]>([]);
  const [saving, setSaving] = useState(false);
  const fail = (e: unknown) => message.error(e instanceof ApiError ? e.message : String(e));

  const d = plan.data;
  if (!d) return null;
  const total = Number(d.contract.totalAmount);
  const isIn = d.contract.direction === 'in';
  const ccy = d.contract.currency;

  const startEdit = async () => {
    setRows(d.lines.map((l) => ({ key: newKey(), term: l.term, dueDate: dayjs(l.dueDate), percent: l.percent, amount: Number(l.amount), remark: l.remark ?? '' })));
    try { setTemplates(await api<TplResult[]>('/finance/payment-term-templates')); } catch (e) { fail(e); }
  };
  const patchRow = (key: string, p: Partial<EditRow>) => setRows((rs) => rs && rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  /** 输入比例时按合同额自动算金额 */
  const setPercent = (key: string, v: number | null) => patchRow(key, v === null ? { percent: null } : { percent: v, amount: round2((total * v) / 100) });

  const applyTemplate = async (code: string) => {
    try {
      const r = await api<{ term: string; dueDate: string; percent?: number | null; amount: number; remark?: string }[]>(`/finance/payment-plans/${docType}/${id}/from-template`, { body: { code } });
      setRows(r.map((l) => ({ key: newKey(), term: l.term, dueDate: dayjs(l.dueDate), percent: l.percent ?? null, amount: Number(l.amount), remark: l.remark ?? '' })));
      message.info(t('fplan.templateApplied'));
    } catch (e) { fail(e); }
  };

  const sum = (rows ?? []).reduce((s, r) => s + Number(r.amount ?? 0), 0);
  const save = async () => {
    if (!rows) return;
    if (rows.some((r) => !r.term.trim() || !r.dueDate || !(Number(r.amount) > 0))) { message.warning(t('fplan.termRequired')); return; }
    setSaving(true);
    try {
      const body = { lines: rows.map((r) => ({ term: r.term.trim(), dueDate: r.dueDate!.format('YYYY-MM-DD'), percent: r.percent, amount: Number(r.amount), remark: r.remark.trim() || undefined })) };
      await api(`/finance/payment-plans/${docType}/${id}`, { method: 'PUT', body });
      message.success(t('common.saved'));
      setRows(null);
      await plan.reload();
    } catch (e) { fail(e); } finally { setSaving(false); }
  };

  const readColumns = [
    { title: t('fplan.term'), dataIndex: 'term' },
    { title: t('fplan.dueDate'), dataIndex: 'dueDate', width: 120 },
    { title: t('fplan.percent'), dataIndex: 'percent', width: 80, align: 'right' as const, render: (v: number | null) => (v === null || v === undefined ? '-' : `${v}%`) },
    { title: t('fplan.amount'), dataIndex: 'amount', width: 140, align: 'right' as const, render: (v: number) => money(v) },
    { title: t('fplan.settled'), dataIndex: 'settled', width: 140, align: 'right' as const, render: (v: number) => money(v) },
    { title: t('fplan.remaining'), dataIndex: 'remaining', width: 140, align: 'right' as const, render: (v: number) => money(v) },
    { title: t('fplan.status'), dataIndex: 'status', width: 100, render: (v: LineStatus) => <Tag color={STATUS_COLOR[v]}>{t(`fplan.st_${v}`)}</Tag> },
  ];

  const editing = rows !== null;
  return (
    <DocSection
      title={t('fplan.planTitle')}
      extra={d.canEdit && !editing ? <Button size="small" icon={<EditOutlined />} onClick={(e) => { e.stopPropagation(); void startEdit(); }}>{t('common.edit')}</Button> : undefined}
    >
      <div className="px-4 py-2">
        <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 5 }} className="mb-2">
          <Descriptions.Item label={t('fplan.currency')}>{ccy}</Descriptions.Item>
          <Descriptions.Item label={t('fplan.contractAmount')}>{money(total)}</Descriptions.Item>
          <Descriptions.Item label={isIn ? t('fplan.received') : t('fplan.paid')}>{money(d.contract.actual)}</Descriptions.Item>
          <Descriptions.Item label={t('fplan.planned')}>{money(d.planned)}</Descriptions.Item>
          <Descriptions.Item label={t('fplan.unplanned')}>
            <Typography.Text type={Number(d.unplanned) > 0.005 ? 'warning' : undefined}>{money(d.unplanned)}</Typography.Text>
          </Descriptions.Item>
        </Descriptions>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('fplan.planTip')}</Typography.Paragraph>

        {!editing ? (
          <Table<PlanLine> rowKey="id" size="small" pagination={false} dataSource={d.lines} columns={readColumns} locale={{ emptyText: t('fplan.noLines') }} scroll={{ x: 'max-content' }} />
        ) : (
          <Space orientation="vertical" style={{ width: '100%' }}>
            <Space wrap>
              <Select
                style={{ width: 260 }} placeholder={t('fplan.applyTemplate')} value={null} onChange={(v) => v && void applyTemplate(v)}
                options={templates.map((x) => ({ value: x.code, label: `${x.code} ${x.name}` }))} notFoundContent={t('common.empty')} aria-label={t('fplan.pickTemplate')}
              />
              <Button icon={<PlusOutlined />} onClick={() => setRows((rs) => [...(rs ?? []), { key: newKey(), term: '', dueDate: null, percent: null, amount: null, remark: '' }])}>{t('fplan.addLine')}</Button>
            </Space>
            <Table<EditRow>
              rowKey="key" size="small" pagination={false} dataSource={rows} scroll={{ x: 'max-content' }}
              columns={[
                { title: t('fplan.term'), render: (_, r) => <Input size="small" value={r.term} maxLength={100} status={r.term.trim() ? undefined : 'error'} onChange={(e) => patchRow(r.key, { term: e.target.value })} /> },
                { title: t('fplan.dueDate'), width: 150, render: (_, r) => <DatePicker size="small" allowClear={false} value={r.dueDate} status={r.dueDate ? undefined : 'error'} onChange={(v) => patchRow(r.key, { dueDate: v })} /> },
                { title: t('fplan.percent'), width: 110, render: (_, r) => <InputNumber size="small" min={0} max={100} precision={2} suffix="%" value={r.percent} onChange={(v) => setPercent(r.key, v)} /> },
                { title: t('fplan.amount'), width: 160, render: (_, r) => <InputNumber size="small" className="w-full" min={0} precision={2} value={r.amount} status={Number(r.amount) > 0 ? undefined : 'error'} onChange={(v) => patchRow(r.key, { amount: v, percent: null })} /> },
                { title: '', width: 50, render: (_, r) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} onClick={() => setRows((rs) => rs && rs.filter((x) => x.key !== r.key))} /> },
              ]}
              summary={() => (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={3}>{t('common.total')}</Table.Summary.Cell>
                  <Table.Summary.Cell index={3} align="right">
                    <Typography.Text type={sum > total + 0.005 ? 'danger' : undefined}>{money(sum)}</Typography.Text>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={4} />
                </Table.Summary.Row>
              )}
            />
            {sum > total + 0.005 && <Typography.Text type="danger">{t('fplan.sumOver', { sum: money(sum), total: money(total) })}</Typography.Text>}
            <Space>
              <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={save}>{t('common.save')}</Button>
              <Button onClick={() => setRows(null)}>{t('common.cancel')}</Button>
            </Space>
          </Space>
        )}
      </div>
    </DocSection>
  );
}
