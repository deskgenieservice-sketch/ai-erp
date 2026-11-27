// 岗位权限推荐 / 职责冲突 / 个人权限明细(后端 apps/server/src/modules/iam/perm-recommend*.ts)
import { api } from '../api/client';
import { useApi } from './useApi';

export interface Labeled { key: string; nameZh: string; nameEn: string }
export interface SodView { key: string; level: 'block' | 'warn'; nameZh: string; nameEn: string }
export interface PermMeta { functions: Labeled[]; duties: Labeled[]; levels: Labeled[]; sodRules: SodView[]; neverRecommend: string[] }

/** 归类来源:saved 已确认保存 / keyword 名称关键词 / default 按部门职能兜底 / ai AI 建议 */
export type Source = 'saved' | 'keyword' | 'default' | 'ai';
export interface Classified { value: string; source: Source }

export interface RoleReason { role: string; reasonZh: string; reasonEn: string }
export interface Recommendation { roles: string[]; reasons: RoleReason[]; notes: { zh: string; en: string }[] }

/** 岗位编辑页:POST /iam/perm-recommend/preview 的返回 */
export interface PreviewResult {
  deptFunction: Classified | null;
  duty: Classified | null;
  level: Classified;
  recommended: Recommendation;
  /** 推荐角色合起来的职责冲突 */
  conflicts?: SodView[];
}

/** 某人最终权限:GET /iam/users/:id/effective */
export interface EffectiveRole {
  id: string; code: string; nameZh: string; nameEn: string;
  dataScope: string; dataScopes: Record<string, string>; fieldPerms: Record<string, string>; superAdmin: boolean;
  sources: ({ type: 'manual' } | { type: 'position'; positionId: string; nameZh: string; nameEn: string; isPrimary: boolean; endDate: string | null })[];
}
export interface EffectivePerms {
  user: { id: string; username: string; nameZh: string; nameEn: string };
  company: { id: string; nameZh: string; nameEn: string; modules: string[] } | null;
  roles: EffectiveRole[];
  permissions: { code: string; nameZh: string; nameEn: string; moduleZh: string; moduleEn: string; roles: string[] }[];
  permissionCodes: string[];
  conflicts: SodView[];
}

/** 职责冲突提示(分配角色 / 改岗位角色 / 应用推荐的返回里带 warnings) */
export interface SodWarning extends SodView { userId: string; name: string }

export function usePermMeta() {
  return useApi(() => api<PermMeta>('/iam/perm-recommend/meta'), []);
}

/** 与 AuthProvider.can 同口径的权限匹配(支持 * 与 xxx:* 通配) */
export const permMatcher = (granted: string[]) => (perm: string) =>
  granted.some((g) => g === '*' || g === perm || (g.endsWith(':*') && perm.startsWith(g.slice(0, -1))));
