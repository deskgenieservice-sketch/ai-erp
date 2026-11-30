// 工程挂在核心单据详情页上的附加面板(由 pack.tsx 的 docPanels 声明):包一层,把原来写在 BizFormPage 里的显示条件放这里。
import type { DocPanelProps } from '../packs';
import { IssueBatchesPanel, PlanOverviewPanel } from './MaterialPanels';

/** 材料需用计划:审批通过后显示物资全貌 */
export function PlanOverviewDocPanel({ id, doc, refreshKey }: DocPanelProps) {
  return doc.status === 'approved' ? <PlanOverviewPanel id={id} refreshKey={refreshKey} /> : null;
}

/** 工程领料单:批次来源(能改且不在编辑态时可手工指定批次) */
export function IssueBatchesDocPanel({ id, editable, refreshKey }: DocPanelProps) {
  return <IssueBatchesPanel id={id} editable={editable} refreshKey={refreshKey} />;
}
