// 按附件分类分组的附件区:每个分类一块,标出上传时机(提交前必传 / 办理某阶段时上传 / 随时),没有分类的归「其他附件」
import { Tag, theme } from 'antd';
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

export function AttachmentGroups({ docType, docId, types, taskId, readOnly, hideOther, signedCopy, activeStage, activeTaskId, stageName, ensureDocId }: {
  docType: string; docId: string; types: AttachmentType[]; taskId?: string; readOnly?: boolean; hideOther?: boolean;
  /** 流程配置的签字版方式(单据页传入):none 时不显示「签字版」分类 */
  signedCopy?: 'none' | 'onSubmit' | 'afterApproval';
  /** 当前用户正在办理的阶段与待办:只有轮到该阶段时,该阶段的附件分类才可上传 */
  activeStage?: string | null;
  activeTaskId?: string;
  stageName?: (key: string) => string;
  /** 新建未保存时:首次上传自动暂存,返回草稿 id */
  ensureDocId?: () => Promise<string>;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const { data: files } = useApi(() => (docId ? api<{ category: string | null }[]>(`/attachments?docType=${encodeURIComponent(docType)}&docId=${encodeURIComponent(docId)}`) : Promise.resolve([])), [docType, docId]);
  const used = new Set((files ?? []).map((f) => f.category));
  // 办理面板(带 taskId)要上传本阶段的结果文件,不隐藏
  // 签字版:提交前上传 = 提交必传;批复后上传 = 「上传签字版」阶段才能传
  const typed = types.map((x) => (x.key !== 'signed_copy' || !signedCopy || signedCopy === 'none' ? x
    : signedCopy === 'onSubmit' ? { ...x, requiredOnSubmit: true } : { ...x, stage: 'upload_signed' }));
  const onDemand = (k: string) => ON_DEMAND.has(k) || (k === 'signed_copy' && (!signedCopy || signedCopy === 'none'));
  const shown = taskId ? typed : typed.filter((x) => !onDemand(x.key) || used.has(x.key));
  // 阶段附件:轮到该阶段的人可在这里直接上传(挂到其待办上),其他时候只读
  const stageOpen = (x: AttachmentType) => !x.stage || taskId !== undefined || x.stage === activeStage;
  const title = (text: string, required?: boolean) => (
    <div className="mb-1" style={{ fontWeight: 600 }}>
      {required && <span style={{ color: token.colorError }}>* </span>}{text}
    </div>
  );
  return (
    <div>
      {shown.map((x) => (
        <div key={x.key} className="mb-4">
          <div className="flex items-center gap-2">
            {title(pickName({ nameZh: x.labelZh, nameEn: x.labelEn }), x.requiredOnSubmit)}
            {stageName && x.requiredOnSubmit && <Tag color="error" className="!mb-1">{t('dp.whenSubmit')}</Tag>}
            {stageName && x.stage && <Tag color={x.stage === activeStage ? 'processing' : 'default'} className="!mb-1">{t('dp.whenStage', { stage: stageName(x.stage) })}</Tag>}
          </div>
          <DocAttachments docType={docType} docId={docId} category={x.key} taskId={taskId ?? (x.stage && x.stage === activeStage ? activeTaskId : undefined)} compact ensureDocId={ensureDocId}
            readOnly={readOnly || SYSTEM_ONLY.has(x.key) || !stageOpen(x)} />
        </div>
      ))}
      {!hideOther && <div className="mb-2">
        {types.length > 0 && title(t('p2.otherAttach'))}
        <DocAttachments docType={docType} docId={docId} excludeCategories={types.map((x) => x.key)} taskId={taskId} compact={types.length > 0} readOnly={readOnly} ensureDocId={ensureDocId} />
      </div>}
    </div>
  );
}
