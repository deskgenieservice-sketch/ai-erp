// 合同范本库(合同商法):按合同类型归档的范本,所有人可浏览 / 下载;
// 有「合同范本管理」权限的人可新建、修改、上传文件、废止、删除(已被合同引用的只能废止)。
// 合同发起时「选用范本」只列「现行」的范本;系统起草的初稿一律「待律师审核」,律师确认后再改为现行
import { DeleteOutlined, DownloadOutlined, EditOutlined, PlusOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Button, Card, DatePicker, Form, Input, Modal, Popconfirm, Select, Space, Table, Tag, Tooltip, Typography, Upload } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, download, upload } from '../../api/client';
import { dateTime, pickName } from '../../utils/format';
import { invalidateMasterdata, useMasterdata } from '../../utils/masterdata';
import type { ContractTypeLite } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

type Status = 'pending' | 'active' | 'obsolete';
interface FileRow { id: string; fileName: string; size: number; createdAt: string }
interface Tpl {
  id: string; contractTypeCode: string; nameZh: string; nameEn: string | null; language: string; version: string; status: Status;
  effectiveDate: string | null; note: string | null; updatedAt: string; files: FileRow[]; updatedBy: { nameZh: string; nameEn: string } | null;
}
const STATUS_COLOR: Record<Status, string> = { pending: 'orange', active: 'green', obsolete: 'default' };
const LANGS = ['zh', 'en', 'bilingual', 'other'] as const;
// 范本文件:Word / PDF 为主
const ACCEPT = '.doc,.docx,.pdf,.rtf,.odt,.xls,.xlsx,.zip';

/** 合同类型下拉:按 收入 / 支出 / 无金额 分组 */
export function useContractTypeOptions(types: ContractTypeLite[] | undefined) {
  const { t } = useTranslation();
  return useMemo(() => (['income', 'expense', 'none'] as const).map((c) => ({
    label: t(`contract.cat_${c}`),
    options: (types ?? []).filter((x) => x.category === c).map((x) => ({ value: x.code, label: pickName(x) })),
  })).filter((g) => g.options.length), [types, t]);
}

export default function ContractTemplatesPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const typeOptions = useContractTypeOptions(md?.contractTypes);
  const [filters, setFilters] = useState<{ typeCode?: string; status?: Status; q?: string }>({});
  const [q, setQ] = useState('');
  const list = useApi(() => api<{ canManage: boolean; items: Tpl[] }>('/contracts/templates', { query: filters }), [filters]);
  const [editing, setEditing] = useState<Tpl | 'new' | null>(null);
  const canManage = !!list.data?.canManage;
  const typeName = (code: string) => pickName(md?.contractTypes.find((x) => x.code === code)) || code;

  const reload = async () => { invalidateMasterdata(); await list.reload(); };
  const remove = async (r: Tpl) => {
    try { await api(`/contracts/templates/${r.id}`, { method: 'DELETE' }); message.success(t('contract.deleted')); await reload(); }
    catch (e) { message.error((e as ApiError).message); }
  };
  const uploadFile = async (r: Tpl, file: File) => {
    try { await upload('/attachments', file, { docType: 'contract_template', docId: r.id }); message.success(t('contract.uploaded')); await reload(); }
    catch (e) { message.error((e as ApiError).message); }
  };

  const columns = [
    { title: t('contract.type'), dataIndex: 'contractTypeCode', width: 190, render: (v: string) => typeName(v) },
    {
      title: t('contract.tplName'), key: 'name', render: (_: unknown, r: Tpl) => (
        <div>
          <div>{pickName({ nameZh: r.nameZh, nameEn: r.nameEn ?? r.nameZh })}</div>
          {r.note && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.note}</Typography.Text>}
        </div>
      ),
    },
    { title: t('contract.language'), dataIndex: 'language', width: 90, render: (v: string) => t(`contract.lang_${v}`) },
    { title: t('contract.version'), dataIndex: 'version', width: 80 },
    { title: t('contract.status'), dataIndex: 'status', width: 110, render: (v: Status) => <Tag color={STATUS_COLOR[v]}>{t(`contract.st_${v}`)}</Tag> },
    { title: t('contract.effectiveDate'), dataIndex: 'effectiveDate', width: 110, render: (v: string | null) => (v ? dayjs(v).format('YYYY-MM-DD') : '-') },
    {
      title: t('contract.files'), key: 'files', width: 240, render: (_: unknown, r: Tpl) => (
        <Space direction="vertical" size={2}>
          {r.files.length === 0 && <Typography.Text type="secondary">{t('contract.noFile')}</Typography.Text>}
          {r.files.map((f) => (
            <a key={f.id} onClick={() => void download(`/attachments/${f.id}/download`, f.fileName)}><DownloadOutlined /> {f.fileName}</a>
          ))}
        </Space>
      ),
    },
    { title: t('contract.updated'), key: 'updated', width: 150, render: (_: unknown, r: Tpl) => <span style={{ fontSize: 12 }}>{pickName(r.updatedBy ?? undefined)}<br />{dateTime(r.updatedAt)}</span> },
    ...(canManage ? [{
      title: t('common.actions'), key: 'act', width: 150, render: (_: unknown, r: Tpl) => (
        <Space size={4}>
          <Tooltip title={t('common.edit')}><Button size="small" icon={<EditOutlined />} onClick={() => setEditing(r)} /></Tooltip>
          <Upload accept={ACCEPT} showUploadList={false} beforeUpload={(file) => { void uploadFile(r, file); return false; }}>
            <Tooltip title={t('contract.uploadFile')}><Button size="small" icon={<UploadOutlined />} /></Tooltip>
          </Upload>
          <Popconfirm title={t('contract.deleteConfirm')} onConfirm={() => void remove(r)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    }] : []),
  ];

  return (
    <Card size="small" title={t('contract.tplTitle')} extra={canManage && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>{t('contract.newTemplate')}</Button>}>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('contract.tplTip')}</Typography.Paragraph>
      <Space wrap className="mb-3">
        <Select allowClear showSearch optionFilterProp="label" style={{ width: 240 }} placeholder={t('contract.allTypes')} options={typeOptions}
          value={filters.typeCode} onChange={(v) => setFilters((f) => ({ ...f, typeCode: v }))} />
        <Select allowClear style={{ width: 140 }} placeholder={t('contract.allStatus')} value={filters.status} onChange={(v) => setFilters((f) => ({ ...f, status: v }))}
          options={(['active', 'pending', 'obsolete'] as const).map((s) => ({ value: s, label: t(`contract.st_${s}`) }))} />
        <Input allowClear prefix={<SearchOutlined />} style={{ width: 220 }} placeholder={t('contract.searchTpl')} value={q}
          onChange={(e) => setQ(e.target.value)} onPressEnter={() => setFilters((f) => ({ ...f, q: q.trim() || undefined }))} />
      </Space>
      <Table<Tpl> size="small" rowKey="id" loading={list.loading} dataSource={list.data?.items ?? []} columns={columns} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 1100 }} />
      {editing && <TemplateModal tpl={editing === 'new' ? null : editing} typeOptions={typeOptions} onClose={() => setEditing(null)} onSaved={reload} />}
    </Card>
  );
}

