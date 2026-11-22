// 审批记录顶部的一行:当前流程在哪个节点、在谁手里、已停留多久;流程结束 / 驳回时显示结果
import { Alert } from 'antd';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { pickName } from '../utils/format';
import type { WfHistory } from './wf';

export function CurrentHandler({ history }: { history?: WfHistory | null }) {
  const { t } = useTranslation();
  if (!history) return null;
  if (history.status !== 'running') {
    const type = history.status === 'approved' ? 'success' : history.status === 'rejected' ? 'error' : 'info';
    return <Alert className="mb-3" type={type} showIcon title={t('dp.flowEnded', { status: t(`doc.status.${history.status}`, { defaultValue: history.status }) })} />;
  }
  // 当前节点的在途待办(含加签等待中);按节点分组
  const open = history.tasks.filter((x) => x.status === 'pending' || x.status === 'waiting');
  if (!open.length) return null;
  const byStep = new Map<number, typeof open>();
  open.forEach((x) => byStep.set(x.stepIndex, [...(byStep.get(x.stepIndex) ?? []), x]));
  return (
    <Alert
      className="mb-3" type="warning" showIcon
      title={[...byStep.values()].map((list) => {
        const first = list[0];
        const since = list.reduce((m, x) => (x.createdAt < m ? x.createdAt : m), first.createdAt);
        const hours = Math.max(0, dayjs().diff(dayjs(since), 'hour'));
        return t('dp.currentAt', {
          step: pickName({ nameZh: first.stepNameZh, nameEn: first.stepNameEn }),
          names: list.map((x) => (x.assignee ? pickName(x.assignee) : '-')).join('、'),
          stay: hours < 1 ? t('dp.stayLess') : hours < 48 ? t('dp.stayHours', { n: hours }) : t('dp.stayDays', { n: Math.floor(hours / 24) }),
        });
      }).join(';')}
    />
  );
}
