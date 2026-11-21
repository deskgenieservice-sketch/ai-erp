// 流程图:按流程快照里的节点画横排卡片(窄屏自动换行)+ 办理里程碑时间线
import { ArrowRightOutlined } from '@ant-design/icons';
import { Empty, Tag, theme, Timeline, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { dateTime, money, pickName } from '../utils/format';
import { stepKindOf, Milestone, WfHistory } from './wf';

type NodeState = 'done' | 'current' | 'future';

export function FlowChart({ history, milestones, dataLabels }: {
  history: WfHistory | null | undefined;
  milestones?: Milestone[];
  /** 里程碑 data 里的键 → 显示名(取自各办理阶段的字段定义) */
  dataLabels?: Record<string, string>;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();

  if (!history) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('p2.flowEmpty')} />;

  const running = history.status === 'running';
  const stateOf = (index: number): NodeState => {
    const mine = history.tasks.filter((k) => k.stepIndex === index);
    if (running && (history.currentStep === index || mine.some((k) => k.status === 'pending' || k.status === 'waiting'))) return 'current';
    if (mine.some((k) => k.status === 'approved') || (history.currentStep != null && index < history.currentStep) || history.status === 'approved') return 'done';
    return 'future';
  };

  const style = (s: NodeState, rejected: boolean) => {
    if (rejected) return { background: token.colorErrorBg, border: `1px solid ${token.colorError}` };
    if (s === 'done') return { background: token.colorPrimaryBg, border: `1px solid ${token.colorPrimaryBorder}` };
    if (s === 'current') return { background: token.colorWarningBg, border: `2px solid ${token.colorWarning}` };
    return { background: token.colorFillQuaternary, border: `1px solid ${token.colorBorderSecondary}` };
  };

  const handlers = (index: number, assigneeType?: string) => {
    const names = [...new Set(history.tasks.filter((k) => k.stepIndex === index && k.status !== 'cancelled').map((k) => pickName(k.assignee)).filter(Boolean))];
    if (names.length) return names.join('、');
    return assigneeType ? t(`p2.assigneeType.${assigneeType}`, { defaultValue: '' }) : '';
  };

  const legend = (color: string, bg: string, label: string, width = 1) => (
    <span className="inline-flex items-center gap-1 mr-3" style={{ fontSize: 12 }}>
      <span style={{ width: 14, height: 14, borderRadius: 3, background: bg, border: `${width}px solid ${color}`, display: 'inline-block' }} />{label}
    </span>
  );

  const label = (k: string) => dataLabels?.[k] ?? k;
  const showValue = (v: unknown) => (v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''));

  return (
    <div>
      <div className="mb-2">
        {legend(token.colorPrimaryBorder, token.colorPrimaryBg, t('p2.legendDone'))}
        {legend(token.colorWarning, token.colorWarningBg, t('p2.legendCurrent'), 2)}
        {legend(token.colorBorderSecondary, token.colorFillQuaternary, t('p2.legendFuture'))}
      </div>
      <div className="flex flex-wrap items-stretch gap-y-3">
        {history.steps.map((s, i) => {
          const st = stateOf(s.index);
          const rejected = !running && history.status === 'rejected' && history.tasks.some((k) => k.stepIndex === s.index && k.status === 'rejected');
          const kind = stepKindOf(s.kind);
          return (
            <div key={s.index} className="flex items-center">
              <div style={{ ...style(st, rejected), borderRadius: token.borderRadiusLG, padding: '8px 12px', minWidth: 120, maxWidth: 200 }}>
                <div style={{ fontWeight: 600, wordBreak: 'break-all' }}>{pickName(s)}</div>
                <Tag className="!mt-1 !mr-0" color={kind === 'approve' ? 'blue' : kind === 'handle' ? 'orange' : 'green'}>{t(`p2.kind.${kind}`)}</Tag>
                <div style={{ fontSize: 12, color: token.colorTextSecondary, wordBreak: 'break-all' }}>{handlers(s.index, s.assigneeType)}</div>
              </div>
              {i < history.steps.length - 1 && <ArrowRightOutlined className="mx-2" style={{ color: token.colorTextTertiary }} />}
            </div>
          );
        })}
      </div>

      <div className="mt-4 mb-2" style={{ fontWeight: 600 }}>{t('p2.milestones')}</div>
      {milestones?.length ? (
        <Timeline
          items={milestones.map((m) => ({
            color: token.colorPrimary,
            content: (
              <div>
                <b>{t(`p2.ms.${m.event}`, { defaultValue: m.event })}</b>{' '}
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{dateTime(m.at)}</Typography.Text>
                {m.amount !== null && m.amount !== undefined && m.amount !== '' && <div>{t('common.amount')}:{money(m.amount)} {m.currency ?? ''}</div>}
                {m.data && Object.entries(m.data).filter(([k, v]) => k !== 'step' && v !== null && v !== undefined && v !== '').map(([k, v]) => (
                  <div key={k} style={{ fontSize: 13 }}>{label(k)}:{showValue(v)}</div>
                ))}
              </div>
            ),
          }))}
        />
      ) : <Typography.Text type="secondary">{t('p2.noMilestone')}</Typography.Text>}
    </div>
  );
}
