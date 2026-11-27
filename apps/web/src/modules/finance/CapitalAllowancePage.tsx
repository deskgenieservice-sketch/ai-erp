// 资本免税额:公司 + 财年,逐资产表 + 按类别小计;保存草稿 / 定稿 / 撤销定稿(定稿后锁定)
// 资产的税务类别 / VAT 缴纳情况在「资产清单」里维护;缺失不阻断任何业务,只让该资产不可计提或待核实
import { WarningOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, InputNumber, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { useNavigate } from 'react-router';

type CaStatus = 'ok' | 'pending_verify' | 'ineligible' | 'disposed';
interface CaLine {
  assetId: string; docNo: string; assetName: string; taxClass: string | null; cost: number; ratePct: number; months: number;
  opening: number; allowance: number; closing: number; status: CaStatus; reason: string;
}
interface CaResult {
  companyId: string; fiscalYear: number; periodFrom: string; periodTo: string; status: 'draft' | 'final'; saved: boolean;
  lines: CaLine[]; byClass: { taxClass: string; count: number; cost: number; opening: number; allowance: number; closing: number }[];
  total: { cost: number; opening: number; allowance: number; closing: number; pendingVerifyCount: number; pendingVerifyCost: number };
  params: { key: string; value: unknown; status: string }[];
}
interface Org { id: string; type: string; nameZh: string; nameEn: string; country?: string | null }
interface CapClass { key: string; nameZh: string; nameEn: string }
const STATUS_COLOR: Record<CaStatus, string> = { ok: 'green', pending_verify: 'orange', ineligible: 'default', disposed: 'blue' };

export default function CapitalAllowancePage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const canEdit = can('finance:settings');
  const [companyId, setCompanyId] = useState<string>();
  const [fy, setFy] = useState<number>(dayjs().year());
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const orgs = useApi(() => api<Org[]>('/masterdata/orgs'), []);
  const classes = useApi(() => api<CapClass[]>('/finance/country/capital-classes'), []);
  const companies = (orgs.data ?? []).filter((o) => o.type === 'company');
  const cid = companyId ?? companies[0]?.id;
  const q = useApi(() => (cid ? api<CaResult>('/finance/country/capital-allowance', { query: { companyId: cid, fiscalYear: fy } }) : Promise.resolve(undefined)), [cid, fy]);
  const d = q.data;
  const locked = d?.status === 'final';
  const clsName = (k: string | null) => { const c = classes.data?.find((x) => x.key === k); return c ? pickName(c) : k ?? ''; };

  const act = async (path: string, okMsg: string) => {
    if (!cid) return;
    setBusy(true);
    try {
      await api(`/finance/country/capital-allowance/${path}`, { method: 'POST', body: { companyId: cid, fiscalYear: fy } });
      message.success(okMsg);
      await q.reload();
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const cols: ColumnsType<CaLine> = [
    { title: t('ngpack.colAsset'), width: 220, render: (_, r) => <Space orientation="vertical" size={0}><span>{r.assetName}</span><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.docNo}</Typography.Text></Space> },
    { title: t('ngpack.colClass'), width: 130, render: (_, r) => (r.taxClass ? clsName(r.taxClass) : <Typography.Text type="secondary">{t('ngpack.taxNone')}</Typography.Text>) },
    { title: t('ngpack.colCost'), dataIndex: 'cost', align: 'right', width: 120, render: (v: number) => money(v) },
    { title: t('ngpack.colRate'), dataIndex: 'ratePct', align: 'right', width: 70, render: (v: number) => (v ? `${v}%` : '') },
    { title: t('ngpack.colMonths'), dataIndex: 'months', align: 'right', width: 90, render: (v: number) => v || '' },
    { title: t('ngpack.colOpening'), dataIndex: 'opening', align: 'right', width: 120, render: (v: number, r) => (r.status === 'ok' || r.status === 'disposed' ? money(v) : '') },
    { title: t('ngpack.colAllowance'), dataIndex: 'allowance', align: 'right', width: 120, render: (v: number, r) => (r.status === 'ok' ? <b>{money(v)}</b> : '') },
    { title: t('ngpack.colClosing'), dataIndex: 'closing', align: 'right', width: 120, render: (v: number, r) => (r.status === 'ok' || r.status === 'disposed' ? money(v) : '') },
    { title: t('ngpack.colState'), width: 110, render: (_, r) => <Tag color={STATUS_COLOR[r.status]}>{t(`ngpack.cst_${r.status}`)}</Tag> },
    { title: t('ngpack.colReason'), render: (_, r) => <span style={{ fontSize: 12 }}>{t(`ngpack.cr_${r.reason}`)}</span> },
  ];

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card size="small" title={t('ngpack.caTitle')} extra={
        <Space wrap>
          <span>{t('ngpack.company')}</span>
          <Select style={{ width: 220 }} value={cid} onChange={setCompanyId} options={companies.map((c) => ({ value: c.id, label: `${pickName(c)}${c.country ? ` (${c.country})` : ''}` }))} />
          <span>{t('ngpack.fy')}</span>
          <InputNumber min={2000} max={2100} precision={0} value={fy} onChange={(v) => v && setFy(v)} />
        </Space>
      }>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>{t('ngpack.caTip')}</Typography.Paragraph>
      </Card>

      <Card size="small" loading={q.loading && !d} title={d && (
        <Space>
          <span>{t('ngpack.fyLabel', { y: d.fiscalYear })} {d.periodFrom} ~ {d.periodTo}</span>
          <Tag color={locked ? 'green' : d.saved ? 'gold' : 'default'}>{locked ? t('ngpack.stFinal') : d.saved ? t('ngpack.stDraft') : t('ngpack.stLive')}</Tag>
        </Space>
      )} extra={canEdit && d && (
        <Space>
          {!locked && <Button loading={busy} onClick={() => act('save', t('ngpack.saved'))}>{t('ngpack.saveDraft')}</Button>}
          {!locked && <Popconfirm title={t('ngpack.finalizeConfirm')} onConfirm={() => act('finalize', t('ngpack.finalized'))}><Button type="primary" loading={busy}>{t('ngpack.finalize')}</Button></Popconfirm>}
          {locked && <Popconfirm title={t('ngpack.unfinalizeConfirm')} onConfirm={() => act('unfinalize', t('ngpack.unfinalized'))}><Button danger loading={busy}>{t('ngpack.unfinalize')}</Button></Popconfirm>}
        </Space>
      )}>
        {q.error && (
          <Alert className="mb-2" type={q.error instanceof ApiError && q.error.code === 404 ? 'info' : 'error'} showIcon
            title={q.error instanceof ApiError && q.error.code === 404 ? t('ngpack.noPackHere') : q.error.message}
            action={q.error instanceof ApiError && q.error.code === 404 && <Button size="small" type="link" onClick={() => navigate('/finance/tax-calendar')}>{t('ngpack.goProfile')}</Button>} />
        )}
        {locked && <Alert className="mb-2" type="info" showIcon title={t('ngpack.stLocked')} />}
        {d && d.params.some((p) => p.status !== 'confirmed') && <Alert className="mb-2" type="warning" showIcon icon={<WarningOutlined />} title={t('ngpack.caParamWarn')} />}
        {d && d.total.pendingVerifyCount > 0 && <Alert className="mb-2" type="warning" showIcon title={t('ngpack.caPending', { n: d.total.pendingVerifyCount, cost: money(d.total.pendingVerifyCost) })} />}
        <Table<CaLine>
          rowKey="assetId" size="small" dataSource={d?.lines} columns={cols} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 1300 }}
          summary={() => d && d.lines.length > 0 && (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={2}><b>{t('ngpack.total')}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={1} align="right"><b>{money(d.total.cost)}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={2} colSpan={2} />
              <Table.Summary.Cell index={3} align="right"><b>{money(d.total.opening)}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={4} align="right"><b>{money(d.total.allowance)}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={5} align="right"><b>{money(d.total.closing)}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={6} colSpan={2} />
            </Table.Summary.Row>
          )}
        />
      </Card>

      {d && d.byClass.length > 0 && (
        <Card size="small" title={t('ngpack.byClass')}>
          <Table
            rowKey="taxClass" size="small" pagination={false} dataSource={d.byClass}
            columns={[
              { title: t('ngpack.cls'), render: (_, r) => clsName(r.taxClass) },
              { title: '#', dataIndex: 'count', align: 'right', width: 60 },
              { title: t('ngpack.colCost'), dataIndex: 'cost', align: 'right', render: (v: number) => money(v) },
              { title: t('ngpack.colOpening'), dataIndex: 'opening', align: 'right', render: (v: number) => money(v) },
              { title: t('ngpack.colAllowance'), dataIndex: 'allowance', align: 'right', render: (v: number) => <b>{money(v)}</b> },
              { title: t('ngpack.colClosing'), dataIndex: 'closing', align: 'right', render: (v: number) => money(v) },
            ]}
          />
        </Card>
      )}
    </Space>
  );
}
