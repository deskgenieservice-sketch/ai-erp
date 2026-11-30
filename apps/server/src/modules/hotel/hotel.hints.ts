// 酒店单据的 AI 填单提示(内容简介与重要字段的灰色提示语),模块加载时注册到单据引擎(docengine/doc-hints.ts registerDocHints)
import { h, registerDocHints } from '../docengine/doc-hints';

registerDocHints({
  night_audit: h('当日经营概况、维修房原因、异常房价说明', 'Summary of the day, reasons for out-of-order rooms, unusual rates'),
});
