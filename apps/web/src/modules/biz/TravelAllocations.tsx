// 差旅报销「费用摊销」:报销金额按项目 / 核算科目归集(凭证按行记账),合计须等于报销合计;只有一行时金额自动等于报销合计
// 上方显示关联出差这件事的预算(原申请 + 已批补充申请)、本次报销与剩余;超预算提交会被服务端拦下(规则见后端 finance/trip-matter.ts)
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Form, Input, InputNumber, Table, Tag, theme, Typography } from 'antd';
import type { FormInstance } from 'antd';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { CatalogItem, CatalogPicker } from '../../components/CatalogPicker';
import i18n from '../../i18n';
import { expenseAccountItems, projectItems } from '../../utils/catalog';
import { money } from '../../utils/format';
import { accountNeedsProject, type Masterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

export interface AllocRow { projectId: string | null; accountCode: string | null; amount: number; remark: string | null }

interface MatterTrip { id: string; docNo: string; status: string; currency: string; totalAmount: string; baseAmount: string; isSupplement: boolean }
interface Matter {
  docType: string; rootId: string; trips: MatterTrip[]; currency: string | null; budget: string | null; budgetBase: string;
  pending: number; closed: boolean; claims: { id: string; docNo: string; status: string }[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
/** 目录项的显示文字(编码 + 名称);不在目录里(如已停用)时显示原值 */
const labelOf = (items: CatalogItem[], v: string | null) => {
  const x = items.find((i) => i.value === v);
  return x ? `${x.code ? `${x.code} ` : ''}${x.name}` : (v ?? '-');
};

/** 关联出差这件事的预算构成与本次报销对比 */
function MatterInfo({ form, total, currency, claimId }: { form: FormInstance; total: number; currency: string; claimId?: string }) {
  const { t } = useTranslation();
  const tripType = Form.useWatch('tripType', form) as string | undefined;
  const kind = tripType === 'overseas' ? 'overseas' : 'domestic';
  const tripId = Form.useWatch(kind === 'overseas' ? 'overseasTripId' : 'businessTripId', form) as string | undefined;
  const { data } = useApi(() => (tripId ? api<Matter>('/finance/trip-matter', { query: { kind, id: tripId } }) : Promise.resolve(null)), [kind, tripId]);
  if (!tripId || !data) return null;
  const sameCur = data.currency && data.currency === currency;
  const budget = sameCur ? Number(data.budget) : null;
  const left = budget !== null ? round2(budget - total) : null;
  const others = data.claims.filter((c) => c.id !== claimId);
  const parts = data.trips.filter((x) => x.status === 'approved')
    .map((x) => `${x.isSupplement ? t('alloc.supplement') : t('alloc.original')} ${x.docNo} ${money(sameCur ? x.totalAmount : x.baseAmount)}`).join(' + ');
  return (
    <div className="mb-3">
      <Typography.Text>
        {t('alloc.budget')}:<b>{sameCur ? `${data.currency} ${money(data.budget)}` : `${money(data.budgetBase)} ${t('alloc.base')}`}</b>
        <Typography.Text type="secondary" className="ml-2" style={{ fontSize: 12 }}>= {parts || '-'}</Typography.Text>
        {data.pending > 0 && <Tag color="gold" className="!ml-2">{t('alloc.pending', { n: data.pending })}</Tag>}
        {left !== null && <span className="ml-3">{t('alloc.thisClaim')} {money(total)} · {t('alloc.left')} <b style={{ color: left < 0 ? '#ff4d4f' : undefined }}>{money(left)}</b></span>}
      </Typography.Text>
      {left !== null && left < 0 && <Alert className="mt-2" type="error" showIcon title={t('alloc.overBudget', { over: money(-left) })} />}
      {others.length > 0 && <Alert className="mt-2" type="warning" showIcon title={t('alloc.claimed', { claim: others.map((c) => c.docNo).join('、') })} />}
      {data.closed && !others.length && <Alert className="mt-2" type="warning" showIcon title={t('alloc.closed')} />}
    </div>
  );
}

export function TravelAllocations({ value, onChange, editing, total, currency, md, form, claimId }: {
  value?: AllocRow[] | null;
  onChange?: (v: AllocRow[]) => void;
  editing: boolean;
  /** 报销合计(明细合计) */
  total: number;
  currency: string;
  md: Masterdata | undefined;
  form: FormInstance;
  claimId?: string;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const rows = value ?? [];
  const single = rows.length === 1;
  // 只有一行:金额跟随报销合计(服务端保存时同样处理)
  const shown = single ? [{ ...rows[0], amount: total }] : rows;
  const sum = round2(shown.reduce((s, r) => s + (Number(r.amount) || 0), 0));
  const mismatch = shown.length > 0 && round2(sum) !== round2(total);
  const set = (i: number, patch: Partial<AllocRow>) => onChange?.(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const add = () => {
    // 从一行拆成多行:原来那行先带上当前合计,新行金额 0(由用户分配)
    const base = single ? [{ ...rows[0], amount: total }] : rows;
    onChange?.([...base, { projectId: null, accountCode: rows[rows.length - 1]?.accountCode ?? null, amount: 0, remark: null }]);
  };
  const remove = (i: number) => onChange?.(rows.filter((_, idx) => idx !== i));

  return (
    <div>
      <MatterInfo form={form} total={total} currency={currency} claimId={claimId} />
      <Table<AllocRow & { _i: number }>
        size="small" bordered pagination={false} rowKey="_i" dataSource={shown.map((r, i) => ({ ...r, _i: i }))}
        columns={[
          { title: '#', width: 48, align: 'center', render: (_, r) => r._i + 1 },
          {
            title: t('alloc.project'), width: 280,
            render: (_, r) => (editing
              ? <CatalogPicker items={projectItems(md)} title={i18n.t('catalog.project')} value={r.projectId} onChange={(v) => set(r._i, { projectId: v ?? null })} size="small"
                status={!r.projectId && accountNeedsProject(md, r.accountCode) ? 'error' : undefined} />
              : labelOf(projectItems(md), r.projectId)),
          },
          {
            title: <span><span style={{ color: token.colorError }}>* </span>{t('alloc.account')}</span>, width: 280,
            render: (_, r) => (editing
              ? <CatalogPicker items={expenseAccountItems(md)} title={i18n.t('catalog.expenseAccount')} value={r.accountCode} onChange={(v) => set(r._i, { accountCode: v ?? null })} size="small" status={r.accountCode ? undefined : 'error'} />
              : labelOf(expenseAccountItems(md), r.accountCode)),
          },
          {
            title: <span><span style={{ color: token.colorError }}>* </span>{t('alloc.amount')}</span>, width: 150, align: 'right',
            render: (_, r) => (editing && !single
              ? <InputNumber size="small" min={0} precision={2} style={{ width: '100%' }} value={r.amount} onChange={(v) => set(r._i, { amount: Number(v ?? 0) })} status={Number(r.amount) > 0 ? undefined : 'error'} />
              : money(r.amount)),
          },
          { title: t('alloc.remark'), render: (_, r) => (editing ? <Input size="small" maxLength={200} value={r.remark ?? ''} onChange={(e) => set(r._i, { remark: e.target.value || null })} /> : r.remark) },
          ...(editing ? [{
            title: '', width: 48, align: 'center' as const,
            render: (_: unknown, r: AllocRow & { _i: number }) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} disabled={rows.length <= 1} onClick={() => remove(r._i)} />,
          }] : []),
        ]}
        summary={() => (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={3} align="right">{t('alloc.sum')}</Table.Summary.Cell>
            <Table.Summary.Cell index={1} align="right"><b style={{ color: mismatch ? token.colorError : undefined }}>{money(sum)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={2} colSpan={editing ? 2 : 1}>
              {mismatch
                ? <Typography.Text type="danger" style={{ fontSize: 12 }}>{t('alloc.mismatch', { total: money(total), diff: money(round2(total - sum)) })}</Typography.Text>
                : <Typography.Text type="secondary" style={{ fontSize: 12 }}>{single ? t('alloc.singleHint') : t('alloc.ok')}</Typography.Text>}
            </Table.Summary.Cell>
          </Table.Summary.Row>
        )}
      />
      {editing && <Button size="small" type="dashed" className="mt-2" icon={<PlusOutlined />} onClick={add}>{t('alloc.add')}</Button>}
    </div>
  );
}
