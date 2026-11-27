// ============================================================
// 扩展核心:模块注册表 + 单据类型注册表
// 新增一个业务模块 = 写一个 Nest 模块,在 onModuleInit 里:
//   registry.registerModule({...})   声明工作台应用、权限点
//   registry.registerDocType({...})  声明单据类型(编号前缀、审批回调)
// 框架本身无需修改。
// ============================================================
import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../common/auth';
import type { Db } from '../common/prisma';

export interface AppCategory {
  code: string;
  nameZh: string;
  nameEn: string;
  sort: number;
}

export interface AppEntry {
  code: string;
  category: string;
  nameZh: string;
  nameEn: string;
  /** 前端图标名(@ant-design/icons 组件名) */
  icon: string;
  /** 图标底色 */
  color: string;
  /** 前端路由;未上线的应用没有 route */
  route?: string;
  status: 'ready' | 'planned';
  /** 规划期次,如 P2 */
  phase?: string;
  /** 需要的权限点;不填 = 所有登录用户可见 */
  perm?: string;
  /** 所属业务模块(key 见 core/biz-modules.ts):当前公司未开通时全局搜索不返回(口径同前端 nav.tsx moduleOn);不填 = 常开 */
  module?: string;
  sort?: number;
}

export interface ModuleManifest {
  code: string;
  nameZh: string;
  nameEn: string;
  categories?: AppCategory[];
  apps?: AppEntry[];
  permissions?: PermissionDef[];
}

export interface PermissionDef {
  code: string; // 模块:资源:动作
  nameZh: string;
  nameEn: string;
}

/** 进入全局检索的内容 */
export interface SearchDoc {
  docNo?: string | null;
  title: string;
  content?: string;
  amount?: unknown;
  currency?: string | null;
  status?: string | null;
  ownerIds: string[];
  deptId?: string | null;
  docDate?: Date | null;
}

export type WfResult = 'approved' | 'rejected' | 'withdrawn';

/** 经办 / 备案节点提交结果:记录的里程碑与金额 */
export interface StageResult {
  event: string;
  amount?: unknown;
  baseAmount?: unknown;
  currency?: string | null;
  data?: Record<string, unknown>;
}

export interface DocTypeDef {
  code: string; // 如 expense_claim
  nameZh: string;
  nameEn: string;
  /** 单据编号前缀,如 BX → BX202611190001 */
  prefix: string;
  /** 查看该类单据需要的权限点前缀(如 trade:sc,检索时用 :view 判断);不填 = 不额外限制 */
  perm?: string;
  /** 业务部门分组(流程中心「业务发起」按此分组) */
  launchGroup?: { code: string; nameZh: string; nameEn: string; color: string };
  /** 新建页路由(业务发起入口) */
  createRoute?: string;
  /** 新建所需权限点(业务发起只列有权新建的单据) */
  createPerm?: string;
  /** 单据所属公司(凭证按公司记入该公司的帐套);不提供时记默认帐套 */
  companyOf?: (db: Db, docId: string) => Promise<string | null>;
  /** 审批结果回调(审批环节全部通过 / 驳回 / 撤回),在审批流的同一个事务里执行;之后可能还有经办 / 备案节点 */
  onWorkflowFinished?: (db: Db, docId: string, result: WfResult) => Promise<void>;
  /**
   * 经办 / 备案节点提交:校验并写入阶段结果字段、检查必传附件、执行阶段动作,返回里程碑(在审批事务内)。
   * stage 为流程节点配置的办理阶段(单据定义 stages 里的 key),可为空(只确认不填字段)
   */
  onStage?: (db: Db, docId: string, input: { stage: string | null; kind: 'handle' | 'file'; data: Record<string, unknown>; user: AuthUser; taskId: string }) => Promise<StageResult>;
  /** 流程全部节点完成(含经办 / 备案)时回调 */
  onCompleted?: (db: Db, docId: string) => Promise<void>;
  /** 可供经办 / 备案节点选择的办理阶段(流程配置页用) */
  stages?: { key: string; nameZh: string; nameEn: string; kind: 'handle' | 'file' }[];
  /** 凭证在哪个里程碑生成(默认 approved = 审批通过即生成;付款类可设为 paid 等经办里程碑) */
  postOn?: string;
  /** 该单据的流程里是否有会产生某里程碑的节点(记账时点、下推门槛只在配置了对应节点时生效) */
  flowIncludes?: (docId: string, event: string) => Promise<boolean>;
  /** 给 AI 审批助手用:把单据转成可读文本 */
  describeForAi?: (docId: string, lang: 'zh-CN' | 'en-US') => Promise<string>;
  /** 数据权限判断(本人 + 数据范围);流程参与人、被抄送/被@ 的授权由框架统一补充 */
  canViewByScope: (user: AuthUser, docId: string) => Promise<boolean>;
  /** 检索索引内容;返回 null 表示从索引中移除 */
  indexDoc?: (docId: string) => Promise<SearchDoc | null>;
  /** 详情页路由(消息、检索、关联单据跳转) */
  route: (docId: string) => string;
  /** 全部单据 id(维护台重建检索索引用) */
  listIds?: () => Promise<string[]>;
  /** 审批条件可用字段(流程配置页用),默认只有本位币金额 */
  conditionFields?: { key: string; nameZh: string; nameEn: string }[];
}

/**
 * 提交前检查(在提交事务里、流程启动前执行):抛 BizException 拦截提交;返回提醒文字则允许提交并把提醒带回前端。
 * 用于跨模块的通用控制(如财务的预算控制),各单据模块不用知道有哪些检查。
 */
export type SubmitGuard = (db: Db, docType: string, docId: string) => Promise<string[] | void>;

@Injectable()
export class Registry {
  private readonly modules = new Map<string, ModuleManifest>();
  private readonly docTypes = new Map<string, DocTypeDef>();
  private readonly submitGuards: SubmitGuard[] = [];

  addSubmitGuard(g: SubmitGuard) {
    this.submitGuards.push(g);
  }

  /** 依次执行提交前检查,汇总提醒 */
  async runSubmitGuards(db: Db, docType: string, docId: string): Promise<string[]> {
    const out: string[] = [];
    for (const g of this.submitGuards) out.push(...((await g(db, docType, docId)) ?? []));
    return out;
  }

  registerModule(m: ModuleManifest) {
    this.modules.set(m.code, m);
  }

  registerDocType(d: DocTypeDef) {
    this.docTypes.set(d.code, d);
  }

  listModules() {
    return [...this.modules.values()];
  }

  docType(code: string) {
    return this.docTypes.get(code);
  }

  listDocTypes() {
    return [...this.docTypes.values()];
  }

  /** 汇总所有模块的应用分类与应用 */
  catalog() {
    const categories = new Map<string, AppCategory>();
    const apps: AppEntry[] = [];
    for (const m of this.modules.values()) {
      m.categories?.forEach((c) => categories.set(c.code, c));
      if (m.apps) apps.push(...m.apps);
    }
    return {
      categories: [...categories.values()].sort((a, b) => a.sort - b.sort),
      apps: apps.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
    };
  }

  allPermissions() {
    return this.listModules().flatMap((m) => m.permissions ?? []);
  }
}
