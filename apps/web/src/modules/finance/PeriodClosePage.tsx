// 期末结账:按顺序逐月处理 —— ⓪ 账实核对(生成失败 / 缺凭证阻断结账)① 审核本期凭证 ② 期末调汇(有外币时)③ 结转损益并审核 ④ 结账;可反结账最近一期
import { CheckCircleTwoTone, ExclamationCircleTwoTone, LockOutlined, UnlockOutlined } from '@ant-design/icons';
import { App, Button, Card, DatePicker, Descriptions, Input, Modal, Popconfirm, Space, Steps, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { money } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { BookSelect, useBooks } from './glShared';
import { ReconcilePanel } from './ReconcilePanel';

interface Status {
  book: { id: string; code: string; startPeriod: string; closedPeriod: string | null };
  period: string; expectedPeriod: string; closed: boolean; pendingVouchers: number; plBalanceOpen: boolean; plNet: number;
  plClosing: { id: string; voucherNo: string; status: string } | null; fxRevaluation: { id: string; voucherNo: string; status: string } | null;
  fxNeeded: boolean | 'rateMissing'; blockers: number;
  reconcile: {
    failures: number; missing: number; unsupported: string[]; orphans: number; subledgerDiffs: string[];
    unassignedWarehouses: number; depreciationPending: boolean;
  } | null;
}

export default function PeriodClosePage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [bookId, setBookId] = useState<string>();
  const books = useBooks((id) => setBookId((v) => v ?? id));
  const [period, setPeriod] = useState<string>();
  const st = useApi(() => (bookId && period ? api<Status>('/finance/close/status', { query: { bookId, period } }) : Promise.resolve(undefined)), [bookId, period]);
  const [busy, setBusy] = useState(false);
  const [showRec, setShowRec] = useState(false);
  const [force, setForce] = useState<{ open: boolean; reason: string }>({ open: false, reason: '' });
  const manage = can('finance:voucher:manage');

  // 默认定位到下一个应结账期间
  useEffect(() => {
    const b = books.data?.find((x) => x.id === bookId);
    if (b) setPeriod(b.closedPeriod ? dayjs(`${b.closedPeriod}-01`).add(1, 'month').format('YYYY-MM') : b.startPeriod);
  }, [bookId, books.data]);

  const run = async (path: string, body: object, ok: string) => {
    setBusy(true);
    try {
      await api(path, { body });
      message.success(ok);
      await Promise.all([st.reload(), books.reload()]);
    } catch (e) { message.error(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };

  const s = st.data;
  const icon = (ok: boolean) => (ok ? <CheckCircleTwoTone twoToneColor="#52c41a" /> : <ExclamationCircleTwoTone twoToneColor="#faad14" />);
  const plDone = !!s && !s.plBalanceOpen && (!s.plClosing || s.plClosing.status !== 'pending');
  const rec = s?.reconcile;
  // 提醒项:不阻断结账
  const warnings = rec ? [
    rec.orphans && t('gl.recOrphans', { n: rec.orphans }),
    rec.subledgerDiffs.length && t('gl.recSub', { list: rec.subledgerDiffs.map((k) => t(`rec.sub_${k}`)).join('、') }),
    rec.depreciationPending && t('gl.recDep'),
    rec.unassignedWarehouses && t('gl.recWh', { n: rec.unassignedWarehouses }),
  ].filter(Boolean) as string[] : [];
  const closeBody = (forceReason?: string) => ({ bookId, period, ...(forceReason ? { forceReason } : {}) });

  return (
    <Card
      size="small" title={t('menu.periodClose')}
      extra={(
        <Space>
          <BookSelect books={books.data} value={bookId} onChange={setBookId} />
          <DatePicker picker="month" allowClear={false} value={period ? dayjs(`${period}-01`) : null} onChange={(d) => d && setPeriod(d.format('YYYY-MM'))} />
        </Space>
      )}
    >
      {s && (
        <>
          <Descriptions size="small" column={3} className="mb-4" bordered>
            <Descriptions.Item label={t('gl.startPeriod')}>{s.book.startPeriod}</Descriptions.Item>
            <Descriptions.Item label={t('gl.closedPeriod')}>{s.book.closedPeriod ?? '—'}</Descriptions.Item>
            <Descriptions.Item label={t('gl.nextClose')}>{s.expectedPeriod}</Descriptions.Item>
          </Descriptions>
          {s.closed && <Tag color="green" icon={<LockOutlined />} className="mb-3">{t('gl.periodIsClosed', { period: s.period })}</Tag>}
          <Steps
            orientation="vertical" size="small" current={-1}
            items={[
              {
                title: t('gl.step0'), icon: icon(!s.closed ? !s.blockers && !warnings.length : true),
                content: s.closed ? t('gl.recSkipped') : (
                  <div>
                    {s.blockers
                      ? <Typography.Text type="danger">{t('gl.recBlock', { failures: rec?.failures ?? 0, missing: rec?.missing ?? 0 })}</Typography.Text>
                      : <span>{t('gl.recNoBlock')}</span>}
                    {warnings.map((w) => <div key={w}><Typography.Text type="warning">{w}</Typography.Text></div>)}
                    <Typography.Link onClick={() => setShowRec((v) => !v)}>{showRec ? t('gl.recHide') : t('gl.recShow')}</Typography.Link>
                  </div>
                ),
              },
              {
                title: t('gl.step1'), icon: icon(!s.pendingVouchers),
                content: s.pendingVouchers
                  ? <span>{t('gl.pendingN', { n: s.pendingVouchers })} <Typography.Link onClick={() => navigate('/finance/vouchers')}>{t('gl.goVouchers')}</Typography.Link></span>
                  : t('gl.noPending'),
              },
              {
                title: t('gl.step2'), icon: icon(!!s.fxRevaluation || !s.fxNeeded),
                content: s.fxRevaluation
                  ? `${s.fxRevaluation.voucherNo}(${t(`vch.${s.fxRevaluation.status}`)})`
                  : (
                    <span>
                      {s.fxNeeded === 'rateMissing' ? <Typography.Text type="warning">{t('gl.fxRateMissing')}</Typography.Text>
                        : s.fxNeeded ? <Typography.Text type="warning">{t('gl.fxNeeded')}</Typography.Text> : t('gl.fxOptional')}{' '}
                      <Typography.Link onClick={() => navigate('/finance/fx-revaluation')}>{t('menu.fxRevaluation')}</Typography.Link>
                    </span>
                  ),
              },
              {
                title: t('gl.step3'), icon: icon(plDone),
                content: (
                  <Space wrap>
                    {s.plClosing ? <span>{s.plClosing.voucherNo}({t(`vch.${s.plClosing.status}`)})</span> : <span>{t('gl.plNet', { n: money(s.plNet) })}</span>}
                    {manage && !s.closed && !s.plClosing && s.plBalanceOpen && (
                      <Button size="small" type="primary" loading={busy} disabled={!!s.pendingVouchers}
                        onClick={() => run('/finance/close/pl', { bookId, period }, t('gl.plGenerated'))}>{t('gl.closePl')}</Button>
                    )}
                  </Space>
                ),
              },
              {
                title: t('gl.step4'), icon: icon(s.closed),
                content: manage && (
                  <Space>
                    {!s.closed && !s.blockers && (
                      <Popconfirm title={t('gl.closeConfirm', { period: s.period })} onConfirm={() => run('/finance/close', closeBody(), t('gl.closedOk'))}>
                        <Button size="small" type="primary" icon={<LockOutlined />} loading={busy} disabled={s.period !== s.expectedPeriod || !!s.pendingVouchers || !plDone}>{t('gl.close')}</Button>
                      </Popconfirm>
                    )}
                    {!s.closed && !!s.blockers && (
                      <Button size="small" danger icon={<LockOutlined />} loading={busy} disabled={s.period !== s.expectedPeriod || !!s.pendingVouchers || !plDone}
                        onClick={() => setForce({ open: true, reason: '' })}>{t('gl.forceClose')}</Button>
                    )}
                    {s.book.closedPeriod && (
                      <Popconfirm title={t('gl.reopenConfirm', { period: s.book.closedPeriod })} onConfirm={() => run('/finance/close/reopen', { bookId }, t('gl.reopenOk'))}>
                        <Button size="small" icon={<UnlockOutlined />} loading={busy}>{t('gl.reopen')} {s.book.closedPeriod}</Button>
                      </Popconfirm>
                    )}
                  </Space>
                ),
              },
            ]}
          />
          <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('gl.closeHint')}</Typography.Paragraph>
          {showRec && bookId && period && !s.closed && <ReconcilePanel bookId={bookId} period={period} canManage={manage} onChanged={() => void st.reload()} />}
          <Modal
            open={force.open} title={t('gl.forceTitle', { period: s.period })} okButtonProps={{ danger: true, disabled: !force.reason.trim() }} confirmLoading={busy}
            onCancel={() => setForce({ open: false, reason: '' })}
            onOk={async () => { await run('/finance/close', closeBody(force.reason.trim()), t('gl.closedOk')); setForce({ open: false, reason: '' }); }}
          >
            <Typography.Paragraph type="danger">{t('gl.recBlock', { failures: rec?.failures ?? 0, missing: rec?.missing ?? 0 })}</Typography.Paragraph>
            <Input.TextArea rows={3} maxLength={300} showCount placeholder={t('gl.forceReason')} value={force.reason} onChange={(e) => setForce({ open: true, reason: e.target.value })} />
          </Modal>
        </>
      )}
    </Card>
  );
}
