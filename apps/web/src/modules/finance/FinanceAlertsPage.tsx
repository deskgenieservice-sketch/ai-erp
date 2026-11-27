// 财务预警:三张计数卡 + 今日摘要 + 预警清单(确认 / 关闭 / 重开,带备注)
import { ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { App, Button, Card, Input, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { dateTime, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

type Level = 'critical' | 'warn' | 'info';
type Status = 'open' | 'ack' | 'closed';
const RULES = ['voucher_failure', 'reconcile', 'cash_gap', 'budget', 'plan_overdue', 'fx_pending', 'tax_deadline', 'einvoice_missing', 'contract_over_receipt'];
const LEVEL_COLOR: Record<Level, string> = { critical: 'red', warn: 'orange', info: 'blue' };
const STATUS_COLOR: Record<Status, string> = { open: 'red', ack: 'gold', closed: 'default' };
interface AlertRow {
  id: string; rule: string; key: string; level: Level; companyId: string | null; title: string; content: string | null; docType: string | null; docId: string | null;
  status: Status; firstAt: string; lastAt: string; closedAt: string | null; note: string | null; route: string | null;
}
interface ListResult { list: AlertRow[]; counts: Record<Level, number> }
interface Digest { date: string; text: string; ai: boolean }
interface ScanResult { created: number; reopened: number; closed: number; failedRules: string[] }

export default function FinanceAlertsPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const md = useMasterdata();
  const [status, setStatus] = useState<string>('active');
  const [level, setLevel] = useState<string>();
  const [rule, setRule] = useState<string>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const q = useApi(() => api<ListResult>('/finance/alerts', { query: { status, level, rule } }), [status, level, rule]);
  const digest = useApi(() => api<Digest | null>('/finance/alerts/digest'), []);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await Promise.all([q.reload(), digest.reload()]);
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(false);
    }
  };
  const act = (id: string, action: 'ack' | 'close' | 'reopen') =>
    run(async () => {
      await api(`/finance/alerts/${id}/${action}`, { method: 'PUT', body: action === 'reopen' ? {} : { note: note.trim() || undefined } });
      setNote('');
      message.success(t('falert.done'));
    });
  const scan = () =>
    run(async () => {
      const r = await api<ScanResult>('/finance/alerts/scan', { method: 'POST', body: {} });
      message.success(t('falert.scanDone', { created: r.created, reopened: r.reopened, closed: r.closed }));
      if (r.failedRules.length) message.warning(t('falert.scanFailed', { rules: r.failedRules.map((x) => t(`falert.rule_${x}`)).join('、') }));
    });
  const regenerate = () => run(() => api('/finance/alerts/digest', { method: 'POST', body: {} }));

  /** 带备注输入的确认框 */
  const withNote = (title: string, onOk: () => void, label: string) => (
    <Popconfirm
      title={title} okText={t('common.ok')} cancelText={t('common.cancel')} onConfirm={onOk} onCancel={() => setNote('')}
      description={<Input.TextArea autoFocus rows={2} maxLength={500} style={{ width: 240 }} placeholder={t('falert.notePlaceholder')} value={note} onChange={(e) => setNote(e.target.value)} />}
    >
      <Typography.Link>{label}</Typography.Link>
    </Popconfirm>
  );

  const counts = q.data?.counts;
  const d = digest.data;
  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap size="middle">
        {(['critical', 'warn', 'info'] as Level[]).map((lv) => (
          <Card key={lv} size="small" style={{ minWidth: 150 }}>
            <Typography.Text type="secondary">{t(`falert.${lv}`)} · {t('falert.openCount')}</Typography.Text>
            <div style={{ fontSize: 28, fontWeight: 600, color: (counts?.[lv] ?? 0) > 0 && lv !== 'info' ? (lv === 'critical' ? '#cf1322' : '#fa8c16') : undefined }}>{counts?.[lv] ?? 0}</div>
          </Card>
        ))}
      </Space>
      <Card
        size="small" title={t('falert.digestTitle')}
        extra={<Button size="small" icon={<ReloadOutlined />} loading={busy} onClick={regenerate}>{t('falert.regenerate')}</Button>}
      >
        {d ? (
          <>
            <Space className="mb-1">
              <Typography.Text type="secondary">{d.date}</Typography.Text>
              <Tag color={d.ai ? 'purple' : 'default'}>{d.ai ? t('falert.digestAi') : t('falert.digestTemplate')}</Tag>
            </Space>
            <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{d.text}</Typography.Paragraph>
          </>
        ) : <Typography.Text type="secondary">{t('falert.digestEmpty')}</Typography.Text>}
      </Card>
      <Card
        size="small" title={t('falert.title')}
        extra={<Button size="small" icon={<ThunderboltOutlined />} loading={busy} onClick={scan}>{t('falert.scanNow')}</Button>}
      >
        <Space wrap className="mb-2">
          <Select
            style={{ width: 130 }} value={status} onChange={setStatus}
            options={['active', 'open', 'ack', 'closed'].map((s) => ({ value: s, label: t(`falert.st_${s}`) }))}
          />
          <Select
            allowClear style={{ width: 130 }} placeholder={t('falert.level')} value={level} onChange={setLevel}
            options={(['critical', 'warn', 'info'] as Level[]).map((l) => ({ value: l, label: t(`falert.${l}`) }))}
          />
          <Select
            allowClear style={{ width: 170 }} placeholder={t('falert.rule')} value={rule} onChange={setRule}
            options={RULES.map((r) => ({ value: r, label: t(`falert.rule_${r}`) }))}
          />
        </Space>
        <Table<AlertRow>
          rowKey="id" size="small" bordered loading={q.loading} dataSource={q.data?.list ?? []} scroll={{ x: 'max-content' }}
          pagination={{ pageSize: 20, hideOnSinglePage: true, showTotal: (n) => `${t('common.total')} ${n}` }}
          expandable={{ expandedRowRender: (r) => <div style={{ whiteSpace: 'pre-wrap' }}>{[r.content, r.note ? `${t('falert.note')}: ${r.note}` : ''].filter(Boolean).join('\n')}</div>, rowExpandable: (r) => !!(r.content || r.note) }}
          columns={[
            { title: t('falert.level'), dataIndex: 'level', width: 80, render: (v: Level) => <Tag color={LEVEL_COLOR[v]}>{t(`falert.${v}`)}</Tag> },
            { title: t('falert.rule'), dataIndex: 'rule', width: 120, render: (v: string) => t(`falert.rule_${v}`) },
            { title: t('falert.titleCol'), dataIndex: 'title', render: (v: string, r) => (r.route ? <Typography.Link title={t('falert.jump')} onClick={() => navigate(r.route!)}>{v}</Typography.Link> : v) },
            { title: t('falert.company'), dataIndex: 'companyId', width: 140, render: (v: string | null) => (v ? pickName(md?.orgs.find((o) => o.id === v)) : '-') },
            { title: t('falert.firstAt'), dataIndex: 'firstAt', width: 160, render: (v: string) => dateTime(v) },
            { title: t('falert.lastAt'), dataIndex: 'lastAt', width: 160, render: (v: string) => dateTime(v) },
            { title: t('falert.status'), dataIndex: 'status', width: 90, render: (v: Status) => <Tag color={STATUS_COLOR[v]}>{t(`falert.st_${v}`)}</Tag> },
            {
              title: t('falert.actions'), width: 160, fixed: 'right',
              render: (_, r) => (
                <Space size="small">
                  {r.status === 'open' && withNote(t('falert.ackTitle'), () => void act(r.id, 'ack'), t('falert.ack'))}
                  {r.status !== 'closed' && withNote(t('falert.closeTitle'), () => void act(r.id, 'close'), t('falert.close'))}
                  {r.status !== 'open' && <Typography.Link onClick={() => void act(r.id, 'reopen')}>{t('falert.reopen')}</Typography.Link>}
                </Space>
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
