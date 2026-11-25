// 账实核对:凭证生成失败(可重试)、批了没凭证的单据、孤儿凭证、子账与总账(存货 / 固定资产)
// 用在期末结账页;凭证生成失败抽屉也用在凭证管理页
import { ReloadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Drawer, Space, Table, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { money } from '../../utils/format';
import { useApi } from '../../utils/useApi';

export interface FailureRow {
  id: string; docType: string; docId: string; docNo: string | null; route: string | null;
  textZh: string; textEn: string; attempts: number; lastAt: string;
}
interface DocRef { docType: string; docId: string; docNo: string | null; docDate: string | null; route: string | null }
interface Missing { failures: FailureRow[]; missing: DocRef[]; unsupported: string[] }
interface Orphan { voucherId: string; voucherNo: string; status: string; doc: DocRef }
interface SubRow { key: string; accounts: string[]; ledger: number; gl: number; diff: number; ok: boolean }
interface Subledgers {
  scope: { bookCode: string }; rows: SubRow[];
  unassignedWarehouses: { code: string; nameZh: string; nameEn: string; amount: number }[];
  depreciation: { period: string; done: boolean; due: number };
}

const useFail = () => {
  const { message } = App.useApp();
  return (e: unknown) => message.error(e instanceof ApiError ? e.message : String(e));
};

/** 单据链接:有详情路由时可点 */
function DocLink({ d }: { d: { docType: string; docNo: string | null; docId: string; route: string | null } }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const label = `${t(`doctype.${d.docType}`, { defaultValue: d.docType })} ${d.docNo ?? d.docId}`;
  return d.route ? <Typography.Link onClick={() => navigate(d.route!)}>{label}</Typography.Link> : <span>{label}</span>;
}

/** 生成失败清单 + 重试(单条 / 全部) */
export function FailureTable({ rows, loading, canManage, onChanged }: { rows: FailureRow[]; loading?: boolean; canManage: boolean; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const { message, modal } = App.useApp();
  const fail = useFail();
  const [busy, setBusy] = useState<string | null>(null);
  const retry = async (ids?: string[]) => {
    setBusy(ids?.[0] ?? 'all');
    try {
      const r = await api<{ ok: number; errors: { docType: string; docId: string; message: string }[] }>('/finance/vouchers/failures/retry', { body: { ids } });
      if (r.errors.length) modal.warning({ title: t('rec.retryPartial', { ok: r.ok, n: r.errors.length }), content: t('rec.retryPartialHint') });
      else message.success(t('rec.retryOk', { n: r.ok }));
      onChanged();
    } catch (e) { fail(e); } finally { setBusy(null); }
  };
  return (
    <>
      {canManage && rows.length > 0 && (
        <Button size="small" icon={<ReloadOutlined />} className="mb-2" loading={busy === 'all'} onClick={() => retry()}>{t('rec.retryAll')}</Button>
      )}
      <Table<FailureRow>
        rowKey="id" size="small" loading={loading} dataSource={rows} pagination={false} scroll={{ x: 'max-content' }}
        columns={[
          { title: t('rec.doc'), render: (_, r) => <DocLink d={r} /> },
          { title: t('rec.reason'), render: (_, r) => <Typography.Text type="danger">{i18n.language === 'en-US' ? r.textEn : r.textZh}</Typography.Text> },
          { title: t('rec.attempts'), dataIndex: 'attempts', width: 80 },
          { title: t('rec.lastAt'), dataIndex: 'lastAt', width: 170, render: (v: string) => v.slice(0, 19).replace('T', ' ') },
          ...(canManage ? [{ title: '', width: 90, render: (_: unknown, r: FailureRow) => <Button size="small" loading={busy === r.id} onClick={() => retry([r.id])}>{t('rec.retry')}</Button> }] : []),
        ]}
      />
    </>
  );
}

/** 凭证管理页顶部:有生成失败时提示,点开抽屉处理 */
export function FailureBanner({ canManage, onChanged }: { canManage: boolean; onChanged: () => void }) {
  const { t } = useTranslation();
  const list = useApi(() => api<FailureRow[]>('/finance/vouchers/failures'), []);
  const [open, setOpen] = useState(false);
  const n = list.data?.length ?? 0;
  if (!n) return null;
  return (
    <>
      <Alert
        type="error" showIcon className="mb-3" message={t('rec.failBanner', { n })}
        action={<Button size="small" danger onClick={() => setOpen(true)}>{t('rec.view')}</Button>}
      />
      <Drawer open={open} title={t('rec.failTitle')} width={820} onClose={() => setOpen(false)} destroyOnHidden>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('rec.failHint')}</Typography.Paragraph>
        <FailureTable rows={list.data ?? []} loading={list.loading} canManage={canManage} onChanged={() => { void list.reload(); onChanged(); }} />
      </Drawer>
    </>
  );
}

/** 期末结账页里的核对明细 */
export function ReconcilePanel({ bookId, period, canManage, onChanged }: { bookId: string; period: string; canManage: boolean; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const q = { bookId, period };
  const missing = useApi(() => api<Missing>('/finance/reconcile/missing', { query: q }), [bookId, period]);
  const orphans = useApi(() => api<Orphan[]>('/finance/reconcile/orphans', { query: q }), [bookId, period]);
  const sub = useApi(() => api<Subledgers>('/finance/reconcile/subledgers', { query: q }), [bookId, period]);
  const reload = () => { void missing.reload(); void orphans.reload(); void sub.reload(); onChanged(); };
  const m = missing.data;
  const s = sub.data;
  const count = (n: number, bad: boolean) => <Tag color={n ? (bad ? 'red' : 'orange') : 'green'}>{n}</Tag>;

  return (
    <Tabs
      size="small"
      items={[
        {
          key: 'fail', label: <span>{t('rec.tabFail')} {count(m?.failures.length ?? 0, true)}</span>,
          children: <FailureTable rows={m?.failures ?? []} loading={missing.loading} canManage={canManage} onChanged={reload} />,
        },
        {
          key: 'missing', label: <span>{t('rec.tabMissing')} {count(m?.missing.length ?? 0, true)}</span>,
          children: (
            <>
              <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('rec.missingHint')}</Typography.Paragraph>
              {!!m?.unsupported.length && <Alert type="warning" className="mb-2" message={t('rec.unsupported', { list: m.unsupported.map((x) => t(`doctype.${x}`, { defaultValue: x })).join('、') })} />}
              <Table<DocRef>
                rowKey={(r) => `${r.docType}${r.docId}`} size="small" loading={missing.loading} dataSource={m?.missing ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }}
                columns={[{ title: t('rec.doc'), render: (_, r) => <DocLink d={r} /> }, { title: t('rec.docDate'), dataIndex: 'docDate', width: 120 }]}
              />
            </>
          ),
        },
        {
          key: 'orphan', label: <span>{t('rec.tabOrphan')} {count(orphans.data?.length ?? 0, false)}</span>,
          children: (
            <>
              <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('rec.orphanHint')}</Typography.Paragraph>
              <Table<Orphan>
                rowKey="voucherId" size="small" loading={orphans.loading} dataSource={orphans.data ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }}
                columns={[
                  { title: t('vch.voucherNo'), render: (_, r) => <Typography.Link onClick={() => navigate(`/finance/vouchers?keyword=${encodeURIComponent(r.voucherNo)}`)}>{r.voucherNo}</Typography.Link> },
                  { title: t('vch.status'), dataIndex: 'status', width: 100, render: (v: string) => t(`vch.${v}`) },
                  { title: t('rec.doc'), render: (_, r) => <DocLink d={r.doc} /> },
                ]}
              />
            </>
          ),
        },
        {
          key: 'sub', label: <span>{t('rec.tabSub')} {count(s?.rows.filter((r) => !r.ok).length ?? 0, false)}</span>,
          children: (
            <>
              <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('rec.subHint', { book: s?.scope.bookCode ?? '' })}</Typography.Paragraph>
              <Table<SubRow>
                rowKey="key" size="small" loading={sub.loading} dataSource={s?.rows ?? []} pagination={false}
                columns={[
                  { title: t('rec.item'), render: (_, r) => `${t(`rec.sub_${r.key}`)}(${r.accounts.join(' + ')})` },
                  { title: t('rec.ledger'), dataIndex: 'ledger', align: 'right', render: (v: number) => money(v) },
                  { title: t('rec.gl'), dataIndex: 'gl', align: 'right', render: (v: number) => money(v) },
                  { title: t('rec.diff'), dataIndex: 'diff', align: 'right', render: (v: number, r) => (r.ok ? <Tag color="green">{t('rec.match')}</Tag> : <Typography.Text type="danger">{money(v)}</Typography.Text>) },
                ]}
              />
              {s && !s.depreciation.done && Math.abs(s.depreciation.due) >= 0.005 && (
                <Alert type="warning" className="mt-2" message={t('rec.depPending', { period: s.depreciation.period, n: money(s.depreciation.due) })}
                  action={<Button size="small" onClick={() => navigate('/finance/assets')}>{t('rec.goAssets')}</Button>} />
              )}
              {!!s?.unassignedWarehouses.length && (
                <Alert
                  type="info" className="mt-2"
                  message={t('rec.unassignedWh', { list: s.unassignedWarehouses.map((w) => `${w.code} ${i18n.language === 'en-US' ? w.nameEn : w.nameZh}(${money(w.amount)})`).join('、') })}
                />
              )}
            </>
          ),
        },
      ]}
      tabBarExtraContent={<Space><Button size="small" icon={<ReloadOutlined />} onClick={reload}>{t('common.refresh', { defaultValue: '刷新' })}</Button></Space>}
    />
  );
}
