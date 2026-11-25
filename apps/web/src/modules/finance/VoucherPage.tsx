// 凭证管理:按帐套/期间/状态查询凭证,详情抽屉内可改科目与辅助核算,支持审核、推送、作废、重新生成、红冲
import { CheckOutlined, DownloadOutlined, PlusOutlined, SearchOutlined, SendOutlined, SyncOutlined } from '@ant-design/icons';
import {
  App, Button, Card, DatePicker, Descriptions, Drawer, Input, Modal, Popconfirm, Select, Space, Table, Tabs, Tag, Tooltip, Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { CatalogPicker } from '../../components/CatalogPicker';
import { accountItems, partnerItems, projectItems } from '../../utils/catalog';
import { api, ApiError, download } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { money, Named, pickName } from '../../utils/format';
import { refLabel, useMasterdata, userLabel } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { BookRow as GlBook } from './glShared';
import { ManualVoucherDrawer } from './ManualVoucherDrawer';
import { FailureBanner } from './ReconcilePanel';

type Status = 'pending' | 'approved' | 'pushed' | 'failed' | 'void';
interface BookRow extends Named { id: string; code: string; type: 'company' | 'project' }
interface VoucherRow {
  id: string; voucherNo: string; voucherDate: string; period: string; word: string; summary: string; sourceType: string; sourceId: string;
  sourceNo: string; status: Status; totalDebit: string; totalCredit: string; attachments: number; externalId: string | null;
  pushError: string | null; pushedAt: string | null; book: Named & { code: string }; createdById: string | null;
  /** 冲销本凭证的红字凭证 / 本凭证冲销的原凭证 */
  reversal: { id: string; voucherNo: string; status: Status } | null;
  reversalOf: { id: string; voucherNo: string } | null;
}
interface Account extends Named {
  code: string; auxDept: boolean; auxProject: boolean; auxPartner: boolean; auxEmployee: boolean; auxContract: boolean;
}
interface LineRow {
  id: string; seq: number; summary: string; accountCode: string; debit: string; credit: string; currency: string; rate: string; origAmount: string;
  deptId: string | null; projectId: string | null; partnerId: string | null; employeeId: string | null; contractCode: string | null; account: Account | null;
}
interface VoucherDetail extends VoucherRow { sourceRoute?: string | null; lines: LineRow[] }
interface ListResult { total: number; items: VoucherRow[]; byStatus: Partial<Record<Status, number>> }
interface AccountOption extends Named { code: string; isLeaf: boolean }
interface BatchResult { id: string; ok: boolean; message?: string; voucherNo?: string; externalId?: string }
type LinePatch = Partial<Pick<LineRow, 'accountCode' | 'deptId' | 'projectId' | 'partnerId' | 'employeeId' | 'contractCode'>>;

const STATUSES: Status[] = ['pending', 'approved', 'pushed', 'failed', 'void'];
const STATUS_COLOR: Record<Status, string | undefined> = { pending: undefined, approved: 'blue', pushed: 'green', failed: 'red', void: undefined };
// 单据类型以后端 /finance/voucher-source-types 为准,此处仅作接口失败时的兜底
const SOURCE_TYPES = ['expense_claim', 'travel_claim', 'loan_bill', 'goods_receipt', 'delivery_note', 'receipt', 'payment', 'owner_measurement', 'sub_settlement', 'final_settlement', 'sub_final_settlement', 'retention_release', 'sub_retention_release', 'labor_timesheet', 'equipment_usage', 'material_issue', 'material_return', 'sales_return', 'purchase_return', 'stock_count', 'landed_cost', 'commission_settlement', 'export_refund', 'production_issue', 'production_return', 'production_receipt', 'cost_allocation', 'daily_settlement', 'member_topup', 'trip_pod', 'trip_expense', 'vehicle_service', 'kitchen_issue', 'group_meal', 'payment_request', 'deposit_payment', 'fx_revaluation', 'manual', 'opening', 'pl_closing'];
const RED = '#ff4d4f';

export default function VoucherPage() {
  const { t, i18n } = useTranslation();
  const { message, modal } = App.useApp();
  const { can, me } = useAuth();
  const navigate = useNavigate();
  const md = useMasterdata();
  const canManage = can('finance:voucher:manage');

  // 支持从账实核对等处带凭证号跳转过来(?keyword=)
  const [params] = useSearchParams();
  const [keyword, setKeyword] = useState(params.get('keyword') ?? '');
  const [query, setQuery] = useState({ page: 1, pageSize: 20, bookId: '', status: '', period: '', keyword: params.get('keyword') ?? '', sourceType: '' });
  const [selected, setSelected] = useState<VoucherRow[]>([]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, LinePatch>>({});
  const [busy, setBusy] = useState(false);
  const [markOpen, setMarkOpen] = useState(false);
  const [markIds, setMarkIds] = useState<Record<string, string>>({});
  const [reverseOpen, setReverseOpen] = useState(false);
  // 手工凭证:新增(id = null)/ 修改(id)
  const [manual, setManual] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  const [reverseForm, setReverseForm] = useState({ reason: '', date: dayjs().format('YYYY-MM-DD') });

  const books = useApi(() => api<BookRow[]>('/finance/books'), []);
  const accounts = useApi(() => api<{ items: AccountOption[] }>('/masterdata/admin/account', { query: { pageSize: 200, status: 'active' } }), []);
  const sourceTypes = useApi(() => api<{ code: string; nameZh: string; nameEn: string }[]>('/finance/voucher-source-types'), []);
  const list = useApi(() => api<ListResult>('/finance/vouchers', { query }), [JSON.stringify(query)]);
  const detail = useApi(
    () => (detailId ? api<VoucherDetail>(`/finance/vouchers/${detailId}`) : Promise.resolve(undefined)),
    [detailId],
  );
  const dv = detailId ? detail.data : undefined;

  // 详情重新加载后清空本地编辑
  useEffect(() => { setEdits({}); }, [detail.data]);

  const accMap = useMemo(() => new Map((accounts.data?.items ?? []).map((a) => [a.code, a as unknown as Account])), [accounts.data]);
  const leafItems = useMemo(() => accountItems(accounts.data?.items ?? [], (a) => a.isLeaf), [accounts.data]);

  // 本地翻译优先,没有则用后端给的名称;接口失败时用兜底列表
  const sourceTypeOptions = (sourceTypes.data?.length ? sourceTypes.data : SOURCE_TYPES.map((code) => ({ code, nameZh: code, nameEn: code }))).map((x) => ({
    value: x.code, label: t(`doctype.${x.code}`, { defaultValue: i18n.language.startsWith('zh') ? x.nameZh : x.nameEn }),
  }));
  const search = () => setQuery({ ...query, keyword, page: 1 });
  const fail = (e: unknown) => { message.error(e instanceof ApiError ? e.message : String(e)); };

  /** 批量结果:全部成功给提示,有失败则弹窗列出原因 */
  const showBatch = (rs: BatchResult[], vouchers: VoucherRow[]) => {
    const bad = rs.filter((r) => !r.ok);
    const ok = rs.length - bad.length;
    if (!bad.length) { message.success(t('vch.batchResult', { ok, fail: 0 })); return; }
    const no = (id: string) => vouchers.find((v) => v.id === id)?.voucherNo ?? id;
    modal.warning({
      title: t('vch.batchResult', { ok, fail: bad.length }), width: 560,
      content: (<div><b>{t('vch.failDetail')}</b><ul className="pl-5 m-0">{bad.map((r) => <li key={r.id}>{no(r.id)}:{r.message}</li>)}</ul></div>),
    });
  };

  const refresh = async () => { await Promise.all([list.reload(), detailId ? detail.reload() : Promise.resolve()]); };

  const batch = async (path: string, ids: string[], vouchers: VoucherRow[]) => {
    setBusy(true);
    try {
      showBatch(await api<BatchResult[]>(path, { method: 'POST', body: { ids } }), vouchers);
      setSelected([]);
      await refresh();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const needSelection = () => { if (!selected.length) { message.warning(t('vch.selectFirst')); return false; } return true; };

  const markPushed = async () => {
    setBusy(true);
    try {
      await api('/finance/vouchers/mark-pushed', { method: 'POST', body: { items: selected.map((v) => ({ id: v.id, externalId: markIds[v.id]?.trim() || undefined })) } });
      message.success(t('vch.done'));
      setMarkOpen(false); setSelected([]); setMarkIds({});
      await refresh();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const exportExcel = async () => {
    const qs = new URLSearchParams(Object.entries({ ...query, page: undefined, pageSize: undefined }).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
    try { await download('/finance/vouchers/export?' + qs, '凭证.xlsx'); } catch (e) { fail(e); }
  };

  const backfill = async () => {
    setBusy(true);
    try {
      const r = await api<{ created: number; errors: { docType: string; docId: string; message: string }[]; unsupported?: string[] }>('/finance/vouchers/backfill', { method: 'POST' });
      message.success(t('vch.backfillDone', { n: r.created }));
      if (r.unsupported?.length) message.warning(t('rec.unsupported', { list: r.unsupported.map((x) => t(`doctype.${x}`, { defaultValue: x })).join('、') }));
      if (r.errors.length) {
        modal.warning({
          title: t('vch.backfillErrors', { n: r.errors.length }), width: 560,
          content: <ul className="pl-5 m-0">{r.errors.map((x) => <li key={`${x.docType}${x.docId}`}>{t(`doctype.${x.docType}`)} {x.docId}:{x.message}</li>)}</ul>,
        });
      }
      await refresh();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  /** 详情内的单张操作 */
  const act = async (action: 'approve' | 'unapprove' | 'void' | 'regenerate') => {
    if (!dv) return;
    setBusy(true);
    try {
      const r = await api<unknown>(`/finance/vouchers/${dv.id}/${action}`, { method: 'POST' });
      if (action === 'regenerate') message.success(t('vch.regenDone', { n: Array.isArray(r) ? r.length : 1 }));
      else message.success(t('vch.done'));
      if (action === 'regenerate' || action === 'void') setDetailId(null);
      await list.reload();
      if (action !== 'regenerate' && action !== 'void') await detail.reload();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  /** 红冲:生成红字凭证后跳到红字凭证详情,方便直接审核 */
  const reverse = async () => {
    if (!dv) return;
    if (!reverseForm.reason.trim()) { message.warning(t('vch.reverseReasonRequired')); return; }
    setBusy(true);
    try {
      const r = await api<{ id: string; voucherNo: string }>(`/finance/vouchers/${dv.id}/reverse`, { method: 'POST', body: reverseForm });
      message.success(t('vch.reverseDone', { no: r.voucherNo }));
      setReverseOpen(false);
      setReverseForm({ reason: '', date: dayjs().format('YYYY-MM-DD') });
      await list.reload();
      setDetailId(r.id);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const removeManual = async () => {
    if (!dv) return;
    try {
      await api(`/finance/vouchers/manual/${dv.id}`, { method: 'DELETE' });
      message.success(t('vch.done'));
      setDetailId(null);
      await list.reload();
    } catch (e) { fail(e); }
  };

  const pushOne = async () => {
    if (!dv) return;
    setBusy(true);
    try {
      // 对接方式为手工时后端整体报错,直接弹出提示
      const rs = await api<BatchResult[]>('/finance/vouchers/push', { method: 'POST', body: { ids: [dv.id] } });
      if (rs[0]?.ok) message.success(t('vch.pushOk')); else message.error(rs[0]?.message ?? '');
      await refresh();
    } catch (e) { fail(e); await refresh(); } finally { setBusy(false); }
  };

  const saveLines = async () => {
    if (!dv) return;
    setBusy(true);
    try {
      const lines = dv.lines.map((l) => {
        const p = edits[l.id] ?? {};
        const pick = <K extends keyof LinePatch>(k: K) => (k in p ? p[k] : l[k]) ?? null;
        return {
          id: l.id, accountCode: (p.accountCode ?? l.accountCode), deptId: pick('deptId'), projectId: pick('projectId'),
          partnerId: pick('partnerId'), employeeId: pick('employeeId'), contractCode: String(pick('contractCode') ?? '').trim() || null,
        };
      });
      await api(`/finance/vouchers/${dv.id}/lines`, { method: 'PUT', body: { lines } });
      message.success(t('common.saved'));
      setEdits({});
      await refresh();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const statusTag = (r: VoucherRow) => {
    const tag = <Tag color={STATUS_COLOR[r.status]}>{t(`vch.${r.status}`)}</Tag>;
    const main = r.status === 'failed' && r.pushError ? <Tooltip title={r.pushError}>{tag}</Tooltip> : tag;
    // 红冲关系:原凭证标「已红冲」,红字凭证标「红字」
    const extra = r.reversal
      ? <Tooltip title={r.reversal.voucherNo}><Tag color="volcano">{t('vch.reversedTag')}</Tag></Tooltip>
      : r.reversalOf ? <Tooltip title={r.reversalOf.voucherNo}><Tag color="red">{t('vch.redTag')}</Tag></Tooltip> : null;
    return <>{main}{extra}</>;
  };

  const columns: ColumnsType<VoucherRow> = [
    { title: t('vch.voucherNo'), dataIndex: 'voucherNo', width: 190, render: (v: string, r) => <Typography.Link onClick={() => setDetailId(r.id)}>{v}</Typography.Link> },
    { title: t('vch.date'), width: 110, render: (_, r) => r.voucherDate.slice(0, 10) },
    { title: t('vch.book'), width: 150, ellipsis: true, render: (_, r) => `${r.book.code} ${pickName(r.book)}` },
    { title: t('vch.summary'), dataIndex: 'summary', ellipsis: true, width: 260 },
    {
      title: t('vch.source'), width: 220, ellipsis: true,
      render: (_, r) => <Typography.Link onClick={() => setDetailId(r.id)}>{t(`doctype.${r.sourceType}`)} {r.sourceNo}</Typography.Link>,
    },
    { title: t('vch.debit'), dataIndex: 'totalDebit', width: 130, align: 'right', render: (v: string) => money(v) },
    { title: t('vch.credit'), dataIndex: 'totalCredit', width: 130, align: 'right', render: (v: string) => money(v) },
    { title: t('vch.status'), width: 110, render: (_, r) => statusTag(r) },
    { title: t('vch.externalId'), dataIndex: 'externalId', width: 140, render: (v: string | null) => v || '-' },
  ];

  // ---- 详情分录 ----
  // 手工凭证在录入抽屉里修改,这里只读
  const editable = canManage && dv?.status === 'pending' && dv?.sourceType !== 'manual';
  const val = <K extends keyof LinePatch>(l: LineRow, k: K) => (k in (edits[l.id] ?? {}) ? edits[l.id][k] : l[k]) as LineRow[K];
  const setEdit = (l: LineRow, p: LinePatch) => setEdits((s) => ({ ...s, [l.id]: { ...s[l.id], ...p } }));
  /** 当前分录生效的科目(含本地改动后的科目要求) */
  const accOf = (l: LineRow): Account | null => accMap.get(val(l, 'accountCode')) ?? (val(l, 'accountCode') === l.accountCode ? l.account : null);

  const auxCell = (
    l: LineRow, field: 'deptId' | 'projectId' | 'partnerId' | 'employeeId', need: keyof Account, ref: 'dept' | 'project' | 'partner' | 'user',
    options: { value: string; label: string }[],
  ) => {
    const v = val(l, field);
    const missing = !!accOf(l)?.[need] && !v;
    if (editable && (ref === 'project' || ref === 'partner')) {
      return (
        <CatalogPicker
          size="small" style={{ width: 150 }} status={missing ? 'error' : undefined} value={v ?? null} onChange={(x) => setEdit(l, { [field]: x })}
          items={ref === 'project' ? projectItems(md) : partnerItems(md)} title={t(ref === 'project' ? 'catalog.project' : 'catalog.partner')}
        />
      );
    }
    if (editable) {
      return (
        <Select
          allowClear showSearch optionFilterProp="label" size="small" style={{ width: 140 }} value={v ?? undefined} options={options}
          status={missing ? 'error' : undefined} onChange={(x) => setEdit(l, { [field]: x ?? null })}
        />
      );
    }
    return <span style={missing ? { color: RED } : undefined} title={missing ? t('vch.auxMissing') : undefined}>{v ? refLabel(md, ref, v) : (missing ? '!' : '-')}</span>;
  };

  const lineColumns: ColumnsType<LineRow> = [
    { title: t('vch.seq'), dataIndex: 'seq', width: 56 },
    { title: t('vch.summary'), dataIndex: 'summary', width: 200, ellipsis: true },
    {
      title: t('vch.account'), width: 260,
      render: (_, l) => {
        if (editable) {
          const code = val(l, 'accountCode');
          return <CatalogPicker size="small" style={{ width: 240 }} allowClear={false} title={t('catalog.account')} items={leafItems} value={code} onChange={(x) => x && setEdit(l, { accountCode: x })} />;
        }
        return `${l.accountCode} ${pickName(l.account)}`;
      },
    },
    { title: t('vch.debit'), width: 120, align: 'right', render: (_, l) => (Number(l.debit) ? money(l.debit) : '') },
    { title: t('vch.credit'), width: 120, align: 'right', render: (_, l) => (Number(l.credit) ? money(l.credit) : '') },
    { title: t('vch.currency'), width: 150, render: (_, l) => `${l.currency} ${money(l.origAmount)}` },
    {
      title: t('vch.aux'),
      children: [
        {
          title: t('vch.dept'), width: 150,
          render: (_, l) => auxCell(l, 'deptId', 'auxDept', 'dept', (md?.orgs ?? []).map((o) => ({ value: o.id, label: pickName(o) }))),
        },
        {
          title: t('vch.project'), width: 150,
          render: (_, l) => auxCell(l, 'projectId', 'auxProject', 'project', (md?.projects ?? []).map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }))),
        },
        {
          title: t('vch.partner'), width: 150,
          render: (_, l) => auxCell(l, 'partnerId', 'auxPartner', 'partner', (md?.partners ?? []).map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }))),
        },
        {
          title: t('vch.employee'), width: 140,
          render: (_, l) => auxCell(l, 'employeeId', 'auxEmployee', 'user', (md?.users ?? []).map((u) => ({ value: u.id, label: userLabel(u, md) }))),
        },
        {
          title: t('vch.contract'), width: 140,
          render: (_, l) => {
            const v = val(l, 'contractCode');
            const missing = !!accOf(l)?.auxContract && !v;
            if (editable) {
              return <Input size="small" style={{ width: 120 }} status={missing ? 'error' : undefined} value={v ?? ''} onChange={(e) => setEdit(l, { contractCode: e.target.value })} />;
            }
            return <span style={missing ? { color: RED } : undefined} title={missing ? t('vch.auxMissing') : undefined}>{v || (missing ? '!' : '-')}</span>;
          },
        },
      ],
    },
  ];

  const sumLines = (k: 'debit' | 'credit') => (dv?.lines ?? []).reduce((s, l) => s + Number(l[k] || 0), 0);
  const dirty = Object.keys(edits).length > 0;
  const st = dv?.status;
  // 可红冲:已审核 / 已推送、本身不是红字凭证、尚未被红冲
  const canReverse = !!dv && (st === 'approved' || st === 'pushed') && !dv.reversalOf && !dv.reversal;
  // 重新生成:未推送且未被红冲的直接替换;已被红冲(红字已审核)的按来源单据生成新的蓝字凭证
  const canRegen = !!dv && !dv.reversalOf && (dv.reversal ? dv.reversal.status !== 'pending' && dv.reversal.status !== 'void' : st !== 'pushed' && st !== 'void');

  const tabItems = [{ key: 'all', label: `${t('vch.all')}(${Object.values(list.data?.byStatus ?? {}).reduce((s, n) => s + (n ?? 0), 0)})` }]
    .concat(STATUSES.map((s) => ({ key: s, label: `${t(`vch.${s}`)}(${list.data?.byStatus?.[s] ?? 0})` })));

  return (
    <Card size="small" title={t('vch.title')}>
      <FailureBanner canManage={canManage} onChanged={() => void refresh()} />
      <Tabs
        activeKey={query.status || 'all'} items={tabItems}
        onChange={(k) => { setQuery({ ...query, status: k === 'all' ? '' : k, page: 1 }); setSelected([]); }}
      />
      <Space wrap className="mb-3">
        <Select
          allowClear showSearch optionFilterProp="label" style={{ width: 260 }} placeholder={t('vch.book')} value={query.bookId || undefined}
          onChange={(v) => setQuery({ ...query, bookId: v ?? '', page: 1 })}
          options={(books.data ?? []).map((b) => ({
            value: b.id,
            label: `${b.code} ${pickName(b)}`,
          }))}
          optionRender={(o) => {
            const b = books.data?.find((x) => x.id === o.value);
            return <span>{o.label}{b?.type === 'project' && <Tag color="orange" className="ml-2">{t('vch.projectTag')}</Tag>}</span>;
          }}
        />
        <DatePicker
          picker="month" allowClear placeholder={t('vch.period')} value={query.period ? dayjs(query.period + '-01') : null}
          onChange={(d) => setQuery({ ...query, period: d ? d.format('YYYY-MM') : '', page: 1 })}
        />
        <Input
          allowClear prefix={<SearchOutlined />} placeholder={t('common.keyword')} value={keyword} style={{ width: 200 }}
          onChange={(e) => setKeyword(e.target.value)} onPressEnter={search}
        />
        <Select
          allowClear style={{ width: 160 }} placeholder={t('vch.sourceType')} value={query.sourceType || undefined}
          onChange={(v) => setQuery({ ...query, sourceType: v ?? '', page: 1 })}
          options={sourceTypeOptions}
        />
        <Button type="primary" onClick={search}>{t('common.search')}</Button>
      </Space>
      <Space wrap className="mb-3" style={{ display: 'flex' }}>
        {canManage && (
          <>
            <Button icon={<CheckOutlined />} loading={busy} onClick={() => needSelection() && batch('/finance/vouchers/approve-batch', selected.map((v) => v.id), selected)}>{t('vch.approveBatch')}</Button>
            <Button icon={<SendOutlined />} loading={busy} onClick={() => needSelection() && batch('/finance/vouchers/push', selected.map((v) => v.id), selected)}>{t('vch.pushBatch')}</Button>
            <Button onClick={() => needSelection() && setMarkOpen(true)}>{t('vch.markPushed')}</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setManual({ open: true, id: null })}>{t('gl.newVoucher')}</Button>
          </>
        )}
        <Button icon={<DownloadOutlined />} onClick={exportExcel}>{t('vch.exportExcel')}</Button>
        {canManage && (
          <Popconfirm title={t('vch.backfillConfirm')} onConfirm={backfill}>
            <Button icon={<SyncOutlined />} loading={busy}>{t('vch.backfill')}</Button>
          </Popconfirm>
        )}
      </Space>
      <Table<VoucherRow>
        rowKey="id" size="middle" loading={list.loading} dataSource={list.data?.items} columns={columns} scroll={{ x: 'max-content' }}
        rowSelection={{ selectedRowKeys: selected.map((v) => v.id), preserveSelectedRowKeys: true, onChange: (_k, rows) => setSelected(rows) }}
        pagination={{
          current: query.page, pageSize: query.pageSize, total: list.data?.total, showSizeChanger: true,
          onChange: (page, pageSize) => setQuery({ ...query, page, pageSize }),
          showTotal: (n) => `${t('common.total')} ${n}`,
        }}
      />

      <Modal
        open={markOpen} title={t('vch.markTitle')} destroyOnHidden width={560} confirmLoading={busy}
        onCancel={() => setMarkOpen(false)} onOk={markPushed}
      >
        <Table<VoucherRow>
          rowKey="id" size="small" pagination={false} dataSource={selected} scroll={{ y: 320 }}
          columns={[
            { title: t('vch.voucherNo'), dataIndex: 'voucherNo', width: 190 },
            {
              title: t('vch.externalId'),
              render: (_, r) => <Input size="small" placeholder={t('vch.externalPh')} value={markIds[r.id] ?? ''} onChange={(e) => setMarkIds({ ...markIds, [r.id]: e.target.value })} />,
            },
          ]}
        />
      </Modal>

      <ManualVoucherDrawer
        open={manual.open} voucherId={manual.id} books={books.data as unknown as GlBook[] | undefined} defaultBookId={query.bookId || (books.data?.find((b) => (b as unknown as GlBook).isDefault) ?? books.data?.[0])?.id}
        onClose={() => setManual({ open: false, id: null })}
        onSaved={async () => { setManual({ open: false, id: null }); await refresh(); }}
      />

      <Modal
        open={reverseOpen} title={`${t('vch.reverse')} ${dv?.voucherNo ?? ''}`} destroyOnHidden confirmLoading={busy}
        okButtonProps={{ danger: true }} onCancel={() => setReverseOpen(false)} onOk={reverse}
      >
        <Typography.Paragraph type="secondary">{t('vch.reverseHint')}</Typography.Paragraph>
        <Space orientation="vertical" style={{ width: '100%' }}>
          <Input.TextArea
            rows={3} maxLength={200} showCount placeholder={t('vch.reverseReason')} value={reverseForm.reason}
            onChange={(e) => setReverseForm({ ...reverseForm, reason: e.target.value })}
          />
          <Space>
            <span>{t('vch.reverseDate')}</span>
            <DatePicker
              allowClear={false} value={dayjs(reverseForm.date)}
              onChange={(d) => setReverseForm({ ...reverseForm, date: (d ?? dayjs()).format('YYYY-MM-DD') })}
            />
          </Space>
        </Space>
      </Modal>

      <Drawer
        open={!!detailId} size={1100} destroyOnHidden onClose={() => setDetailId(null)}
        title={`${t('vch.detail')} ${dv?.voucherNo ?? ''}`} loading={detail.loading && !dv}
        footer={dv && canManage && (
          <Space wrap>
            {st === 'pending' && dv.sourceType === 'manual' && dv.createdById === me?.id && (
              <>
                <Button type="primary" onClick={() => setManual({ open: true, id: dv.id })}>{t('gl.editVoucher')}</Button>
                <Popconfirm title={t('common.confirmDelete')} okButtonProps={{ danger: true }} onConfirm={removeManual}><Button danger>{t('common.delete')}</Button></Popconfirm>
              </>
            )}
            {st === 'pending' && dv.sourceType !== 'manual' && <Button type="primary" disabled={!dirty} loading={busy} onClick={saveLines}>{t('vch.saveLines')}</Button>}
            {st === 'pending' && <Button disabled={dirty} loading={busy} onClick={() => act('approve')}>{t('vch.approve')}</Button>}
            {(st === 'approved' || st === 'failed') && <Button loading={busy} onClick={() => act('unapprove')}>{t('vch.unapprove')}</Button>}
            {(st === 'approved' || st === 'failed') && <Button type="primary" loading={busy} onClick={pushOne}>{t('vch.push')}</Button>}
            {canReverse && <Button danger loading={busy} onClick={() => setReverseOpen(true)}>{t('vch.reverse')}</Button>}
            {canRegen && (
              <Popconfirm title={dv.reversal ? t('vch.regenAfterReverse') : t('vch.regenConfirm')} onConfirm={() => act('regenerate')}><Button loading={busy}>{t('vch.regenerate')}</Button></Popconfirm>
            )}
            {st && st !== 'pushed' && st !== 'void' && !dv.reversal && (
              <Popconfirm title={t('vch.voidConfirm')} okButtonProps={{ danger: true }} onConfirm={() => act('void')}><Button danger loading={busy}>{t('vch.voidIt')}</Button></Popconfirm>
            )}
          </Space>
        )}
      >
        {dv && (
          <>
            <Descriptions size="small" column={3} bordered className="mb-3">
              <Descriptions.Item label={t('vch.voucherNo')}>{dv.voucherNo}</Descriptions.Item>
              <Descriptions.Item label={t('vch.date')}>{dv.voucherDate.slice(0, 10)}</Descriptions.Item>
              <Descriptions.Item label={t('vch.period')}>{dv.period}</Descriptions.Item>
              <Descriptions.Item label={t('vch.book')}>{dv.book.code} {pickName(dv.book)}</Descriptions.Item>
              <Descriptions.Item label={t('vch.attachments')}>{dv.attachments}</Descriptions.Item>
              <Descriptions.Item label={t('vch.status')}>{statusTag(dv)}</Descriptions.Item>
              <Descriptions.Item label={t('vch.source')}>
                {dv.sourceRoute
                  ? <Typography.Link onClick={() => navigate(dv.sourceRoute!)}>{t(`doctype.${dv.sourceType}`)} {dv.sourceNo}</Typography.Link>
                  : `${t(`doctype.${dv.sourceType}`)} ${dv.sourceNo}`}
              </Descriptions.Item>
              <Descriptions.Item label={t('vch.externalId')}>{dv.externalId || '-'}</Descriptions.Item>
              <Descriptions.Item label={t('vch.summary')}>{dv.summary}</Descriptions.Item>
              {dv.reversal && (
                <Descriptions.Item label={t('vch.reversedBy')} span={3}>
                  <Typography.Link onClick={() => setDetailId(dv.reversal!.id)}>{dv.reversal.voucherNo}</Typography.Link>
                  <Tag className="ml-2" color={STATUS_COLOR[dv.reversal.status]}>{t(`vch.${dv.reversal.status}`)}</Tag>
                </Descriptions.Item>
              )}
              {dv.reversalOf && (
                <Descriptions.Item label={t('vch.reversalOf')} span={3}>
                  <Typography.Link onClick={() => setDetailId(dv.reversalOf!.id)}>{dv.reversalOf.voucherNo}</Typography.Link>
                </Descriptions.Item>
              )}
              {dv.pushError && <Descriptions.Item label={t('vch.failed')} span={3}><span style={{ color: RED }}>{dv.pushError}</span></Descriptions.Item>}
            </Descriptions>
            {editable && <Typography.Text type="secondary" className="block mb-2">{t('vch.editHint')}</Typography.Text>}
            <Table<LineRow>
              rowKey="id" size="small" bordered pagination={false} dataSource={dv.lines} columns={lineColumns} scroll={{ x: 'max-content' }}
              summary={() => (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={3}><b>{t('vch.total')}</b></Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right"><b>{money(sumLines('debit'))}</b></Table.Summary.Cell>
                  <Table.Summary.Cell index={2} align="right"><b style={sumLines('debit') !== sumLines('credit') ? { color: RED } : undefined}>{money(sumLines('credit'))}</b></Table.Summary.Cell>
                  <Table.Summary.Cell index={3} colSpan={6} />
                </Table.Summary.Row>
              )}
            />
          </>
        )}
      </Drawer>
    </Card>
  );
}
