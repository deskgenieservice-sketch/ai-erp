// 销售日结单「收款渠道」:按渠道填金额,合计须等于日结金额(服务端同样校验);
// 挂账渠道要选客户(记应收),会员储值渠道要选会员(扣会员余额,显示当前余额)
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Input, InputNumber, Select, Table, theme, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { CatalogPicker } from '../../components/CatalogPicker';
import i18n from '../../i18n';
import { partnerItems } from '../../utils/catalog';
import { money, pickName } from '../../utils/format';
import { memoRefName, refLabel, type Masterdata } from '../../utils/masterdata';

/** 基础数据下拉(GET /masterdata/lookups)里收款渠道 / 会员的行 */
interface PaymentChannelLite { id: string; code: string; nameZh: string; nameEn: string; kind: 'cash' | 'card' | 'transfer' | 'mobile' | 'credit' | 'prepaid'; feeRate: string }
interface MemberLite { id: string; code: string; nameZh: string; nameEn: string; phone: string | null; currency: string; balance: string }

export interface PaymentRow { channelId: string | null; amount: number; partnerId?: string | null; memberId?: string | null; ref?: string | null }

const round2 = (n: number) => Math.round(n * 100) / 100;

export function SettlementPayments({ value, onChange, editing, total, md }: {
  value?: PaymentRow[] | null;
  onChange?: (v: PaymentRow[]) => void;
  editing: boolean;
  /** 日结金额(含税合计) */
  total: number;
  md: Masterdata | undefined;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const rows = value ?? [];
  const sum = round2(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0));
  const diff = round2(total - sum);
  const channels = (md?.lookups.paymentChannel ?? []) as unknown as PaymentChannelLite[];
  const members = (md?.lookups.member ?? []) as unknown as MemberLite[];
  const channel = (id: string | null) => channels.find((c) => c.id === id);
  const set = (i: number, patch: Partial<PaymentRow>) => onChange?.(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  // 新加一行时金额默认填还差的数,常见只有一两种收款方式时省得手算
  const add = () => onChange?.([...rows, { channelId: null, amount: diff > 0 ? diff : 0, partnerId: null, memberId: null, ref: null }]);
  const remove = (i: number) => onChange?.(rows.filter((_, idx) => idx !== i));
  const channelOptions = channels.map((c) => ({ value: c.id, label: `${c.code} ${pickName(c)}` }));
  const memberOptions = members.map((m) => ({ value: m.id, label: `${m.code} ${pickName(m)}${m.phone ? ` · ${m.phone}` : ''} · ${t('store.balance')} ${money(m.balance)}` }));

  return (
    <div>
      <Table<PaymentRow & { _i: number }>
        size="small" bordered pagination={false} rowKey="_i" dataSource={rows.map((r, i) => ({ ...r, _i: i }))} scroll={{ x: 760 }}
        locale={{ emptyText: t('store.noPayments') }}
        columns={[
          { title: '#', width: 48, align: 'center', render: (_, r) => r._i + 1 },
          {
            title: <span><span style={{ color: token.colorError }}>* </span>{t('store.channel')}</span>, width: 200,
            render: (_, r) => (editing
              ? <Select size="small" className="w-full" showSearch optionFilterProp="label" options={channelOptions} value={r.channelId ?? undefined}
                status={r.channelId ? undefined : 'error'} onChange={(v) => set(r._i, { channelId: v, partnerId: null, memberId: null })} />
              : refLabel(md, 'paymentChannel', r.channelId) || memoRefName(r.channelId) || r.channelId),
          },
          {
            title: <span><span style={{ color: token.colorError }}>* </span>{t('store.amount')}</span>, width: 140, align: 'right',
            render: (_, r) => (editing
              ? <InputNumber size="small" min={0} precision={2} style={{ width: '100%' }} value={r.amount} onChange={(v) => set(r._i, { amount: Number(v ?? 0) })} status={Number(r.amount) > 0 ? undefined : 'error'} />
              : money(r.amount)),
          },
          {
            title: t('store.payer'), width: 260,
            render: (_, r) => {
              const kind = channel(r.channelId)?.kind;
              if (kind === 'credit') {
                return editing
                  ? <CatalogPicker items={partnerItems(md, 'customer')} title={i18n.t('catalog.partner')} value={r.partnerId ?? null} onChange={(v) => set(r._i, { partnerId: v })} size="small" status={r.partnerId ? undefined : 'error'} />
                  : refLabel(md, 'partner', r.partnerId) || memoRefName(r.partnerId) || '-';
              }
              if (kind === 'prepaid') {
                return editing
                  ? <Select size="small" className="w-full" showSearch optionFilterProp="label" options={memberOptions} value={r.memberId ?? undefined}
                    status={r.memberId ? undefined : 'error'} onChange={(v) => set(r._i, { memberId: v })} />
                  : refLabel(md, 'member', r.memberId) || memoRefName(r.memberId) || '-';
              }
              return <Typography.Text type="secondary">-</Typography.Text>;
            },
          },
          { title: t('store.ref'), render: (_, r) => (editing ? <Input size="small" maxLength={60} value={r.ref ?? ''} onChange={(e) => set(r._i, { ref: e.target.value || null })} /> : r.ref) },
          ...(editing ? [{
            title: '', width: 48, align: 'center' as const,
            render: (_: unknown, r: PaymentRow & { _i: number }) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} onClick={() => remove(r._i)} />,
          }] : []),
        ]}
        summary={() => (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={2} align="right">{t('store.paidSum')}</Table.Summary.Cell>
            <Table.Summary.Cell index={1} align="right"><b style={{ color: diff !== 0 ? token.colorError : undefined }}>{money(sum)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={2} colSpan={editing ? 3 : 2}>
              {diff !== 0
                ? <Typography.Text type="danger" style={{ fontSize: 12 }}>{t('store.paidDiff', { total: money(total), diff: money(diff) })}</Typography.Text>
                : <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('store.paidOk')}</Typography.Text>}
            </Table.Summary.Cell>
          </Table.Summary.Row>
        )}
      />
      {editing && <Button size="small" type="dashed" className="mt-2" icon={<PlusOutlined />} onClick={add}>{t('store.addPayment')}</Button>}
    </div>
  );
}
