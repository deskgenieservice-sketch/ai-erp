// 运输单据的 AI 填单提示(内容简介与重要字段的灰色提示语),模块加载时注册到单据引擎(docengine/doc-hints.ts registerDocHints)
import { h, registerDocHints } from '../docengine/doc-hints';

registerDocHints({
  waybill: h('货物特性(重量 / 包装 / 危险品)、装卸要求、运价依据', 'Cargo details (weight / packing / hazardous), loading requirements, rate basis'),
  trip: h('装货地点与联系人、路线、注意事项', 'Loading point and contact, route, precautions'),
  trip_pod: h('签收情况、货损短少原因与处理(索赔 / 司机赔付)', 'Delivery result, reasons for loss / shortage and how it is handled'),
  trip_expense: h('费用发生经过;无票费用请写明收费单位与地点', 'What the costs were for; for costs without receipts, who charged and where'),
  vehicle_service: h('故障现象、维修内容、是否在保修期', 'Fault, work done, under warranty or not'),
});
