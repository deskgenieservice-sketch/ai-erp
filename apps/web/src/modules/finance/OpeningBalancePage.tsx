// 期初余额:帐套启用期间之前的科目余额(按科目余额方向填写,反方向填负数),试算平衡后保存;启用期间结账后锁定
import { DeleteOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, InputNumber, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CatalogPicker } from '../../components/CatalogPicker';
import { accountItems } from '../../utils/catalog';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { money } from '../../utils/format';
import { refLabel, useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { AUX, AuxInput, AuxKey, BookSelect, useAccounts, useBooks } from './glShared';

interface Row {
  key: string; accountCode?: string; amount?: number | null; currency: string; origAmount?: number | null;
  deptId?: string | null; projectId?: string | null; partnerId?: string | null; employeeId?: string | null; contractCode?: string | null;
}
interface Opening { startPeriod: string; openingPeriod: string; voucherNo: string | null; locked: boolean; lines: Omit<Row, 'key'>[] }

let seq = 0;
const key = () => `o${++seq}`;

export default function OpeningBalancePage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const md = useMasterdata();
  const acc = useAccounts();
  const [bookId, setBookId] = useState<string>();
  const books = useBooks((id) => setBookId((v) => v ?? id));
  const data = useApi(() => (bookId ? api<Opening>(`/finance/opening/${bookId}`) : Promise.resolve(undefined)), [bookId]);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const base = md?.currencies.find((c) => c.isBase)?.code ?? 'CNY';
  const ro = !can('finance:voucher:manage') || !!data.data?.locked;

  useEffect(() => { if (data.data) setRows(data.data.lines.map((l) => ({ ...l, key: key() }))); }, [data.data]);

  const patch = (k: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...p } : r)));
  // 换成借贷方向试算
  const side = (r: Row) => {
    const a = r.accountCode ? acc.byCode.get(r.accountCode) : undefined;
    const v = Number(r.amount ?? 0);
    return a?.direction === 'credit' ? { d: v < 0 ? -v : 0, c: v > 0 ? v : 0 } : { d: v > 0 ? v : 0, c: v < 0 ? -v : 0 };
  };
  const dr = rows.reduce((s, r) => s + side(r).d, 0);
  const cr = rows.reduce((s, r) => s + side(r).c, 0);
  // 期初只录资产、负债、权益、成本类科目
  const items = useMemo(() => accountItems(acc.list, (a) => a.isLeaf && a.isActive && !['income', 'expense'].includes(a.category)), [acc.list]);

  const save = async () => {
    if (rows.some((r) => !r.accountCode || !Number(r.amount))) { message.warning(t('gl.lineInvalid')); return; }
    setBusy(true);
    try {
      await api(`/finance/opening/${bookId}`, {
        method: 'PUT',
        body: { lines: rows.map(({ key: _k, ...r }) => ({ ...r, amount: Number(r.amount), origAmount: r.currency === base ? null : r.origAmount ?? null })) },
      });
      message.success(t('common.saved'));
      await data.reload();
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };

  const columns: ColumnsType<Row> = [
    {
      title: t('vch.account'), width: 260,
      render: (_, r) => (ro ? `${r.accountCode} ${acc.byCode.get(r.accountCode ?? '')?.nameZh ?? ''}`
        : <CatalogPicker size="small" style={{ width: 250 }} title={t('catalog.account')} items={items} value={r.accountCode ?? null} onChange={(v) => patch(r.key, { accountCode: v ?? undefined })} />),
    },
    {
      title: t('gl.direction'), width: 70,
      render: (_, r) => { const a = r.accountCode ? acc.byCode.get(r.accountCode) : undefined; return a ? <Tag>{t(`gl.dir.${a.direction}`)}</Tag> : null; },
    },
    {
      title: t('gl.openingAmount'), width: 150,
      render: (_, r) => (ro ? money(r.amount ?? 0) : <InputNumber size="small" style={{ width: 140 }} precision={2} value={r.amount ?? null} onChange={(v) => patch(r.key, { amount: v })} />),
    },
    {
      title: t('vch.currency'), width: 190,
      render: (_, r) => (ro ? `${r.currency}${r.currency !== base ? ` ${money(r.origAmount ?? 0)}` : ''}` : (
        <Space.Compact size="small">
          <Select size="small" style={{ width: 72 }} value={r.currency} options={(md?.currencies ?? []).map((c) => ({ value: c.code, label: c.code }))} onChange={(v) => patch(r.key, { currency: v })} />
          {r.currency !== base && <InputNumber size="small" style={{ width: 110 }} precision={2} placeholder={t('gl.origAmount')} value={r.origAmount ?? null} onChange={(v) => patch(r.key, { origAmount: v })} />}
        </Space.Compact>
      )),
    },
    {
      title: t('vch.aux'),
      render: (_, r) => {
        const a = r.accountCode ? acc.byCode.get(r.accountCode) : undefined;
        const need = AUX.filter((k) => a?.[k.need]);
        return need.length ? (
          <Space size={4} wrap>
            {need.map((k) => (
              <span key={k.key} className="text-xs text-gray-500">{t(`gl.aux.${k.key}`)}
                {ro ? ` ${(k.ref ? refLabel(md, k.ref, r[k.key as AuxKey]) : r[k.key as AuxKey]) ?? ''}` : <AuxInput md={md} k={k} required value={r[k.key as AuxKey]} onChange={(v) => patch(r.key, { [k.key]: v } as Partial<Row>)} />}
              </span>
            ))}
          </Space>
        ) : <span className="text-gray-400">—</span>;
      },
    },
    ...(ro ? [] : [{ title: '', width: 40, render: (_: unknown, r: Row) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} /> }]),
  ];

  const op = data.data;
  return (
    <Card
      size="small" title={t('menu.openingBalance')}
      extra={<Space><BookSelect books={books.data} value={bookId} onChange={setBookId} />{!ro && <Button type="primary" icon={<SaveOutlined />} loading={busy} onClick={save}>{t('common.save')}</Button>}</Space>}
    >
      {op && (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          {t('gl.openingHint', { start: op.startPeriod, period: op.openingPeriod })}{op.voucherNo && ` ${t('gl.openingVoucher')}:${op.voucherNo}`}
        </Typography.Paragraph>
      )}
      {op?.locked && <Alert className="mb-3" type="info" showIcon title={t('gl.openingLocked')} />}
      <Table<Row>
        rowKey="key" size="small" bordered pagination={false} loading={data.loading} dataSource={rows} columns={columns} scroll={{ x: 1000 }}
        summary={() => (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={columns.length}>
              <Space>
                <b>{t('gl.trial')}</b>{t('vch.debit')} {money(dr)} / {t('vch.credit')} {money(cr)}
                {Math.abs(dr - cr) < 0.005 ? <Tag color="green">{t('gl.balanced')}</Tag> : <Tag color="red">{t('gl.diff')} {money(dr - cr)}</Tag>}
              </Space>
            </Table.Summary.Cell>
          </Table.Summary.Row>
        )}
      />
      {!ro && <Button className="mt-2" size="small" icon={<PlusOutlined />} onClick={() => setRows((rs) => [...rs, { key: key(), currency: base }])}>{t('common.add')}</Button>}
    </Card>
  );
}
