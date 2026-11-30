// 餐饮单据的 AI 填单提示(内容简介与重要字段的灰色提示语),模块加载时注册到单据引擎(docengine/doc-hints.ts registerDocHints)
import { h, registerDocHints } from '../docengine/doc-hints';

registerDocHints({
  kitchen_production: h('加工批次、出成率异常说明', 'Batch, notes on unusual yield'),
  kitchen_issue: h('领用用途;报损请写明原因', 'Purpose; for waste, the reason'),
  group_meal: h('报餐依据(客户签认的报餐表)、加餐 / 退餐说明', 'Basis (meal counts signed by the customer), extra / cancelled meals'),
});
