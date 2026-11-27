// 角色权限(安全管理员):功能权限点 + 数据范围(默认 + 按资源覆盖)+ 成员
// 权限点树由后端各模块注册生成,新模块上线后这里自动出现
import { DeleteOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import {
  Alert, App, Button, Card, Col, Empty, Form, Input, InputNumber, Row, Select, Space, Table, Tabs, Tag, Tree, TreeSelect, Typography,
} from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { Named, pickName } from '../../utils/format';
import { buildOrgTree, OrgRow } from '../../utils/org';
import { useApi } from '../../utils/useApi';

type Scope = 'self' | 'dept' | 'deptTree' | 'company' | 'all' | 'custom' | 'project';

interface RoleRow extends Named {
  id: string; code: string; description: string | null; permissions: string[]; dataScope: Scope;
  dataScopes: Record<string, Scope>; customDeptIds: string[]; isSystem: boolean; sort: number; userCount: number;
  fieldPerms: Record<string, 'hidden' | 'readonly'>;
}
interface Meta {
  modules: (Named & { code: string; permissions: (Named & { code: string })[] })[];
  resources: (Named & { code: string })[];
  dataScopes: Scope[];
  fieldResources: (Named & { code: string; fields: (Named & { key: string })[] })[];
}
interface Member extends Named { id: string; username: string; dept: Named | null }

const EMPTY_ROLE: Partial<RoleRow> = { code: '', nameZh: '', nameEn: '', description: '', permissions: [], dataScope: 'self', dataScopes: {}, customDeptIds: [], fieldPerms: {}, sort: 50 };

export default function RolePage() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const roles = useApi(() => api<RoleRow[]>('/iam/roles'), []);
  const meta = useApi(() => api<Meta>('/iam/roles/meta'), []);
  const orgs = useApi(() => api<OrgRow[]>('/iam/orgs'), []);
  const [selectedId, setSelectedId] = useState<string | 'new' | null>(null);
  const [perms, setPerms] = useState<string[]>([]);
  const [overrides, setOverrides] = useState<Record<string, Scope>>({});
  const [fieldPerms, setFieldPerms] = useState<Record<string, 'hidden' | 'readonly'>>({});
  const [fieldResource, setFieldResource] = useState<string>();
  const [busy, setBusy] = useState(false);
  const scope = Form.useWatch('dataScope', form) as Scope | undefined;

  const role = selectedId && selectedId !== 'new' ? roles.data?.find((r) => r.id === selectedId) : undefined;
  const isSuper = perms.includes('*');
  const members = useApi(() => (role ? api<Member[]>(`/iam/roles/${role.id}/users`) : Promise.resolve([])), [role?.id]);
  const orgTree = useMemo(() => buildOrgTree(orgs.data ?? []), [orgs.data]);

  // 默认选中第一个角色
  useEffect(() => {
    if (!selectedId && roles.data?.length) setSelectedId(roles.data[0].id);
  }, [roles.data, selectedId]);

  // 切换角色时回填表单
  useEffect(() => {
    const r = selectedId === 'new' ? EMPTY_ROLE : role;
    if (!r) return;
    form.resetFields();
    form.setFieldsValue({ ...r, description: r.description ?? '' });
    setPerms(r.permissions ?? []);
    setOverrides(r.dataScopes ?? {});
    setFieldPerms(r.fieldPerms ?? {});
  }, [selectedId, role, form]);

  const [permKw, setPermKw] = useState('');
  // 权限树:只显示中文名(权限码放在悬停提示里);按搜索词过滤,模块下无匹配项则整组隐藏
  const permTree = useMemo(() => {
    const kw = permKw.trim().toLowerCase();
    return (meta.data?.modules ?? []).flatMap((m) => {
      const items = m.permissions.filter((p) => !kw || `${p.nameZh} ${p.nameEn}`.toLowerCase().includes(kw));
      if (!items.length) return [];
      return [{
        title: <b>{pickName(m)}</b>, key: `module:${m.code}`,
        children: items.map((p) => ({ title: <span title={p.code}>{pickName(p)}</span>, key: p.code })),
      }];
    });
  }, [meta.data, permKw]);
  // 当前可见节点的 key(含模块节点)
  const visibleKeys = useMemo(() => new Set(permTree.flatMap((m) => [m.key, ...m.children.map((c) => c.key)])), [permTree]);

  const scopeOptions = (meta.data?.dataScopes ?? []).map((s) => ({ value: s, label: t(`iam.scope.${s}`) }));

  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      const body = {
        code: v.code, nameZh: v.nameZh, nameEn: v.nameEn, description: v.description || null, sort: v.sort ?? 0,
        permissions: perms.filter((p) => !p.startsWith('module:')),
        dataScope: v.dataScope,
        dataScopes: Object.fromEntries(Object.entries(overrides).filter(([, s]) => s)),
        customDeptIds: v.customDeptIds ?? [],
        fieldPerms,
      };
      if (selectedId === 'new') {
        const r = await api<RoleRow>('/iam/roles', { body });
        await roles.reload();
        setSelectedId(r.id);
      } else {
        await api(`/iam/roles/${selectedId}`, { method: 'PUT', body });
        await roles.reload();
      }
      message.success(t('common.saved'));
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = () => modal.confirm({
    title: t('common.delete'), content: t('common.confirmDelete'), okButtonProps: { danger: true },
    onOk: async () => {
      try {
        await api(`/iam/roles/${selectedId}`, { method: 'DELETE' });
        message.success(t('common.deleted'));
        setSelectedId(null);
        await roles.reload();
      } catch (e) {
        message.error((e as ApiError).message);
      }
    },
  });

  return (
    <Row gutter={12}>
      <Col xs={24} lg={7} xl={6}>
        <Card size="small" title={t('iam.roleTitle')} extra={<Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setSelectedId('new')}>{t('iam.newRole')}</Button>}>
          {roles.data?.map((r) => (
            <div
              key={r.id}
              className="erp-app-tile px-3 py-2 mb-1 cursor-pointer"
              style={{ background: r.id === selectedId ? 'var(--erp-section-bg)' : undefined, borderLeft: `3px solid ${r.id === selectedId ? 'var(--erp-primary)' : 'transparent'}` }}
              onClick={() => setSelectedId(r.id)}
            >
              <div className="flex items-center justify-between">
                <b>{pickName(r)}</b>
                <span className="text-xs text-gray-400">{r.userCount} {t('iam.userCount')}</span>
              </div>
              <div className="text-xs mt-1">
                <Typography.Text type="secondary">{r.code}</Typography.Text>{' '}
                <Tag>{t(`iam.scope.${r.dataScope}`)}</Tag>
                {r.isSystem && <Tag color="gold">{t('iam.builtIn')}</Tag>}
              </div>
            </div>
          ))}
        </Card>
      </Col>

      <Col xs={24} lg={17} xl={18}>
        <Card
          size="small"
          title={selectedId === 'new' ? t('iam.newRole') : role ? `${t('iam.editRole')} - ${pickName(role)}` : ''}
          extra={selectedId && (
            <Space>
              {role && !role.isSystem && <Button danger icon={<DeleteOutlined />} onClick={remove}>{t('common.delete')}</Button>}
              <Button type="primary" icon={<SaveOutlined />} loading={busy} onClick={save}>{t('common.save')}</Button>
            </Space>
          )}
        >
          {!selectedId ? <Empty /> : (
            <>
              <Alert type="info" showIcon className="mb-3" title={t('iam.separationTip')} />
              <Form form={form} layout="vertical">
                <Row gutter={12}>
                  <Col xs={24} md={6}><Form.Item name="code" label={t('iam.code')} rules={[{ required: true, pattern: /^[A-Za-z0-9_-]+$/ }]}><Input disabled={role?.isSystem} /></Form.Item></Col>
                  <Col xs={24} md={7}><Form.Item name="nameZh" label={t('iam.nameZh')} rules={[{ required: true }]}><Input maxLength={60} /></Form.Item></Col>
                  <Col xs={24} md={7}><Form.Item name="nameEn" label={t('iam.nameEn')} rules={[{ required: true }]}><Input maxLength={100} /></Form.Item></Col>
                  <Col xs={24} md={4}><Form.Item name="sort" label={t('org.sort')}><InputNumber min={0} max={9999} className="w-full" /></Form.Item></Col>
                  <Col span={24}><Form.Item name="description" label={t('iam.description')}><Input maxLength={200} /></Form.Item></Col>
                </Row>

                <Tabs
                  items={[
                    {
                      key: 'func', label: t('iam.funcPerms'),
                      children: (
                        <>
                          <Typography.Paragraph type="secondary">{t('iam.permHint')}</Typography.Paragraph>
                          {isSuper ? (
                            <Alert type="warning" showIcon title={t('iam.superAll')} />
                          ) : (
                            <>
                              <Input.Search allowClear className="mb-2" style={{ maxWidth: 280 }} placeholder={t('permui.searchPermTree')} value={permKw} onChange={(e) => setPermKw(e.target.value)} />
                              <Tree
                                checkable defaultExpandAll key={`${permTree.length}:${permKw}`} treeData={permTree}
                                checkedKeys={perms}
                                onCheck={(keys) => {
                                  // 被过滤隐藏的已勾选项要保留:可见部分以回调为准,不可见部分沿用原值
                                  const visibleChecked = (Array.isArray(keys) ? keys : keys.checked).map(String);
                                  const hiddenChecked = perms.filter((k) => !visibleKeys.has(k));
                                  setPerms([...hiddenChecked, ...visibleChecked]);
                                }}
                              />
                            </>
                          )}
                        </>
                      ),
                    },
                    {
                      key: 'data', label: t('iam.dataPerms'), forceRender: true,
                      children: (
                        <>
                          <Typography.Paragraph type="secondary">{t('iam.scopeHint')}</Typography.Paragraph>
                          <Row gutter={12}>
                            <Col xs={24} md={8}>
                              <Form.Item name="dataScope" label={t('iam.defaultScope')} rules={[{ required: true }]}><Select options={scopeOptions} /></Form.Item>
                            </Col>
                            <Col xs={24} md={16}>
                              <Form.Item name="customDeptIds" label={t('iam.customDepts')} hidden={scope !== 'custom' && !Object.values(overrides).includes('custom')}>
                                <TreeSelect treeData={orgTree} multiple treeDefaultExpandAll showSearch treeNodeFilterProp="title" />
                              </Form.Item>
                            </Col>
                          </Row>
                          <div className="font-medium mb-2">{t('iam.resourceScope')}</div>
                          <Table
                            size="small" bordered pagination={false} rowKey="code" dataSource={meta.data?.resources}
                            columns={[
                              { title: t('flow.docType'), render: (_, r) => pickName(r) },
                              {
                                title: t('iam.dataPerms'), width: 260, render: (_, r) => (
                                  <Select
                                    className="w-full" allowClear placeholder={t('iam.inherit')} value={overrides[r.code]}
                                    options={scopeOptions}
                                    onChange={(v) => setOverrides((o) => ({ ...o, [r.code]: v }))}
                                  />
                                ),
                              },
                            ]}
                          />
                        </>
                      ),
                    },
                    {
                      key: 'fields', label: `${t('iam.fieldPerms')}${Object.keys(fieldPerms).length ? ` (${Object.keys(fieldPerms).length})` : ''}`,
                      children: (() => {
                        const res = meta.data?.fieldResources.find((r) => r.code === (fieldResource ?? meta.data?.fieldResources[0]?.code));
                        return (
                          <>
                            <Typography.Paragraph type="secondary">{t('iam.fieldHint')}</Typography.Paragraph>
                            <Select
                              className="mb-2" style={{ width: 260 }} value={res?.code}
                              onChange={setFieldResource}
                              options={meta.data?.fieldResources.map((r) => {
                                const n = Object.keys(fieldPerms).filter((k) => k.startsWith(`${r.code}.`)).length;
                                return { value: r.code, label: `${pickName(r)}${n ? ` (${n})` : ''}` };
                              })}
                            />
                            <Table
                              size="small" bordered pagination={false} rowKey="key" dataSource={res?.fields ?? []}
                              columns={[
                                { title: t('iam.field'), render: (_, f) => <span>{pickName(f)} <Typography.Text type="secondary" style={{ fontSize: 12 }}>{f.key}</Typography.Text></span> },
                                {
                                  title: t('iam.access'), width: 200, render: (_, f) => {
                                    const k = `${res!.code}.${f.key}`;
                                    return (
                                      <Select
                                        className="w-full" value={fieldPerms[k] ?? 'visible'}
                                        options={[{ value: 'visible', label: t('iam.fVisible') }, { value: 'readonly', label: t('iam.fReadonly') }, { value: 'hidden', label: t('iam.fHidden') }]}
                                        onChange={(v: string) => setFieldPerms((o) => {
                                          const next = { ...o };
                                          if (v === 'hidden' || v === 'readonly') next[k] = v;
                                          else delete next[k];
                                          return next;
                                        })}
                                      />
                                    );
                                  },
                                },
                              ]}
                            />
                          </>
                        );
                      })(),
                    },
                    ...(role ? [{
                      key: 'members', label: `${t('iam.members')} (${role.userCount})`,
                      children: (
                        <Table<Member>
                          size="small" rowKey="id" loading={members.loading} dataSource={members.data ?? []} pagination={false}
                          columns={[
                            { title: t('iam.username'), dataIndex: 'username' },
                            { title: t('iam.name'), render: (_, m) => pickName(m) },
                            { title: t('iam.dept'), render: (_, m) => pickName(m.dept) },
                          ]}
                        />
                      ),
                    }] : []),
                  ]}
                />
              </Form>
            </>
          )}
        </Card>
      </Col>
    </Row>
  );
}
