// 通用单据引擎:前端类型(与后端 doc-def.ts 对应)
import type { Named } from '../../utils/format';

export interface FieldMeta {
  key: string;
  labelZh: string;
  labelEn: string;
  type: 'text' | 'textarea' | 'number' | 'money' | 'date' | 'select' | 'ref' | 'boolean';
  ref?: string;
  refFilter?: Record<string, string>;
  options?: { value: string; labelZh: string; labelEn: string }[];
  required?: boolean;
  readonly?: boolean;
  span?: number;
  section?: string;
  list?: boolean;
  width?: number;
  precision?: number;
}

export interface DocMeta extends Named {
  code: string;
  prefix: string;
  sections: { key: string; titleZh: string; titleEn: string }[];
  fields: FieldMeta[];
  lineColumns: FieldMeta[];
  amountFromHeader: boolean;
  pushTo: ({ target: string } & { labelZh: string; labelEn: string })[];
  canCreate: boolean;
  fieldPerms: Record<string, 'hidden' | 'readonly'>;
}

export type DocLine = Record<string, unknown> & { key: string };

export interface DocDetail extends Record<string, unknown> {
  id?: string;
  docNo?: string;
  status: string;
  lines: Record<string, unknown>[];
  refDocs?: Record<string, { docType: string; id: string; docNo: string }>;
  progress?: ({ done: number; total: number } & { labelZh: string; labelEn: string })[];
  actions?: { edit: boolean; submit: boolean; delete: boolean; withdraw: boolean; push: boolean; approveTaskId: string | null };
  _source?: { type: string; id: string; docNo: string };
}
