// 审批轨迹:发起 → 已处理节点 → 当前节点 → 未到达节点
import { CheckCircleFilled, ClockCircleOutlined, CloseCircleFilled, MinusCircleOutlined, SendOutlined, SwapOutlined } from '@ant-design/icons';
import { Empty, Spin, Tag, Timeline, Tooltip, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { dateTime, Named, pickName } from '../utils/format';
import { useApi } from '../utils/useApi';
import { FlowStatusTag } from './StatusTag';

interface History {
  status: string;
  createdAt: string;
  initiator: Named;
  steps: ({ index: number } & Named)[];
  /** 驳回后重新提交时沿用上一轮同意结果的节点下标 */
  carried?: number[];
  tasks: { id: string; kind?: string; parentTaskId?: string | null; stepIndex: number; stepNameZh: string; stepNameEn: string; status: string; comment: string | null; actedAt: string | null; createdAt: string; assignee?: Named }[];
}

export function ApprovalTimeline({ docType, docId, refreshKey }: { docType: string; docId: string; refreshKey?: unknown }) {
  const { t } = useTranslation();
  const { data, loading } = useApi(() => api<History | null>(`/workflow/history/${docType}/${docId}`), [docType, docId, refreshKey]);
  if (loading) return <Spin />;
  if (!data) return <Empty description={t('common.empty')} />;

  const lastStepReached = Math.max(-1, ...data.tasks.map((x) => x.stepIndex));
  const icon = (s: string) => ({
    approved: <CheckCircleFilled style={{ color: '#52c41a' }} />,
    rejected: <CloseCircleFilled style={{ color: '#ff4d4f' }} />,
    pending: <ClockCircleOutlined style={{ color: 'var(--erp-primary)' }} />,
    cancelled: <MinusCircleOutlined style={{ color: '#bfbfbf' }} />,
    transferred: <SwapOutlined style={{ color: '#faad14' }} />,
    waiting: <ClockCircleOutlined style={{ color: '#fa8c16' }} />,
  })[s];

  const items = [
    {
      icon: <SendOutlined style={{ color: 'var(--erp-primary)' }} />,
      title: <b>{t('flow.started')}</b>,
      content: <Typography.Text type="secondary">{pickName(data.initiator)} · {dateTime(data.createdAt)}</Typography.Text>,
    },
    ...data.tasks.map((task) => ({
      icon: icon(task.status),
      title: (
        <span>
          <b>{pickName({ nameZh: task.stepNameZh, nameEn: task.stepNameEn })}</b>
          {task.kind === 'addsign_before' && <Tag color="gold" className="!ml-2">{t('wfx.kindBefore')}</Tag>}
          {task.kind === 'addsign_after' && <Tag color="geekblue" className="!ml-2">{t('wfx.kindAfter')}</Tag>}
          {data.carried?.includes(task.stepIndex) && <Tooltip title={t('wfd.carriedTip')}><Tag className="!ml-2">{t('wfd.carried')}</Tag></Tooltip>}
        </span>
      ),
      content: (
        <div>
          <div>
            {pickName(task.assignee)} · {task.status === 'waiting'
              ? <Tag color="orange" className="!m-0">{t('wfx.waitingConsult')}</Tag>
              : <span style={{ color: task.status === 'rejected' ? '#ff4d4f' : undefined }}>{t(`flow.${task.status}`)}</span>}
          </div>
          {task.comment && <div className="text-gray-600">「{task.comment}」</div>}
          <Typography.Text type="secondary">{dateTime(task.actedAt ?? task.createdAt)}</Typography.Text>
        </div>
      ),
    })),
    ...(data.status === 'running'
      ? data.steps.filter((s) => s.index > lastStepReached).map((s) => ({
          icon: <ClockCircleOutlined style={{ color: '#d9d9d9' }} />,
          title: <span className="text-gray-400">{pickName(s)}</span>,
          content: <span className="text-gray-400">{t('flow.waiting')}</span>,
        }))
      : []),
  ];

  return (
    <div>
      <div className="mb-3">{t('common.status')}:<FlowStatusTag status={data.status} /></div>
      <Timeline items={items} />
    </div>
  );
}
