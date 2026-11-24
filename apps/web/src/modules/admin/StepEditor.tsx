// 单个审批节点的设置卡片(主线与条件分支里共用)
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, UndoOutlined } from '@ant-design/icons';
import { Button, Card, Col, Input, InputNumber, Popconfirm, Radio, Row, Select, Space, Switch, Tag, theme, Tooltip, Typography } from 'antd';
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BilingualInput } from '../../components/BilingualInput';
import { pickName } from '../../utils/format';
import { assigneeValues, kindOf, MULTI_TYPES, OPS, stepIncomplete, StepKind, WfCondition, WfStep } from './wf-model';

type Opt = { value: string; label: string };
/** 编辑器共用的下拉选项与单据信息 */
export interface EditorCtx {
  typeOptions: Opt[];
  valueOptions: Record<'role' | 'user' | 'position' | 'deptLeaderOf' | 'sealKeeper', Opt[]>;
  conditionFields: { key: string; nameZh: string; nameEn: string }[];
  stages: { key: string; nameZh: string; nameEn: string; kind: 'handle' | 'file' }[];
  conditionText: (c: WfCondition) => string;
}

export const kindColorOf = (token: ReturnType<typeof theme.useToken>['token'], k: StepKind) =>
  ({ approve: token.blue6, handle: token.orange6, file: token.green6 })[k];

/** 单个条件的编辑行:字段 / 运算符 / 数值 */
export function ConditionRow({ ctx, value, onChange, extra }: { ctx: EditorCtx; value: WfCondition; onChange: (c: WfCondition) => void; extra?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Space wrap size={6}>
      <Select
        style={{ width: 170 }} value={value.field}
        options={ctx.conditionFields.map((f) => ({ value: f.key, label: pickName(f) }))}
        onChange={(field) => onChange({ ...value, field })}
      />
      <Select style={{ width: 72 }} value={value.op} options={OPS.map((o) => ({ value: o, label: o }))} onChange={(op) => onChange({ ...value, op })} />
      {/* 数字按数值比较,其他按文字比较(如印章类型、办事处编码) */}
      <Input
        style={{ width: 170 }} value={String(value.value ?? '')} placeholder={t('wfd.condValuePh')}
        onChange={(e) => { const raw = e.target.value; const n = Number(raw); onChange({ ...value, value: raw.trim() !== '' && !Number.isNaN(n) ? n : raw }); }}
      />
      {extra}
    </Space>
  );
}

const PLACEHOLDER: Record<string, string> = { position: 'org2.pickPosition', deptLeaderOf: 'org2.pickDept', sealKeeper: 'org2.pickSealKind', user: 'wfcfg.pickUser', role: 'wfcfg.pickRole' };

