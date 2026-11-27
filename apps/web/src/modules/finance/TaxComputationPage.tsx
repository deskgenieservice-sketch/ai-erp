// 年度税务计算表:自动行(会计利润 / 折旧加回 / 资本免税额…)+ 手工调整行 + 结果 + 未确认参数警示;保存草稿 / 定稿 / 撤销定稿;导出年度申报资料包
// 仅计算与出表,不阻断任何业务流程;最低有效税率补税额只是参考
import { DeleteOutlined, DownloadOutlined, PlusOutlined, WarningOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Input, InputNumber, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, download } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { money, pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';
import { useNavigate } from 'react-router';

interface ParamDef { key: string; nameZh: string; nameEn: string; unit: string | null }
interface Adj { desc: string; amount: number; type: 'add' | 'deduct' }
interface Result {
  accountingProfit: number; depreciationAddBack: number; adjustments: Adj[]; adjustmentsAdd: number; adjustmentsDeduct: number; assessableProfit: number;
  loss: { broughtForward: number; used: number; carriedForward: number }; profitAfterLoss: number;
  ca: { source: 'final' | 'live'; current: number; broughtForward: number; available: number; capPct: number; cap: number; used: number; carriedForward: number; pendingVerifyCount: number };
  taxableProfit: number; smallCompany: boolean; citRate: number; cit: number; devLevyRate: number; devLevy: number; totalTax: number;
  minEtr: { applies: boolean; etr: number | null; rate: number; belowMin: boolean; topUp: number };
  params: { key: string; value: unknown; status: string }[]; pendingParams: string[]; warnings: string[];
}
interface Comp {
  status: 'draft' | 'final'; saved: boolean; inputs: { adjustments: Adj[]; caBroughtForward: number | null; lossBroughtForward: number | null }; result: Result;
}
interface Org { id: string; type: string; nameZh: string; nameEn: string; country?: string | null }

export default function TaxComputationPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const canEdit = can('finance:settings');
  const [companyId, setCompanyId] = useState<string>();
  const [fy, setFy] = useState<number>(dayjs().year());
  const [busy, setBusy] = useState(false);
  const [adjs, setAdjs] = useState<Adj[]>([]);
  const [caBf, setCaBf] = useState<number | null>(null);
  const [lossBf, setLossBf] = useState<number | null>(null);
  const navigate = useNavigate();
  const orgs = useApi(() => api<Org[]>('/masterdata/orgs'), []);
  const companies = (orgs.data ?? []).filter((o) => o.type === 'company');
  const cid = companyId ?? companies[0]?.id;
  const q = useApi(() => (cid ? api<Comp>('/finance/country/tax-computation', { query: { companyId: cid, fiscalYear: fy } }) : Promise.resolve(undefined)), [cid, fy]);
  const d = q.data;
  const locked = d?.status === 'final';
  const r = d?.result;
  // 参数显示名:按公司税务国家取国家包参数定义(结果里只存参数键,定稿快照也一样)
  const prof = useApi(() => (cid ? api<{ profile: { country: string | null } }>(`/finance/country/profile/${cid}`) : Promise.resolve(undefined)), [cid]);
  const country = prof.data?.profile.country;
  const pdefs = useApi(() => (country ? api<ParamDef[]>(`/finance/country/params/${country}`) : Promise.resolve(undefined)), [country]);
  const pdef = (k: string) => pdefs.data?.find((x) => x.key === k);
  const pname = (k: string) => { const x = pdef(k); return x ? pickName(x) : k; };

  // 服务端数据到达(或切换公司 / 财年)后,把输入同步到本地编辑状态
  useEffect(() => {
    if (!d) return;
    setAdjs(d.inputs.adjustments);
    setCaBf(d.inputs.caBroughtForward);
    setLossBf(d.inputs.lossBroughtForward);
  }, [d]);

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      message.success(okMsg);
      await q.reload();
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(() => api('/finance/country/tax-computation', { method: 'PUT', body: { companyId: cid, fiscalYear: fy, adjustments: adjs.filter((a) => a.desc.trim()), caBroughtForward: caBf, lossBroughtForward: lossBf } }), t('ngpack.saved'));
  const post = (path: string, okMsg: string) => run(() => api(`/finance/country/tax-computation/${path}`, { method: 'POST', body: { companyId: cid, fiscalYear: fy } }), okMsg);
  const patchAdj = (i: number, p: Partial<Adj>) => setAdjs((l) => l.map((x, k) => (k === i ? { ...x, ...p } : x)));

  const row = (k: string, label: string, v: number | string, bold = false) => ({ k, label, v: typeof v === 'number' ? (bold ? <b>{money(v)}</b> : money(v)) : v });
  const rows = r ? [
    row('profit', t('ngpack.rowProfit'), r.accountingProfit),
    row('dep', t('ngpack.rowDep'), r.depreciationAddBack),
    row('adj', t('ngpack.rowAdj'), r.adjustmentsAdd - r.adjustmentsDeduct),
    row('assess', t('ngpack.rowAssessable'), r.assessableProfit, true),
    row('lbf', t('ngpack.rowLossBf'), r.loss.broughtForward),
    row('lused', t('ngpack.rowLossUsed'), r.loss.used),
    row('lcf', t('ngpack.rowLossCf'), r.loss.carriedForward),
    row('after', t('ngpack.rowAfterLoss'), r.profitAfterLoss, true),
    { k: 'cacur', label: <Space>{t('ngpack.rowCaCur')}<Tag>{r.ca.source === 'final' ? t('ngpack.caSrcFinal') : t('ngpack.caSrcLive')}</Tag></Space>, v: money(r.ca.current) },
    row('cabf', t('ngpack.rowCaBf'), r.ca.broughtForward),
    row('caav', t('ngpack.rowCaAvail'), r.ca.available),
    row('cacap', t('ngpack.rowCaCap', { pct: r.ca.capPct }), r.ca.cap),
    row('causd', t('ngpack.rowCaUsed'), r.ca.used),
    row('cacf', t('ngpack.rowCaCf'), r.ca.carriedForward),
    row('taxable', t('ngpack.rowTaxable'), r.taxableProfit, true),
    row('cit', t('ngpack.rowCit', { rate: r.citRate, small: r.smallCompany ? t('ngpack.smallTag') : '' }), r.cit),
    row('levy', t('ngpack.rowLevy', { rate: r.devLevyRate }), r.devLevy),
    row('total', t('ngpack.rowTotal'), r.totalTax, true),
  ] : [];

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Card size="small" title={t('ngpack.compTitle')} extra={
        <Space wrap>
          <span>{t('ngpack.company')}</span>
          <Select style={{ width: 220 }} value={cid} onChange={setCompanyId} options={companies.map((c) => ({ value: c.id, label: `${pickName(c)}${c.country ? ` (${c.country})` : ''}` }))} />
          <span>{t('ngpack.fy')}</span>
          <InputNumber min={2000} max={2100} precision={0} value={fy} onChange={(v) => v && setFy(v)} />
          <Button icon={<DownloadOutlined />} disabled={!cid} onClick={() => download(`/finance/country/annual-pack?${new URLSearchParams({ companyId: cid!, fiscalYear: String(fy) })}`, `annual-pack-FY${fy}.xlsx`).catch((e) => message.error(e instanceof ApiError ? e.message : t('ngpack.packFailed')))}>{t('ngpack.exportPack')}</Button>
        </Space>
      }>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>{t('ngpack.compTip')}</Typography.Paragraph>
      </Card>

      <Card size="small" loading={q.loading && !d} title={d && (
        <Space><span>{t('ngpack.fyLabel', { y: fy })}</span><Tag color={locked ? 'green' : d.saved ? 'gold' : 'default'}>{locked ? t('ngpack.stFinal') : d.saved ? t('ngpack.stDraft') : t('ngpack.stLive')}</Tag></Space>
      )} extra={canEdit && d && (
        <Space>
          {!locked && <Button loading={busy} onClick={save}>{t('ngpack.saveDraft')}</Button>}
          {!locked && <Popconfirm title={t('ngpack.finalizeConfirm')} onConfirm={() => post('finalize', t('ngpack.finalized'))}><Button type="primary" loading={busy}>{t('ngpack.finalize')}</Button></Popconfirm>}
          {locked && <Popconfirm title={t('ngpack.unfinalizeConfirm')} onConfirm={() => post('unfinalize', t('ngpack.unfinalized'))}><Button danger loading={busy}>{t('ngpack.unfinalize')}</Button></Popconfirm>}
        </Space>
      )}>
        {q.error && (
          <Alert className="mb-2" type={q.error instanceof ApiError && q.error.code === 404 ? 'info' : 'error'} showIcon
            title={q.error instanceof ApiError && q.error.code === 404 ? t('ngpack.noPackHere') : q.error.message}
            action={q.error instanceof ApiError && q.error.code === 404 && <Button size="small" type="link" onClick={() => navigate('/finance/tax-calendar')}>{t('ngpack.goProfile')}</Button>} />
        )}
        {locked && <Alert className="mb-2" type="info" showIcon title={t('ngpack.stLocked')} />}
        {r && r.pendingParams.length > 0 && <Alert className="mb-2" type="warning" showIcon icon={<WarningOutlined />} title={t('ngpack.paramsPendingWarn', { keys: r.pendingParams.map(pname).join(t('ngpack.listSep')) })}
          action={<Button size="small" type="link" onClick={() => navigate('/finance/country-params')}>{t('ngpack.goConfirm')}</Button>} />}
        {r?.warnings.includes('caNotFinal') && <Alert className="mb-2" type="info" showIcon title={t('ngpack.caNotFinalWarn')} />}
        {r?.warnings.includes('caPendingVerify') && <Alert className="mb-2" type="warning" showIcon title={t('ngpack.caVerifyWarn')} />}
        <Table size="small" bordered pagination={false} rowKey="k" showHeader={false} dataSource={rows} columns={[{ dataIndex: 'label' }, { dataIndex: 'v', align: 'right', width: 200 }]} />
        {r && (
          <Alert
            className="mt-2" type={r.minEtr.belowMin ? 'warning' : 'info'} showIcon title={t('ngpack.etrTitle')}
            description={!r.minEtr.applies ? t('ngpack.etrNA') : r.minEtr.etr === null ? t('ngpack.etrNoProfit')
              : r.minEtr.belowMin ? t('ngpack.etrVal', { etr: r.minEtr.etr, rate: r.minEtr.rate, topUp: money(r.minEtr.topUp) }) : t('ngpack.etrOk', { etr: r.minEtr.etr, rate: r.minEtr.rate })}
          />
        )}
      </Card>

      <Card size="small" title={t('ngpack.adjTitle')}>
        <Space wrap className="mb-2">
          <span>{t('ngpack.caBfLabel')}</span>
          <InputNumber min={0} disabled={locked || !canEdit} value={caBf} onChange={(v) => setCaBf(v)} style={{ width: 180 }} />
          <span>{t('ngpack.lossBfLabel')}</span>
          <InputNumber min={0} disabled={locked || !canEdit} value={lossBf} onChange={(v) => setLossBf(v)} style={{ width: 180 }} />
        </Space>
        <Table<Adj & { i: number }>
          size="small" rowKey="i" pagination={false} dataSource={adjs.map((a, i) => ({ ...a, i }))}
          columns={[
            { title: t('ngpack.adjDesc'), render: (_, a) => <Input maxLength={100} disabled={locked || !canEdit} value={a.desc} onChange={(e) => patchAdj(a.i, { desc: e.target.value })} /> },
            { title: t('ngpack.adjType'), width: 130, render: (_, a) => <Select disabled={locked || !canEdit} value={a.type} onChange={(v) => patchAdj(a.i, { type: v })} style={{ width: 110 }} options={[{ value: 'add', label: t('ngpack.adjAdd') }, { value: 'deduct', label: t('ngpack.adjDeduct') }]} /> },
            { title: t('ngpack.adjAmount'), width: 180, render: (_, a) => <InputNumber min={0} disabled={locked || !canEdit} value={a.amount} onChange={(v) => patchAdj(a.i, { amount: v ?? 0 })} style={{ width: 160 }} /> },
            { title: '', width: 50, render: (_, a) => !locked && canEdit && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => setAdjs((l) => l.filter((_x, k) => k !== a.i))} /> },
          ]}
        />
        {!locked && canEdit && <Button className="mt-2" icon={<PlusOutlined />} onClick={() => setAdjs((l) => [...l, { desc: '', amount: 0, type: 'add' }])}>{t('ngpack.adjAddRow')}</Button>}
      </Card>

      {r && (
        <Card size="small" title={t('ngpack.paramsUsed')}>
          <Space wrap size={[4, 4]}>{r.params.map((p) => <Tag key={p.key} color={p.status === 'confirmed' ? 'green' : 'gold'}>{pname(p.key)} {String(p.value)}{pdef(p.key)?.unit ?? ''}</Tag>)}</Space>
        </Card>
      )}
    </Space>
  );
}
