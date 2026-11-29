// 自定义字段:管理员给某种单据加表头字段(如采购订单加「船名」),不改代码。
// 加上后自动出现在该单据的表单、列表(勾选「列表显示」时)、导出、打印、全局搜索;数字 / 金额 / 下拉 / 是否 可作审批条件。
// 字段类型建好后不能改;不用了就停用(历史数据保留,不删除)
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Form, Input, InputNumber, Modal, Radio, Select, Space, Switch, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { pickName } from '../../utils/format';
import { useApi } from '../../utils/useApi';

type CfType = 'text' | 'textarea' | 'number' | 'money' | 'date' | 'select' | 'boolean';
const TYPES: CfType[] = ['text', 'textarea', 'number', 'money', 'date', 'select', 'boolean'];

interface DocTypeRow { code: string; nameZh: string; nameEn: string }
interface CfRow {
  id: string; docType: string; key: string; labelZh: string; labelEn: string; type: CfType;
  options: string[]; required: boolean; showInList: boolean; sort: number; active: boolean;
  section: string; afterKey: string | null; span: 6 | 12 | 24;
}
interface CfForm {
  labelZh: string; labelEn: string; type: CfType; options?: string[]; required: boolean; showInList: boolean; sort: number;
  section: string; afterKey?: string; span: 6 | 12 | 24;
}
/** 单据的区块与各区块现有字段(选位置用) */
interface Layout { sections: { key: string; titleZh: string; titleEn: string }[]; fields: { key: string; labelZh: string; labelEn: string; section: string }[] }
const SPANS = [6, 12, 24] as const;

