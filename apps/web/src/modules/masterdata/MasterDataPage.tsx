// 通用主数据维护:按后端 meta 动态生成筛选、表格与表单
import { DownloadOutlined, FileExcelOutlined, PlusOutlined, RobotOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Button, Card, Drawer, Empty, Form, Input, InputNumber, Modal, Select, Space, Switch, Table, Tag, Typography, Upload } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { api, ApiError, download, Paged, upload } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { useTabTitle } from '../../layout/tabs';
import { pickName } from '../../utils/format';
import { refLabel, useMasterdata, vehicleLabel } from '../../utils/masterdata';
import { invalidateMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface Option { value: string | number | boolean; labelZh: string; labelEn: string }
interface FieldDef {
  key: string; type: 'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'multiselect' | 'date' | 'ref';
  labelZh: string; labelEn: string; required?: boolean; list?: boolean; width?: number;
  options?: Option[]; translateTo?: string; immutable?: boolean; readOnly?: boolean;
  autoCodeHint?: boolean; // 留空由后端自动编码,表单不强制必填
  /** 下拉选项从主数据动态取(如按类别过滤的税码) */
  optionsFrom?: { source: 'tax-codes'; kind: string };
  /** type = 'ref':引用项目 / 往来单位 / 币种(存代码)/ 固定资产卡片;refFilter.kind 只列该类型的往来单位 */
  ref?: 'project' | 'partner' | 'currency' | 'fixedAsset' | 'dept' | 'company' | 'warehouse' | 'store' | 'item' | 'user' | 'vehicle';
  refFilter?: { kind: string };
}
interface EntityMeta {
  key: string; idField: string; nameZh: string; nameEn: string;
  activeField: { key: string; activeValue: unknown; inactiveValue: unknown };
  searchFields: string[]; orderBy: unknown; fields: FieldDef[];
  managePerm?: string; // 维护权限点,缺省 masterdata:manage
}
type Row = Record<string, unknown> & { _id: string | number; _active: boolean };
interface ImportResult { created: number; updated: number; errors: { row: number; message: string }[] }

interface HsCandidate { code: string; description: string; confidence: number; reason: string }

const optionLabel = (o: Option) => pickName({ nameZh: o.labelZh, nameEn: o.labelEn });
const fieldLabel = (f: FieldDef) => pickName({ nameZh: f.labelZh, nameEn: f.labelEn });

export default function MasterDataPage() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const { can } = useAuth();
  const { entity = '' } = useParams();
  const { data: metas } = useApi(() => api<EntityMeta[]>('/masterdata/admin/meta'), []);
  const md = useMasterdata();
  const rawMeta = metas?.find((m) => m.key === entity);
  // 引用固定资产卡片的字段(设备档案):按需取已审批的卡片
  const needAssets = !!rawMeta?.fields.some((f) => f.ref === 'fixedAsset');
  const { data: assets } = useApi(() => (needAssets ? api<{ id: string; code: string; nameZh: string; nameEn: string }[]>('/masterdata/fixed-assets') : Promise.resolve([])), [needAssets]);
  // optionsFrom 的下拉在前端按主数据缓存展开
  const meta = rawMeta && {
    ...rawMeta,
    fields: rawMeta.fields.map((f) => (f.optionsFrom?.source === 'tax-codes'
      ? { ...f, options: (md?.taxCodes ?? []).filter((c) => c.kind === f.optionsFrom!.kind).map((c) => ({ value: c.code, labelZh: `${c.code} ${c.nameZh}`, labelEn: `${c.code} ${c.nameEn}` })) }
      : f)),
  };
  const canManage = can(meta?.managePerm ?? 'masterdata:manage');
  useTabTitle(meta ? pickName(meta) : undefined);

  const [keyword, setKeyword] = useState('');
  const [query, setQuery] = useState({ page: 1, pageSize: 20, keyword: '', status: '' });
  // editing: null=关闭;'new' 新建;否则为正在编辑的行
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [translating, setTranslating] = useState<string | null>(null);
  // 物料 HS 编码智能建议
  const [hsOpen, setHsOpen] = useState(false);
  const [hsBusy, setHsBusy] = useState(false);
  const [hsResult, setHsResult] = useState<{ candidates: HsCandidate[]; notice: { zh: string; en: string } } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [form] = Form.useForm();

  // 切换实体(同一组件不同路由参数)时重置分页与筛选
  useEffect(() => {
    setKeyword('');
    setQuery({ page: 1, pageSize: 20, keyword: '', status: '' });
    setEditing(null);
  }, [entity]);

  const { data, loading, reload } = useApi(
    () => (meta ? api<Paged<Row>>(`/masterdata/admin/${entity}`, { query }) : Promise.resolve(undefined)),
    [entity, meta?.key, JSON.stringify(query)],
  );

  if (metas && !meta) return <Card size="small"><Empty description={t('md.unknownEntity')} /></Card>;

  const search = () => setQuery({ ...query, keyword, page: 1 });

  const openEdit = (row: Row | 'new') => {
    form.resetFields();
    // 日期字段:接口返回 ISO 时间,表单用 YYYY-MM-DD
    if (row !== 'new') form.setFieldsValue({ ...row, ...Object.fromEntries((meta?.fields ?? []).filter((f) => f.type === 'date' && row[f.key]).map((f) => [f.key, String(row[f.key]).slice(0, 10)])) });
    else {
      // boolean 字段新建时默认 false
      meta?.fields.filter((f) => f.type === 'boolean').forEach((f) => form.setFieldValue(f.key, false));
    }
    setEditing(row);
  };

  const submit = async () => {
    const values = await form.validateFields();
    // 数字字段提交时转 number,空值保持 null
    meta?.fields.filter((f) => f.type === 'number').forEach((f) => {
      const v = values[f.key];
      values[f.key] = v === undefined || v === null || v === '' ? null : Number(v);
    });
    // 引用字段清空时提交 null(否则更新时保持原值)
    meta?.fields.filter((f) => f.type === 'ref').forEach((f) => { if (!values[f.key]) values[f.key] = null; });
    setSaving(true);
    try {
      if (editing === 'new') await api(`/masterdata/admin/${entity}`, { method: 'POST', body: values });
      else if (editing) await api(`/masterdata/admin/${entity}/${editing._id}`, { method: 'PUT', body: values });
      message.success(t('common.saved'));
      setEditing(null);
      invalidateMasterdata();
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (row: Row) => {
    try {
      await api(`/masterdata/admin/${entity}/${row._id}/active`, { method: 'PUT', body: { active: !row._active } });
      message.success(t('common.saved'));
      invalidateMasterdata();
      await reload();
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };

  const remove = (row: Row) => {
    modal.confirm({
      title: t('common.confirmDelete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api(`/masterdata/admin/${entity}/${row._id}`, { method: 'DELETE' });
          message.success(t('common.deleted'));
          invalidateMasterdata();
          await reload();
        } catch (e) {
          // 被单据引用时后端提示"建议停用"
          message.error((e as ApiError).message);
        }
      },
    });
  };

  /** 导出当前主数据(全部行)/ 下载导入模板 */
  const downloadFile = async (kind: 'export' | 'template') => {
    try {
      const name = meta ? pickName(meta) : entity;
      await download(`/masterdata/admin/${entity}/${kind}`, kind === 'export' ? `${name}.xlsx` : `${name}-${t('mdx.templateSuffix')}.xlsx`);
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };

  /** 导入 Excel:完成后弹窗显示新增/更新/失败明细,并刷新列表与主数据缓存 */
  const importFile = async (file: File) => {
    setImporting(true);
    try {
      setImportResult(await upload<ImportResult>(`/masterdata/admin/${entity}/import`, file));
      invalidateMasterdata();
      await reload();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setImporting(false);
    }
  };

  /** AI 翻译:把当前字段的中文翻成英文,填入 translateTo 指定字段 */
  const translate = async (from: FieldDef) => {
    const text = String(form.getFieldValue(from.key) ?? '').trim();
    if (!text || !from.translateTo) { message.warning(t('md.needSource')); return; }
    setTranslating(from.key);
    try {
      const r = await api<{ text: string }>('/ai/translate', { method: 'POST', body: { text, to: 'en-US' } });
      form.setFieldValue(from.translateTo, r.text);
      message.success(t('md.translated'));
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setTranslating(null);
    }
  };

  /** HS 编码智能建议:取表单里的名称 / 规格 / 分类请求候选,点选回填 */
  const suggestHs = async () => {
    const v = form.getFieldsValue(true) as Record<string, string | undefined>;
    if (!v.nameZh?.trim()) { message.warning(t('aitrade.hsNeedName')); return; }
    setHsOpen(true);
    setHsBusy(true);
    setHsResult(null);
    try {
      setHsResult(await api('/ai/hs-suggest', { body: { nameZh: v.nameZh.trim(), nameEn: v.nameEn?.trim() || undefined, spec: v.spec?.trim() || undefined, category: v.category?.trim() || undefined } }));
    } catch (e) {
      message.error((e as ApiError).message);
      setHsOpen(false);
    } finally {
      setHsBusy(false);
    }
  };

  /** ref 字段显示:项目 / 往来单位按主数据缓存取名称,币种显示代码,固定资产取卡片 */
  const refText = (f: FieldDef, v: unknown) => {
    if (f.ref === 'currency') return String(v);
    if (f.ref === 'fixedAsset') { const a = assets?.find((x) => x.id === v); return a ? `${a.code} ${pickName(a)}` : String(v); }
    return refLabel(md, f.ref, v) || String(v);
  };

  /** ref 字段的下拉选项 */
  const refOpts = (f: FieldDef) => {
    const label = (x: { code?: string; nameZh: string; nameEn: string }) => `${x.code ? `${x.code} ` : ''}${pickName(x)}`;
    if (f.ref === 'project') return (md?.projects ?? []).map((x) => ({ value: x.id, label: label(x) }));
    if (f.ref === 'partner') return (md?.partners ?? []).filter((x) => !f.refFilter?.kind || x.kinds.includes(f.refFilter.kind)).map((x) => ({ value: x.id, label: label(x) }));
    if (f.ref === 'currency') return (md?.currencies ?? []).map((x) => ({ value: x.code, label: `${x.code}-${pickName(x)}` }));
    if (f.ref === 'dept') return (md?.orgs ?? []).filter((x) => x.type === 'dept').map((x) => ({ value: x.id, label: pickName(x) }));
    if (f.ref === 'company') return (md?.orgs ?? []).filter((x) => x.type === 'company').map((x) => ({ value: x.id, label: pickName(x) }));
    if (f.ref === 'warehouse') return (md?.warehouses ?? []).map((x) => ({ value: x.id, label: label(x) }));
    if (f.ref === 'store') return (md?.stores ?? []).map((x) => ({ value: x.id, label: label(x) }));
    if (f.ref === 'item') return (md?.items ?? []).map((x) => ({ value: x.id, label: `${label(x)}${x.spec ? ` / ${x.spec}` : ''}` }));
    if (f.ref === 'user') return (md?.users ?? []).map((x) => ({ value: x.id, label: `${pickName(x)} (${x.username})` }));
    if (f.ref === 'vehicle') return (md?.vehicles ?? []).map((x) => ({ value: x.id, label: vehicleLabel(x) }));
    return (assets ?? []).map((x) => ({ value: x.id, label: label(x) }));
  };

  /** 列渲染:select/multiselect 显示选项标签,boolean 显示 是/否 */
  const renderCell = (f: FieldDef, v: unknown) => {
    if (v === null || v === undefined || v === '') return '-';
    const label = (x: unknown) => { const o = f.options?.find((op) => op.value === x); return o ? optionLabel(o) : String(x); };
    if (f.type === 'boolean') return v ? t('common.yes') : t('common.no');
    if (f.type === 'select') return label(v);
    if (f.type === 'multiselect') return Array.isArray(v) ? v.map((x) => <Tag key={String(x)}>{label(x)}</Tag>) : String(v);
    if (f.type === 'date') return String(v).slice(0, 10);
    if (f.type === 'ref') return refText(f, v);
    return String(v);
  };

  const columns: ColumnsType<Row> = [
    ...(meta?.fields.filter((f) => f.list).map((f) => ({
      title: fieldLabel(f), dataIndex: f.key, width: f.width, ellipsis: true, align: f.type === 'number' ? ('right' as const) : undefined,
      render: (v: unknown) => renderCell(f, v),
    })) ?? []),
    {
      title: t('common.status'), dataIndex: '_active', width: 90,
      render: (v: boolean) => (v ? <Tag color="success">{t('md.active')}</Tag> : <Tag>{t('md.inactive')}</Tag>),
    },
  ];
  if (canManage) {
    columns.push({
      title: t('common.actions'), width: 190, fixed: 'right',
      render: (_, r) => (
        <Space size="small">
          <Typography.Link onClick={() => openEdit(r)}>{t('common.edit')}</Typography.Link>
          <Typography.Link onClick={() => toggleActive(r)}>{r._active ? t('md.disable') : t('md.enable')}</Typography.Link>
          <Typography.Link type="danger" onClick={() => remove(r)}>{t('common.delete')}</Typography.Link>
        </Space>
      ),
    });
  }

  /** 按字段类型生成表单控件 */
  const renderControl = (f: FieldDef) => {
    const disabled = f.immutable && editing !== 'new';
    const opts = f.options?.map((o) => ({ value: o.value as string | number, label: optionLabel(o) }));
    switch (f.type) {
      case 'textarea': return <Input.TextArea rows={3} disabled={disabled} />;
      case 'number': return <InputNumber style={{ width: '100%' }} disabled={disabled} placeholder={f.autoCodeHint ? t('fin.autoCodeHint') : undefined} />;
      case 'select': return <Select allowClear options={opts} disabled={disabled} />;
      case 'multiselect': return <Select mode="multiple" allowClear options={opts} disabled={disabled} />;
      case 'date': return <Input type="date" disabled={disabled} />;
      case 'ref': return <Select allowClear showSearch optionFilterProp="label" options={refOpts(f)} disabled={disabled} />;
      default: return <Input disabled={disabled} placeholder={f.autoCodeHint ? t('fin.autoCodeHint') : undefined} />;
    }
  };

  return (
    <Card
      size="small"
      title={meta ? pickName(meta) : undefined}
      loading={!meta}
      extra={(
        <Space wrap>
          <Button icon={<DownloadOutlined />} onClick={() => downloadFile('export')}>{t('mdx.export')}</Button>
          {canManage && (
            <>
              <Button icon={<FileExcelOutlined />} onClick={() => downloadFile('template')}>{t('mdx.template')}</Button>
              <Upload accept=".xlsx" showUploadList={false} beforeUpload={(file) => { void importFile(file); return false; }}>
                <Button icon={<UploadOutlined />} loading={importing}>{t('mdx.import')}</Button>
              </Upload>
              <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit('new')}>{t('common.add')}</Button>
            </>
          )}
        </Space>
      )}
    >
      <Space wrap className="mb-3">
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder={t('common.keyword')}
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onPressEnter={search}
          style={{ width: 240 }}
        />
        <Select
          style={{ width: 140 }}
          value={query.status}
          onChange={(v) => setQuery({ ...query, status: v, page: 1 })}
          options={[{ value: '', label: t('md.statusAll') }, { value: 'active', label: t('md.active') }, { value: 'inactive', label: t('md.inactive') }]}
        />
        <Button type="primary" onClick={search}>{t('common.search')}</Button>
      </Space>
      <Table<Row>
        rowKey="_id"
        size="middle"
        loading={loading}
        dataSource={data?.items}
        columns={columns}
        scroll={{ x: 'max-content' }}
        pagination={{
          current: query.page, pageSize: query.pageSize, total: data?.total, showSizeChanger: true,
          onChange: (page, pageSize) => setQuery({ ...query, page, pageSize }),
          showTotal: (n) => `${t('common.total')} ${n}`,
        }}
      />

      <Modal
        open={!!importResult}
        title={t('mdx.importResult')}
        footer={<Button type="primary" onClick={() => setImportResult(null)}>{t('common.ok')}</Button>}
        onCancel={() => setImportResult(null)}
        destroyOnHidden
        width={560}
      >
        <Space size="large" className="mb-3">
          <span>{t('mdx.created')} <b className="text-green-600">{importResult?.created}</b></span>
          <span>{t('mdx.updated')} <b className="text-blue-600">{importResult?.updated}</b></span>
          <span>{t('mdx.failed')} <b className={importResult?.errors.length ? 'text-red-500' : undefined}>{importResult?.errors.length}</b></span>
        </Space>
        {!!importResult?.errors.length && (
          <Table
            size="small" bordered rowKey="row" pagination={false} scroll={{ y: 280 }} dataSource={importResult.errors}
            columns={[
              { title: t('mdx.row'), dataIndex: 'row', width: 80 },
              { title: t('mdx.reason'), dataIndex: 'message' },
            ]}
          />
        )}
      </Modal>

      <Drawer
        open={!!editing}
        size={520}
        destroyOnHidden
        title={`${editing === 'new' ? t('md.addTitle') : t('md.editTitle')} ${meta ? pickName(meta) : ''}`}
        onClose={() => setEditing(null)}
        extra={<Space><Button onClick={() => setEditing(null)}>{t('common.cancel')}</Button><Button type="primary" loading={saving} onClick={submit}>{t('common.save')}</Button></Space>}
      >
        <Form form={form} layout="vertical" preserve={false}>
          {meta?.fields.filter((f) => !f.readOnly).map((f) => {
            const rules = f.required && !f.autoCodeHint && f.type !== 'boolean' ? [{ required: true, message: t('common.required') }] : undefined;
            if (f.type === 'boolean') {
              return (
                <Form.Item key={f.key} name={f.key} label={fieldLabel(f)} valuePropName="checked">
                  <Switch disabled={f.immutable && editing !== 'new'} />
                </Form.Item>
              );
            }
            // 带 AI 翻译的字段:输入框与按钮并排,表单项挂在输入框上
            if (f.translateTo) {
              return (
                <Form.Item key={f.key} label={fieldLabel(f)} required={f.required}>
                  <Space.Compact style={{ width: '100%' }}>
                    <Form.Item name={f.key} noStyle rules={rules}>{renderControl(f)}</Form.Item>
                    <Button icon={<RobotOutlined />} loading={translating === f.key} onClick={() => translate(f)}>{t('md.aiTranslate')}</Button>
                  </Space.Compact>
                </Form.Item>
              );
            }
            // 物料 HS 编码:输入框旁加智能建议按钮
            if (entity === 'item' && f.key === 'hsCode') {
              return (
                <Form.Item key={f.key} label={fieldLabel(f)} required={f.required}>
                  <Space.Compact style={{ width: '100%' }}>
                    <Form.Item name={f.key} noStyle rules={rules}>{renderControl(f)}</Form.Item>
                    <Button icon={<RobotOutlined />} onClick={suggestHs}>{t('aitrade.hsSuggest')}</Button>
                  </Space.Compact>
                </Form.Item>
              );
            }
            return <Form.Item key={f.key} name={f.key} label={fieldLabel(f)} rules={rules}>{renderControl(f)}</Form.Item>;
          })}
        </Form>
      </Drawer>

      <Modal title={t('aitrade.hsTitle')} open={hsOpen} onCancel={() => setHsOpen(false)} footer={null} width={720} destroyOnHidden>
        <Table<HsCandidate>
          size="small" rowKey="code" loading={hsBusy} pagination={false} dataSource={hsResult?.candidates ?? []}
          locale={{ emptyText: hsBusy ? ' ' : t('aitrade.hsEmpty') }}
          columns={[
            { title: t('aitrade.hsCode'), dataIndex: 'code', width: 120 },
            { title: t('aitrade.hsDesc'), dataIndex: 'description' },
            { title: t('aitrade.hsConf'), width: 80, align: 'right', render: (_, r) => `${Math.round(r.confidence * 100)}%` },
            { title: t('aitrade.hsReason'), dataIndex: 'reason' },
            { title: '', width: 70, render: (_, r) => <Button size="small" type="link" onClick={() => { form.setFieldValue('hsCode', r.code); setHsOpen(false); }}>{t('aitrade.hsPick')}</Button> },
          ]}
        />
        {hsResult && <Typography.Paragraph type="secondary" className="mt-3" style={{ fontSize: 12 }}>{pickName({ nameZh: hsResult.notice.zh, nameEn: hsResult.notice.en })}</Typography.Paragraph>}
      </Modal>
    </Card>
  );
}
