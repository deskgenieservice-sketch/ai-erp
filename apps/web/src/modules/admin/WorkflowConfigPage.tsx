// 审批流程配置:左侧选单据类型,右侧上方是随编辑实时更新的流程图,下方逐个编辑审批节点 / 条件分支
//   - 节点可多选处理人(如几个办事处负责人),或签 / 会签;条件分支按条件走不同的节点
//   - 每一步修改都可撤销 / 重做(Ctrl+Z / Ctrl+Y),单个节点可还原到已保存的样子,也可整体放弃修改
//   - 流程 / 节点 / 分支名称只显示当前界面语言,另一种语言自动翻译(见 BilingualInput)
// 另有「催办设置」「待办改派」两个页签(见 WorkflowAdminTabs)
// 保存后只影响之后提交的单据,审批中的单据按提交时的流程快照继续
import { BranchesOutlined, DownOutlined, InfoCircleOutlined, PlusOutlined, RedoOutlined, SaveOutlined, UndoOutlined, UpOutlined } from '@ant-design/icons';
import { App, Button, Card, Col, Empty, Popconfirm, Row, Select, Space, Switch, Tabs, Tag, theme, Tooltip, Typography } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { BilingualInput } from '../../components/BilingualInput';
import { Named, pickName } from '../../utils/format';
import { useMasterdata, userLabel } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { useTabParam } from '../../utils/useTabParam';
import { BranchGroupEditor } from './BranchGroupEditor';
import { EditorCtx, StepEditor } from './StepEditor';
import { useUndo } from './useUndo';
import {
  addBranch, allSteps, assigneeValues, condValueText, Definition, emptyGroup, emptyStep, groupIncomplete, indexByKey, insertNode, isGroup, moveBranch, moveNode,
  newKey, normalize, removeBranch, removeNode, replaceNode, ROOT, stepIncomplete, toPayload, updateBranch, updateNode, WfCondition, WfNode, WfStep,
} from './wf-model';
import { ReassignTab, ReminderTab, RulesTab } from './WorkflowAdminTabs';
import { DiagramNode, DiagramStep, WorkflowDiagram, WorkflowLegend } from './WorkflowDiagram';

interface DocTypeRow {
  docType: string; typeNameZh: string; typeNameEn: string;
  conditionFields: { key: string; nameZh: string; nameEn: string }[];
  stages?: { key: string; nameZh: string; nameEn: string; kind: 'handle' | 'file' }[];
  definition: Definition | null;
}
interface RoleLite extends Named { id: string; code: string }
interface PositionLite extends Named { id: string; code: string; deptId: string; isActive: boolean }

