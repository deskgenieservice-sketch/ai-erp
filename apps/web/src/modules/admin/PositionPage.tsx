// 岗位管理:左侧部门树,右侧该部门的岗位(编制/在编/空缺、默认角色、任职人)
// 改默认角色需安全管理员权限(system:role:assign),其余字段需组织或人事管理权限,以服务端校验为准
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Card, Col, Form, Input, InputNumber, Modal, Row, Select, Space, Switch, Table, Tag, Tree, TreeSelect } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { Named, pickName } from '../../utils/format';
import { buildOrgTree, OrgRow } from '../../utils/org';
import { useApi } from '../../utils/useApi';

export interface PositionRow extends Named {
  id: string; code: string; deptId: string; reportsToId: string | null; headcount: number | null; roleCodes: string[];
  description: string | null; isActive: boolean; sort: number; occupied: number; vacancy: number | null;
  holders: (Named & { id: string; isPrimary: boolean; startDate?: string | null; endDate?: string | null })[];
}
interface RoleLite extends Named { id: string; code: string }
interface FormValues {
  code: string; nameZh: string; nameEn: string; deptId: string; reportsToId?: string | null; headcount?: number | null;
  roleCodes?: string[]; description?: string; isActive: boolean; sort: number;
}

export default function PositionPage() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const { can } = useAuth();
  const [form] = Form.useForm<FormValues>();
  const [deptId, setDeptId] = useState('');
  const [editing, setEditing] = useState<PositionRow | 'new' | null>(null);
  const [saving, setSaving] = useState(false);

  const orgs = useApi(() => api<OrgRow[]>('/masterdata/orgs'), []);
  const positions = useApi(() => api<PositionRow[]>('/iam/positions'), []);
  const roles = useApi(() => api<RoleLite[]>('/iam/roles'), []);
  const canRole = can('system:role:assign');

  const deptTree = useMemo(() => buildOrgTree(orgs.data ?? []), [orgs.data]);
  const deptOptions = useMemo(() => buildOrgTree((orgs.data ?? []).filter((o) => o.type === 'dept' || o.type === 'company')), [orgs.data]);
  const deptName = (id: string) => pickName((orgs.data ?? []).find((o) => o.id === id));
  const all = positions.data ?? [];
  const rows = deptId ? all.filter((p) => p.deptId === deptId) : all;

  const openEdit = (p: PositionRow | 'new') => {
    setEditing(p);
    form.resetFields();
    if (p === 'new') form.setFieldsValue({ isActive: true, sort: 0, deptId: deptId || undefined });
    else form.setFieldsValue({ ...p, reportsToId: p.reportsToId ?? undefined, headcount: p.headcount ?? undefined, description: p.description ?? '' });
  };

  const submit = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const { roleCodes, ...rest } = v;
      // 无安全管理员权限时不带 roleCodes,避免服务端把「未改动」也当成越权
      const body = {
        ...rest, reportsToId: v.reportsToId ?? null, headcount: v.headcount ?? null, description: v.description?.trim() || undefined,
        ...(canRole ? { roleCodes: roleCodes ?? [] } : {}),
      };
      if (editing && editing !== 'new') await api(`/iam/positions/${editing.id}`, { method: 'PUT', body });
      else await api('/iam/positions', { method: 'POST', body });
      message.success(t('common.saved'));
      setEditing(null);
      await positions.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = (p: PositionRow) => modal.confirm({
    title: t('common.confirmDelete'), content: pickName(p), okButtonProps: { danger: true },
    onOk: async () => {
      try {
        await api(`/iam/positions/${p.id}`, { method: 'DELETE' });
        message.success(t('common.deleted'));
        await positions.reload();
      } catch (e) {
        message.error((e as ApiError).message);
      }
    },
  });

  const columns: ColumnsType<PositionRow> = [
    { title: t('org2.code'), dataIndex: 'code', width: 130 },
    { title: t('org2.name'), width: 160, render: (_, p) => pickName(p) },
    ...(deptId ? [] : [{ title: t('org2.dept'), width: 140, render: (_: unknown, p: PositionRow) => deptName(p.deptId) }]),
    { title: t('org2.reportsTo'), width: 150, render: (_, p) => (p.reportsToId ? pickName(all.find((x) => x.id === p.reportsToId)) : '-') },
    { title: t('org2.headcount'), dataIndex: 'headcount', width: 70, align: 'right', render: (v: number | null) => v ?? '-' },
    { title: t('org2.occupied'), dataIndex: 'occupied', width: 70, align: 'right' },
    { title: t('org2.vacancy'), dataIndex: 'vacancy', width: 70, align: 'right', render: (v: number | null) => (v ? <span style={{ color: '#fa541c' }}>{v}</span> : (v ?? '-')) },
    {
      title: t('org2.roleCodes'), width: 200,
      render: (_, p) => p.roleCodes.map((c) => <Tag key={c} color="blue">{pickName(roles.data?.find((r) => r.code === c)) || c}</Tag>),
    },
    {
      title: t('org2.holders'), width: 220,
      render: (_, p) => (p.holders.length
        ? p.holders.map((h) => (h.isPrimary ? <Tag key={h.id} color="processing">{pickName(h)}</Tag> : (
          // 兼岗:有截止日期显示「至 日期」,已过期置灰
          <Tag key={h.id} style={h.endDate && dayjs(h.endDate).endOf('day').isBefore(dayjs()) ? { color: '#bfbfbf' } : undefined}>
            {pickName(h)}{h.endDate ? ` ${t('org3.until')} ${dayjs(h.endDate).format('YYYY-MM-DD')}` : ''}
          </Tag>
        )))
        : <span className="text-gray-400">{t('org2.noHolders')}</span>),
    },
    { title: t('org2.active'), dataIndex: 'isActive', width: 70, render: (v: boolean) => (v ? t('common.yes') : t('common.no')) },
    {
      title: t('common.actions'), width: 130, fixed: 'right',
      render: (_, p) => (
        <Space size={0}>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(p)}>{t('common.edit')}</Button>
          <Button type="link" size="small" danger icon={<DeleteOutlined />} aria-label={t('common.delete')} onClick={() => remove(p)} />
        </Space>
      ),
    },
  ];

  const editingId = editing && editing !== 'new' ? editing.id : undefined;

  return (
    <Row gutter={12}>
      <Col xs={24} lg={6} xl={5}>
        <Card size="small" title={t('menu.orgs')} loading={orgs.loading && !orgs.data} styles={{ body: { padding: 8 } }}>
          <Tree
            blockNode defaultExpandAll key={deptTree.length}
            treeData={[{ title: t('org2.allDepts'), key: '', children: deptTree }]}
            selectedKeys={[deptId]}
            onSelect={(keys) => setDeptId(String(keys[0] ?? ''))}
          />
        </Card>
      </Col>
      <Col xs={24} lg={18} xl={19}>
        <Card
          size="small" title={deptId ? `${t('org2.posTitle')} - ${deptName(deptId)}` : t('org2.posTitle')}
          extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit('new')}>{t('org2.newPos')}</Button>}
        >
          <Table<PositionRow>
            rowKey="id" size="middle" loading={positions.loading} dataSource={rows} columns={columns} scroll={{ x: 1250 }}
            pagination={{ pageSize: 20, showTotal: (n) => `${t('common.total')} ${n}` }}
          />
        </Card>
      </Col>

      <Modal
        open={!!editing} title={editing === 'new' ? t('org2.newPos') : t('org2.editPos')} confirmLoading={saving} destroyOnHidden width={560}
        onOk={submit} onCancel={() => setEditing(null)}
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="code" label={t('org2.code')} rules={[{ required: true }]}><Input maxLength={40} /></Form.Item>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="nameZh" label={t('org2.nameZh')} rules={[{ required: true }]}><Input maxLength={60} /></Form.Item></Col>
            <Col span={12}><Form.Item name="nameEn" label={t('org2.nameEn')} rules={[{ required: true }]}><Input maxLength={100} /></Form.Item></Col>
          </Row>
          <Form.Item name="deptId" label={t('org2.dept')} rules={[{ required: true }]}>
            <TreeSelect treeData={deptOptions} treeDefaultExpandAll showSearch treeNodeFilterProp="title" />
          </Form.Item>
          <Form.Item name="reportsToId" label={t('org2.reportsTo')}>
            <Select
              allowClear showSearch optionFilterProp="label" placeholder={t('org2.noReportsTo')}
              options={all.filter((p) => p.id !== editingId).map((p) => ({ value: p.id, label: `${pickName(p)} · ${deptName(p.deptId)}` }))}
            />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="headcount" label={t('org2.headcount')}><InputNumber min={0} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="sort" label={t('org2.sort')}><InputNumber precision={0} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Form.Item name="roleCodes" label={t('org2.roleCodes')} extra={canRole ? t('org2.roleCodesHint') : t('iam.noAssignPerm')}>
            <Select
              mode="multiple" allowClear showSearch optionFilterProp="label" disabled={!canRole}
              options={(roles.data ?? []).map((r) => ({ value: r.code, label: `${pickName(r)} (${r.code})` }))}
            />
          </Form.Item>
          <Form.Item name="description" label={t('org2.description')}><Input.TextArea rows={2} maxLength={200} /></Form.Item>
          <Form.Item name="isActive" label={t('org2.active')} valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Modal>
    </Row>
  );
}
