// 用户管理(系统管理员):新建 / 编辑 / 停用 / 重置密码 / 解锁
// 分配角色属于安全管理员职责(system:role:assign),没有该权限时按钮不显示
import { PlusOutlined, ReloadOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { BulkImportModal } from './BulkImportModal';
import {
  Alert, App, Badge, Button, Card, Checkbox, Col, DatePicker, Drawer, Form, Input, Modal, Row, Select, Space, Table, Tag, Tooltip, Tree, TreeSelect, Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, Paged } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { dateTime, Named, pickName } from '../../utils/format';
import { buildOrgTree, OrgRow } from '../../utils/org';
import { useApi } from '../../utils/useApi';
import { BankCardsPanel } from '../../components/BankCards';

interface UserRow extends Named {
  id: string; username: string; email: string | null; phone: string | null; bankName?: string | null; bankAccount?: string | null; position: string | null; deptId: string | null;
  locale: string; isActive: boolean; locked: boolean; lastLoginAt: string | null;
  dept: (Named & { id: string }) | null; partTimeDepts: (Named & { id: string })[]; isPartTime?: boolean; roles: (Named & { id: string; code: string; source?: 'manual' | 'position' })[];
  positions?: (Named & { id: string; code: string; isPrimary: boolean; startDate?: string | null; endDate?: string | null })[];
}
// 兼岗起止日期(YYYY-MM-DD,空串表示未设)
type OtherDates = Record<string, { startDate: string; endDate: string }>;
const DATE_FMT = 'YYYY-MM-DD';
const toDay = (iso?: string | null) => (iso ? dayjs(iso).format(DATE_FMT) : '');
interface PositionLite extends Named { id: string; code: string; deptId: string; isActive: boolean }
interface RoleRow extends Named { id: string; code: string; description: string | null; dataScope: string; isSystem: boolean }

export default function UserPage() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const { can } = useAuth();
  const [form] = Form.useForm();
  const [query, setQuery] = useState({ page: 1, pageSize: 20, keyword: '', deptId: '', status: '' });
  // 后台代录收款银行卡(不需要本人密码;本人和出纳会收到通知)
  const [cardsFor, setCardsFor] = useState<UserRow | null>(null);
  const [keyword, setKeyword] = useState('');
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [assigning, setAssigning] = useState<UserRow | null>(null);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [posFor, setPosFor] = useState<UserRow | null>(null);
  const [primaryPosId, setPrimaryPosId] = useState<string>();
  const [otherPosIds, setOtherPosIds] = useState<string[]>([]);
  const [otherDates, setOtherDates] = useState<OtherDates>({});
  const [busy, setBusy] = useState(false);

  const orgs = useApi(() => api<OrgRow[]>('/iam/orgs'), []);
  const roles = useApi(() => api<RoleRow[]>('/iam/roles'), []);
  const positions = useApi(() => api<PositionLite[]>('/iam/positions'), []);
  const list = useApi(() => api<Paged<UserRow>>('/iam/users', { query }), [JSON.stringify(query)]);
  const tree = useMemo(() => buildOrgTree(orgs.data ?? []), [orgs.data]);
  const canAssign = can('system:role:assign');
  const deptNameOf = (id: string) => pickName(orgs.data?.find((o) => o.id === id));
  const posOptions = (positions.data ?? []).filter((p) => p.isActive).map((p) => ({ value: p.id, label: `${pickName(p)} · ${deptNameOf(p.deptId)}` }));

  const showTempPassword = (pwd: string) => modal.info({
    title: t('iam.tempPwdTitle'),
    content: (
      <div>
        <Typography.Paragraph copyable={{ text: pwd }} style={{ fontSize: 20, fontFamily: 'monospace', margin: '12px 0' }}>{pwd}</Typography.Paragraph>
        <Typography.Text type="secondary">{t('iam.tempPwdTip')}</Typography.Text>
      </div>
    ),
  });

  const run = async (fn: () => Promise<unknown>, okMsg = t('common.saved')) => {
    try {
      await fn();
      message.success(okMsg);
      await list.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };

  const openEdit = (u: UserRow | 'new') => {
    setEditing(u);
    form.resetFields();
    if (u !== 'new') form.setFieldsValue({ ...u, partTimeDeptIds: u.partTimeDepts.map((d) => d.id), email: u.email ?? '', phone: u.phone ?? '', position: u.position ?? '' });
    else form.setFieldsValue({ locale: 'zh-CN', deptId: query.deptId || undefined });
  };

  const saveUser = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      if (editing === 'new') {
        const r = await api<{ id: string; tempPassword?: string }>('/iam/users', { body: { ...v, password: v.password || undefined } });
        if (r.tempPassword) showTempPassword(r.tempPassword);
      } else if (editing) {
        const { username: _u, password: _p, ...rest } = v;
        await api(`/iam/users/${editing.id}`, { method: 'PUT', body: rest });
      }
      message.success(t('common.saved'));
      setEditing(null);
      await list.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  const status = (u: UserRow) => !u.isActive
    ? <Badge status="default" text={t('iam.inactive')} />
    : u.locked ? <Badge status="error" text={t('iam.locked')} /> : <Badge status="success" text={t('iam.active')} />;

  const columns: ColumnsType<UserRow> = [
    { title: t('iam.username'), dataIndex: 'username', width: 120 },
    { title: t('iam.name'), width: 120, render: (_, u) => pickName(u) },
    { title: t('iam.dept'), width: 140, render: (_, u) => <>{pickName(u.dept)}{u.isPartTime && <Tag className="ml-1">{t('iam.partTimeTagShort')}</Tag>}</> },
    { title: t('iam.partTimeDepts'), width: 160, render: (_, u) => u.partTimeDepts.map((d) => <Tag key={d.id}>{pickName(d)}</Tag>) },
    { title: t('iam.position'), dataIndex: 'position', width: 120 },
    {
      title: t('org2.userPositions'), width: 200,
      render: (_, u) => (u.positions ?? []).map((p) => (p.isPrimary
        ? <Tag key={p.id} color="processing"><b>{pickName(p)}</b></Tag>
        : (
          // 兼岗:有截止日期显示「至 日期」,已过期置灰
          <Tag key={p.id} style={{ color: p.endDate && dayjs(p.endDate).endOf('day').isBefore(dayjs()) ? '#bfbfbf' : '#8c8c8c' }}>
            {pickName(p)}{p.endDate ? ` ${t('org3.until')} ${toDay(p.endDate)}` : ''}
          </Tag>
        ))),
    },
    {
      title: t('iam.roles'),
      render: (_, u) => u.roles.map((r) => (r.source === 'position'
        ? <Tooltip key={r.id} title={t('org2.roleFromPos')}><Tag color="purple">{pickName(r)}</Tag></Tooltip>
        : <Tag key={r.id} color="blue">{pickName(r)}</Tag>)),
    },
    { title: t('iam.status'), width: 100, render: (_, u) => status(u) },
    { title: t('iam.lastLogin'), width: 160, render: (_, u) => dateTime(u.lastLoginAt) },
    {
      title: t('common.actions'), width: 360, fixed: 'right', render: (_, u) => (
        <Space size={0} wrap>
          <Button type="link" size="small" onClick={() => openEdit(u)}>{t('common.edit')}</Button>
          <Button type="link" size="small" onClick={() => setCardsFor(u)}>{t('bankcard.menu')}</Button>
          <Button type="link" size="small" onClick={() => {
            setPosFor(u);
            setPrimaryPosId(u.positions?.find((p) => p.isPrimary)?.id);
            const others = (u.positions ?? []).filter((p) => !p.isPrimary);
            setOtherPosIds(others.map((p) => p.id));
            setOtherDates(Object.fromEntries(others.map((p) => [p.id, { startDate: toDay(p.startDate), endDate: toDay(p.endDate) }])));
          }}>{t('org2.assignPos')}</Button>
          {canAssign && <Button type="link" size="small" onClick={() => { setAssigning(u); setRoleIds(u.roles.map((r) => r.id)); }}>{t('iam.assignRoles')}</Button>}
          <Button type="link" size="small" onClick={() => modal.confirm({
            title: t('iam.resetPwd'), content: t('iam.confirmReset'),
            onOk: async () => { try { showTempPassword((await api<{ tempPassword: string }>(`/iam/users/${u.id}/reset-password`, { method: 'POST' })).tempPassword); } catch (e) { message.error((e as ApiError).message); } },
          })}>{t('iam.resetPwd')}</Button>
          {u.locked && <Button type="link" size="small" onClick={() => run(() => api(`/iam/users/${u.id}/unlock`, { method: 'POST' }))}>{t('iam.unlock')}</Button>}
          {u.isActive
            ? <Button type="link" size="small" danger onClick={() => modal.confirm({ title: t('iam.disable'), content: t('iam.confirmDisable'), okButtonProps: { danger: true }, onOk: () => run(async () => {
              const r = await api<{ leaderOf: string[] }>(`/iam/users/${u.id}/active`, { method: 'PUT', body: { isActive: false } });
              if (r.leaderOf?.length) modal.warning({ title: t('iam.disable'), content: `${t('iam.leaderOfWarn')} ${r.leaderOf.join('、')}` });
            }) })}>{t('iam.disable')}</Button>
            : <Button type="link" size="small" onClick={() => run(() => api(`/iam/users/${u.id}/active`, { method: 'PUT', body: { isActive: true } }))}>{t('iam.enable')}</Button>}
        </Space>
      ),
    },
  ];

  return (
    <Row gutter={12}>
      <Col xs={24} lg={6} xl={5}>
        <Card size="small" title={t('menu.orgs')} styles={{ body: { padding: 8 } }}>
          <Tree
            blockNode defaultExpandAll key={tree.length}
            treeData={[{ title: t('iam.allDepts'), key: '', children: tree }]}
            selectedKeys={[query.deptId]}
            onSelect={(keys) => setQuery({ ...query, deptId: String(keys[0] ?? ''), page: 1 })}
          />
        </Card>
      </Col>
      <Col xs={24} lg={18} xl={19}>
        <Card size="small" title={t('iam.userTitle')} extra={(
          <Space>
            <Button icon={<UploadOutlined />} onClick={() => setBulkOpen(true)}>{t('bulk.btn')}</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit('new')}>{t('iam.newUser')}</Button>
          </Space>
        )}>
          {!canAssign && <Alert type="info" showIcon className="mb-3" title={t('iam.noAssignPerm')} />}
          <Space wrap className="mb-3">
            <Input allowClear prefix={<SearchOutlined />} placeholder={t('iam.keywordPh')} value={keyword} style={{ width: 220 }}
              onChange={(e) => setKeyword(e.target.value)} onPressEnter={() => setQuery({ ...query, keyword, page: 1 })} />
            <Select allowClear placeholder={t('iam.status')} style={{ width: 120 }} value={query.status || undefined}
              onChange={(v) => setQuery({ ...query, status: v ?? '', page: 1 })}
              options={[{ value: 'active', label: t('iam.active') }, { value: 'inactive', label: t('iam.inactive') }, { value: 'locked', label: t('iam.locked') }]} />
            <Button type="primary" onClick={() => setQuery({ ...query, keyword, page: 1 })}>{t('common.search')}</Button>
            <Button icon={<ReloadOutlined />} onClick={() => list.reload()}>{t('common.refresh')}</Button>
          </Space>
          <Table<UserRow>
            rowKey="id" size="middle" loading={list.loading} dataSource={list.data?.items} columns={columns} scroll={{ x: 1400 }}
            pagination={{ current: query.page, pageSize: query.pageSize, total: list.data?.total, showSizeChanger: true, onChange: (page, pageSize) => setQuery({ ...query, page, pageSize }), showTotal: (n) => `${t('common.total')} ${n}` }}
          />
        </Card>
      </Col>

      <Drawer
        title={editing === 'new' ? t('iam.newUser') : t('iam.editUser')} open={!!editing} onClose={() => setEditing(null)} size={480}
        extra={<Button type="primary" loading={busy} onClick={saveUser}>{t('common.save')}</Button>}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="username" label={t('iam.username')} rules={[{ required: true, pattern: /^[A-Za-z0-9_.-]{2,40}$/, message: t('common.required') }]}>
            <Input disabled={editing !== 'new'} autoComplete="off" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="nameZh" label={t('iam.nameZh')} rules={[{ required: true }]}><Input maxLength={60} /></Form.Item></Col>
            <Col span={12}><Form.Item name="nameEn" label={t('iam.nameEn')} rules={[{ required: true }]}><Input maxLength={100} /></Form.Item></Col>
          </Row>
          <Form.Item name="deptId" label={t('iam.dept')} rules={[{ required: true }]}>
            <TreeSelect treeData={tree} treeDefaultExpandAll showSearch treeNodeFilterProp="title" />
          </Form.Item>
          <Form.Item name="partTimeDeptIds" label={t('iam.partTimeDepts')} extra={t('iam.partTimeHint')}>
            <TreeSelect treeData={tree} treeDefaultExpandAll multiple showSearch treeNodeFilterProp="title" allowClear />
          </Form.Item>
          <Form.Item name="position" label={t('iam.position')}><Input maxLength={60} /></Form.Item>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="email" label={t('iam.email')} rules={[{ type: 'email' }]}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="phone" label={t('iam.phone')}><Input maxLength={30} /></Form.Item></Col>
          </Row>
          {/* 收款银行卡改为多卡,在列表「银行卡」里维护(本人也可在个人设置里自己维护) */}
          <Form.Item name="locale" label={t('common.language')}>
            <Select options={[{ value: 'zh-CN', label: '简体中文' }, { value: 'en-US', label: 'English' }]} />
          </Form.Item>
          {editing === 'new' && (
            <Form.Item name="password" label={t('iam.initialPwd')} extra={t('account.policy')} rules={[{ pattern: /^(?=.*[A-Za-z])(?=.*\d).{8,64}$/, message: t('account.policy') }]}>
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          )}
        </Form>
      </Drawer>

      <Modal
        title={`${t('org2.assignPosTitle')} - ${posFor ? pickName(posFor) : ''}`} open={!!posFor} onCancel={() => setPosFor(null)} width={520} destroyOnHidden
        onOk={async () => {
          const others = otherPosIds.filter((id) => id !== primaryPosId).map((id) => ({
            id, startDate: otherDates[id]?.startDate || null, endDate: otherDates[id]?.endDate || null,
          }));
          // 截止日期不能早于开始日期
          if (others.some((o) => o.startDate && o.endDate && o.endDate < o.startDate)) { message.error(t('org3.dateRangeErr')); return; }
          await run(
            () => api(`/iam/positions/assign/${posFor!.id}`, { method: 'PUT', body: { primaryId: primaryPosId ?? null, otherIds: [], others } }),
            t('org2.posAssigned'),
          );
          setPosFor(null);
        }}
      >
        <Form layout="vertical">
          <Form.Item label={t('org2.primaryPos')} extra={t('org2.primaryPosHint')}>
            <Select allowClear showSearch optionFilterProp="label" value={primaryPosId} onChange={setPrimaryPosId} options={posOptions} />
          </Form.Item>
          <Form.Item label={t('org2.otherPos')}>
            <Select mode="multiple" allowClear showSearch optionFilterProp="label" value={otherPosIds} onChange={setOtherPosIds} options={posOptions.filter((o) => o.value !== primaryPosId)} />
          </Form.Item>
          {otherPosIds.filter((id) => id !== primaryPosId).map((id) => {
            const d = otherDates[id] ?? { startDate: '', endDate: '' };
            const bad = !!d.startDate && !!d.endDate && d.endDate < d.startDate;
            const setD = (patch: Partial<{ startDate: string; endDate: string }>) => setOtherDates((m) => ({ ...m, [id]: { ...d, ...patch } }));
            return (
              <Form.Item key={id} label={posOptions.find((o) => o.value === id)?.label} validateStatus={bad ? 'error' : undefined} help={bad ? t('org3.dateRangeErr') : undefined}>
                <Space>
                  <DatePicker placeholder={t('org3.startDate')} value={d.startDate ? dayjs(d.startDate) : null} onChange={(v) => setD({ startDate: v ? v.format(DATE_FMT) : '' })} />
                  <DatePicker placeholder={t('org3.endDatePh')} value={d.endDate ? dayjs(d.endDate) : null} onChange={(v) => setD({ endDate: v ? v.format(DATE_FMT) : '' })}
                    disabledDate={(c) => !!d.startDate && c.isBefore(dayjs(d.startDate), 'day')} />
                </Space>
              </Form.Item>
            );
          })}
        </Form>
      </Modal>

      <Modal
        title={`${t('iam.assignRoles')} - ${assigning ? pickName(assigning) : ''}`} open={!!assigning} onCancel={() => setAssigning(null)} width={560}
        onOk={async () => { await run(() => api(`/iam/users/${assigning!.id}/roles`, { method: 'PUT', body: { roleIds } })); setAssigning(null); }}
      >
        <Checkbox.Group value={roleIds} onChange={(v) => setRoleIds(v as string[])} style={{ width: '100%' }}>
          <div className="w-full">
            {roles.data?.map((r) => (
              <div key={r.id} className="py-2 border-b border-gray-100">
                <Checkbox value={r.id}>
                  <b>{pickName(r)}</b> <Tag>{t(`iam.scope.${r.dataScope}`)}</Tag>
                  <div className="text-xs text-gray-500">{r.description}</div>
                </Checkbox>
              </div>
            ))}
          </div>
        </Checkbox.Group>
      </Modal>
      <Modal open={!!cardsFor} title={cardsFor ? `${t('bankcard.menu')} · ${pickName(cardsFor)} (${cardsFor.username})` : ''} footer={null} width={860} onCancel={() => setCardsFor(null)} destroyOnHidden>
        {cardsFor && <BankCardsPanel userId={cardsFor.id} defaultAccountName={cardsFor.nameEn || cardsFor.nameZh} />}
      </Modal>
      <BulkImportModal open={bulkOpen} onClose={() => setBulkOpen(false)} onDone={() => { list.reload(); orgs.reload(); }} />
    </Row>
  );
}
