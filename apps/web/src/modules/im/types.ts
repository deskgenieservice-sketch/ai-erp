// 内部通信:接口数据结构与小工具
import dayjs from 'dayjs';
import i18n from '../../i18n';

export type ConvKind = 'direct' | 'group' | 'dept' | 'project';

export interface Conv {
  id: string; kind: ConvKind; name: string | null; nameEn: string | null; peerId: string | null; memberCount: number; role: string | null; muted: boolean; dissolved: boolean;
  lastMessageAt: string | null; last: { kind: string; content: string; recalled: boolean; deleted: boolean; sender?: { nameZh?: string; nameEn?: string } | string | null } | null; unread: number;
}

export interface Msg {
  id: string; kind: 'text' | 'file' | 'doc' | 'system' | 'call' | 'mail'; senderId: string | null; sender: { id: string; nameZh: string; nameEn: string } | null;
  createdAt: string; mentions: string[]; recalled: boolean; deleted: boolean; content: string;
  meta: { media?: 'audio' | 'video'; to?: string[]; subject?: string } | null;
  attachment: { id: string; fileName: string; mime: string; size: number } | null;
  doc: { docType: string; docId: string; route: string; nameZh: string } | null;
  quote?: QuoteInfo | null; forwarded?: boolean; translations?: { zh?: string; en?: string } | null;
}

/** 被引用消息的摘要;gone = 原消息已撤回或删除 */
export interface QuoteInfo {
  id: string; kind: string; gone: boolean; sender: { id: string; nameZh: string; nameEn: string } | null; content: string;
  attachment: { id: string; fileName: string; mime: string; size: number } | null;
}

export interface Member { id: string; nameZh: string; nameEn: string; position: string | null; role: string }

export interface Capabilities { call: boolean; mail: boolean; mailTest: boolean; myEmail: string | null }

export interface IncomingCallItem {
  messageId: string; conversationId: string; conversationKind: ConvKind; conversationName: string | null; media: 'audio' | 'video';
  sender: { id: string; nameZh: string; nameEn: string } | null; createdAt: string;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PAGE = 50;
/** 撤回时限(毫秒),与后端 2 分钟一致 */
export const RECALL_MS = 2 * 60 * 1000;

export const convName = (c: Pick<Conv, 'name' | 'nameEn'>) => (i18n.language === 'en-US' ? c.nameEn || c.name : c.name || c.nameEn) ?? '';
export const firstChar = (s: string) => (s.trim() ? Array.from(s.trim())[0].toUpperCase() : '?');

export function fmtSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** 列表时间:当天显示时分,否则月-日 */
export function listTime(v: string | null) {
  if (!v) return '';
  const d = dayjs(v);
  return d.isSame(dayjs(), 'day') ? d.format('HH:mm') : d.format('MM-DD');
}
