import { Tag } from 'antd';
import { useTranslation } from 'react-i18next';

const DOC_COLORS: Record<string, string> = { draft: 'default', approving: 'processing', approved: 'success', rejected: 'error', withdrawn: 'warning' };
const FLOW_COLORS: Record<string, string> = { running: 'processing', approved: 'success', rejected: 'error', withdrawn: 'warning' };

/** 单据状态标签 */
export function DocStatusTag({ status }: { status: string }) {
  const { t } = useTranslation();
  return <Tag color={DOC_COLORS[status] ?? 'default'}>{t(`doc.status.${status}`)}</Tag>;
}

/** 流程实例状态标签 */
export function FlowStatusTag({ status }: { status: string }) {
  const { t } = useTranslation();
  return <Tag color={FLOW_COLORS[status] ?? 'default'}>{t(`flow.st.${status}`)}</Tag>;
}
