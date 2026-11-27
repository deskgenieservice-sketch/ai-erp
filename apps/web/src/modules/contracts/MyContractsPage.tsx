// 我的合同台账(合同商法):本人发起 / 承办的合同按进度分页签——
// 待修改(制单 / 撤回 / 驳回,可继续编辑或删除)· 审批中(当前节点、处理人、停留天数,可撤回)· 已完成 · 已推送财务 · 已停止。
// 审批通过过的合同永不删除;「全部」按数据权限看他人的合同(只读)
import { DeleteOutlined, EditOutlined, PlusOutlined, RollbackOutlined, SearchOutlined } from '@ant-design/icons';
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
  actions: { delete: boolean; withdraw: boolean; edit: boolean };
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

  const amountCell = (r: Row) => (r.hasAmount
    ? <span>{r.currency} {money(r.totalAmount)} <Tag style={{ marginInlineStart: 4 }}>{t(`ctr.dir.${r.incomeExpense}`)}</Tag></span>
    : <Typography.Text type="secondary">{t('myc.noAmount')}</Typography.Text>);
  const stay = (d: number | null) => (d === null ? '-' : <Tag color={d >= 7 ? 'red' : d >= 3 ? 'orange' : 'default'}>{t('myc.days', { n: d })}</Tag>);

  const columns = [
    { title: t('myc.contract'), key: 'name', render: (_: unknown, r: Row) => (
      <div>
        <a onClick={() => open(r)}>{r.contractName}</a>
        <div style={{ fontSize: 12 }}><Typography.Text type="secondary">{r.docNo} · {typeName(r.contractTypeCode)}</Typography.Text></div>
      </div>
    ) },
    { title: t('myc.counterparty'), key: 'cp', width: 200, render: (_: unknown, r: Row) => ref(r.counterpartyId) || '-' },
    { title: t('myc.amount'), key: 'amt', width: 220, align: 'right' as const, render: (_: unknown, r: Row) => amountCell(r) },
    { title: t('myc.status'), dataIndex: 'status', width: 100, render: (v: string) => <Tag color={STATUS_COLOR[v] ?? 'default'}>{t(`doc.status.${v}`, { defaultValue: v })}</Tag> },
    ...(tab === 'approving' ? [
      { title: t('myc.currentStep'), key: 'step', width: 140, render: (_: unknown, r: Row) => pickName(r.currentStep ?? undefined) || '-' },
      { title: t('myc.handler'), key: 'who', width: 160, render: (_: unknown, r: Row) => r.assignees.map((a) => pickName(a)).join('、') || '-' },
      { title: t('myc.stay'), key: 'stay', width: 100, render: (_: unknown, r: Row) => stay(r.stayDays) },
    ] : []),
    ...(tab === 'done' || tab === 'finance' ? [
      { title: t('myc.approvedAt'), key: 'ap', width: 110, render: (_: unknown, r: Row) => (r.approvedAt ? dayjs(r.approvedAt).format('YYYY-MM-DD') : '-') },
      { title: t('myc.signed'), key: 'sg', width: 110, render: (_: unknown, r: Row) => (r.signedDate ? dayjs(r.signedDate).format('YYYY-MM-DD') : <Typography.Text type="secondary">{t('myc.unsigned')}</Typography.Text>) },
      { title: t('myc.endDate'), key: 'end', width: 110, render: (_: unknown, r: Row) => (r.endDate ? dayjs(r.endDate).format('YYYY-MM-DD') : '-') },
    ] : []),
    ...(tab === 'todo' ? [{ title: t('myc.updated'), key: 'up', width: 140, render: (_: unknown, r: Row) => dayjs(r.updatedAt).format('YYYY-MM-DD HH:mm') }] : []),
    {
      title: t('common.actions'), key: 'act', width: 150, render: (_: unknown, r: Row) => (
        <Space size={4}>
          {r.actions.edit && <Tooltip title={t('myc.continue')}><Button size="small" icon={<EditOutlined />} onClick={() => open(r)} /></Tooltip>}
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
        pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 1000 }}
        locale={{ emptyText: t(`myc.empty_${tab}`) }} />
    </Card>
  );
}
