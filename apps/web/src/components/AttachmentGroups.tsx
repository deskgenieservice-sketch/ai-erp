// 按附件分类分组的附件区:每个分类一块(必传标红 *),没有分类的归「其他附件」
import { theme } from 'antd';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { pickName } from '../utils/format';
import { useApi } from '../utils/useApi';
import { DocAttachments } from './DocCollab';

/** 通用分类(批复文件、盖章件、办理结果、比对报告)只在有文件时显示,平时由办理面板上传 */
const ON_DEMAND = new Set(['approval', 'sealed', 'result', 'compare_report']);
/** 系统生成的分类,不提供上传 */
const SYSTEM_ONLY = new Set(['compare_report']);

export interface AttachmentType { key: string; labelZh: string; labelEn: string; requiredOnSubmit?: boolean; stage?: string }

export function AttachmentGroups({ docType, docId, types, taskId, readOnly, hideOther }: {
  docType: string; docId: string; types: AttachmentType[]; taskId?: string; readOnly?: boolean; hideOther?: boolean;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const { data: files } = useApi(() => api<{ category: string | null }[]>(`/attachments?docType=${encodeURIComponent(docType)}&docId=${encodeURIComponent(docId)}`), [docType, docId]);
  const used = new Set((files ?? []).map((f) => f.category));
  // 办理面板(带 taskId)要上传本阶段的结果文件,不隐藏
  const shown = taskId ? types : types.filter((x) => !ON_DEMAND.has(x.key) || used.has(x.key));
  const title = (text: string, required?: boolean) => (
    <div className="mb-1" style={{ fontWeight: 600 }}>
      {required && <span style={{ color: token.colorError }}>* </span>}{text}
    </div>
  );
  return (
    <div>
      {shown.map((x) => (
        <div key={x.key} className="mb-4">
          {title(pickName({ nameZh: x.labelZh, nameEn: x.labelEn }), x.requiredOnSubmit)}
          <DocAttachments docType={docType} docId={docId} category={x.key} taskId={taskId} compact readOnly={readOnly || SYSTEM_ONLY.has(x.key)} />
        </div>
      ))}
      {!hideOther && <div className="mb-2">
        {types.length > 0 && title(t('p2.otherAttach'))}
        <DocAttachments docType={docType} docId={docId} excludeCategories={types.map((x) => x.key)} taskId={taskId} compact={types.length > 0} readOnly={readOnly} />
      </div>}
    </div>
  );
}
