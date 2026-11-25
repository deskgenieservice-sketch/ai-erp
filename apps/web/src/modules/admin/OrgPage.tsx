// 组织架构:左树右详情,支持新增公司/下级、编辑、删除
import { ApartmentOutlined, BankOutlined, DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Card, Checkbox, Descriptions, Empty, Form, Input, InputNumber, Modal, Radio, Select, Space, Tag, Tree, TreeSelect } from 'antd';
import type { DataNode } from 'antd/es/tree';
import type { TreeSelectProps } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { pickName } from '../../utils/format';
import { userLabel } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface Org {
  id: string; code: string; nameZh: string; nameEn: string; type: 'company' | 'dept';
  parentId: string | null; leaderId: string | null; sort: number; userCount: number; industries?: string[]; country?: string | null;
}
interface UserLite { id: string; username: string; nameZh: string; nameEn: string; deptId?: string | null; position?: string | null }
interface FormValues { code: string; nameZh: string; nameEn: string; type: 'company' | 'dept'; parentId?: string | null; leaderId?: string | null; sort: number; industries?: string[]; country?: string }

// 可开通的行业
const INDUSTRIES = ['engineering', 'trade', 'manufacturing', 'retail', 'catering', 'hospitality', 'logistics'] as const;

export default function OrgPage() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const { data: orgs = [], loading, reload } = useApi(() => api<Org[]>('/iam/orgs'), []);
  const { data: users = [] } = useApi(() => api<UserLite[]>('/masterdata/users'), []);
  const [selectedId, setSelectedId] = useState<string>();
  // editing: null=关闭;{ id } 为编辑;否则为新增(带默认上级/类型)
  const [editing, setEditing] = useState<{ id?: string; parentId?: string | null; type: 'company' | 'dept' } | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<FormValues>();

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
              {o.type === 'company' && (o.industries ?? []).map((k) => <Tag key={k} className="ml-1">{t(`org3.industry_${k}`)}</Tag>)}
            </span>
          ),
          children: build(o.id),
        }));
    return build(null);
  }, [orgs, byId, t]);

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
    form.resetFields();
    form.setFieldsValue({ type, parentId: parentId ?? undefined, sort: 0 });
    setEditing({ parentId, type });
  };

  const openEdit = (o: Org) => {
    form.resetFields();
    form.setFieldsValue({ code: o.code, nameZh: o.nameZh, nameEn: o.nameEn, type: o.type, parentId: o.parentId ?? undefined, leaderId: o.leaderId ?? undefined, sort: o.sort, industries: o.industries ?? [], country: o.country ?? undefined });
    setEditing({ id: o.id, type: o.type });
  };

  const submit = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      // 行业只对公司有效(部门后端会忽略,这里也不发)
      const body = { ...v, parentId: v.parentId ?? null, leaderId: v.leaderId ?? null, industries: v.type === 'company' ? (v.industries ?? []) : undefined, country: v.type === 'company' ? (v.country?.trim().toUpperCase() || null) : undefined };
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
        extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => openAdd(null, 'company')}>{t('org.addCompany')}</Button>}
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
                {(selected.industries ?? []).length ? selected.industries!.map((k) => <Tag key={k}>{t(`org3.industry_${k}`)}</Tag>) : '-'}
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
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="code" label={t('org.code')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="nameZh" label={t('org.nameZh')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="nameEn" label={t('org.nameEn')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="type" label={t('org.type')} rules={[{ required: true }]}>
            <Radio.Group options={[{ value: 'company', label: t('org.company') }, { value: 'dept', label: t('org.dept') }]} />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.type !== b.type}>
            {({ getFieldValue }) => getFieldValue('type') === 'company' && (
              <Form.Item name="industries" label={t('org3.industries')} extra={<span className="text-gray-400">{t('org3.companyHint')}</span>}>
                <Checkbox.Group options={INDUSTRIES.map((k) => ({ value: k, label: t(`org3.industry_${k}`) }))} />
              </Form.Item>
            )}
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
    </div>
  );
}