/** 新建 / 修改范本信息;新建时可同时选文件 */
function TemplateModal({ tpl, typeOptions, onClose, onSaved }: {
  tpl: Tpl | null; typeOptions: { label: string; options: { value: string; label: string }[] }[]; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const v = await form.validateFields();
    const body = { ...v, effectiveDate: v.effectiveDate ? dayjs(v.effectiveDate).format('YYYY-MM-DD') : null };
    setBusy(true);
    try {
      const row = await api<{ id: string }>(tpl ? `/contracts/templates/${tpl.id}` : '/contracts/templates', { method: tpl ? 'PUT' : 'POST', body });
      if (file) await upload('/attachments', file, { docType: 'contract_template', docId: row.id });
      message.success(t('common.saved'));
      await onSaved();
      onClose();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open title={tpl ? t('contract.editTemplate') : t('contract.newTemplate')} onCancel={onClose} onOk={() => void submit()} confirmLoading={busy} width={620} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={tpl ? { ...tpl, effectiveDate: tpl.effectiveDate ? dayjs(tpl.effectiveDate) : null } : { language: 'bilingual', version: 'v1.0', status: 'pending' }}>
        <Form.Item name="contractTypeCode" label={t('contract.type')} rules={[{ required: true }]}>
          <Select showSearch optionFilterProp="label" options={typeOptions} />
        </Form.Item>
        <Form.Item name="nameZh" label={t('contract.tplNameZh')} rules={[{ required: true, max: 200 }]}><Input /></Form.Item>
        <Form.Item name="nameEn" label={t('contract.tplNameEn')} rules={[{ max: 200 }]}><Input /></Form.Item>
        <Space wrap>
          <Form.Item name="language" label={t('contract.language')} style={{ width: 140 }}>
            <Select options={LANGS.map((l) => ({ value: l, label: t(`contract.lang_${l}`) }))} />
          </Form.Item>
          <Form.Item name="version" label={t('contract.version')} rules={[{ required: true, max: 20 }]} style={{ width: 110 }}><Input /></Form.Item>
          <Form.Item name="status" label={t('contract.status')} style={{ width: 150 }} extra={t('contract.statusHint')}>
            <Select options={(['pending', 'active', 'obsolete'] as const).map((s) => ({ value: s, label: t(`contract.st_${s}`) }))} />
          </Form.Item>
          <Form.Item name="effectiveDate" label={t('contract.effectiveDate')}><DatePicker /></Form.Item>
        </Space>
        <Form.Item name="note" label={t('contract.note')} rules={[{ max: 1000 }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
        <Form.Item label={tpl ? t('contract.addFile') : t('contract.file')}>
          <Upload accept={ACCEPT} maxCount={1} beforeUpload={(f) => { setFile(f); return false; }} onRemove={() => setFile(null)}>
            <Button icon={<UploadOutlined />}>{t('contract.pickFile')}</Button>
          </Upload>
        </Form.Item>
      </Form>
    </Modal>
  );
}
