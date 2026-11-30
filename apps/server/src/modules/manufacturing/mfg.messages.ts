// 制造行业包的服务端提示语(双语),模块加载时注册到 common/i18n(核心字典不再带行业文案)
import { registerMessages } from '../../common/i18n';

registerMessages({
  'mfg.moRequired': { zh: '请从生产工单下推生成本单', en: 'Create this document from a production order' },
  'mfg.moNotApproved': { zh: '生产工单不存在或未审批', en: 'The production order does not exist or is not approved' },
  'mfg.noBom': { zh: '产品「{item}」没有已审批的物料清单(BOM),请先编制并审批 BOM', en: 'Product "{item}" has no approved bill of materials; create and approve a BOM first' },
  'mfg.badPlanDate': { zh: '计划完工日期不能早于计划开工日期', en: 'Planned finish cannot be earlier than planned start' },
  'mfg.moDone': { zh: '生产工单 {docNo} 已全部完工入库,不能再领料', en: 'Production order {docNo} is fully completed; no more issues allowed' },
  'mfg.overIssue': { zh: '物料「{item}」超出工单需用量(剩余可领 {left}),超领请填写超领原因', en: 'Item "{item}" exceeds the order requirement ({left} left); enter an over-issue reason to issue more' },
  'mfg.returnSource': { zh: '来源生产领料单不存在、未审批,或与本单的工单 / 仓库 / 物料 / 单价不一致', en: 'The source production issue is missing, not approved, or does not match this return' },
  'mfg.returnDone': { zh: '生产工单 {docNo} 已全部完工入库,在制品已结转,不能再退料', en: 'Production order {docNo} is fully completed; materials can no longer be returned' },
  'mfg.returnOverWip': { zh: '退料成本超过工单剩余在制品 {wip}(部分材料已随完工入库结转)', en: 'The returned cost exceeds the remaining work in progress {wip}' },
  'mfg.receiptLine': { zh: '完工入库只能有一行,且必须是工单的产品', en: 'A production receipt must have exactly one line for the order\'s product' },
  'mfg.overComplete': { zh: '完工数量超过生产工单 {docNo} 未完工数量(剩余 {left})', en: 'Quantity exceeds the open quantity of production order {docNo} ({left} left)' },
  'mfg.subcontractInfo': { zh: '委外加工须选择已启用的供应商作为加工商,并填写大于 0 的加工单价', en: 'A subcontracted order needs an active supplier as subcontractor and a processing price above 0' },
  'mfg.reportSubcontract': { zh: '委外工单不报工(加工费按加工单价结算)', en: 'Subcontracted orders do not report hours (the processing fee is settled by price)' },
  'mfg.allocWorkshop': { zh: '车间请选择部门', en: 'Select a department as the workshop' },
  'mfg.allocDup': { zh: '该车间 {period} 已有成本分摊单 {docNo}(审批中或已审批)', en: 'This workshop already has cost allocation {docNo} for {period} (pending or approved)' },
  'mfg.noHours': { zh: '{period} 没有可分摊的报工:需要已审批、未完工的自制工单在本月有已审批的报工单', en: 'No hours to allocate for {period}: approved work reports of unfinished in-house orders are required' },
  'mfg.allocZero': { zh: '本次没有可分摊的人工或制造费用(车间制造费用余额与项目直接人工都为 0)', en: 'Nothing to allocate: both overhead and labour are zero' },
  'mfg.allocClosed': { zh: '生产工单 {docNo} 已全部完工或不再有效,请重新保存分摊单', en: 'Production order {docNo} is completed or no longer valid; save the allocation again' },
  'mfg.noShortage': { zh: '该项目当前没有需要处理的缺料', en: 'No material shortage to handle for this project' },
  'mfg.notMake': { zh: '该物料没有已审批的物料清单(BOM),不是自制件,请走采购', en: 'This item has no approved BOM; purchase it instead' },
});