export function StepEditor({ step: s, label, active, onActivate, onChange, onMove, canUp, canDown, onRemove, onRevert, ctx, cardRef }: {
  step: WfStep;
  /** 卡片上的序号,如「3」「2-1」 */
  label: string;
  active: boolean;
  onActivate: () => void;
  /** tag:连续输入合并成一步撤销 */
  onChange: (patch: Partial<WfStep>, tag?: string) => void;
  onMove: (dir: -1 | 1) => void;
  canUp: boolean;
  canDown: boolean;
  onRemove: () => void;
  /** 与已保存版本不同时才有:还原到已保存的样子 */
  onRevert?: () => void;
  ctx: EditorCtx;
  cardRef: (el: HTMLDivElement | null) => void;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const kind = kindOf(s);
  const color = kindColorOf(token, kind);
  const incomplete = stepIncomplete(s);
  const multi = MULTI_TYPES.includes(s.assignee.type);
  const values = assigneeValues(s.assignee);
  const field = (text: string) => <div className="mb-1" style={{ color: token.colorTextSecondary, fontSize: 13 }}>{text}</div>;
  // 选了多个对象,或角色 / 岗位(可能多人任职)时才有「或签 / 会签」
  const showMode = multi && (values.length > 1 || s.assignee.type === 'role' || s.assignee.type === 'position' || s.assignee.type === 'sealKeeper');

  return (
    <Card
      ref={cardRef}
      size="small"
      className={`erp-wf-step mb-2${active ? ' is-active' : ''}`}
      style={{ '--step-color': color } as CSSProperties}
      onClick={onActivate}
      title={(
        <span className="flex items-center gap-2" style={{ minWidth: 0 }}>
          <span style={{ flex: 'none', minWidth: 22, height: 22, padding: '0 6px', borderRadius: 11, background: color, color: token.colorWhite, fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{label}</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{pickName(s) || t('wfcfg.newStep')}</span>
          <Tag className="!m-0" color={kind === 'approve' ? 'blue' : kind === 'handle' ? 'orange' : 'green'}>{t(`p2.kind.${kind}`)}</Tag>
          {s.condition && <Tag className="!m-0">{t('wfd.cond')}</Tag>}
          {incomplete && <Tag className="!m-0" color="error">{t('wfd.incomplete')}</Tag>}
        </span>
      )}
      extra={(
        <Space size={2} onClick={(e) => e.stopPropagation()}>
          {onRevert && (
            <Tooltip title={t('wfd.revertTip')}>
              <Button size="small" type="text" icon={<UndoOutlined />} onClick={onRevert}>{t('wfd.revert')}</Button>
            </Tooltip>
          )}
          <Button size="small" type="text" aria-label={t('common.moveUp')} icon={<ArrowUpOutlined />} disabled={!canUp} onClick={() => onMove(-1)} />
          <Button size="small" type="text" aria-label={t('common.moveDown')} icon={<ArrowDownOutlined />} disabled={!canDown} onClick={() => onMove(1)} />
          <Popconfirm title={t('wfd.removeStepConfirm')} onConfirm={onRemove}>
            <Button size="small" type="text" danger aria-label={t('common.delete')} icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      )}
    >
      <Row gutter={[12, 10]}>
        <Col xs={24} md={8}>
          {field(t('wfd.stepName'))}
          <BilingualInput
            zh={s.nameZh} en={s.nameEn} maxZh={40} maxEn={80} ariaLabel={t('wfd.stepName')}
            status={!s.nameZh.trim() && !s.nameEn.trim() ? 'error' : undefined}
            onChange={(v) => onChange({ nameZh: v.zh, nameEn: v.en }, `${s.key}.name`)}
          />
        </Col>
        <Col xs={12} md={8}>
          {field(t('p2.nodeKind'))}
          <Select
            className="w-full" value={kind}
            options={(['approve', 'handle', 'file'] as const).map((k) => ({ value: k, label: t(`p2.kind.${k}`) }))}
            // 切换类型时清掉不再适用的阶段(类型不同,阶段列表也不同)
            onChange={(k) => onChange({ kind: k, stage: null })}
          />
        </Col>
        <Col xs={12} md={8}>
          {field(t('wfcfg.assigneeType'))}
          <Select
            className="w-full" options={ctx.typeOptions} value={s.assignee.type}
            onChange={(type) => onChange({ assignee: MULTI_TYPES.includes(type) ? { type, values: [], mode: 'any' } : { type } })}
          />
        </Col>

        {multi && (
          <Col xs={24}>
            {field(t('wfd.targets'))}
            <Space wrap align="start" style={{ width: '100%' }}>
              <Select
                mode="multiple" showSearch optionFilterProp="label" allowClear maxTagCount="responsive" style={{ minWidth: 320, maxWidth: 560 }}
                placeholder={t(PLACEHOLDER[s.assignee.type])} status={values.length ? undefined : 'error'}
                options={ctx.valueOptions[s.assignee.type as keyof EditorCtx['valueOptions']]} value={values}
                onChange={(v: string[]) => onChange({ assignee: { ...s.assignee, value: undefined, values: v } })}
              />
              {showMode && (
                <Radio.Group
                  value={s.assignee.mode ?? 'any'}
                  onChange={(e) => onChange({ assignee: { ...s.assignee, mode: e.target.value } })}
                  options={[{ value: 'any', label: t('wfcfg.modeAny') }, { value: 'all', label: t('wfcfg.modeAll') }]}
                />
              )}
            </Space>
            {values.length > 1 && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t((s.assignee.mode ?? 'any') === 'all' ? 'wfd.multiAllTip' : 'wfd.multiAnyTip', { n: values.length })}
              </Typography.Text>
            )}
          </Col>
        )}

        {kind !== 'approve' && (
          <>
            <Col xs={24} md={8}>
              {field(t('p2.stage'))}
              <Select
                className="w-full" allowClear placeholder={t('p2.stageNone')} value={s.stage ?? undefined}
                options={ctx.stages.filter((x) => x.kind === kind).map((x) => ({ value: x.key, label: pickName(x) }))}
                onChange={(stage) => onChange({ stage: stage ?? null })}
              />
            </Col>
            <Col xs={24} md={8}>
              {field(t('wfd.btnText'))}
              <BilingualInput
                optional zh={s.actionZh ?? ''} en={s.actionEn ?? ''} maxZh={20} maxEn={40} placeholder={t('p2.btnPh')} ariaLabel={t('wfd.btnText')}
                onChange={(v) => onChange({ actionZh: v.zh, actionEn: v.en }, `${s.key}.action`)}
              />
            </Col>
          </>
        )}

        <Col xs={24}>
          <Space wrap size={[16, 8]} align="center">
            <Space size={6}>
              <span style={{ color: token.colorTextSecondary }}>{t('wfx.timeoutHours')}</span>
              <InputNumber
                min={1} max={720} precision={0} style={{ width: 170 }} placeholder={t('wfx.timeoutPh')}
                value={s.timeoutHours ?? null} onChange={(v) => onChange({ timeoutHours: v === null ? null : Number(v) }, `${s.key}.timeout`)}
              />
            </Space>
            <Space size={6}>
              <Switch
                size="small" checked={!!s.condition} aria-label={t('wfcfg.condition')}
                onChange={(on) => onChange({ condition: on ? { field: ctx.conditionFields[0]?.key ?? '', op: '>', value: 0 } : null })}
              />
              <span>{t('wfcfg.condition')}</span>
            </Space>
          </Space>
          {s.condition && (
            <div className="mt-2 px-3 py-2" style={{ background: token.colorFillQuaternary, borderRadius: token.borderRadius }}>
              <ConditionRow ctx={ctx} value={s.condition} onChange={(c) => onChange({ condition: c }, `${s.key}.cond`)} />
              <div className="mt-1"><Typography.Text type="secondary" style={{ fontSize: 12 }}>{ctx.conditionText(s.condition)}</Typography.Text></div>
            </div>
          )}
        </Col>
      </Row>
    </Card>
  );
}
