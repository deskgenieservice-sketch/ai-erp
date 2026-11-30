// 制造单据的 AI 填单提示(内容简介与重要字段的灰色提示语),模块加载时注册到单据引擎(docengine/doc-hints.ts registerDocHints)
import { h, registerDocHints } from '../docengine/doc-hints';

registerDocHints({
  production_order: h('生产任务来源(销售合同 / 备货)、交期要求、特殊工艺', 'Source of the order (sales contract / stock), due date, special processes'),
  production_issue: h('领料用途、工序或班组', 'Purpose of the issue, operation or team'),
  production_return: h('退料原因(多领、换料、质量问题)', 'Reason for the return (over-issued, substitution, quality)'),
  production_receipt: h('完工批次、质检结论、人工与制造费用的分摊口径', 'Batch completed, inspection result, basis for labour and overhead allocation'),
  work_report: h('班次、工序完成情况、异常停机', 'Shift, operations completed, downtime'),
  cost_allocation: h('分摊口径(按工时)、本月车间费用构成、需说明的异常', 'Allocation basis (hours), composition of workshop costs, anything unusual'),
});
