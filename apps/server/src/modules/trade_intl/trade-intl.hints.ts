// 外贸单据的 AI 填单提示(内容简介与重要字段的灰色提示语),模块加载时注册到单据引擎(docengine/doc-hints.ts registerDocHints)
import { h, registerDocHints } from '../docengine/doc-hints';

registerDocHints({
  commission_settlement: h('代理协议依据、本期结算的合同与佣金计算口径、与代理商的确认情况', 'Agency agreement basis, contracts settled this period and calculation basis, confirmation from the agent'),
  export_refund: h('申报所属期、报关与进项发票齐备情况、退税率依据', 'Declaration period, completeness of customs and input invoices, basis of refund rates'),
});
