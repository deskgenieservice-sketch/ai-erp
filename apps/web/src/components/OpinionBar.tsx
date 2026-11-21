// 意见栏:按节点分组列出每条处理记录(处理人、动作、意见、时间);没有意见的记录不显示
import { Card, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { dateTime, pickName } from '../utils/format';
import { useMasterdata } from '../utils/masterdata';
import { stepKindOf, WfHistory, WfHistoryTask } from './wf';

/** 任务 → 动作 key(对应 p2.act.*) */
export function taskActionKey(task: WfHistoryTask, kind: 'approve' | 'handle' | 'file'): string {
  if (task.kind === 'addsign_before' && task.status === 'approved') return 'consult';
  switch (task.status) {
    case 'approved': return kind === 'handle' ? 'handled' : kind === 'file' ? 'filed' : 'approved';
    case 'rejected': return 'rejected';
    case 'returned': return 'returned';
    case 'transferred': return 'transferred';
    default: return task.status;
  }
}

export function OpinionBar({ history }: { history: WfHistory | null | undefined }) {
  const { t } = useTranslation();
  const md = useMasterdata();
  if (!history) return null;

  const userName = (id?: string | null) => pickName(md?.users.find((u) => u.id === id));
  // 按节点分组,保持节点顺序;只保留有意见的记录
  const groups = history.steps
    .map((s) => ({
      step: s,
      tasks: history.tasks.filter((k) => k.stepIndex === s.index && k.comment?.trim()),
    }))
    .filter((g) => g.tasks.length);
  if (!groups.length) return null;

  return (
    <Card size="small" className="mt-3" title={t('p2.opinionTitle')} styles={{ body: { padding: '4px 12px' } }}>
      {groups.map(({ step, tasks }) => (
        <div key={step.index} className="py-2" style={{ borderBottom: '1px dashed rgba(128,128,128,.3)' }}>
          <div style={{ fontWeight: 600 }}>{pickName(step)}</div>
          {tasks.map((k) => {
            const act = taskActionKey(k, stepKindOf(step.kind));
            return (
              <div key={k.id} className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <span>{pickName(k.assignee)}</span>
                {k.delegatedFromId && <Tag color="purple" className="!m-0">{t('p2.delegateFor', { name: userName(k.delegatedFromId) })}</Tag>}
                <Tag color={act === 'rejected' || act === 'returned' ? 'error' : 'processing'} className="!m-0">{t(`p2.act.${act}`, { defaultValue: act })}</Tag>
                <span style={{ whiteSpace: 'pre-wrap' }}>{k.comment}</span>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{dateTime(k.actedAt ?? k.createdAt)}</Typography.Text>
              </div>
            );
          })}
        </div>
      ))}
    </Card>
  );
}