export default function CustomFieldsPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const types = useApi(() => api<DocTypeRow[]>('/custom-fields/doc-types'), []);
  const [docType, setDocType] = useState<string>();
  const list = useApi(() => (docType ? api<CfRow[]>('/custom-fields', { query: { docType } }) : Promise.resolve([] as CfRow[])), [docType]);
  // 加 / 改字段后重新取,新字段也能被选作「排在其后」
  const layout = useApi(() => (docType ? api<Layout>('/custom-fields/layout', { query: { docType } }) : Promise.resolve(undefined)), [docType, list.data]);
  const [editing, setEditing] = useState<CfRow | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<CfForm>();
  const type = Form.useWatch('type', form);
  const section = Form.useWatch('section', form);
  const sectionTitle = (key: string) => { const s = layout.data?.sections.find((x) => x.key === key); return s ? pickName({ nameZh: s.titleZh, nameEn: s.titleEn }) : key; };
  const fieldLabel = (key: string) => { const f = layout.data?.fields.find((x) => x.key === key); return f ? pickName({ nameZh: f.labelZh, nameEn: f.labelEn }) : key; };

  const open = (row: CfRow | 'new') => {
    setEditing(row);
    form.resetFields();
    form.setFieldsValue(row === 'new'
      ? { type: 'text', required: false, showInList: false, sort: ((list.data ?? []).length + 1) * 10, options: [], section: 'custom', afterKey: undefined, span: 6 }
      : {
        labelZh: row.labelZh, labelEn: row.labelEn, type: row.type, options: row.options, required: row.required, showInList: row.showInList, sort: row.sort,
        section: row.section, afterKey: row.afterKey ?? undefined, span: row.span,
      });
  };

  const fail = (e: unknown) => { if (e instanceof ApiError) message.error(e.message); };

  const save = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const body = {
        labelZh: v.labelZh.trim(), labelEn: v.labelEn.trim(), options: v.type === 'select' ? v.options ?? [] : [], required: v.required, showInList: v.showInList, sort: v.sort,
        section: v.section, afterKey: v.afterKey ?? null, span: v.span,
      };
      if (editing === 'new') await api('/custom-fields', { method: 'POST', body: { ...body, docType, type: v.type } });
      else if (editing) await api(`/custom-fields/${editing.id}`, { method: 'PUT', body });
      message.success(t('common.saved'));
      setEditing(null);
      await list.reload();
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (row: CfRow) => {
    try {
      await api(`/custom-fields/${row.id}`, { method: 'PUT', body: { active: !row.active } });
      await list.reload();
    } catch (e) {
      fail(e);
    }
  };

  const columns: ColumnsType<CfRow> = [
    { title: t('cfield.labelZh'), dataIndex: 'labelZh', width: 160 },
    { title: t('cfield.labelEn'), dataIndex: 'labelEn', width: 160 },
    { title: t('cfield.type'), dataIndex: 'type', width: 100, render: (v: CfType) => t(`cfield.types.${v}`) },
    { title: t('cfield.options'), dataIndex: 'options', render: (v: string[]) => v.map((o) => <Tag key={o}>{o}</Tag>) },
    {
      title: t('cfield.position'), width: 220,
      render: (_, r) => `${sectionTitle(r.section)} · ${r.afterKey ? t('cfield.afterField', { name: fieldLabel(r.afterKey) }) : t('cfield.atEnd')} · ${t(`cfield.spans.${r.span}`)}`,
    },
    { title: t('cfield.required'), dataIndex: 'required', width: 80, render: (v: boolean) => (v ? t('common.yes') : t('common.no')) },
    { title: t('cfield.showInList'), dataIndex: 'showInList', width: 90, render: (v: boolean) => (v ? t('common.yes') : t('common.no')) },
    { title: t('cfield.sort'), dataIndex: 'sort', width: 70 },
    { title: t('common.status'), dataIndex: 'active', width: 80, render: (v: boolean) => (v ? <Tag color="green">{t('cfield.active')}</Tag> : <Tag>{t('cfield.inactive')}</Tag>) },
    {
      title: t('common.actions'), width: 150,
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" type="link" icon={<EditOutlined />} onClick={() => open(r)}>{t('common.edit')}</Button>
          <Button size="small" type="link" danger={r.active} onClick={() => toggle(r)}>{r.active ? t('cfield.deactivate') : t('cfield.activate')}</Button>
        </Space>
      ),
    },
  ];

  return (
    <Card
      size="small" title={t('cfield.title')}
      extra={<Button type="primary" icon={<PlusOutlined />} disabled={!docType} onClick={() => open('new')}>{t('cfield.add')}</Button>}
    >
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Alert type="info" showIcon title={t('cfield.note')} />
        <Select
          showSearch optionFilterProp="label" style={{ width: 320 }} placeholder={t('cfield.pickDocType')} loading={types.loading}
          value={docType} onChange={setDocType} options={(types.data ?? []).map((d) => ({ value: d.code, label: pickName(d) }))}
        />
        <Table<CfRow> rowKey="id" size="middle" loading={list.loading} dataSource={list.data ?? []} columns={columns} pagination={false} scroll={{ x: 'max-content' }} />
      </Space>
      <Modal
        open={!!editing} title={editing === 'new' ? t('cfield.add') : t('cfield.edit')} onCancel={() => setEditing(null)}
        onOk={save} confirmLoading={saving} destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Form.Item name="labelZh" label={t('cfield.labelZh')} rules={[{ required: true, whitespace: true, max: 40 }]}><Input maxLength={40} /></Form.Item>
          <Form.Item name="labelEn" label={t('cfield.labelEn')} rules={[{ required: true, whitespace: true, max: 60 }]}><Input maxLength={60} /></Form.Item>
          <Form.Item name="type" label={t('cfield.type')} extra={editing === 'new' ? t('cfield.typeHint') : undefined}>
            <Select disabled={editing !== 'new'} options={TYPES.map((x) => ({ value: x, label: t(`cfield.types.${x}`) }))} />
          </Form.Item>
          {type === 'select' && (
            <Form.Item name="options" label={t('cfield.options')} extra={t('cfield.optionsHint')} rules={[{ required: true, type: 'array', min: 1 }]}>
              <Select mode="tags" tokenSeparators={[',', ',']} maxCount={50} />
            </Form.Item>
          )}
          <Form.Item name="section" label={t('cfield.section')}>
            <Select
              options={(layout.data?.sections ?? []).map((s) => ({ value: s.key, label: pickName({ nameZh: s.titleZh, nameEn: s.titleEn }) }))}
              onChange={() => form.setFieldValue('afterKey', undefined)}
            />
          </Form.Item>
          <Form.Item name="afterKey" label={t('cfield.afterKey')}>
            <Select
              allowClear placeholder={t('cfield.atEnd')}
              options={(layout.data?.fields ?? [])
                .filter((f) => f.section === section && (editing === 'new' || f.key !== editing?.key))
                .map((f) => ({ value: f.key, label: pickName({ nameZh: f.labelZh, nameEn: f.labelEn }) }))}
            />
          </Form.Item>
          <Form.Item name="span" label={t('cfield.span')}>
            <Radio.Group optionType="button" options={SPANS.map((s) => ({ value: s, label: t(`cfield.spans.${s}`) }))} />
          </Form.Item>
          <Space size={24}>
            <Form.Item name="required" label={t('cfield.required')} valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="showInList" label={t('cfield.showInList')} valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="sort" label={t('cfield.sort')}><InputNumber min={0} max={9999} precision={0} /></Form.Item>
          </Space>
        </Form>
      </Modal>
    </Card>
  );
}
