// 用户管理(系统管理员):新建 / 编辑 / 启用停用(须输入管理员密码,可限时)/ 重置密码 / 解锁
// 账号为 7 位数字编码:默认系统生成,VIP 员工可从 VIP 号段选号(规则见后端 iam/username.ts)
// 限时账号到期自动封存(不能登录、不收待办),数据全部保留
// 分配角色属于安全管理员职责(system:role:assign),没有该权限时按钮不显示
import { DownOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { BulkImportModal } from './BulkImportModal';
import {
  Alert, App, Badge, Button, Card, Checkbox, Col, DatePicker, Drawer, Dropdown, Form, Input, Modal, Radio, Row, Select, Space, Table, Tag, Tooltip, Tree, TreeSelect, Typography,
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
import type { SodWarning } from '../../utils/permRecommend';
import PermDetailDrawer from './PermDetailDrawer';

interface UserRow extends Named {
  id: string; username: string; email: string | null; phone: string | null; bankName?: string | null; bankAccount?: string | null; position: string | null; deptId: string | null;
  locale: string; isActive: boolean; locked: boolean; lastLoginAt: string | null;
  /** 限时启用的到期日(业务时区 YYYY-MM-DD);expired = 已过有效期(到期封存) */
  activeUntilDate?: string | null; expired?: boolean;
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
  // 权限明细抽屉
  const [detailId, setDetailId] = useState<string>();
  const [assigning, setAssigning] = useState<UserRow | null>(null);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [posFor, setPosFor] = useState<UserRow | null>(null);
  const [primaryPosId, setPrimaryPosId] = useState<string>();
  const [otherPosIds, setOtherPosIds] = useState<string[]>([]);
  const [otherDates, setOtherDates] = useState<OtherDates>({});
  const [busy, setBusy] = useState(false);
  // 启用 / 停用 / 设有效期:都要输入管理员密码
  const [activeFor, setActiveFor] = useState<{ user: UserRow; action: 'enable' | 'disable' | 'expiry' } | null>(null);
  const [activeForm] = Form.useForm();
  const [vip, setVip] = useState<{ free: string[]; min: string; max: string } | null>(null);
  const accountMode = Form.useWatch('accountMode', form);

  const orgs = useApi(() => api<OrgRow[]>('/iam/orgs'), []);
  const roles = useApi(() => api<RoleRow[]>('/iam/roles'), []);
  const positions = useApi(() => api<PositionLite[]>('/iam/positions'), []);
  const list = useApi(() => api<Paged<UserRow>>('/iam/users', { query }), [JSON.stringify(query)]);
  const tree = useMemo(() => buildOrgTree(orgs.data ?? []), [orgs.data]);
  const canAssign = can('system:role:assign');
  const deptNameOf = (id: string) => pickName(orgs.data?.find((o) => o.id === id));
  const posOptions = (positions.data ?? []).filter((p) => p.isActive).map((p) => ({ value: p.id, label: `${pickName(p)} · ${deptNameOf(p.deptId)}` }));

  const showTempPassword = (pwd: string, username?: string) => modal.info({
    title: t('iam.tempPwdTitle'),
    content: (
      <div>
        {username && <Typography.Paragraph copyable={{ text: username }} className="!mb-0 !mt-2">{t('usr.createdAccount', { u: username })}</Typography.Paragraph>}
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
    else {
      form.setFieldsValue({ locale: 'zh-CN', deptId: query.deptId || undefined, accountMode: 'auto' });
      // VIP 空号(选号用)
      api<{ free: string[] }>('/iam/users/vip-codes').then((r) => setVip({ free: r.free, min: '1000000', max: '1000099' })).catch(() => setVip(null));
    }
  };

  const saveUser = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      if (editing === 'new') {
        const { accountMode: mode, ...body } = v;
        const r = await api<{ id: string; username: string; tempPassword?: string }>('/iam/users', {
          body: { ...body, username: mode === 'vip' ? v.username : undefined, password: v.password || undefined },
        });
        if (r.tempPassword) showTempPassword(r.tempPassword, r.username);
        else modal.success({ title: t('common.saved'), content: t('usr.createdAccount', { u: r.username }) });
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

  const status = (u: UserRow) => {
    if (u.expired) return <Tooltip title={t('usr.untilShort', { d: u.activeUntilDate })}><Badge status="warning" text={t('usr.expired')} /></Tooltip>;
    if (!u.isActive) return <Badge status="default" text={t('iam.inactive')} />;
    if (u.locked) return <Badge status="error" text={t('iam.locked')} />;
    return <><Badge status="success" text={t('iam.active')} />{u.activeUntilDate && sub(t('usr.untilShort', { d: u.activeUntilDate }))}</>;
  };

  /** 启用 / 停用 / 设有效期:校验管理员密码后提交 */
  const submitActive = async () => {
    if (!activeFor) return;
    const v = await activeForm.validateFields();
    const isActive = activeFor.action !== 'disable';
    try {
      const r = await api<{ leaderOf: string[] }>(`/iam/users/${activeFor.user.id}/active`, {
        method: 'PUT',
        body: { isActive, password: v.password, activeUntil: isActive && v.term === 'until' ? (v.until as dayjs.Dayjs).format(DATE_FMT) : null },
      });
      message.success(t(activeFor.action === 'disable' ? 'usr.disabledOk' : activeFor.action === 'expiry' ? 'usr.expirySaved' : 'usr.enabledOk'));
      if (r.leaderOf?.length) modal.warning({ title: t('iam.disable'), content: `${t('iam.leaderOfWarn')} ${r.leaderOf.join('、')}` });
      setActiveFor(null);
      await list.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };
  const openActive = (user: UserRow, action: 'enable' | 'disable' | 'expiry') => {
    activeForm.resetFields();
    activeForm.setFieldsValue({ term: user.activeUntilDate && !user.expired ? 'until' : 'forever', until: user.activeUntilDate && !user.expired ? dayjs(user.activeUntilDate) : undefined });
    setActiveFor({ user, action });
  };

  const openPositions = (u: UserRow) => {
    setPosFor(u);
    setPrimaryPosId(u.positions?.find((p) => p.isPrimary)?.id);
    const others = (u.positions ?? []).filter((p) => !p.isPrimary);
    setOtherPosIds(others.map((p) => p.id));
    setOtherDates(Object.fromEntries(others.map((p) => [p.id, { startDate: toDay(p.startDate), endDate: toDay(p.endDate) }])));
  };
  const confirmReset = (u: UserRow) => modal.confirm({
    title: t('iam.resetPwd'), content: t('iam.confirmReset'),
    onOk: async () => { try { showTempPassword((await api<{ tempPassword: string }>(`/iam/users/${u.id}/reset-password`, { method: 'POST' })).tempPassword); } catch (e) { message.error((e as ApiError).message); } },
  });
  const sub = (text: string | null | undefined) => (text ? <div style={{ fontSize: 12, color: '#8c8c8c', lineHeight: '18px' }}>{text}</div> : null);

  // 紧凑布局:姓名 / 账号、部门 / 兼职、岗位 / 职务各合成一列;操作只露常用的,其余收进「更多」
  const columns: ColumnsType<UserRow> = [
    { title: t('usr.name'), width: 100, fixed: 'left', render: (_, u) => <span style={{ fontWeight: 500 }}>{pickName(u)}</span> },
    { title: t('usr.account'), dataIndex: 'username', width: 96, render: (v: string) => <Typography.Text copyable={{ text: v, tooltips: false }} style={{ fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 13 }}>{v}</Typography.Text> },
    { title: t('iam.status'), width: 92, render: (_, u) => status(u) },
    {
      title: t('iam.dept'), width: 140,
      render: (_, u) => (
        <>
          <div>{pickName(u.dept)}{u.isPartTime && <Tag className="!ml-1 !mr-0">{t('iam.partTimeTagShort')}</Tag>}</div>
          {u.partTimeDepts.length > 0 && (
            <Tooltip title={`${t('iam.partTimeDepts')}:${u.partTimeDepts.map((d) => pickName(d)).join('、')}`}>
              {sub(`${t('iam.partTimeTagShort')}:${u.partTimeDepts.map((d) => pickName(d)).join('、')}`)}
            </Tooltip>
          )}
        </>
      ),
    },
    {
      title: `${t('org2.userPositions')} / ${t('iam.position')}`, width: 150,
      render: (_, u) => (
        <>
          <div className="flex flex-wrap gap-1">
            {(u.positions ?? []).map((p) => (p.isPrimary
              ? <Tag key={p.id} color="processing" className="!m-0"><b>{pickName(p)}</b></Tag>
              : (
                // 兼岗:有截止日期显示「至 日期」,已过期置灰
                <Tag key={p.id} className="!m-0" style={{ color: p.endDate && dayjs(p.endDate).endOf('day').isBefore(dayjs()) ? '#bfbfbf' : '#8c8c8c' }}>
                  {pickName(p)}{p.endDate ? ` ${t('org3.until')} ${toDay(p.endDate)}` : ''}
                </Tag>
              )))}
          </div>
          {sub(u.position)}
        </>
      ),
    },
    {
      // 必须给宽度:横向滚动时没宽度的列会被挤成 0,标签溢出压到相邻列上
      title: t('iam.roles'), width: 170,
      render: (_, u) => (
        <div className="flex flex-wrap gap-1">
          {u.roles.map((r) => (r.source === 'position'
            ? <Tooltip key={r.id} title={t('org2.roleFromPos')}><Tag color="purple" className="!m-0">{pickName(r)}</Tag></Tooltip>
            : <Tag key={r.id} color="blue" className="!m-0">{pickName(r)}</Tag>))}
        </div>
      ),
    },
    {
      // 只显示日期,具体时间悬停可见(列宽省出来,常见屏宽下表格不用横向滚动)
      title: t('iam.lastLogin'), width: 104,
      render: (_, u) => (u.lastLoginAt ? <Tooltip title={dateTime(u.lastLoginAt)}>{dayjs(u.lastLoginAt).format('YYYY-MM-DD')}</Tooltip> : <span style={{ color: '#bfbfbf' }}>-</span>),
    },
    {
      title: t('common.actions'), width: 190, fixed: 'right', render: (_, u) => (
        <Space size={0}>
          <Button type="link" size="small" className="!px-1" onClick={() => openEdit(u)}>{t('common.edit')}</Button>
          <Button type="link" size="small" className="!px-1" onClick={() => setDetailId(u.id)}>{t('permui.detail')}</Button>
          {/* 启用 / 停用提到外面(须输入管理员密码);到期封存的账号重新启用时可再设有效期 */}
          {u.isActive && !u.expired
            ? <Button type="link" size="small" danger className="!px-1" onClick={() => openActive(u, 'disable')}>{t('iam.disable')}</Button>
            : <Button type="link" size="small" className="!px-1" onClick={() => openActive(u, 'enable')}>{t('iam.enable')}</Button>}
          {u.locked && <Button type="link" size="small" className="!px-1" onClick={() => run(() => api(`/iam/users/${u.id}/unlock`, { method: 'POST' }))}>{t('iam.unlock')}</Button>}
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                ...(canAssign ? [{ key: 'roles', label: t('iam.assignRoles'), onClick: () => { setAssigning(u); setRoleIds(u.roles.map((r) => r.id)); } }] : []),
                ...(u.isActive && !u.expired ? [{ key: 'expiry', label: t('usr.setExpiry'), onClick: () => openActive(u, 'expiry') }] : []),
                { key: 'pos', label: t('org2.assignPos'), onClick: () => openPositions(u) },
                { key: 'card', label: t('bankcard.menu'), onClick: () => setCardsFor(u) },
                { key: 'reset', label: t('iam.resetPwd'), onClick: () => confirmReset(u) },
              ],
            }}
          >
            <Button type="link" size="small" className="!px-1">{t('common.more')} <DownOutlined style={{ fontSize: 10 }} /></Button>
          </Dropdown>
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
              options={[{ value: 'active', label: t('iam.active') }, { value: 'inactive', label: t('iam.inactive') }, { value: 'expired', label: t('usr.expired') }, { value: 'locked', label: t('iam.locked') }]} />
            <Button type="primary" onClick={() => setQuery({ ...query, keyword, page: 1 })}>{t('common.search')}</Button>
            <Button icon={<ReloadOutlined />} onClick={() => list.reload()}>{t('common.refresh')}</Button>
          </Space>
          <Table<UserRow>
            rowKey="id" size="small" loading={list.loading} dataSource={list.data?.items} columns={columns} scroll={{ x: 'max-content' }}
            pagination={{ current: query.page, pageSize: query.pageSize, total: list.data?.total, showSizeChanger: true, onChange: (page, pageSize) => setQuery({ ...query, page, pageSize }), showTotal: (n) => `${t('common.total')} ${n}` }}
          />
        </Card>
      </Col>

      <Modal
        open={!!activeFor} onCancel={() => setActiveFor(null)} onOk={submitActive} destroyOnHidden
        title={activeFor && `${t(activeFor.action === 'disable' ? 'usr.disableTitle' : activeFor.action === 'expiry' ? 'usr.expiryTitle' : 'usr.enableTitle')} · ${pickName(activeFor.user)}(${activeFor.user.username})`}
        okText={activeFor?.action === 'disable' ? t('iam.disable') : t('common.ok')} okButtonProps={{ danger: activeFor?.action === 'disable' }}
      >
        <Form form={activeForm} layout="vertical" className="mt-3" onFinish={submitActive}>
          {activeFor?.action === 'disable' ? (
            <Alert type="warning" showIcon className="mb-4" title={t('usr.disableWarn')} />
          ) : (
            <>
              <Form.Item name="term" label={t('usr.term')}>
                <Radio.Group options={[{ value: 'forever', label: t('usr.forever') }, { value: 'until', label: t('usr.until') }]} />
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.term !== b.term}>
                {({ getFieldValue }) => getFieldValue('term') === 'until' && (
                  <Form.Item name="until" rules={[{ required: true, message: t('usr.pickDate') }]} extra={t('usr.untilHint')}>
                    <DatePicker style={{ width: 200 }} disabledDate={(d) => d.isBefore(dayjs(), 'day')} />
                  </Form.Item>
                )}
              </Form.Item>
            </>
          )}
          <Form.Item name="password" label={t('usr.adminPwd')} extra={t('usr.adminPwdHint')} rules={[{ required: true, message: t('usr.adminPwdHint') }]}>
            <Input.Password autoComplete="current-password" autoFocus />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={editing === 'new' ? t('iam.newUser') : t('iam.editUser')} open={!!editing} onClose={() => setEditing(null)} size={480}
        extra={<Button type="primary" loading={busy} onClick={saveUser}>{t('common.save')}</Button>}
      >
        <Form form={form} layout="vertical">
          {editing === 'new' ? (
            <>
              <Form.Item name="accountMode" label={t('usr.accountMode')} extra={accountMode === 'vip' ? (vip ? t('usr.vipHint', { min: vip.min, max: vip.max, n: vip.free.length }) : '') : t('usr.autoHint')}>
                <Radio.Group options={[{ value: 'auto', label: t('usr.autoCode') }, { value: 'vip', label: t('usr.vipCode') }]} />
              </Form.Item>
              {accountMode === 'vip' && (
                <Form.Item name="username" rules={[{ required: true, message: t('usr.vipPick') }]}>
                  <Select showSearch placeholder={t('usr.vipPick')} options={(vip?.free ?? []).map((c) => ({ value: c, label: c }))} />
                </Form.Item>
              )}
            </>
          ) : (
            <Form.Item name="username" label={t('usr.account')}>
              <Input disabled />
            </Form.Item>
          )}
          <Row gutter={12}>
            <Col span={12}><Form.Item name="nameZh" label={t('iam.nameZh')} rules={[{ required: true }]}><Input maxLength={60} /></Form.Item></Col>
            <Col span={12}><Form.Item name="nameEn" label={t('iam.nameEn')}><Input maxLength={100} placeholder={t('setup.enOptional')} /></Form.Item></Col>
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
        onOk={async () => {
          await run(async () => {
            const r = await api<{ warnings?: SodWarning[] }>(`/iam/users/${assigning!.id}/roles`, { method: 'PUT', body: { roleIds } });
            // 职责冲突提醒(不阻止保存)
            if (r?.warnings?.length) {
              modal.warning({ title: t('permui.sodTitle'), content: <ul className="pl-4 m-0">{r.warnings.map((w, i) => <li key={i}>{`${w.name}:${pickName(w)}`}</li>)}</ul> });
            }
          });
          setAssigning(null);
        }}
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
      <PermDetailDrawer userId={detailId} onClose={() => setDetailId(undefined)} />
      <BulkImportModal open={bulkOpen} onClose={() => setBulkOpen(false)} onDone={() => { list.reload(); orgs.reload(); }} />
    </Row>
  );
}
