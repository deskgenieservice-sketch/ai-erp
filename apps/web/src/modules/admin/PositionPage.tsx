// 岗位管理:左侧部门树,右侧该部门的岗位(编制/在编/空缺、默认角色、任职人)
// 改默认角色需安全管理员权限(system:role:assign),其余字段需组织或人事管理权限,以服务端校验为准
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Card, Col, Form, Input, InputNumber, Modal, Row, Select, Space, Switch, Table, Tag, Tree, TreeSelect } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { Named, pickName } from '../../utils/format';
import { buildOrgTree, OrgRow } from '../../utils/org';
import { PreviewResult, SodWarning, usePermMeta } from '../../utils/permRecommend';
import { useApi } from '../../utils/useApi';

export interface PositionRow extends Named {
  id: string; code: string; deptId: string; reportsToId: string | null; headcount: number | null; roleCodes: string[];
  description: string | null; isActive: boolean; sort: number; duty?: string | null; level?: string | null; occupied: number; vacancy: number | null;
  holders: (Named & { id: string; isPrimary: boolean; startDate?: string | null; endDate?: string | null })[];
}
interface RoleLite extends Named { id: string; code: string }
interface FormValues {
  code: string; nameZh: string; nameEn: string; deptId: string; reportsToId?: string | null; headcount?: number | null;
  roleCodes?: string[]; description?: string; isActive: boolean; sort: number; duty?: string | null; level?: string | null;
}