const DIAGRAM_KEY = 'erp_wf_diagram_open';
const readDiagramOpen = () => { try { return localStorage.getItem(DIAGRAM_KEY) !== '0'; } catch { return true; } };
const EMPTY: Definition = { nameZh: '', nameEn: '', enabled: true, steps: [] };
/** 比较草稿与已保存版本(判断是否有未保存修改 / 单个节点能否还原) */
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function DefinitionsTab() {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const { message, modal } = App.useApp();
  const md = useMasterdata();
  const defs = useApi(() => api<DocTypeRow[]>('/workflow/definitions'), []);
  const roles = useApi(() => api<RoleLite[]>('/iam/roles'), []);
  const positions = useApi(() => api<PositionLite[]>('/iam/positions'), []);
  const [selected, setSelected] = useState<string>();
  const { state: draft, set, undo, redo, reset, canUndo, canRedo } = useUndo<Definition>(EMPTY);
  // 已保存的版本(规整后),用于判断未保存修改与单个节点还原
  const [baseline, setBaseline] = useState<Definition>(EMPTY);
  const [busy, setBusy] = useState(false);
  // 当前选中的节点 / 分支组 key(流程图与下方设置卡片联动)
  const [active, setActive] = useState<string | null>(null);
  const [diagramOpen, setDiagramOpen] = useState(readDiagramOpen);
  const cardRefs = useRef(new Map<string, HTMLDivElement | null>());
  // 新增 / 移动后滚到该卡片(等渲染完成)
  const [scrollTo, setScrollTo] = useState<string | null>(null);

  const row = defs.data?.find((d) => d.docType === selected);
  const dirty = !!row && !same(toPayload(draft), toPayload(baseline));

  // 默认选中第一个单据类型
  useEffect(() => {
    if (!selected && defs.data?.length) setSelected(defs.data[0].docType);
  }, [defs.data, selected]);

  // 切换类型或保存后数据刷新:回填草稿并清空撤销历史;未配置时给一个空白默认值
  useEffect(() => {
    if (!row) return;
    const loaded = normalize(row.definition
      ? structuredClone(row.definition)
      : { nameZh: `${row.typeNameZh}审批流程`, nameEn: `${row.typeNameEn} Approval`, enabled: true, steps: [] });
    setBaseline(loaded);
    reset(loaded);
    setActive(null);
  }, [row, reset]);

  useEffect(() => {
    if (!scrollTo) return;
    cardRefs.current.get(scrollTo)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    setScrollTo(null);
  }, [scrollTo]);

  // 撤销 / 重做快捷键:只在本页签可见时生效;输入框里也走这里(受控输入框的浏览器原生撤销不可靠)
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !rootRef.current?.offsetParent) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  // 有未保存修改时切换单据类型先确认
  const pickDocType = (docType: string) => {
    if (docType === selected) return;
    if (!dirty) { setSelected(docType); return; }
    modal.confirm({ title: t('wfd.leaveTitle'), content: t('wfd.leaveContent'), okText: t('wfd.discard'), okButtonProps: { danger: true }, onOk: () => setSelected(docType) });
  };

  const focus = (key: string) => { setActive(key); setScrollTo(key); };
  const toggleDiagram = () => setDiagramOpen((v) => {
    try { localStorage.setItem(DIAGRAM_KEY, v ? '0' : '1'); } catch { /* 无痕模式等:只是不记住 */ }
    return !v;
  });

  // —— 编辑操作(全部经 set,可撤销)——
  const setSteps = (fn: (steps: WfNode[]) => WfNode[], tag?: string) => set((d) => ({ ...d, steps: fn(d.steps) }), tag);
  const groupNames = () => ({
    group: { nameZh: '条件分支', nameEn: 'Condition Branch' },
    branch1: { nameZh: '分支 1', nameEn: 'Branch 1' },
    other: { nameZh: '其他情况', nameEn: 'Otherwise' },
  });
  const insertStep = (container: string, at: number) => { const s = emptyStep(); setSteps((st) => insertNode(st, container, at, s)); focus(s.key); };
  const insertGroup = (at: number) => {
    const g = emptyGroup(groupNames(), row?.conditionFields[0]?.key ?? 'baseAmount');
    setSteps((st) => insertNode(st, ROOT, at, g));
    focus(g.key);
  };
  const saved = useMemo(() => indexByKey(baseline.steps), [baseline]);
  /** 与已保存版本不同的节点 / 分支组才给「还原」 */
  const revertOf = (key: string, current: WfNode) => {
    const old = saved.get(key);
    if (!old || same(old, current)) return undefined;
    return () => setSteps((st) => replaceNode(st, key, structuredClone(old)));
  };

  /** 条件的人话预览,如「本位币金额 > 500,000 时才经过此节点」 */
  const fieldName = (key: string) => { const f = row?.conditionFields.find((x) => x.key === key); return f ? pickName(f) : key; };
  const condShort = (c: WfCondition) => `${fieldName(c.field)} ${c.op} ${condValueText(c.value)}`;

  const save = async () => {
    if (!row) return;
    if (!draft.nameZh.trim() && !draft.nameEn.trim()) { message.warning(t('wfcfg.nameRequired')); return; }
    const steps = allSteps(draft.steps);
    if (!steps.length) { message.warning(t('wfcfg.needStep')); return; }
    const badStep = steps.findIndex(stepIncomplete);
    if (badStep >= 0) { message.warning(t('wfd.stepInvalidNamed', { name: pickName(steps[badStep]) || t('wfcfg.newStep') })); focus(steps[badStep].key); return; }
    const badGroup = draft.steps.find((n) => isGroup(n) && groupIncomplete(n));
    if (badGroup) { message.warning(t('wfd.groupInvalid', { name: pickName(badGroup) })); focus(badGroup.key); return; }
    setBusy(true);
    try {
      const body = toPayload(draft);
      await api(`/workflow/definitions/${row.docType}`, { method: 'PUT', body: { ...body, signedCopy: draft.signedCopy ?? 'none' } });
      message.success(t('common.saved'));
      await defs.reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  // —— 下拉选项 ——
  const deptName = (id: string) => pickName(md?.orgs.find((o) => o.id === id));
  const ctx: EditorCtx = {
    typeOptions: [
      { value: 'deptLeader', label: t('wfcfg.deptLeader') },
      { value: 'role', label: t('wfcfg.role') },
      { value: 'user', label: t('wfcfg.user') },
      { value: 'position', label: t('org2.wfPosition') },
      { value: 'superior', label: t('org2.wfSuperior') },
      { value: 'initiator', label: t('org2.wfInitiator') },
      { value: 'deptLeaderOf', label: t('org2.wfDeptLeaderOf') },
      { value: 'sealKeeper', label: t('org2.wfSealKeeper') },
    ],
    valueOptions: {
      role: (roles.data ?? []).map((r) => ({ value: r.code, label: `${pickName(r)} (${r.code})` })),
      user: (md?.users ?? []).map((u) => ({ value: u.id, label: userLabel(u, md) })),
      position: (positions.data ?? []).filter((p) => p.isActive).map((p) => ({ value: p.code, label: `${pickName(p)} · ${deptName(p.deptId)}` })),
      // 指定部门负责人:按部门编码(如多个办事处);印章保管人:按印章类型
      deptLeaderOf: (md?.orgs ?? []).map((o) => ({ value: o.code, label: `${pickName(o)} (${o.code})` })),
      sealKeeper: ['company', 'contract', 'finance', 'legal', 'project'].map((k) => ({ value: k, label: t(`org2.sealKinds.${k}`) })),
    },
    conditionFields: row?.conditionFields ?? [],
    stages: row?.stages ?? [],
    conditionText: (c) => t('wfcfg.preview', { field: fieldName(c.field), op: c.op, value: condValueText(c.value) }),
  };

  /** 处理人的人话描述(流程图节点第二行);多个对象用顿号连接 */
  const assigneeText = (s: WfStep): string => {
    const { type } = s.assignee;
    const values = assigneeValues(s.assignee);
    const nameOf = (v: string) => {
      switch (type) {
        case 'role': return pickName(roles.data?.find((r) => r.code === v)) || v;
        case 'user': return pickName(md?.users.find((u) => u.id === v)) || v;
        case 'position': return pickName(positions.data?.find((p) => p.code === v)) || v;
        case 'deptLeaderOf': return pickName(md?.orgs.find((o) => o.code === v)) || v;
        case 'sealKeeper': return t(`org2.sealKinds.${v}`);
        default: return v;
      }
    };
    if (!['role', 'user', 'position', 'deptLeaderOf', 'sealKeeper'].includes(type)) return t(`wfd.assignee.${type}`);
    if (!values.length) return '';
    return t(`wfd.assignee.${type}`, { name: values.map(nameOf).join(t('wfd.sep')) });
  };
  const toDiagramStep = (s: WfStep): DiagramStep => ({
    key: s.key,
    name: pickName(s),
    kind: s.kind ?? 'approve',
    assignee: assigneeText(s),
    allSign: s.assignee.mode === 'all' && (assigneeValues(s.assignee).length > 1 || ['role', 'position', 'sealKeeper'].includes(s.assignee.type)),
    condition: s.condition ? condShort(s.condition) : '',
    timeoutHours: s.timeoutHours ?? null,
    stage: s.stage ? pickName(row?.stages?.find((x) => x.key === s.stage)) : '',
    isUploadSigned: s.stage === 'upload_signed',
    incomplete: stepIncomplete(s),
  });
  const diagramNodes: DiagramNode[] = draft.steps.map((n) => (isGroup(n)
    ? {
      type: 'group',
      group: {
        key: n.key, name: pickName(n), incomplete: groupIncomplete(n),
        branches: n.branches.map((b, i) => ({
          key: b.key, name: pickName(b), cond: b.conditions.map(condShort).join(t('wfd.andSep')),
          isDefault: !b.conditions.length && i === n.branches.length - 1, steps: b.steps.map(toDiagramStep),
        })),
      },
    }
    : { type: 'step', step: toDiagramStep(n) }));

  const label = (text: string) => <div className="mb-1" style={{ color: token.colorTextSecondary, fontSize: 13 }}>{text}</div>;

  return (
    <Row gutter={12} ref={rootRef}>
      <Col xs={24} lg={7} xl={6}>
        <Card size="small" className="erp-side-list" title={t('flow.docType')} loading={defs.loading && !defs.data}>
          {defs.data?.map((d) => (
            <div
              key={d.docType}
              className="erp-app-tile px-3 py-2 mb-1 cursor-pointer"
              style={{ background: d.docType === selected ? 'var(--erp-section-bg)' : undefined, borderLeft: `3px solid ${d.docType === selected ? 'var(--erp-primary)' : 'transparent'}` }}
              onClick={() => pickDocType(d.docType)}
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
          className="erp-wf-editor"
          title={(
            <span className="flex items-center gap-2">
              {row ? `${t('wfcfg.title')} - ${pickName({ nameZh: row.typeNameZh, nameEn: row.typeNameEn })}` : t('wfcfg.title')}
              {dirty && <Tag color="warning" className="!m-0">{t('wfd.unsaved')}</Tag>}
            </span>
          )}
          extra={row && (
            <Space size={4}>
              <Tooltip title={`${t('wfd.undo')} (Ctrl+Z)`}><Button icon={<UndoOutlined />} disabled={!canUndo} onClick={undo} aria-label={t('wfd.undo')} /></Tooltip>
              <Tooltip title={`${t('wfd.redo')} (Ctrl+Y)`}><Button icon={<RedoOutlined />} disabled={!canRedo} onClick={redo} aria-label={t('wfd.redo')} /></Tooltip>
              <Popconfirm title={t('wfd.discardConfirm')} onConfirm={() => { reset(structuredClone(baseline)); setActive(null); }} disabled={!dirty}>
                <Button disabled={!dirty}>{t('wfd.discard')}</Button>
              </Popconfirm>
              <Button type="primary" icon={<SaveOutlined />} loading={busy} onClick={save}>{t('common.save')}</Button>
            </Space>
          )}
        >
          {!row ? <Empty /> : (
            <>
              {/* 基本设置:一行放下 */}
              <div style={{ flex: 'none' }}>
                <Row gutter={12} align="top">
                  <Col xs={24} md={10}>
                    {label(t('wfd.flowName'))}
                    <BilingualInput
                      zh={draft.nameZh} en={draft.nameEn} maxZh={60} maxEn={100} ariaLabel={t('wfd.flowName')}
                      onChange={(v) => set((d) => ({ ...d, nameZh: v.zh, nameEn: v.en }), 'flow.name')}
                    />
                  </Col>
                  <Col xs={16} md={10}>
                    {label(t('wfd.signedCopy'))}
                    <Select
                      className="w-full" value={draft.signedCopy ?? 'none'} onChange={(v) => set((d) => ({ ...d, signedCopy: v }))}
                      options={[
                        { value: 'none', label: t('dp.signedNone') },
                        { value: 'onSubmit', label: t('dp.signedOnSubmit') },
                        { value: 'afterApproval', label: t('dp.signedAfter') },
                      ]}
                    />
                  </Col>
                  <Col xs={8} md={4}>
                    {label(t('wfcfg.enabled'))}
                    <Switch checked={draft.enabled} onChange={(v) => set((d) => ({ ...d, enabled: v }))} />
                  </Col>
                </Row>
                <div className="mt-2" style={{ fontSize: 12, color: token.colorTextTertiary }}>
                  <InfoCircleOutlined /> {t('wfcfg.snapshotTip')}
                  {draft.signedCopy === 'afterApproval' && <>;{t('dp.signedAfterTip')}</>}
                </div>
              </div>

              {/* 流程图:随编辑实时更新,可收起 */}
              <div className="erp-wfd-panel mt-3 mb-3" style={{ flex: 'none', border: `1px solid ${token.colorBorderSecondary}`, borderRadius: token.borderRadiusLG }}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" style={{ borderBottom: diagramOpen ? `1px solid ${token.colorBorderSecondary}` : undefined }}>
                  <b>{t('wfd.diagram')}</b>
                  {!draft.enabled && <Tag color="warning" className="!m-0">{t('wfd.disabledTag')}</Tag>}
                  {diagramOpen && <WorkflowLegend />}
                  <Button size="small" type="link" className="!ml-auto" icon={diagramOpen ? <UpOutlined /> : <DownOutlined />} onClick={toggleDiagram} aria-expanded={diagramOpen}>
                    {t(diagramOpen ? 'wfd.collapse' : 'wfd.expand')}
                  </Button>
                </div>
                {diagramOpen && (
                  <div className="py-2" style={{ opacity: draft.enabled ? 1 : 0.6 }}>
                    <WorkflowDiagram nodes={diagramNodes} signedCopy={draft.signedCopy ?? 'none'} activeKey={active} onSelect={focus} onInsert={insertStep} />
                    <div className="px-3" style={{ fontSize: 12, color: token.colorTextTertiary }}>{t('wfd.clickTip')}</div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between mb-2" style={{ flex: 'none' }}>
                <b>{t('wfd.stepsCount', { n: allSteps(draft.steps).length })}</b>
                <Space size={4}>
                  <Button size="small" icon={<PlusOutlined />} onClick={() => insertStep(ROOT, draft.steps.length)}>{t('wfcfg.addStep')}</Button>
                  <Button size="small" icon={<BranchesOutlined />} onClick={() => insertGroup(draft.steps.length)}>{t('wfd.addGroupItem')}</Button>
                </Space>
              </div>

              {/* 节点设置:单独滚动 */}
              <div className="erp-wf-steps">
                {!draft.steps.length && <Empty description={t('wfd.empty')} />}
                {draft.steps.map((n, i) => {
                  const common = { canUp: i > 0, canDown: i < draft.steps.length - 1 };
                  if (isGroup(n)) {
                    return (
                      <BranchGroupEditor
                        key={n.key} group={n} label={String(i + 1)} activeKey={active} onActivate={setActive} ctx={ctx} {...common}
                        cardRef={(key, el) => { cardRefs.current.set(key, el); }}
                        h={{
                          onGroupChange: (patch, tag) => setSteps((st) => updateNode(st, n.key, patch), tag),
                          onBranchChange: (bk, patch, tag) => setSteps((st) => updateBranch(st, n.key, bk, patch), tag),
                          onAddBranch: () => setSteps((st) => addBranch(st, n.key, {
                            key: newKey('b'), nameZh: `分支 ${n.branches.length}`, nameEn: `Branch ${n.branches.length}`,
                            conditions: [{ field: row.conditionFields[0]?.key ?? 'baseAmount', op: '>', value: 0 }], steps: [],
                          })),
                          onRemoveBranch: (bk) => setSteps((st) => removeBranch(st, n.key, bk)),
                          onMoveBranch: (bk, dir) => setSteps((st) => moveBranch(st, n.key, bk, dir)),
                          onAddStep: (bk, at) => insertStep(`${n.key}/${bk}`, at),
                          onStepChange: (sk, patch, tag) => setSteps((st) => updateNode(st, sk, patch), tag),
                          onMoveStep: (sk, dir) => { setSteps((st) => moveNode(st, sk, dir)); setScrollTo(sk); },
                          onRemoveStep: (sk) => { setSteps((st) => removeNode(st, sk)); if (active === sk) setActive(null); },
                          onRevertStep: (sk) => { const cur = n.branches.flatMap((b) => b.steps).find((x) => x.key === sk); return cur ? revertOf(sk, cur) : undefined; },
                          onMoveGroup: (dir) => { setSteps((st) => moveNode(st, n.key, dir)); setScrollTo(n.key); },
                          onRemoveGroup: () => { setSteps((st) => removeNode(st, n.key)); if (active === n.key) setActive(null); },
                          onRevertGroup: revertOf(n.key, n),
                        }}
                      />
                    );
                  }
                  return (
                    <StepEditor
                      key={n.key} step={n} label={String(i + 1)} ctx={ctx} {...common}
                      active={active === n.key} onActivate={() => setActive(n.key)}
                      onChange={(patch, tag) => setSteps((st) => updateNode(st, n.key, patch), tag)}
                      onMove={(dir) => { setSteps((st) => moveNode(st, n.key, dir)); setScrollTo(n.key); }}
                      onRemove={() => { setSteps((st) => removeNode(st, n.key)); if (active === n.key) setActive(null); }}
                      onRevert={revertOf(n.key, n)}
                      cardRef={(el) => { cardRefs.current.set(n.key, el); }}
                    />
                  );
                })}
                {draft.steps.length > 0 && (
                  <Space className="mt-1">
                    <Button size="small" type="dashed" icon={<PlusOutlined />} onClick={() => insertStep(ROOT, draft.steps.length)}>{t('wfd.addStepItem')}</Button>
                    <Button size="small" type="dashed" icon={<BranchesOutlined />} onClick={() => insertGroup(draft.steps.length)}>{t('wfd.addGroupItem')}</Button>
                  </Space>
                )}
              </div>
            </>
          )}
        </Card>
      </Col>
    </Row>
  );
}

export default function WorkflowConfigPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useTabParam(['defs', 'reminder', 'rules', 'reassign']);
  return (
    <Tabs
      activeKey={tab} onChange={setTab}
      items={[
        { key: 'defs', label: t('wfx.tabDefs'), children: <DefinitionsTab /> },
        { key: 'reminder', label: t('wfx.tabReminder'), children: <ReminderTab /> },
        { key: 'rules', label: t('p2.tabRules'), children: <RulesTab /> },
        { key: 'reassign', label: t('wfx.tabReassign'), children: <ReassignTab /> },
      ]}
    />
  );
}
