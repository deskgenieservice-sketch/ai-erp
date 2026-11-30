// 门店单据的 AI 填单提示(内容简介与重要字段的灰色提示语),模块加载时注册到单据引擎(docengine/doc-hints.ts registerDocHints)
import { h, registerDocHints } from '../docengine/doc-hints';

registerDocHints({
  daily_settlement: h('营业概况、现金差异(长短款)说明、异常退单', 'Trading summary, cash over / short, unusual refunds'),
  member_topup: h('储值活动名称、赠送依据', 'Top-up promotion and basis for the bonus'),
});