export default function PositionPage() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const { can } = useAuth();
  const [form] = Form.useForm<FormValues>();
  const [deptId, setDeptId] = useState('');
  const [editing, setEditing] = useState<PositionRow | 'new' | null>(null);
  // 弹窗表单初始值:弹窗关闭时表单已卸载(destroyOnHidden),打开前 setFieldsValue 会丢,改走 initialValues
  const [formInit, setFormInit] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  // 推荐角色预览:null = 未请求;forbidden = 无权限时整块不显示
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewDenied, setPreviewDenied] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const wDept = Form.useWatch('deptId', form);
  const wNameZh = Form.useWatch('nameZh', form);
  const wNameEn = Form.useWatch('nameEn', form);
  const wDuty = Form.useWatch('duty', form);
  const wLevel = Form.useWatch('level', form);
  const permMeta = usePermMeta();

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
    setPreview(null);
    if (p === 'new') setFormInit({ isActive: true, sort: 0, deptId: deptId || undefined });
    else setFormInit({ ...p, reportsToId: p.reportsToId ?? undefined, headcount: p.headcount ?? undefined, description: p.description ?? '', duty: p.duty ?? undefined, level: p.level ?? undefined });
  };

  // 防抖 400ms 调推荐预览;没有权限(403)时整块隐藏
  useEffect(() => {
    if (!editing || previewDenied) return;
    if (!wDept && !wNameZh?.trim()) { setPreview(null); return; }
    let alive = true;
    const timer = setTimeout(async () => {
      setPreviewing(true);
      try {
        const r = await api<PreviewResult>('/iam/perm-recommend/preview', {
          method: 'POST',
          body: { deptId: wDept, nameZh: wNameZh, nameEn: wNameEn, ...(wDuty ? { duty: wDuty } : {}), ...(wLevel ? { level: wLevel } : {}) },
        });
        if (alive) setPreview(r);
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError && e.code === 403) setPreviewDenied(true);
        setPreview(null);
      } finally {
        if (alive) setPreviewing(false);
      }
    }, 400);
    return () => { alive = false; clearTimeout(timer); };
  }, [editing, previewDenied, wDept, wNameZh, wNameEn, wDuty, wLevel]);

  const submit = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const { roleCodes, ...rest } = v;
      // 无安全管理员权限时不带 roleCodes,避免服务端把「未改动」也当成越权
      const body = {
        ...rest, duty: v.duty ?? null, level: v.level ?? null, reportsToId: v.reportsToId ?? null, headcount: v.headcount ?? null, description: v.description?.trim() || undefined,
        ...(canRole ? { roleCodes: roleCodes ?? [] } : {}),
      };
      const r = editing && editing !== 'new'
        ? await api<{ synced?: unknown; warnings?: SodWarning[] } | null>(`/iam/positions/${editing.id}`, { method: 'PUT', body })
        : await api<{ synced?: unknown; warnings?: SodWarning[] } | null>('/iam/positions', { method: 'POST', body });
      message.success(t('common.saved'));
      // 职责冲突提醒(不阻止保存)
      if (r?.warnings?.length) {
        modal.warning({ title: t('permui.sodTitle'), content: <ul className="pl-4 m-0">{r.warnings.map((w, i) => <li key={i}>{`${w.name}:${pickName(w)}`}</li>)}</ul> });
      }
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

  // 职责 / 层级未选而系统归出了结果时,给「建议:xxx(来源)」+「采用」
  const suggest = (c: { value: string; source: string } | null | undefined, field: 'duty' | 'level') => {
    const cur = form.getFieldValue(field);
    if (!c || cur || previewDenied) return undefined;
    const label = pickName((permMeta.data?.[field === 'duty' ? 'duties' : 'levels'] ?? []).find((x) => x.key === c.value)) || c.value;
    return (
      <span>
        {t('permui.suggest', { name: label, source: t(`permui.src_${c.source}`) })}{' '}
        <a onClick={() => form.setFieldValue(field, c.value)}>{t('permui.adopt')}</a>
      </span>
    );
  };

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
        <Form form={form} layout="vertical" preserve={false} initialValues={formInit}>
          {/* 编码不填 = 部门编码-01 起顺延;英文名不填 = 用中文名 */}
          <Form.Item name="code" label={t('org2.code')}><Input maxLength={40} placeholder={t('setup.codeAuto')} /></Form.Item>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="nameZh" label={t('org2.nameZh')} rules={[{ required: true }]}><Input maxLength={60} /></Form.Item></Col>
            <Col span={12}><Form.Item name="nameEn" label={t('org2.nameEn')}><Input maxLength={100} placeholder={t('setup.enOptional')} /></Form.Item></Col>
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
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="duty" label={t('permui.duty')} extra={suggest(preview?.duty, 'duty')}>
                <Select allowClear showSearch optionFilterProp="label" placeholder={t('permui.dutyPh')} options={(permMeta.data?.duties ?? []).map((d) => ({ value: d.key, label: pickName(d) }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="level" label={t('permui.level')} extra={suggest(preview?.level, 'level')}>
                <Select allowClear showSearch optionFilterProp="label" placeholder={t('permui.levelPh')} options={(permMeta.data?.levels ?? []).map((d) => ({ value: d.key, label: pickName(d) }))} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="roleCodes" label={t('org2.roleCodes')} extra={canRole ? t('org2.roleCodesHint') : t('iam.noAssignPerm')}>
            <Select
              mode="multiple" allowClear showSearch optionFilterProp="label" disabled={!canRole}
              options={(roles.data ?? []).map((r) => ({ value: r.code, label: `${pickName(r)} (${r.code})` }))}
            />
          </Form.Item>
          {!previewDenied && (preview || previewing) && (
            <Card
              size="small" className="mb-4" loading={previewing && !preview} title={t('permui.recTitle')}
              extra={canRole && preview && (
                <Button size="small" type="link" disabled={!preview.recommended.roles.length} onClick={() => form.setFieldValue('roleCodes', preview.recommended.roles)}>{t('permui.recAdopt')}</Button>
              )}
            >
              {preview && (
                <>
                  <div className="flex flex-wrap gap-1">
                    {preview.recommended.roles.length
                      ? preview.recommended.roles.map((c) => <Tag key={c} color="blue">{pickName(roles.data?.find((r) => r.code === c)) || c}</Tag>)
                      : <span className="text-gray-400 text-xs">{t('permui.recEmpty')}</span>}
                  </div>
                  {preview.recommended.reasons.map((r, i) => (
                    <div key={i} className="text-xs text-gray-500 mt-1">{pickName({ nameZh: r.reasonZh, nameEn: r.reasonEn })}</div>
                  ))}
                  {preview.recommended.notes.map((n, i) => (
                    <div key={i} className="text-xs text-gray-400 mt-1">{pickName({ nameZh: n.zh, nameEn: n.en })}</div>
                  ))}
                </>
              )}
            </Card>
          )}
          <Form.Item name="description" label={t('org2.description')}><Input.TextArea rows={2} maxLength={200} /></Form.Item>
          <Form.Item name="isActive" label={t('org2.active')} valuePropName="checked"><Switch /></Form.Item>
        </Form>
      </Modal>
    </Row>
  );
}
