// 当前页面上下文:单据页挂载时登记(单据名称、状态、是否在编辑、AI 填表入口、待补字段),AI 助手据此对应当前页面
import { useSyncExternalStore } from 'react';

export interface PageCtx {
  /** 显示给用户的页面名,如「主合同 MC202611220047(编辑中)」 */
  title: string;
  docType?: string;
  /** 正在编辑(新建或修改)时,AI 可以填写本单 */
  fillable?: boolean;
  /** 打开本页的 AI 填表(可带上在助手里选的文件与描述,自动开始识别) */
  openFill?: (files?: File[], text?: string) => void;
  /** 本页内容摘要(给 AI 对话做上下文) */
  summary?: () => string;
  /** 必填但还空着的字段名 */
  missing?: () => string[];
  /** 最近一次 AI 填写的结果(助手据此提醒人工补充) */
  lastFill?: { at: number; filled: number; missing: string[] };
}

let current: PageCtx | null = null;
const subs = new Set<() => void>();
export function setPageCtx(ctx: PageCtx | null) {
  current = ctx;
  subs.forEach((f) => f());
}
export function clearPageCtx(docType?: string) {
  if (!current || !docType || current.docType === docType) setPageCtx(null);
}
export function usePageCtx() {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => current);
}
