// 按附件分类分组的附件区:每个分类一块(必传标红 *),没有分类的归「其他附件」
import { theme } from 'antd';
import { useTranslation } from 'react-i18next';
import { pickName } from '../utils/format';
import { DocAttachments } from './DocCollab';

export interface AttachmentType { key: string; labelZh: string; labelEn: string; requiredOnSubmit?: boolean; stage?: string }

export function AttachmentGroups({ docType, docId, types, taskId, readOnly, hideOther }: {
  docType: string; docId: string; types: AttachmentType[]; taskId?: string; readOnly?: boolean; hideOther?: boolean;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const title = (text: string, required?: boolean) => (
    <div className="mb-1" style={{ fontWeight: 600 }}>
      {required && <span style={{ color: token.colorError }}>* </span>}{text}
    </div>
  );
  return (
    <div>
      {types.map((x) => (
        <div key={x.key} className="mb-4">
          {title(pickName({ nameZh: x.labelZh, nameEn: x.labelEn }), x.requiredOnSubmit)}
          <DocAttachments docType={docType} docId={docId} category={x.key} taskId={taskId} compact readOnly={readOnly} />
        </div>
      ))}
      {!hideOther && <div className="mb-2">
        {types.length > 0 && title(t('p2.otherAttach'))}
        <DocAttachments docType={docType} docId={docId} excludeCategories={types.map((x) => x.key)} taskId={taskId} compact={types.length > 0} readOnly={readOnly} />
      </div>}
    </div>
  );
}
