// 手工凭证录入 / 修改:计提、折旧、税费、调整等没有业务单据的分录
// 一行一个科目:借方或贷方金额二选一;外币行填原币金额,汇率不填按凭证日期取日期汇率;科目要求的辅助核算标红必填
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, DatePicker, Drawer, Form, Input, InputNumber, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { CatalogPicker } from '../../components/CatalogPicker';
import { money, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { AUX, AuxInput, AuxKey, BookRow, useAccounts } from './glShared';

interface Line {
  key: string; summary: string; accountCode?: string; debit?: number | null; credit?: number | null;
  currency: string; rate?: number | null; deptId?: string | null; projectId?: string | null; partnerId?: string | null; employeeId?: string | null; contractCode?: string | null;
  taxCode?: string | null; taxBase?: number | null; cashFlowItem?: string | null;
}
interface VoucherDetail {
  id: string; bookId: string; voucherDate: string; summary: string; attachments: number;
  lines: { summary: string; accountCode: string; debit: string; credit: string; currency: string; rate: string; origAmount: string; deptId: string | null; projectId: string | null; partnerId: string | null; employeeId: string | null; contractCode: string | null; taxCode: string | null; taxBase: string | null; cashFlowItem: string | null }[];
}

let seq = 0;
const newKey = () => `l${++seq}`;
const blank = (summary = ''): Line => ({ key: newKey(), summary, currency: 'CNY' });

export function ManualVoucherDrawer({ open, voucherId, books, defaultBookId, onClose, onSaved }: {
  open: boolean; voucherId?: string | null; books?: BookRow[]; defaultBookId?: string; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const acc = useAccounts();
  const cfItems = useApi(() => api<{ code: string; nameZh: string; nameEn: string }[]>('/finance/cash-flow-items'), []);
  const [form] = Form.useForm<{ bookId: string; date: dayjs.Dayjs; summary: string; attachments: number }>();
  const [lines, setLines] = useState<Line[]>([blank(), blank()]);
  const [busy, setBusy] = useState(false);
  const base = md?.currencies.find((c) => c.isBase)?.code ?? 'CNY';

  useEffect(() => {
    if (!open) return;
    if (!voucherId) {
      form.setFieldsValue({ bookId: defaultBookId, date: dayjs(), summary: '', attachments: 0 });
      setLines([blank(), blank()].map((l) => ({ ...l, currency: base })));
      return;
    }
    void api<VoucherDetail>(`/finance/vouchers/${voucherId}`).then((v) => {
      form.setFieldsValue({ bookId: v.bookId, date: dayjs(v.voucherDate), summary: v.summary, attachments: v.attachments });
      setLines(v.lines.map((l) => ({
        key: newKey(), summary: l.summary, accountCode: l.accountCode, currency: l.currency,
        // 外币行回显原币;本位币行原币 = 本位币
        debit: Number(l.debit) ? Number(l.origAmount) : null, credit: Number(l.credit) ? Number(l.origAmount) : null,
        rate: l.currency === base ? null : Number(l.rate),
        deptId: l.deptId, projectId: l.projectId, partnerId: l.partnerId, employeeId: l.employeeId, contractCode: l.contractCode,
        // 计税依据按本位币存,外币行回显时折回原币
        taxCode: l.taxCode, taxBase: l.taxBase === null ? null : Number(l.taxBase) / (l.currency === base ? 1 : Number(l.rate) || 1),
        cashFlowItem: l.cashFlowItem,
      })));
    });
  }, [open, voucherId]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (key: string, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  // 本位币估算(外币未填汇率时以 1 显示,保存时服务端按日期汇率折算)
  const baseOf = (l: Line, side: 'debit' | 'credit') => Number(l[side] ?? 0) * (l.currency === base ? 1 : Number(l.rate ?? 0) || 0);
  const totalDr = lines.reduce((s, l) => s + baseOf(l, 'debit'), 0);
  const totalCr = lines.reduce((s, l) => s + baseOf(l, 'credit'), 0);
  const hasForeignNoRate = lines.some((l) => l.currency !== base && !l.rate);

  const save = async () => {
    const h = await form.validateFields();
    const bad = lines.find((l) => !l.accountCode || !(Number(l.debit) || Number(l.credit)) || (Number(l.debit) && Number(l.credit)));
    if (bad) { message.warning(t('gl.lineInvalid')); return; }
    const body = {
      bookId: h.bookId, date: h.date.format('YYYY-MM-DD'), summary: h.summary, attachments: h.attachments ?? 0,
      lines: lines.map((l) => ({
        summary: l.summary || h.summary, accountCode: l.accountCode, side: Number(l.debit) ? 'debit' : 'credit', amount: Number(l.debit) || Number(l.credit),
        currency: l.currency, rate: l.currency === base ? null : l.rate ?? null,
        deptId: l.deptId ?? null, projectId: l.projectId ?? null, partnerId: l.partnerId ?? null, employeeId: l.employeeId ?? null, contractCode: l.contractCode ?? null,
        taxCode: l.taxCode ?? null, taxBase: l.taxCode ? l.taxBase ?? null : null, cashFlowItem: l.cashFlowItem || null,
      })),
    };
    setBusy(true);
    try {
      if (voucherId) await api(`/finance/vouchers/manual/${voucherId}`, { method: 'PUT', body });
      else await api('/finance/vouchers/manual', { body });
      message.success(t('common.saved'));
      onSaved();
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };

  const columns: ColumnsType<Line> = [
    { title: t('vch.seq'), width: 48, render: (_, __, i) => i + 1 },
    { title: t('vch.summary'), width: 170, render: (_, l) => <Input size="small" value={l.summary} maxLength={200} onChange={(e) => patch(l.key, { summary: e.target.value })} /> },
    {
      title: t('vch.account'), width: 230,
      render: (_, l) => (
        <CatalogPicker
          size="small" style={{ width: 220 }} title={t('catalog.account')} items={acc.leafItems} value={l.accountCode ?? null}
          status={l.accountCode ? undefined : 'error'} onChange={(v) => patch(l.key, { accountCode: v ?? undefined })}
        />
      ),
    },
    {
      title: t('vch.currency'), width: 150,
      render: (_, l) => (
        <Space.Compact size="small">
          <Select size="small" style={{ width: 72 }} value={l.currency} options={(md?.currencies ?? []).map((c) => ({ value: c.code, label: c.code }))} onChange={(v) => patch(l.key, { currency: v, rate: null })} />
          {l.currency !== base && <InputNumber size="small" style={{ width: 78 }} min={0} precision={6} placeholder={t('gl.rate')} value={l.rate ?? null} onChange={(v) => patch(l.key, { rate: v })} />}
        </Space.Compact>
      ),
    },
    { title: t('vch.debit'), width: 120, render: (_, l) => <InputNumber size="small" style={{ width: 110 }} precision={2} value={l.debit ?? null} onChange={(v) => patch(l.key, { debit: v, credit: v ? null : l.credit })} /> },
    { title: t('vch.credit'), width: 120, render: (_, l) => <InputNumber size="small" style={{ width: 110 }} precision={2} value={l.credit ?? null} onChange={(v) => patch(l.key, { credit: v, debit: v ? null : l.debit })} /> },
    {
      title: t('vch.aux'),
      render: (_, l) => {
        const a = l.accountCode ? acc.byCode.get(l.accountCode) : undefined;
        const need = AUX.filter((k) => a?.[k.need]);
        // 税务科目:可选税码与计税依据(不填按税额 ÷ 税率推算)
        const taxOpts = (md?.taxCodes ?? []).filter((c) => c.glAccountCode === l.accountCode);
        if (!need.length && !taxOpts.length) return <span className="text-gray-400">—</span>;
        return (
          <Space size={4} wrap>
            {need.map((k) => (
              <span key={k.key} className="text-xs text-gray-500">{t(`gl.aux.${k.key}`)}
                <AuxInput md={md} k={k} required value={l[k.key as AuxKey]} onChange={(v) => patch(l.key, { [k.key]: v } as Partial<Line>)} />
              </span>
            ))}
            {taxOpts.length > 0 && (
              <span className="text-xs text-gray-500">{t('gl.taxCode')}
                <Select size="small" allowClear style={{ width: 150 }} value={l.taxCode ?? undefined} onChange={(v) => patch(l.key, { taxCode: v ?? null })}
                  options={taxOpts.map((c) => ({ value: c.code, label: `${c.code} (${Number(c.rate)}%)` }))} />
              </span>
            )}
            {l.taxCode && (
              <span className="text-xs text-gray-500">{t('gl.taxBase')}
                <InputNumber size="small" style={{ width: 120 }} precision={2} placeholder={t('gl.taxBaseAuto')} value={l.taxBase ?? null} onChange={(v) => patch(l.key, { taxBase: v })} />
              </span>
            )}
          </Space>
        );
      },
    },
    {
      title: t('cf.lineItem'), width: 220,
      render: (_, l) => (
        <Select
          size="small" allowClear showSearch optionFilterProp="label" style={{ width: 210 }} placeholder={t('cf.lineItemPh')} value={l.cashFlowItem ?? undefined}
          onChange={(v) => patch(l.key, { cashFlowItem: v ?? null })}
          options={(cfItems.data ?? []).map((i) => ({ value: i.code, label: `${i.code} ${pickName(i)}` }))}
        />
      ),
    },
    { title: '', width: 40, render: (_, l) => <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} disabled={lines.length <= 2} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} /> },
  ];

  return (
    <Drawer
      open={open} onClose={onClose} size={1200} destroyOnHidden title={voucherId ? t('gl.editVoucher') : t('gl.newVoucher')}
      footer={<Space><Button onClick={onClose}>{t('common.cancel')}</Button><Button type="primary" loading={busy} onClick={save}>{t('common.save')}</Button></Space>}
    >
      <Form form={form} layout="inline" className="mb-3">
        <Form.Item name="bookId" label={t('vch.book')} rules={[{ required: true }]}>
          <Select style={{ width: 240 }} disabled={!!voucherId} options={(books ?? []).map((b) => ({ value: b.id, label: `${b.code} ${pickName(b)}` }))} />
        </Form.Item>
        <Form.Item name="date" label={t('vch.date')} rules={[{ required: true }]}><DatePicker allowClear={false} /></Form.Item>
        <Form.Item name="attachments" label={t('vch.attachments')}><InputNumber min={0} max={999} style={{ width: 80 }} /></Form.Item>
        <Form.Item name="summary" label={t('vch.summary')} rules={[{ required: true }]} style={{ minWidth: 320 }}><Input maxLength={200} /></Form.Item>
      </Form>
      <Typography.Text type="secondary" className="block mb-2" style={{ fontSize: 12 }}>{t('gl.voucherHint')}</Typography.Text>
      <Table<Line>
        rowKey="key" size="small" bordered pagination={false} dataSource={lines} columns={columns} scroll={{ x: 1320 }}
        summary={() => (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={4}><b>{t('vch.total')}</b>{hasForeignNoRate && <span className="text-gray-400 ml-2 text-xs">{t('gl.rateLater')}</span>}</Table.Summary.Cell>
            <Table.Summary.Cell index={1}><b>{money(totalDr)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={2}><b style={{ color: Math.abs(totalDr - totalCr) > 0.005 ? '#ff4d4f' : undefined }}>{money(totalCr)}</b></Table.Summary.Cell>
            <Table.Summary.Cell index={3} colSpan={3} />
          </Table.Summary.Row>
        )}
      />
      <Button className="mt-2" size="small" icon={<PlusOutlined />} onClick={() => setLines((ls) => [...ls, { ...blank(ls[ls.length - 1]?.summary ?? ''), currency: base }])}>{t('common.add')}</Button>
      {Math.abs(totalDr - totalCr) > 0.005 && !hasForeignNoRate && <Alert className="mt-3" type="warning" showIcon title={t('gl.unbalanced', { diff: money(totalDr - totalCr) })} />}
    </Drawer>
  );
}
