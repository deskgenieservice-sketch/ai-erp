// 零售单据的 AI 填单提示(内容简介与重要字段的灰色提示语),模块加载时注册到单据引擎(docengine/doc-hints.ts registerDocHints)
import { h, registerDocHints } from '../docengine/doc-hints';

registerDocHints({
  price_change: h('调价依据(进价变动、竞品价格、清库存)', 'Basis for the change (cost change, competitor prices, clearance)'),
  promotion: h('促销目的、预计销量与让利预算', 'Purpose, expected volume and discount budget'),
  store_requisition: h('要货原因、特殊配送要求', 'Reason and delivery requirements'),
});
