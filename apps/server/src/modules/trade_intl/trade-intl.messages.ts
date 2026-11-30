// 外贸行业包的服务端提示语(双语),模块加载时注册到 common/i18n(核心字典不再带行业文案)
import { registerMessages } from '../../common/i18n';

registerMessages({
  'trade.ycNone': { zh: '没有可结算的销售合同(须为已审批、挂在该代理商名下、币种与本单一致且有未结佣金)', en: 'No contract to settle (approved, linked to this agent, same currency, with unsettled commission)' },
  'trade.ycAgent': { zh: '代理商必须是已启用的「代理商」类往来单位', en: 'The agent must be an active business partner of type "Agent"' },
  'trade.ycContract': { zh: '销售合同 {docNo} 不能结算:须为已审批、挂在该代理商名下且币种与本单一致', en: 'Sales contract {docNo} cannot be settled: it must be approved, linked to this agent and in the same currency' },
  'trade.ycDup': { zh: '销售合同 {docNo} 在本单里重复', en: 'Sales contract {docNo} appears more than once in this document' },
  'trade.ycZero': { zh: '销售合同 {docNo} 的本次结算金额必须大于 0(没有可结佣金的合同请删掉该行)', en: 'The settlement amount for contract {docNo} must be greater than 0 (remove the line if nothing is left to settle)' },
  'trade.ycOver': { zh: '销售合同 {docNo} 本次结算超过可结佣金(可结 {left})', en: 'Settlement for contract {docNo} exceeds the unsettled commission ({left} left)' },
  'trade.tsNone': { zh: '没有可申报的发货单行(须为所属期内已审批、有报关单号且未申报的发货单)', en: 'No delivery line to declare (approved, with a customs declaration number, not yet declared, delivered in the period)' },
  'trade.tsCurrency': { zh: '出口退税申报单必须用本位币({currency})', en: 'An export refund declaration must be in the base currency ({currency})' },
  'trade.tsSource': { zh: '发货单或物料不存在,或该物料已全部退货,没有可申报数量', en: 'The delivery note or item does not exist, or the item has been fully returned' },
  'trade.tsDelivery': { zh: '发货单 {docNo} 未审批通过,不能申报出口退税', en: 'Delivery note {docNo} is not approved and cannot be declared' },
  'trade.tsNoCustoms': { zh: '发货单没有报关单号,不能申报出口退税(可在发货单的物流面板补报关单号)', en: 'The delivery note has no customs declaration number (add it from the logistics panel of the delivery note)' },
  'trade.tsNoRate': { zh: '物料「{item}」的退税率为 0,请先到物料档案里维护出口退税率', en: 'Item "{item}" has a 0% refund rate; maintain the export refund rate on the item record first' },
  'trade.tsDup': { zh: '发货单 {docNo} 的物料「{item}」在本单里重复申报', en: 'Item "{item}" of delivery note {docNo} is declared more than once in this document' },
  'trade.tsOccupied': { zh: '发货单 {docNo} 的物料「{item}」已在申报单 {other} 中申报(审批中或已审批),不能重复申报', en: 'Item "{item}" of delivery note {docNo} is already declared in {other} (pending or approved)' },
});
