// ============================================================
// 所有单据通用的办理阶段与附件分类(单据定义可再声明自己的,如合同的签订、付款单的出纳付款)
// 通用阶段的结果字段只记在里程碑(DocEvent.data)上,不需要单据表加列
// ============================================================
import { z } from 'zod';
import type { AttachmentType, StageDef } from './doc-def';

const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v || null);

export const GENERIC_ATTACHMENT_TYPES: AttachmentType[] = [
  { key: 'approval', labelZh: '批复文件', labelEn: 'Approval Document' },
  { key: 'sealed', labelZh: '盖章件', labelEn: 'Sealed Copy' },
  { key: 'result', labelZh: '办理结果', labelEn: 'Handling Result' },
  { key: 'compare_report', labelZh: '比对报告', labelEn: 'Comparison Report' },
  // 签字版:流程配置「签字版附件」决定何时上传(提交前 / 批复后由申请人上传)
  { key: 'signed_copy', labelZh: '签字版', labelEn: 'Signed Copy' },
  // 明细附件:明细只列大项总额时,详细清单(Excel / PDF 扫描件)放在明细下方
  { key: 'lines_detail', labelZh: '明细附件', labelEn: 'Line Details' },
];

/** 批复后退回申请人上传签字版的经办节点(流程配置选「批复后上传」时自动追加) */
export const UPLOAD_SIGNED_STAGE = 'upload_signed';

export const GENERIC_STAGES: StageDef[] = [
  { key: 'upload_signed', nameZh: '上传签字版', nameEn: 'Upload Signed Copy', kind: 'handle', event: 'signed_uploaded', store: 'event', attachments: ['signed_copy'] },
  { key: 'confirm', nameZh: '办理确认', nameEn: 'Confirm Handling', kind: 'handle', event: 'handled', store: 'event' },
  {
    key: 'reply', nameZh: '行政批复', nameEn: 'Official Reply', kind: 'handle', event: 'replied', store: 'event', attachments: ['approval'],
    fields: [
      { key: 'replyNo', labelZh: '批复文号', labelEn: 'Reply No.', type: 'text', required: true },
      { key: 'replyDate', labelZh: '批复日期', labelEn: 'Reply Date', type: 'date', required: true },
    ],
    schema: z.object({ replyNo: z.string().trim().min(1).max(60), replyDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  },
  {
    key: 'seal', nameZh: '用印', nameEn: 'Apply Seal', kind: 'handle', event: 'sealed', store: 'event', attachments: ['sealed'],
    fields: [
      { key: 'sealDate', labelZh: '用印日期', labelEn: 'Seal Date', type: 'date', required: true },
      { key: 'sealCopies', labelZh: '用印份数', labelEn: 'Copies', type: 'number', precision: 0 },
    ],
    schema: z.object({ sealDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), sealCopies: z.coerce.number().int().min(1).max(1000).nullish() }),
  },
  {
    key: 'file', nameZh: '备案', nameEn: 'File & Archive', kind: 'file', event: 'filed', store: 'event',
    fields: [{ key: 'fileNo', labelZh: '归档号', labelEn: 'Archive No.', type: 'text' }, { key: 'fileDate', labelZh: '备案日期', labelEn: 'Filing Date', type: 'date' }],
    schema: z.object({ fileNo: optStr(60), fileDate: optDate }),
  },
];
