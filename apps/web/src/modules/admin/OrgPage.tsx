// 组织架构:左树右详情,支持新增公司(向导)/下级部门、编辑、删除;公司可调整业务模块
import { ApartmentOutlined, BankOutlined, DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Card, Checkbox, Descriptions, Empty, Form, Input, InputNumber, Modal, Radio, Select, Space, Tag, Tree, TreeSelect, Typography } from 'antd';
import type { DataNode } from 'antd/es/tree';
import type { TreeSelectProps } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { pickName } from '../../utils/format';
import { userLabel } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { modulesForIndustries, useBizCatalog } from '../../utils/bizModules';
import CompanyWizard from './CompanyWizard';
import ModulePicker from './ModulePicker';

interface Org {
  id: string; code: string; nameZh: string; nameEn: string; type: 'company' | 'dept';
  parentId: string | null; leaderId: string | null; sort: number; userCount: number; industries?: string[]; modules?: string[]; country?: string | null;
}
interface UserLite { id: string; username: string; nameZh: string; nameEn: string; deptId?: string | null; position?: string | null }
interface FormValues { code: string; nameZh: string; nameEn: string; type: 'company' | 'dept'; parentId?: string | null; leaderId?: string | null; sort: number; country?: string }

export default function OrgPage() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const { reloadMe } = useAuth();
  const { data: orgs = [], loading, reload } = useApi(() => api<Org[]>('/iam/orgs'), []);
  const { data: users = [] } = useApi(() => api<UserLite[]>('/masterdata/users'), []);
  const [selectedId, setSelectedId] = useState<string>();
  // editing: null=关闭;{ id } 为编辑;否则为新增(带默认上级/类型)
  const [editing, setEditing] = useState<{ id?: string; parentId?: string | null; type: 'company' | 'dept' } | null>(null);
  // 弹窗表单的初始值:弹窗关闭时表单已卸载(destroyOnHidden),打开前 setFieldsValue 会丢,改走 initialValues
  const [formInit, setFormInit] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<FormValues>();
  const { data: catalog } = useBizCatalog();
  const [wizard, setWizard] = useState(false);
  // 调整业务模块:{ industries, modules } 为编辑中的值
  const [modEdit, setModEdit] = useState<{ industries: string[]; modules: string[] } | null>(null);
  const industryName = (k: string) => pickName(catalog?.industries.find((x) => x.key === k)) || k;
  const moduleName = (k: string) => pickName(catalog?.modules.find((x) => x.key === k)) || k;

  const byId = useMemo(() => new Map(orgs.map((o) => [o.id, o])), [orgs]);
  const selected = selectedId ? byId.get(selectedId) : undefined;
  const leader = selected?.leaderId ? users.find((u) => u.id === selected.leaderId) : undefined;

  // 平铺数组按 parentId 组装成树;父节点不存在时当作顶级
  const treeData = useMemo(() => {
    const build = (parentId: string | null): DataNode[] =>
      orgs
        .filter((o) => (o.parentId && byId.has(o.parentId) ? o.parentId : null) === parentId)
        .sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code))
        .map((o) => ({
          key: o.id,
          icon: o.type === 'company' ? <BankOutlined /> : <ApartmentOutlined />,
          title: (
            <span>
              {`${pickName(o)} (${o.userCount})`}
              {o.type === 'company' && (o.industries ?? []).map((k) => <Tag key={k} className="ml-1">{industryName(k)}</Tag>)}
            </span>
          ),
          children: build(o.id),
        }));
    return build(null);
  }, [orgs, byId, catalog]);

  // 上级下拉:同样的树结构;编辑时排除自己及其下级,避免成环
  const parentOptions = useMemo(() => {
    const banned = new Set<string>();
    if (editing?.id) {
      const collect = (id: string) => { banned.add(id); orgs.filter((o) => o.parentId === id).forEach((o) => collect(o.id)); };
      collect(editing.id);
    }
    const build = (parentId: string | null): NonNullable<TreeSelectProps['treeData']> =>
      orgs
        .filter((o) => !banned.has(o.id) && (o.parentId && byId.has(o.parentId) ? o.parentId : null) === parentId)
        .sort((a, b) => a.sort - b.sort)
        .map((o) => ({ value: o.id, title: pickName(o), children: build(o.id) }));
    return build(null);
  }, [orgs, byId, editing]);

  const openAdd = (parentId: string | null, type: 'company' | 'dept') => {
    setFormInit({ type, parentId: parentId ?? undefined, sort: 0 });
    setEditing({ parentId, type });
  };

  const openEdit = (o: Org) => {
    setFormInit({ code: o.code, nameZh: o.nameZh, nameEn: o.nameEn, type: o.type, parentId: o.parentId ?? undefined, leaderId: o.leaderId ?? undefined, sort: o.sort, country: o.country ?? undefined });
    setEditing({ id: o.id, type: o.type });
  };

  const submit = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      // 行业 / 模块在「业务模块」里调整,这里原样带回行业(不传模块 = 后端保持不变)
      const orig = editing?.id ? byId.get(editing.id) : undefined;
      const body = { ...v, parentId: v.parentId ?? null, leaderId: v.leaderId ?? null, industries: v.type === 'company' ? (orig?.industries ?? []) : undefined, country: v.type === 'company' ? (v.country?.trim().toUpperCase() || null) : undefined };
      if (editing?.id) await api(`/iam/orgs/${editing.id}`, { method: 'PUT', body });
      else await api('/iam/orgs', { method: 'POST', body });
      message.success(t('common.saved'));
      setEditing(null);
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const saveModules = async () => {
    if (!selected || !modEdit) return;
    setSaving(true);
    try {
      const { id: _id, userCount: _c, ...rest } = selected;
      await api(`/iam/orgs/${selected.id}`, { method: 'PUT', body: { ...rest, industries: modEdit.industries, modules: modEdit.modules } });
      message.success(t('common.saved'));
      setModEdit(null);
      await Promise.all([reload(), reloadMe()]);
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = (o: Org) => {
    modal.confirm({
      title: t('common.confirmDelete'),
      content: pickName(o),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api(`/iam/orgs/${o.id}`, { method: 'DELETE' });
          message.success(t('common.deleted'));
          setSelectedId(undefined);
          await reload();
        } catch (e) {
          message.error((e as ApiError).message);
        }
      },
    });
  };

  return (
    <div className="flex flex-col gap-3 lg:flex-row">
      <Card
        size="small"
        className="lg:w-96"
        title={t('org.tree')}
        loading={loading}
        extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => setWizard(true)}>{t('org.addCompany')}</Button>}
      >
        {treeData.length === 0 ? (
          <Empty description={t('org.empty')} />
        ) : (
          <Tree
            showIcon
            blockNode
            // 数据加载完成后才渲染,保证 defaultExpandAll 生效
            defaultExpandAll
            treeData={treeData}
            selectedKeys={selectedId ? [selectedId] : []}
            onSelect={(keys) => setSelectedId(keys[0] as string | undefined)}
          />
        )}
      </Card>

      <Card
        size="small"
        className="flex-1"
        title={selected ? pickName(selected) : t('org.tree')}
        extra={selected && (
          <Space>
            <Button icon={<PlusOutlined />} onClick={() => openAdd(selected.id, 'dept')}>{t('org.addChild')}</Button>
            <Button icon={<EditOutlined />} onClick={() => openEdit(selected)}>{t('common.edit')}</Button>
            <Button danger icon={<DeleteOutlined />} onClick={() => remove(selected)}>{t('common.delete')}</Button>
          </Space>
        )}
      >
        {selected ? (
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label={t('org.code')}>{selected.code}</Descriptions.Item>
            <Descriptions.Item label={t('org.nameZh')}>{selected.nameZh}</Descriptions.Item>
            <Descriptions.Item label={t('org.nameEn')}>{selected.nameEn}</Descriptions.Item>
            <Descriptions.Item label={t('org.type')}>{selected.type === 'company' ? t('org.company') : t('org.dept')}</Descriptions.Item>
            {selected.type === 'company' && (
              <Descriptions.Item label={t('org3.industries')}>
                {(selected.industries ?? []).length ? selected.industries!.map((k) => <Tag key={k}>{industryName(k)}</Tag>) : '-'}
              </Descriptions.Item>
            )}
            {selected.type === 'company' && (
              <Descriptions.Item label={t('bizmod.modules')}>
                <div className="flex flex-wrap items-center gap-1">
                  {(selected.modules ?? []).length ? (catalog ? catalog.modules.map((m) => m.key).filter((k) => selected.modules!.includes(k)) : selected.modules!).map((k) => <Tag key={k} color="blue">{moduleName(k)}</Tag>) : <span className="text-gray-400">{t('bizmod.coreOnly')}</span>}
                  <Button size="small" type="link" disabled={!catalog} onClick={() => setModEdit({ industries: selected.industries ?? [], modules: selected.modules ?? [] })}>{t('bizmod.adjust')}</Button>
                </div>
              </Descriptions.Item>
            )}
            <Descriptions.Item label={t('org.parent')}>{selected.parentId ? pickName(byId.get(selected.parentId)) : '-'}</Descriptions.Item>
            <Descriptions.Item label={t('org.leader')}>{leader ? pickName(leader) : '-'}</Descriptions.Item>
            <Descriptions.Item label={t('org.userCount')}>{selected.userCount}</Descriptions.Item>
          </Descriptions>
        ) : (
          <Empty description={t('org.selectHint')} />
        )}
      </Card>

      <Modal
        open={!!editing}
        title={editing?.id ? t('org.editTitle') : t('org.addTitle')}
        confirmLoading={saving}
        destroyOnHidden
        onOk={submit}
        onCancel={() => setEditing(null)}
      >
        <Form form={form} layout="vertical" preserve={false} initialValues={formInit}>
          {/* 编码不填 = 按编码规则自动生成(部门 DP001 起);英文名不填 = 用中文名 */}
          <Form.Item name="code" label={t('org.code')}><Input placeholder={t('setup.codeAuto')} /></Form.Item>
          <Form.Item name="nameZh" label={t('org.nameZh')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="nameEn" label={t('org.nameEn')}><Input placeholder={t('setup.enOptional')} /></Form.Item>
          {/* 新建只建部门(公司走向导);编辑时可改类型 */}
          <Form.Item name="type" label={t('org.type')} rules={[{ required: true }]} hidden={!editing?.id}>
            <Radio.Group options={[{ value: 'company', label: t('org.company') }, { value: 'dept', label: t('org.dept') }]} />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.type !== b.type}>
            {({ getFieldValue }) => getFieldValue('type') === 'company' && (
              <Form.Item
                name="country" label={t('org3.country')} extra={<span className="text-gray-400">{t('org3.countryHint')}</span>}
                normalize={(v) => (typeof v === 'string' ? v.toUpperCase() : v)} rules={[{ pattern: /^[A-Z]{2}$/, message: t('org3.countryFmt') }]}
              >
                <Input allowClear maxLength={2} placeholder="CN" style={{ width: 120 }} />
              </Form.Item>
            )}
          </Form.Item>
          <Form.Item name="parentId" label={t('org.parent')}>
            <TreeSelect allowClear showSearch treeDefaultExpandAll treeNodeFilterProp="title" placeholder={t('org.noParent')} treeData={parentOptions} />
          </Form.Item>
          <Form.Item name="leaderId" label={t('org.leader')}>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              options={users.map((u) => ({ value: u.id, label: userLabel(u) }))}
            />
          </Form.Item>
          <Form.Item name="sort" label={t('org.sort')}><InputNumber style={{ width: '100%' }} /></Form.Item>
        </Form>
      </Modal>

      <CompanyWizard
        open={wizard}
        catalog={catalog}
        parentOptions={parentOptions}
        onClose={() => setWizard(false)}
        onCreated={async (id) => { setWizard(false); await reload(); setSelectedId(id); }}
      />

      <Modal
        open={!!modEdit}
        title={`${t('bizmod.adjustTitle')} · ${selected ? pickName(selected) : ''}`}
        width={900}
        confirmLoading={saving}
        destroyOnHidden
        onOk={saveModules}
        onCancel={() => setModEdit(null)}
      >
        {modEdit && catalog && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span>{t('org3.industries')}:</span>
              <Checkbox.Group
                value={modEdit.industries}
                options={catalog.industries.map((i) => ({ value: i.key, label: pickName(i) }))}
                onChange={(v) => setModEdit({ ...modEdit, industries: v as string[] })}
              />
              <Button size="small" onClick={() => setModEdit({ ...modEdit, modules: modulesForIndustries(catalog, modEdit.industries) })}>{t('bizmod.reRecommend')}</Button>
            </div>
            <Typography.Paragraph type="secondary">{t('bizmod.offHint')}</Typography.Paragraph>
            <ModulePicker
              catalog={catalog}
              value={modEdit.modules}
              onChange={(modules) => setModEdit({ ...modEdit, modules })}
              recommended={modulesForIndustries(catalog, modEdit.industries)}
            />
          </>
        )}
      </Modal>
    </div>
  );
}
