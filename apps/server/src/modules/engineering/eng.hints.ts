// 工程单据的 AI 填单提示(内容简介与重要字段的灰色提示语),模块加载时注册到单据引擎(docengine/doc-hints.ts registerDocHints)
import { h, registerDocHints } from '../docengine/doc-hints';

const CONTRACT = h('合同背景、合同主要内容(范围、价款、工期 / 交货期、付款条件)、合同风险及应对', 'Background, main terms (scope, price, schedule / delivery, payment terms), risks and mitigation');

registerDocHints({
  main_contract: CONTRACT,
  sub_contract: h('分包背景、分包范围与界面划分、价款与结算方式、工期、主要风险(质量 / 安全 / 劳务纠纷)', 'Background, scope and interfaces, price and settlement, schedule, key risks (quality / safety / labour)'),
  project_setup: h('项目背景、业主情况、承包范围、预计收益与主要风险', 'Background, client, scope, expected return and key risks'),
  variation_order: h('变更原因、依据(指令 / 图纸 / 会议纪要)、对工期和造价的影响', 'Reason, basis (instruction / drawings / minutes), impact on time and cost'),
  sub_variation: h('变更原因、依据、对分包工期和价款的影响', 'Reason, basis, impact on subcontract time and price'),
  owner_measurement: h('本期完成的主要工程内容、与业主核对情况', 'Main works this period, agreement status with the client'),
  sub_settlement: h('本期结算范围、扣款情况、与分包核对情况', 'Scope this period, deductions, agreement with the subcontractor'),
  material_plan: h('用料部位、需用时间、特殊要求', 'Where used, when needed, special requirements'),
  material_issue: h('领用部位与用途', 'Location and purpose'),
  material_return: h('退料原因与材料状态', 'Reason and material condition'),
  final_settlement: h('竣工验收情况、与业主审定结算的依据(审定书 / 会议纪要)、与已计量的差异原因、质保期安排', 'Completion acceptance, basis of the agreed final account, reasons for difference from measured value, warranty arrangement'),
  sub_final_settlement: h('分包完工验收情况、审定结算依据、与已结算的差异原因、质保期安排', 'Completion acceptance, basis of the agreed account, reasons for difference from settled value, warranty arrangement'),
  retention_release: h('质保期满情况、业主验收 / 缺陷整改情况、收回安排', 'Warranty expiry, client acceptance / defect rectification, recovery arrangement'),
  sub_retention_release: h('质保期满情况、缺陷整改情况、退还安排', 'Warranty expiry, defect rectification, release arrangement'),
  cost_budget: h('编制依据(合同、报价、分包询价)、与上一版本的主要变化', 'Basis (contract, bid, subcontract quotes), main changes from the previous version'),
  labor_timesheet: h('本月用工情况:施工部位、工种、考勤确认依据、与施工日志出勤的差异说明', 'Labour this month: work area, trades, attendance basis, differences from the site logs'),
  equipment_usage: h('设备使用情况:使用部位、租赁合同 / 台班确认依据、停用与维修说明', 'Equipment use: work area, rental contract / shift confirmation, idle and repair notes'),
  schedule_plan: h('编制依据、关键线路、主要假设', 'Basis, critical path, key assumptions'),
  progress_report: h('本期完成情况、滞后原因与赶工措施', 'Progress this period, delay causes and recovery measures'),
  construction_log: h('其他需要记录的事项(来访、会议、指令、变更、事故)', 'Other events (visits, meetings, instructions, changes, incidents)'),
  quality_inspection: h('检查总体情况与整改要求', 'Overall findings and rectification requirements'),
  safety_inspection: h('检查总体情况与整改要求', 'Overall findings and rectification requirements'),
  bid: h('招标背景、投标策略、报价依据、主要风险', 'Tender background, bidding strategy, pricing basis, key risks'),
}, {
  construction_log: {
    workArea: h('如 1# 楼二层梁板', 'e.g. Block 1, 2nd floor slab'),
    problems: h('停工 / 窝工原因、需要协调的事项', 'Stoppages and items needing coordination'),
  },
  quality_inspection: { summary: h('总体评价、主要问题、整改要求', 'Overall assessment, main issues, requirements') },
  safety_inspection: { summary: h('总体评价、主要隐患、整改要求', 'Overall assessment, main hazards, requirements') },
  progress_report: { summary: h('滞后任务、原因与赶工措施', 'Delayed tasks, causes and recovery') },
});
