// 审批流程配置:左侧选单据类型,右侧编辑该类型的审批节点(顺序、审批人、触发条件、超时提醒)
// 另有「催办设置」「待办改派」两个页签(见 WorkflowAdminTabs)
// 保存后只影响之后提交的单据,审批中的单据按提交时的流程快照继续
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Col, Empty, Input, InputNumber, Radio, Row, Select, Space, Switch, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { Named, pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { ReassignTab, ReminderTab, RulesTab } from './WorkflowAdminTabs';

type Op = '>' | '>=' | '<' | '<=' | '==' | '!=';
const OPS: Op[] = ['>', '>=', '<', '<=', '==', '!='];

interface WfStep extends Named {
  key: string;
  assignee: { type: 'deptLeader' | 'role' | 'user' | 'position' | 'superior' | 'initiator' | 'deptLeaderOf' | 'sealKeeper'; value?: string; mode?: 'any' | 'all' };
  condition?: { field: string; op: Op; value: number } | null;
  /** 超时提醒小时数,空 = 用全局设置 */
  timeoutHours?: number | null;
  /** 节点类型:审批(默认)/ 经办 / 备案 */
  kind?: 'approve' | 'handle' | 'file';
  /** 办理阶段 key(经办 / 备案节点) */
  stage?: string | null;
  actionZh?: string | null;
  actionEn?: string | null;
}
interface Definition extends Named { enabled: boolean; steps: WfStep[]; signedCopy?: 'none' | 'onSubmit' | 'afterApproval' }
interface DocTypeRow {
  docType: string; typeNameZh: string; typeNameEn: string;
  conditionFields: { key: string; nameZh: string; nameEn: string }[];
  stages?: { key: string; nameZh: string; nameEn: string; kind: 'handle' | 'file' }[];
  definition: Definition | null;
}
interface RoleLite extends Named { id: string; code: string }
interface PositionLite extends Named { id: string; code: string; deptId: string; isActive: boolean }

const emptyStep = (): WfStep => ({ key: '', nameZh: '', nameEn: '', assignee: { type: 'deptLeader' }, condition: null });

function DefinitionsTab() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const md = useMasterdata();
  const defs = useApi(() => api<DocTypeRow[]>('/workflow/definitions'), []);
  const roles = useApi(() => api<RoleLite[]>('/iam/roles'), []);
  const positions = useApi(() => api<PositionLite[]>('/iam/positions'), []);
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<Definition>({ nameZh: '', nameEn: '', enabled: true, steps: [] });
  const [busy, setBusy] = useState(false);

  const row = defs.data?.find((d) => d.docType === selected);

  // 默认选中第一个单据类型
  useEffect(() => {
    if (!selected && defs.data?.length) setSelected(defs.data[0].docType);
  }, [defs.data, selected]);

  // 切换类型或数据刷新后回填草稿;未配置时给一个空白默认值
  useEffect(() => {
    if (!row) return;
    setDraft(row.definition
      ? structuredClone(row.definition)
      : { nameZh: `${row.typeNameZh}审批流程`, nameEn: `${row.typeNameEn} Approval`, enabled: true, steps: [] });
  }, [row]);

  const setStep = (i: number, patch: Partial<WfStep>) =>
    setDraft((d) => ({ ...d, steps: d.steps.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) }));
  const addStep = () => setDraft((d) => ({ ...d, steps: [...d.steps, emptyStep()] }));
  const removeStep = (i: number) => setDraft((d) => ({ ...d, steps: d.steps.filter((_, idx) => idx !== i) }));
  const moveStep = (i: number, to: number) => setDraft((d) => {
    if (to < 0 || to >= d.steps.length) return d;
    const steps = [...d.steps];
    [steps[i], steps[to]] = [steps[to], steps[i]];
    return { ...d, steps };
  });

  /** 条件的人话预览,如「本位币金额 > 500,000 时才经过此节点」 */
  const conditionText = (s: WfStep) => {
    const c = s.condition;
    if (!c) return '';
    const field = row?.conditionFields.find((f) => f.key === c.field);
    return t('wfcfg.preview', { field: field ? pickName(field) : c.field, op: c.op, value: Number(c.value ?? 0).toLocaleString('en-US') });
  };

  const save = async () => {
    if (!row) return;
    if (!draft.nameZh.trim() || !draft.nameEn.trim()) { message.warning(t('wfcfg.nameRequired')); return; }
    if (!draft.steps.length) { message.warning(t('wfcfg.needStep')); return; }
    for (const [i, s] of draft.steps.entries()) {
      const bad = !s.nameZh.trim() || !s.nameEn.trim()
        || (['role', 'user', 'position', 'deptLeaderOf', 'sealKeeper'].includes(s.assignee.type) && !s.assignee.value)
        || (s.condition && (!s.condition.field || s.condition.value === null || s.condition.value === undefined));
      if (bad) { message.warning(t('wfcfg.stepInvalid', { row: i + 1 })); return; }
    }
    // 节点 key:已有的保留,新增的按 step1/step2… 找没被占用的编号
    const used = new Set(draft.steps.map((s) => s.key).filter(Boolean));
    let seq = 1;
    const steps = draft.steps.map((s) => {
      if (s.key) return s;
      while (used.has(`step${seq}`)) seq++;
      used.add(`step${seq}`);
      return { ...s, key: `step${seq}` };
    });
    // 审批节点不带办理阶段与按钮文字;经办 / 备案节点的空值不提交
    const clean = (s: WfStep): WfStep => {
      const { stage, actionZh, actionEn, ...rest } = s;
      if (!s.kind || s.kind === 'approve') return { ...rest, kind: 'approve' };
      return { ...rest, ...(stage ? { stage } : {}), ...(actionZh?.trim() ? { actionZh: actionZh.trim() } : {}), ...(actionEn?.trim() ? { actionEn: actionEn.trim() } : {}) };
    };
    setBusy(true);
    try {
      await api(`/workflow/definitions/${row.docType}`, {
        method: 'PUT',
        body: { nameZh: draft.nameZh.trim(), nameEn: draft.nameEn.trim(), enabled: draft.enabled, steps: steps.map(clean), signedCopy: draft.signedCopy ?? 'none' },
      });
      message.success(t('common.saved'));
      await defs.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const roleOptions = (roles.data ?? []).map((r) => ({ value: r.code, label: `${pickName(r)} (${r.code})` }));
  const userOptions = (md?.users ?? []).map((u) => ({ value: u.id, label: `${pickName(u)} (${u.username})` }));
  const typeOptions = [
    { value: 'deptLeader', label: t('wfcfg.deptLeader') },
    { value: 'role', label: t('wfcfg.role') },
    { value: 'user', label: t('wfcfg.user') },
    { value: 'position', label: t('org2.wfPosition') },
    { value: 'superior', label: t('org2.wfSuperior') },
    { value: 'initiator', label: t('org2.wfInitiator') },
    { value: 'deptLeaderOf', label: t('org2.wfDeptLeaderOf') },
    { value: 'sealKeeper', label: t('org2.wfSealKeeper') },
  ];
  // 指定部门负责人:按部门编码;印章保管人:按印章类型(印章台账里该类印章的保管岗位任职人)
  const deptOptions = (md?.orgs ?? []).map((o) => ({ value: o.code, label: `${pickName(o)} (${o.code})` }));
  const sealKindOptions = ['company', 'contract', 'finance', 'legal', 'project'].map((k) => ({ value: k, label: t(`org2.sealKinds.${k}`) }));
  const deptName = (id: string) => pickName(md?.orgs.find((o) => o.id === id));
  const positionOptions = (positions.data ?? []).filter((p) => p.isActive).map((p) => ({ value: p.code, label: `${pickName(p)} · ${deptName(p.deptId)}` }));

  return (
    <Row gutter={12}>
      <Col xs={24} lg={7} xl={6}>
        <Card size="small" title={t('flow.docType')} loading={defs.loading && !defs.data}>
          {defs.data?.map((d) => (
            <div
              key={d.docType}
              className="erp-app-tile px-3 py-2 mb-1 cursor-pointer"
              style={{ background: d.docType === selected ? 'var(--erp-section-bg)' : undefined, borderLeft: `3px solid ${d.docType === selected ? 'var(--erp-primary)' : 'transparent'}` }}
              onClick={() => setSelected(d.docType)}
            >
              <div className="flex items-center justify-between">
                <b>{pickName({ nameZh: d.typeNameZh, nameEn: d.typeNameEn })}</b>
                {d.definition ? <Tag color="success" className="!m-0">{t('wfcfg.configured')}</Tag> : <Tag className="!m-0">{t('wfcfg.notConfigured')}</Tag>}
              </div>
              <div className="text-xs mt-1">
                <Typography.Text type="secondary">{d.docType}</Typography.Text>{' '}
                {d.definition && (d.definition.enabled ? <Tag color="processing">{t('wfcfg.enabled')}</Tag> : <Tag color="warning">{t('wfcfg.disabled')}</Tag>)}
              </div>
            </div>
          ))}
        </Card>
      </Col>

      <Col xs={24} lg={17} xl={18}>
        <Card
          size="small"
          title={row ? `${t('wfcfg.title')} - ${pickName({ nameZh: row.typeNameZh, nameEn: row.typeNameEn })}` : t('wfcfg.title')}
          extra={row && <Button type="primary" icon={<SaveOutlined />} loading={busy} onClick={save}>{t('common.save')}</Button>}
        >
          {!row ? <Empty /> : (
            <>
              <Alert type="info" showIcon className="mb-3" title={t('wfcfg.snapshotTip')} />
              <Row gutter={12} className="mb-3">
                <Col xs={24} md={9}>
                  <div className="mb-1">{t('wfcfg.nameZh')}</div>
                  <Input value={draft.nameZh} maxLength={60} onChange={(e) => setDraft({ ...draft, nameZh: e.target.value })} />
                </Col>
                <Col xs={24} md={9}>
                  <div className="mb-1">{t('wfcfg.nameEn')}</div>
                  <Input value={draft.nameEn} maxLength={100} onChange={(e) => setDraft({ ...draft, nameEn: e.target.value })} />
                </Col>
                <Col xs={24} md={6}>
                  <div className="mb-1">{t('wfcfg.enabled')}</div>
                  <Switch checked={draft.enabled} onChange={(v) => setDraft({ ...draft, enabled: v })} />
                </Col>
              </Row>

              {/* 签字版附件:已签字直接上传 / 批复后退回申请人上传 */}
              <div className="mb-4">
                <div className="mb-1"><b>{t('dp.signedCopy')}</b></div>
                <Radio.Group value={draft.signedCopy ?? 'none'} onChange={(e) => setDraft({ ...draft, signedCopy: e.target.value })}>
                  <Space direction="vertical" size={4}>
                    <Radio value="none">{t('dp.signedNone')}</Radio>
                    <Radio value="onSubmit">{t('dp.signedOnSubmit')}</Radio>
                    <Radio value="afterApproval">{t('dp.signedAfter')}</Radio>
                  </Space>
                </Radio.Group>
                {draft.signedCopy === 'afterApproval' && <Typography.Paragraph type="secondary" className="!mt-1 !mb-0" style={{ fontSize: 12 }}>{t('dp.signedAfterTip')}</Typography.Paragraph>}
              </div>

              <div className="flex items-center justify-between mb-2">
                <b>{t('wfcfg.steps')}</b>
                <Button size="small" icon={<PlusOutlined />} onClick={addStep}>{t('wfcfg.addStep')}</Button>
              </div>
              {!draft.steps.length && <Empty description={t('wfcfg.needStep')} />}
              {draft.steps.map((s, i) => (
                <Card
                  key={s.key || `new${i}`}
                  size="small"
                  className="mb-2"
                  title={<span><Tag color="blue">{i + 1}</Tag>{pickName(s) || t('wfcfg.newStep')}</span>}
                  extra={(
                    <Space size={4}>
                      <Button size="small" type="text" aria-label={t('common.moveUp')} icon={<ArrowUpOutlined />} disabled={i === 0} onClick={() => moveStep(i, i - 1)} />
                      <Button size="small" type="text" aria-label={t('common.moveDown')} icon={<ArrowDownOutlined />} disabled={i === draft.steps.length - 1} onClick={() => moveStep(i, i + 1)} />
                      <Button size="small" type="text" danger aria-label={t('common.delete')} icon={<DeleteOutlined />} onClick={() => removeStep(i)} />
                    </Space>
                  )}
                >
                  <Row gutter={12}>
                    <Col xs={24} md={8}>
                      <div className="mb-1">{t('wfcfg.stepNameZh')}</div>
                      <Input value={s.nameZh} maxLength={40} onChange={(e) => setStep(i, { nameZh: e.target.value })} />
                    </Col>
                    <Col xs={24} md={8}>
                      <div className="mb-1">{t('wfcfg.stepNameEn')}</div>
                      <Input value={s.nameEn} maxLength={80} onChange={(e) => setStep(i, { nameEn: e.target.value })} />
                    </Col>
                    <Col xs={24} md={8}>
                      <div className="mb-1">{t('wfcfg.assigneeType')}</div>
                      <Select
                        className="w-full" options={typeOptions} value={s.assignee.type}
                        onChange={(type) => setStep(i, { assignee: type === 'role' ? { type, mode: 'any' } : { type } })}
                      />
                    </Col>
                    {s.assignee.type === 'role' && (
                      <Col xs={24} md={16} className="mt-2">
                        <Space wrap>
                          <Select
                            showSearch optionFilterProp="label" style={{ width: 260 }} placeholder={t('wfcfg.pickRole')}
                            options={roleOptions} value={s.assignee.value}
                            onChange={(value) => setStep(i, { assignee: { ...s.assignee, value } })}
                          />
                          <Radio.Group
                            value={s.assignee.mode ?? 'any'}
                            onChange={(e) => setStep(i, { assignee: { ...s.assignee, mode: e.target.value } })}
                            options={[{ value: 'any', label: t('wfcfg.modeAny') }, { value: 'all', label: t('wfcfg.modeAll') }]}
                          />
                        </Space>
                      </Col>
                    )}
                    {s.assignee.type === 'position' && (
                      <Col xs={24} md={8} className="mt-2">
                        <Select
                          showSearch optionFilterProp="label" className="w-full" placeholder={t('org2.pickPosition')}
                          options={positionOptions} value={s.assignee.value}
                          onChange={(value) => setStep(i, { assignee: { type: 'position', value } })}
                        />
                      </Col>
                    )}
                    {(s.assignee.type === 'deptLeaderOf' || s.assignee.type === 'sealKeeper') && (
                      <Col xs={24} md={8} className="mt-2">
                        <Select
                          showSearch optionFilterProp="label" className="w-full"
                          placeholder={t(s.assignee.type === 'deptLeaderOf' ? 'org2.pickDept' : 'org2.pickSealKind')}
                          options={s.assignee.type === 'deptLeaderOf' ? deptOptions : sealKindOptions} value={s.assignee.value}
                          onChange={(value) => setStep(i, { assignee: { type: s.assignee.type, value } })}
                        />
                      </Col>
                    )}
                    {s.assignee.type === 'user' && (
                      <Col xs={24} md={8} className="mt-2">
                        <Select
                          showSearch optionFilterProp="label" className="w-full" placeholder={t('wfcfg.pickUser')}
                          options={userOptions} value={s.assignee.value}
                          onChange={(value) => setStep(i, { assignee: { type: 'user', value } })}
                        />
                      </Col>
                    )}
                  </Row>

                  <Row gutter={12} className="mt-2">
                    <Col xs={24} md={8}>
                      <div className="mb-1">{t('p2.nodeKind')}</div>
                      <Select
                        className="w-full" value={s.kind ?? 'approve'}
                        options={(['approve', 'handle', 'file'] as const).map((k) => ({ value: k, label: t(`p2.kind.${k}`) }))}
                        // 切换类型时清掉不再适用的阶段(类型不同,阶段列表也不同)
                        onChange={(kind) => setStep(i, { kind, stage: null })}
                      />
                    </Col>
                    {s.kind && s.kind !== 'approve' && (
                      <>
                        <Col xs={24} md={8}>
                          <div className="mb-1">{t('p2.stage')}</div>
                          <Select
                            className="w-full" allowClear placeholder={t('p2.stageNone')} value={s.stage ?? undefined}
                            options={(row.stages ?? []).filter((x) => x.kind === s.kind).map((x) => ({ value: x.key, label: pickName(x) }))}
                            onChange={(stage) => setStep(i, { stage: stage ?? null })}
                          />
                        </Col>
                        <Col xs={12} md={4}>
                          <div className="mb-1">{t('p2.btnZh')}</div>
                          <Input value={s.actionZh ?? ''} maxLength={20} placeholder={t('p2.btnPh')} onChange={(e) => setStep(i, { actionZh: e.target.value })} />
                        </Col>
                        <Col xs={12} md={4}>
                          <div className="mb-1">{t('p2.btnEn')}</div>
                          <Input value={s.actionEn ?? ''} maxLength={40} placeholder={t('p2.btnPh')} onChange={(e) => setStep(i, { actionEn: e.target.value })} />
                        </Col>
                      </>
                    )}
                  </Row>

                  <div className="mt-3">
                    <Space>
                      <span>{t('wfx.timeoutHours')}</span>
                      <InputNumber
                        min={1} max={720} precision={0} style={{ width: 180 }} placeholder={t('wfx.timeoutPh')}
                        value={s.timeoutHours ?? null} onChange={(v) => setStep(i, { timeoutHours: v === null ? null : Number(v) })}
                      />
                    </Space>
                  </div>
                  <div className="mt-3">
                    <Space>
                      <Switch
                        size="small" checked={!!s.condition}
                        onChange={(on) => setStep(i, { condition: on ? { field: row.conditionFields[0]?.key ?? '', op: '>', value: 0 } : null })}
                      />
                      <span>{t('wfcfg.condition')}</span>
                    </Space>
                    {s.condition && (
                      <div className="mt-2">
                        <Space wrap>
                          <Select
                            style={{ width: 180 }} value={s.condition.field}
                            options={row.conditionFields.map((f) => ({ value: f.key, label: pickName(f) }))}
                            onChange={(field) => setStep(i, { condition: { ...s.condition!, field } })}
                          />
                          <Select
                            style={{ width: 80 }} value={s.condition.op} options={OPS.map((o) => ({ value: o, label: o }))}
                            onChange={(op) => setStep(i, { condition: { ...s.condition!, op } })}
                          />
                          <InputNumber
                            style={{ width: 180 }} value={s.condition.value}
                            onChange={(value) => setStep(i, { condition: { ...s.condition!, value: value as number } })}
                          />
                        </Space>
                        <div className="mt-1"><Typography.Text type="secondary">{conditionText(s)}</Typography.Text></div>
                      </div>
                    )}
                  </div>
                </Card>
              ))}
            </>
          )}
        </Card>
      </Col>
    </Row>
  );
}

export default function WorkflowConfigPage() {
  const { t } = useTranslation();
  return (
    <Tabs
      items={[
        { key: 'defs', label: t('wfx.tabDefs'), children: <DefinitionsTab /> },
        { key: 'reminder', label: t('wfx.tabReminder'), children: <ReminderTab /> },
        { key: 'rules', label: t('p2.tabRules'), children: <RulesTab /> },
        { key: 'reassign', label: t('wfx.tabReassign'), children: <ReassignTab /> },
      ]}
    />
  );
}
