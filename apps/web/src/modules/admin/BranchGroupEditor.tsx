// 条件分支的设置卡片:分支组名称 + 每条分支(名称、条件、该分支的节点)
// 规则与后端一致:按顺序取第一条条件全部满足的分支;「其他情况」(无条件)固定在最后;分支里不能再套分支
import { ArrowDownOutlined, ArrowUpOutlined, BranchesOutlined, DeleteOutlined, PlusOutlined, UndoOutlined } from '@ant-design/icons';
import { Button, Card, Empty, Popconfirm, Space, Tag, theme, Tooltip, Typography } from 'antd';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { BilingualInput } from '../../components/BilingualInput';
import { pickName } from '../../utils/format';
import { ConditionRow, EditorCtx, StepEditor } from './StepEditor';
import { groupIncomplete, WfBranch, WfBranchGroup, WfStep } from './wf-model';

export interface GroupHandlers {
  onGroupChange: (patch: Partial<WfBranchGroup>, tag?: string) => void;
  onBranchChange: (branchKey: string, patch: Partial<WfBranch>, tag?: string) => void;
  onAddBranch: () => void;
  onRemoveBranch: (branchKey: string) => void;
  onMoveBranch: (branchKey: string, dir: -1 | 1) => void;
  onAddStep: (branchKey: string, at: number) => void;
  onStepChange: (stepKey: string, patch: Partial<WfStep>, tag?: string) => void;
  onMoveStep: (stepKey: string, dir: -1 | 1) => void;
  onRemoveStep: (stepKey: string) => void;
  onRevertStep: (stepKey: string) => (() => void) | undefined;
  onMoveGroup: (dir: -1 | 1) => void;
  onRemoveGroup: () => void;
  onRevertGroup?: () => void;
}

