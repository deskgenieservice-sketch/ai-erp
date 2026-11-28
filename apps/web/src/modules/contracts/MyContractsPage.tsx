// 我的合同台账(合同商法):本人发起 / 承办的合同按进度分页签——
// 待修改(制单 / 撤回 / 驳回,可继续编辑或删除)· 审批中(当前节点、处理人、停留天数,可撤回)· 已完成 · 已推送财务 · 已停止。
// 审批通过过的合同永不删除;「全部」按数据权限看他人的合同(只读)
import { DeleteOutlined, EditOutlined, FileAddOutlined, ForkOutlined, PlusOutlined, RollbackOutlined, SearchOutlined, StopOutlined } from '@ant-design/icons';
import { App, Badge, Button, Card, Input, Popconfirm, Segmented, Space, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { money, Named, pickName } from '../../utils/format';
import { rememberRefNames, useMasterdata } from '../../utils/masterdata';
import type { RefName } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

type Tab = 'todo' | 'approving' | 'done' | 'finance' | 'stopped';
const TABS: Tab[] = ['todo', 'approving', 'done', 'finance', 'stopped'];
interface Row {
  id: string; docNo: string; docDate: string; status: string; contractName: string; contractTypeCode: string | null; counterpartyId: string | null;
  hasAmount: boolean; incomeExpense: string; currency: string; totalAmount: string; endDate: string | null; signedDate: string | null; updatedAt: string;
  currentStep: Named | null; assignees: Named[]; stayDays: number | null; approvedAt: string | null; signedAt: string | null;
  financeMode: 'direct' | 'business' | null; businessDocType: string | null; currentAmount: string; settledAmount: string; overAmount: number;
  businessDoc: { docType: string; id: string; docNo: string; status: string } | null;
  actions: { delete: boolean; withdraw: boolean; edit: boolean; pushTarget: string | null; supplement: boolean; stop: boolean };
}
interface Resp { counts: Record<Tab, number>; items: Row[]; refNames: Record<string, RefName> }

const STATUS_COLOR: Record<string, string> = { draft: 'default', withdrawn: 'default', rejected: 'red', approving: 'processing', approved: 'green', terminated: 'default' };

export default function MyContractsPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const md = useMasterdata();
  const [tab, setTab] = useState<Tab>('todo');
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [kw, setKw] = useState('');
  const [keyword, setKeyword] = useState<string>();
  const q = useApi(async () => {
    const r = await api<Resp>('/contracts/mine', { query: { tab, scope, keyword } });
    rememberRefNames(r.refNames);
    return r;
  }, [tab, scope, keyword]);
  const ref = (id: string | null) => (id ? pickName(q.data?.refNames?.[id]) : '');
  const typeName = (code: string | null) => (code ? pickName(md?.contractTypes.find((x) => x.code === code)) || ref(code) || code : '-');
  const open = (r: Row) => navigate(`/biz/contract_approval/${r.id}`);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); message.success(ok); await q.reload(); } catch (e) { message.error((e as ApiError).message); }
  };
  const withdraw = (r: Row) => act(() => api(`/biz/contract_approval/${r.id}/withdraw`, { method: 'POST', body: {} }), t('myc.withdrawn'));
  const remove = (r: Row) => act(() => api(`/biz/contract_approval/${r.id}`, { method: 'DELETE' }), t('myc.deleted'));
  // 生成业务单 / 登记收付款:与单据页的「下推」同一接口,打开预填好的新建页
  const pushTo = async (r: Row, target: string) => {
    try {
      const d = await api(`/biz/contract_approval/${r.id}/push/${target}`, { method: 'POST' });
      navigate(`/biz/${target}/new`, { state: { draft: d } });
    } catch (e) { message.error((e as ApiError).message); }
  };
  const num = (v: string | number | null | undefined) => Number(v ?? 0);

  const amountCell = (r: Row) => (r.hasAmount
    ? <span>{r.currency} {money(r.totalAmount)} <Tag style={{ marginInlineStart: 4 }}>{t(`ctr.dir.${r.incomeExpense}`)}</Tag></span>
    : <Typography.Text type="secondary">{t('myc.noAmount')}</Typography.Text>);
  const stay = (d: number | null) => (d === null ? '-' : <Tag color={d >= 7 ? 'red' : d >= 3 ? 'orange' : 'default'}>{t('myc.days', { n: d })}</Tag>);

  const columns = [
    { title: t('myc.contract'), key: 'name', width: 260, render: (_: unknown, r: Row) => (
      <div>
        <a onClick={() => open(r)}>{r.contractName}</a>
        <div style={{ fontSize: 12 }}><Typography.Text type="secondary">{r.docNo} · {typeName(r.contractTypeCode)}</Typography.Text></div>
      </div>
    ) },
    { title: t('myc.counterparty'), key: 'cp', width: 200, render: (_: unknown, r: Row) => ref(r.counterpartyId) || '-' },
    // 已推送财务页签看「现行合同额」,不再重复列原合同金额
    ...(tab === 'finance' ? [] : [{ title: t('myc.amount'), key: 'amt', width: 220, align: 'right' as const, render: (_: unknown, r: Row) => amountCell(r) }]),
    { title: t('myc.status'), dataIndex: 'status', width: 100, render: (v: string) => <Tag color={STATUS_COLOR[v] ?? 'default'}>{t(`doc.status.${v}`, { defaultValue: v })}</Tag> },
    ...(tab === 'approving' ? [
      { title: t('myc.currentStep'), key: 'step', width: 140, render: (_: unknown, r: Row) => pickName(r.currentStep ?? undefined) || '-' },
      { title: t('myc.handler'), key: 'who', width: 160, render: (_: unknown, r: Row) => r.assignees.map((a) => pickName(a)).join('、') || '-' },
      { title: t('myc.stay'), key: 'stay', width: 100, render: (_: unknown, r: Row) => stay(r.stayDays) },
    ] : []),
    ...(tab === 'finance' ? [
      { title: t('myc.current'), key: 'cur', width: 140, align: 'right' as const, render: (_: unknown, r: Row) => money(r.currentAmount) },
      { title: t('myc.settled'), key: 'set', width: 140, align: 'right' as const, render: (_: unknown, r: Row) => (r.financeMode === 'direct' ? money(r.settledAmount) : '-') },
      { title: t('myc.unsettled'), key: 'un', width: 150, align: 'right' as const, render: (_: unknown, r: Row) => (r.financeMode !== 'direct' ? '-' : (
        <span>{money(Math.max(0, num(r.currentAmount) - num(r.settledAmount)))}{r.overAmount > 0 && <Tag color={r.incomeExpense === 'income' ? 'red' : 'orange'} style={{ marginInlineStart: 6 }}>{t(r.incomeExpense === 'income' ? 'myc.over' : 'myc.overPaid', { amount: money(r.overAmount) })}</Tag>}</span>
      )) },
      { title: t('myc.via'), key: 'via', width: 190, render: (_: unknown, r: Row) => (r.financeMode === 'direct'
        ? <Tag color="cyan">{t('myc.viaDirect')}</Tag>
        : r.businessDoc
          ? <a onClick={() => navigate(`/biz/${r.businessDoc!.docType}/${r.businessDoc!.id}`)}>{t(`doctype.${r.businessDoc.docType}`)} {r.businessDoc.docNo}</a>
          : <Tag color="orange">{t('myc.bizPending', { name: t(`doctype.${r.businessDocType}`) })}</Tag>) },
    ] : []),
    ...(tab === 'done' ? [
      { title: t('myc.approvedAt'), key: 'ap', width: 110, render: (_: unknown, r: Row) => (r.approvedAt ? dayjs(r.approvedAt).format('YYYY-MM-DD') : '-') },
      { title: t('myc.signed'), key: 'sg', width: 110, render: (_: unknown, r: Row) => (r.signedDate ? dayjs(r.signedDate).format('YYYY-MM-DD') : <Typography.Text type="secondary">{t('myc.unsigned')}</Typography.Text>) },
      { title: t('myc.endDate'), key: 'end', width: 110, render: (_: unknown, r: Row) => (r.endDate ? dayjs(r.endDate).format('YYYY-MM-DD') : '-') },
    ] : []),
    // 已停止:终止结算金额(停止后的现行合同额)、已收付、差额(正 = 还需按原方向收付,负 = 多收付需退回)
    ...(tab === 'stopped' ? [
      { title: t('myc.settlement'), key: 'stl', width: 140, align: 'right' as const, render: (_: unknown, r: Row) => (r.hasAmount ? money(r.currentAmount) : '-') },
      { title: t('myc.settled'), key: 'set', width: 140, align: 'right' as const, render: (_: unknown, r: Row) => (r.hasAmount && r.financeMode === 'direct' ? money(r.settledAmount) : '-') },
      { title: t('myc.diff'), key: 'diff', width: 190, render: (_: unknown, r: Row) => {
        if (!r.hasAmount || r.financeMode !== 'direct') return '-';
        const diff = num(r.currentAmount) - num(r.settledAmount);
        if (Math.abs(diff) < 0.005) return <Tag color="green">{t('myc.diffNone')}</Tag>;
        const owe = diff > 0; // 还欠:收入合同对方补付 / 支出合同我方补付;多收付:反方向退回
        const income = r.incomeExpense === 'income';
        return <Tag color="orange">{t(owe ? (income ? 'myc.diffTheyPay' : 'myc.diffWePay') : (income ? 'myc.diffWeRefund' : 'myc.diffTheyRefund'), { amount: money(Math.abs(diff)) })}</Tag>;
      } },
    ] : []),
    ...(tab === 'todo' ? [{ title: t('myc.updated'), key: 'up', width: 140, render: (_: unknown, r: Row) => dayjs(r.updatedAt).format('YYYY-MM-DD HH:mm') }] : []),
    {
      title: t('common.actions'), key: 'act', width: tab === 'finance' || tab === 'done' ? 220 : tab === 'stopped' ? 170 : 150, fixed: 'right' as const, render: (_: unknown, r: Row) => (
        <Space size={4}>
          {r.actions.edit && <Tooltip title={t('myc.continue')}><Button size="small" icon={<EditOutlined />} onClick={() => open(r)} /></Tooltip>}
          {r.actions.pushTarget && (
            <Button size="small" type={r.financeMode === 'business' ? 'primary' : 'default'} icon={<ForkOutlined />} onClick={() => void pushTo(r, r.actions.pushTarget!)}>
              {r.status === 'terminated' ? t('myc.settleDiff') : t(`myc.push_${r.actions.pushTarget}`, { defaultValue: t('myc.pushBiz') })}
            </Button>
          )}
          {/* 生效中的合同:补充合同 / 停止合同(同一份合同同时只能有一张审批中的补充 / 停止单) */}
          {r.actions.supplement && <Tooltip title={t('myc.supplementTip')}><Button size="small" icon={<FileAddOutlined />} onClick={() => void pushTo(r, 'contract_supplement')}>{t('myc.supplement')}</Button></Tooltip>}
          {r.actions.stop && <Tooltip title={t('myc.stopTip')}><Button size="small" danger icon={<StopOutlined />} onClick={() => void pushTo(r, 'contract_termination')}>{t('myc.stop')}</Button></Tooltip>}
          {r.actions.withdraw && (
            <Popconfirm title={t('myc.withdrawConfirm')} onConfirm={() => void withdraw(r)}>
              <Tooltip title={t('myc.withdraw')}><Button size="small" icon={<RollbackOutlined />} /></Tooltip>
            </Popconfirm>
          )}
          {r.actions.delete && (
            <Popconfirm title={t('myc.deleteConfirm')} okButtonProps={{ danger: true }} onConfirm={() => void remove(r)}>
              <Tooltip title={t('common.delete')}><Button size="small" danger icon={<DeleteOutlined />} /></Tooltip>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const counts = q.data?.counts;
  return (
    <Card size="small" title={t('myc.title')} extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/biz/contract_approval/new')}>{t('myc.newContract')}</Button>}>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('myc.tip')}</Typography.Paragraph>
      <Tabs
        activeKey={tab} onChange={(k) => setTab(k as Tab)}
        tabBarExtraContent={(
          <Space wrap>
            <Segmented size="small" value={scope} onChange={(v) => setScope(v as 'mine' | 'all')} options={[{ value: 'mine', label: t('myc.scopeMine') }, { value: 'all', label: t('myc.scopeAll') }]} />
            <Input size="small" allowClear prefix={<SearchOutlined />} style={{ width: 220 }} placeholder={t('myc.searchPh')} value={kw}
              onChange={(e) => { setKw(e.target.value); if (!e.target.value) setKeyword(undefined); }} onPressEnter={() => setKeyword(kw.trim() || undefined)} />
          </Space>
        )}
        items={TABS.map((k) => ({
          key: k,
          label: <span>{t(`myc.tab_${k}`)} <Badge count={counts?.[k] ?? 0} showZero overflowCount={999} size="small" color={counts?.[k] ? '#f5222d' : '#d9d9d9'} /></span>,
        }))}
      />
      {tab === 'finance' && <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('myc.financeTip')}</Typography.Paragraph>}
      <Table<Row> size="small" rowKey="id" loading={q.loading} dataSource={q.data?.items ?? []} columns={columns}
        pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: tab === 'finance' || tab === 'stopped' ? 1400 : tab === 'done' ? 1250 : 1100 }}
        locale={{ emptyText: t(`myc.empty_${tab}`) }} />
    </Card>
  );
}