export function BranchGroupEditor({ group: g, label, activeKey, onActivate, h, canUp, canDown, ctx, cardRef }: {
  group: WfBranchGroup;
  label: string;
  activeKey: string | null;
  onActivate: (key: string) => void;
  h: GroupHandlers;
  canUp: boolean;
  canDown: boolean;
  ctx: EditorCtx;
  cardRef: (key: string, el: HTMLDivElement | null) => void;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const color = token.purple6;
  const incomplete = groupIncomplete(g);

  return (
    <Card
      ref={(el) => cardRef(g.key, el)}
      size="small"
      className={`erp-wf-step mb-2${activeKey === g.key ? ' is-active' : ''}`}
      style={{ '--step-color': color } as CSSProperties}
      onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).closest('.ant-card-head')) onActivate(g.key); }}
      title={(
        <span className="flex items-center gap-2" style={{ minWidth: 0 }}>
          <span style={{ flex: 'none', minWidth: 22, height: 22, padding: '0 6px', borderRadius: 11, background: color, color: token.colorWhite, fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{label}</span>
          <BranchesOutlined style={{ color }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{pickName(g) || t('wfd.groupDefault')}</span>
          <Tag className="!m-0" color="purple">{t('wfd.groupTag', { n: g.branches.length })}</Tag>
          {incomplete && <Tag className="!m-0" color="error">{t('wfd.incomplete')}</Tag>}
        </span>
      )}
      extra={(
        <Space size={2} onClick={(e) => e.stopPropagation()}>
          {h.onRevertGroup && (
            <Tooltip title={t('wfd.revertTip')}>
              <Button size="small" type="text" icon={<UndoOutlined />} onClick={h.onRevertGroup}>{t('wfd.revert')}</Button>
            </Tooltip>
          )}
          <Button size="small" type="text" aria-label={t('common.moveUp')} icon={<ArrowUpOutlined />} disabled={!canUp} onClick={() => h.onMoveGroup(-1)} />
          <Button size="small" type="text" aria-label={t('common.moveDown')} icon={<ArrowDownOutlined />} disabled={!canDown} onClick={() => h.onMoveGroup(1)} />
          <Popconfirm title={t('wfd.removeGroupConfirm')} onConfirm={h.onRemoveGroup}>
            <Button size="small" type="text" danger aria-label={t('common.delete')} icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      )}
    >
      <div className="mb-3" style={{ maxWidth: 420 }}>
        <div className="mb-1" style={{ color: token.colorTextSecondary, fontSize: 13 }}>{t('wfd.groupName')}</div>
        <BilingualInput zh={g.nameZh} en={g.nameEn} maxZh={40} maxEn={80} ariaLabel={t('wfd.groupName')} onChange={(v) => h.onGroupChange({ nameZh: v.zh, nameEn: v.en }, `${g.key}.name`)} />
      </div>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }} className="!mb-2">{t('wfd.groupRule')}</Typography.Paragraph>

      {g.branches.map((b, bi) => {
        const isDefault = !b.conditions.length && bi === g.branches.length - 1;
        const movable = !isDefault;
        return (
          <div
            key={b.key} className="mb-3 p-3"
            style={{ border: `1px dashed ${token.colorBorder}`, borderRadius: token.borderRadiusLG, background: isDefault ? token.colorFillQuaternary : token.colorBgContainer }}
          >
            <div className="flex flex-wrap items-start gap-2 mb-2">
              <Tag color={isDefault ? 'default' : 'purple'} className="!mt-1">{isDefault ? t('wfd.otherwise') : t('wfd.branchN', { n: bi + 1 })}</Tag>
              <div style={{ flex: '1 1 220px', maxWidth: 320 }}>
                <BilingualInput zh={b.nameZh} en={b.nameEn} maxZh={40} maxEn={80} ariaLabel={t('wfd.branchName')} placeholder={t('wfd.branchName')} onChange={(v) => h.onBranchChange(b.key, { nameZh: v.zh, nameEn: v.en }, `${b.key}.name`)} />
              </div>
              <Space size={2} className="!ml-auto">
                <Button size="small" type="text" aria-label={t('common.moveUp')} icon={<ArrowUpOutlined />} disabled={!movable || bi === 0} onClick={() => h.onMoveBranch(b.key, -1)} />
                <Button size="small" type="text" aria-label={t('common.moveDown')} icon={<ArrowDownOutlined />} disabled={!movable || !g.branches[bi + 1]?.conditions.length} onClick={() => h.onMoveBranch(b.key, 1)} />
                <Popconfirm title={t('wfd.removeBranchConfirm')} onConfirm={() => h.onRemoveBranch(b.key)} disabled={g.branches.length <= 2}>
                  <Button size="small" type="text" danger aria-label={t('common.delete')} icon={<DeleteOutlined />} disabled={g.branches.length <= 2} />
                </Popconfirm>
              </Space>
            </div>

            {/* 条件:全部满足才走这条分支;「其他情况」没有条件 */}
            {isDefault ? (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('wfd.otherwiseTip')}</Typography.Text>
            ) : (
              <div className="px-3 py-2 mb-1" style={{ background: token.colorFillQuaternary, borderRadius: token.borderRadius }}>
                {b.conditions.map((c, ci) => (
                  <div key={ci} className="mb-1 flex items-center gap-2">
                    <span style={{ width: 28, fontSize: 12, color: token.colorTextTertiary }}>{ci === 0 ? t('wfd.when') : t('wfd.and')}</span>
                    <ConditionRow
                      ctx={ctx} value={c}
                      onChange={(nc) => h.onBranchChange(b.key, { conditions: b.conditions.map((x, i) => (i === ci ? nc : x)) }, `${b.key}.c${ci}`)}
                      extra={b.conditions.length > 1 && (
                        <Button size="small" type="text" danger aria-label={t('common.delete')} icon={<DeleteOutlined />}
                          onClick={() => h.onBranchChange(b.key, { conditions: b.conditions.filter((_, i) => i !== ci) })} />
                      )}
                    />
                  </div>
                ))}
                {b.conditions.length < 5 && (
                  <Button size="small" type="link" className="!px-0" icon={<PlusOutlined />}
                    onClick={() => h.onBranchChange(b.key, { conditions: [...b.conditions, { field: ctx.conditionFields[0]?.key ?? '', op: '>', value: 0 }] })}>
                    {t('wfd.addCondition')}
                  </Button>
                )}
              </div>
            )}

            <div className="mt-2">
              {!b.steps.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('wfd.branchEmpty')} className="!my-2" />}
              {b.steps.map((s, si) => (
                <StepEditor
                  key={s.key} step={s} label={`${label}.${bi + 1}.${si + 1}`} ctx={ctx}
                  active={activeKey === s.key} onActivate={() => onActivate(s.key)}
                  onChange={(patch, tag) => h.onStepChange(s.key, patch, tag)}
                  onMove={(dir) => h.onMoveStep(s.key, dir)} canUp={si > 0} canDown={si < b.steps.length - 1}
                  onRemove={() => h.onRemoveStep(s.key)} onRevert={h.onRevertStep(s.key)}
                  cardRef={(el) => cardRef(s.key, el)}
                />
              ))}
              <Button size="small" type="dashed" icon={<PlusOutlined />} onClick={() => h.onAddStep(b.key, b.steps.length)}>{t('wfd.addStepInBranch')}</Button>
            </div>
          </div>
        );
      })}
      <Button size="small" icon={<PlusOutlined />} onClick={h.onAddBranch} disabled={g.branches.length >= 6}>{t('wfd.addBranch')}</Button>
    </Card>
  );
}
