// ============================================================
// 通用单据引擎:服务
// 状态:draft(制单)→ approving(审批中)→ approved(已完成)/ rejected(已驳回)/ withdrawn(已撤回)
// 只有制单/驳回/撤回状态可修改;只有已完成的单据可下推
// ============================================================
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { AuthUser, hasPerm } from '../../common/auth';
import { BizException } from '../../common/http';
import { Db, PrismaService } from '../../common/prisma';
import { AuditService, NumberingService } from '../../core/core.module';
import { DataScopeService } from '../../core/datascope';
import { DocAccessService } from '../../core/doc-access';
import { DomainEvents } from '../../core/events';
import { FieldPermsService, UserFieldPerms } from '../../core/field-perms';
import { pivotCurrency, rateOn } from '../../core/fx';
import { deptCurrency } from '../../core/books';
import { Registry, SearchDoc, WfResult } from '../../core/registry';
import { DocLinkService } from '../collab/collab.module';
import { SearchService } from '../search/search.module';
import { WorkflowService } from '../workflow/workflow.service';
import { lockRow } from '../../core/row-lock';
import { AttachmentType, DocDef, DocRecord, FieldMeta, ReviewFact, StageDef } from './doc-def';
import { DEFAULT_SUMMARY_HINT, FIELD_HINTS, SUMMARY_HINTS } from './doc-hints';
import { GENERIC_ATTACHMENT_TYPES, GENERIC_STAGES } from './doc-stages';
import { DocEventService } from '../../core/doc-events';
import { applyTax } from './doc-tax';
import { bizToday } from '../../core/biz-date';
import { currentCompanyId } from '../../core/request-context';
import { BIZ_MODULE_MAP, moduleOn } from '../../core/biz-modules';
import { CF_SECTION, CustomFieldDef, CustomFieldService, whenHolds } from '../../core/custom-fields';

const EDITABLE = ['draft', 'rejected', 'withdrawn'];
const TIMESTAMP_FIELDS = new Set(['createdAt', 'updatedAt', 'actedAt', 'finishedAt', 'reviewedAt', 'pushedAt']);

/** 外键错误(引用了不存在的往来单位/物料等)转成校验错误 */
function friendlyDbError(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
    throw new BizException('validation.failed', 400, undefined, [{ path: String(e.meta?.field_name ?? ''), message: 'invalid reference' }]);
  }
  if (e instanceof z.ZodError) {
    throw new BizException('validation.failed', 400, undefined, e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  throw e;
}
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
// 日期须真实存在(2026-02-31、2026-13-01 这类直接报校验错误,不静默顺延)
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, 'invalid date');

/** 引擎内置字段校验 */
/** 单张单据明细行数上限(工程量清单可能上千行) */
const MAX_LINES = 5000;
const extraColumnsSchema = z.array(z.object({ key: z.string().regex(/^x[0-9a-z_]{1,20}$/), label: z.string().trim().min(1).max(40) })).max(30);
function pickExtra(raw: unknown, cols: { key: string }[]) {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const c of cols) if (src[c.key] !== undefined && src[c.key] !== null && src[c.key] !== '') out[c.key] = String(src[c.key]).slice(0, 500);
  return out;
}
/** 明细是否启用(linesWhen 条件);未配置时总是启用 */
export function linesOn(def: DocDef, doc: Record<string, unknown>) {
  return !def.linesWhen || def.linesWhen.in.includes(String(doc[def.linesWhen.field] ?? ''));
}

const builtinSchema = z.object({
  docDate: dateStr,
  deptId: z.string().min(1),
  ownerId: z.string().min(1),
  currency: z.string().length(3),
  remark: z.string().trim().max(1000).nullish(),
});

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(20),
  status: z.string().max(20).optional(),
  keyword: z.string().trim().max(100).optional(),
  scope: z.enum(['mine', 'all']).default('all'),
});

/** Prisma delegate 最小接口(各单据表结构不同,按统一方法调用) */
interface Delegate {
  count(args: object): Promise<number>;
  findMany(args: object): Promise<Record<string, unknown>[]>;
  findUnique(args: object): Promise<Record<string, unknown> | null>;
  create(args: object): Promise<Record<string, unknown>>;
  update(args: object): Promise<Record<string, unknown>>;
  delete(args: object): Promise<unknown>;
  deleteMany(args: object): Promise<unknown>;
}

@Injectable()
export class DocEngineService {
  private readonly defs = new Map<string, DocDef>();
  private readonly logger = new Logger('DocEngine');

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: Registry,
    private readonly numbering: NumberingService,
    private readonly wf: WorkflowService,
    private readonly dataScope: DataScopeService,
    private readonly access: DocAccessService,
    private readonly fieldPerms: FieldPermsService,
    private readonly search: SearchService,
    private readonly links: DocLinkService,
    private readonly events: DomainEvents,
    private readonly audit: AuditService,
    private readonly docEvents: DocEventService,
    private readonly cf: CustomFieldService,
  ) {}

  // ---------------- 自定义字段 ----------------

  /** 该单据启用中的自定义字段(表里没有 custom 列的单据一律视为没有) */
  private customOf(def: DocDef): CustomFieldDef[] {
    return this.cf.supports(def.model) ? this.cf.active(def.code) : [];
  }

  /**
   * 并入自定义字段后的单据定义:只给表单 / 导出 / 打印 / 检索 / AI 描述 / 留痕这些「按字段展示」的地方用。
   * 不要拿它拼数据库查询(cf_ 不是真实列,值在 custom 列里)——查询、问数、列表关键词仍用原 def
   */
  private withCustom(def: DocDef): DocDef {
    const cfs = this.customOf(def);
    if (!cfs.length) return def;
    const sectionKeys = new Set(def.sections.map((s) => s.key));
    const fields = [...def.fields];
    let useCustomSection = false;
    // 按排序依次插入:指定了「排在 X 之后」且 X 在同区块 → 插在 X(及之前已插在 X 后面的自定义字段)之后;否则放区块最后(表单按区块分组,追加到末尾即区块最后)
    for (const f of cfs) {
      // 原区块被单据删掉了(版本升级)就退回「自定义字段」区块,字段不会丢
      const section = sectionKeys.has(f.section) ? f.section : CF_SECTION;
      if (section === CF_SECTION) useCustomSection = true;
      const meta: FieldMeta = {
        key: f.key, labelZh: f.labelZh, labelEn: f.labelEn, type: f.type, required: f.required, list: f.showInList, section, span: f.span,
        ...(f.type === 'select' ? { options: f.options.map((o) => ({ value: o, labelZh: o, labelEn: o })) } : {}),
      };
      const anchor = f.afterKey ? fields.findIndex((x) => x.key === f.afterKey && (x.section ?? 'basic') === section) : -1;
      if (anchor < 0) { fields.push(meta); continue; }
      let at = anchor + 1;
      while (at < fields.length && fields[at].key.startsWith('cf_') && cfs.find((c) => c.key === fields[at].key)?.afterKey === f.afterKey) at++;
      fields.splice(at, 0, meta);
    }
    const sections = useCustomSection ? [...def.sections, { key: CF_SECTION, titleZh: '自定义字段', titleEn: 'Custom Fields' }] : def.sections;
    return { ...def, fields, sections };
  }

  /** 单据可放自定义字段的区块与各区块现有字段(管理页选位置用);「自定义字段」区块总在最后 */
  customLayout(def: DocDef) {
    const full = this.withCustom(def);
    const sections = [...def.sections.map((s) => ({ key: s.key, titleZh: s.titleZh, titleEn: s.titleEn })), { key: CF_SECTION, titleZh: '自定义字段', titleEn: 'Custom Fields' }];
    const fields = full.fields.filter((f) => !f.hidden).map((f) => ({ key: f.key, labelZh: f.labelZh, labelEn: f.labelEn, section: f.section ?? 'basic' }));
    return { sections, fields };
  }

  // ---------------- 注册 ----------------

  /** 注册单据定义,同时向框架注册单据类型(审批回调、检索、权限、路由) */
  register(def: DocDef) {
    this.defs.set(def.code, def);
    this.registry.registerDocType({
      code: def.code,
      nameZh: def.nameZh,
      nameEn: def.nameEn,
      prefix: def.prefix,
      perm: def.perm,
      createRoute: `/biz/${def.code}/new`,
      createPerm: `${def.perm}:create`,
      companyOf: async (db, id) => {
        const row = await this.delegate(def, db).findUnique({ where: { id }, select: { deptId: true } });
        return this.dataScope.companyOf((row?.deptId as string | undefined) ?? null);
      },
      launchGroup: def.launchGroup,
      route: (id) => `/biz/${def.code}/${id}`,
      canViewByScope: (user, id) => this.canViewByScope(def, user, id),
      indexDoc: (id) => this.indexDoc(def, id),
      listIds: async () => (await this.delegate(def).findMany({ where: { ...def.fixed }, select: { id: true } })).map((r) => String(r.id)),
      onWorkflowFinished: (db, id, result) => this.onWorkflowFinished(def, db, id, result),
      describeForAi: (id) => this.describe(def, id),
      conditionFields: def.conditionFields,
      stages: this.stagesOf(def).map((st) => ({ key: st.key, nameZh: st.nameZh, nameEn: st.nameEn, kind: st.kind })),
      onStage: (db, id, input) => this.onStage(def, db, id, input),
      postOn: def.postOn,
      flowIncludes: (id, event) => this.flowIncludes(def, id, event),
    });
  }

  /**
   * 该单据(最近一次)流程里是否有会产生某里程碑的节点 —— 下推门槛、记账时点只在流程真的配置了对应节点时生效,
   * 没配签订 / 付款节点的公司仍按「审批通过」处理
   */
  async flowIncludes(def: DocDef, docId: string, event: string) {
    const inst = await this.prisma.wfInstance.findFirst({ where: { docType: def.code, docId }, orderBy: { createdAt: 'desc' }, select: { steps: true } });
    const list = (inst?.steps as { list?: { kind?: string; stage?: string | null }[] } | null)?.list ?? [];
    const stages = this.stagesOf(def);
    return list.some((st) => st.kind && st.kind !== 'approve' && st.stage && (stages.find((x) => x.key === st.stage)?.event ?? st.stage) === event);
  }

  /** 流程配置的签字版附件方式:none / onSubmit / afterApproval */
  async signedCopyMode(docType: string): Promise<string> {
    const d = await this.prisma.wfDefinition.findUnique({ where: { docType }, select: { signedCopy: true } });
    return d?.signedCopy ?? 'none';
  }

  /** 单据可用的办理阶段:自身声明的 + 通用阶段(同 key 以自身为准) */
  stagesOf(def: DocDef): StageDef[] {
    const own = def.stages ?? [];
    return [...own, ...GENERIC_STAGES.filter((g) => !own.some((o) => o.key === g.key))];
  }

  attachmentTypesOf(def: DocDef): AttachmentType[] {
    const own = def.attachmentTypes ?? [];
    return [...own, ...GENERIC_ATTACHMENT_TYPES.filter((g) => !own.some((o) => o.key === g.key))];
  }

  /**
   * 经办 / 备案节点提交:校验结果字段(必填、格式)与必传附件(须在本次待办生成之后上传),
   * 写入单据(或只记在里程碑上),执行阶段动作;返回里程碑
   */
  private async onStage(def: DocDef, db: Db, id: string, input: { stage: string | null; kind: 'handle' | 'file'; data: Record<string, unknown>; user: AuthUser; taskId: string }) {
    const tx = db as Prisma.TransactionClient;
    const doc = await this.load(def, id, tx);
    if (!doc) throw new BizException('common.notFound', 404);
    if (!input.stage) return { event: input.kind === 'file' ? 'filed' : 'handled' };
    const st = this.stagesOf(def).find((x) => x.key === input.stage);
    if (!st) throw new BizException('validation.failed', 400, undefined, [{ path: 'stage', message: `unknown stage ${input.stage}` }]);
    // 必填
    const empty = (v: unknown) => v === undefined || v === null || v === '';
    const missing = (st.fields ?? []).filter((f) => f.required && empty(input.data[f.key]));
    if (missing.length) throw new BizException('wf.stageFieldRequired', 400, { fields: missing.map((f) => f.labelZh).join('、') });
    const parsed = st.schema ? st.schema.parse(input.data) as Record<string, unknown> : {};
    // 必传附件:本次待办生成后上传的(退回重办时须重新上传)
    if (st.attachments?.length) {
      const task = await tx.wfTask.findUnique({ where: { id: input.taskId }, select: { createdAt: true } });
      const lacking: string[] = [];
      for (const cat of st.attachments) {
        const n = await tx.attachment.count({ where: { docType: def.code, docId: id, category: cat, OR: [{ taskId: input.taskId }, { createdAt: { gte: task?.createdAt ?? new Date(0) } }] } });
        if (!n) lacking.push(this.attachmentTypesOf(def).find((a) => a.key === cat)?.labelZh ?? cat);
      }
      if (lacking.length) throw new BizException('wf.stageAttachmentRequired', 400, { names: lacking.join('、') });
    }
    let updated = doc;
    if ((st.store ?? 'doc') === 'doc' && Object.keys(parsed).length) {
      const data: Record<string, unknown> = { ...parsed };
      for (const f of st.fields ?? []) if ((f.type === 'date' || f.type === 'datetime') && f.key in data) data[f.key] = data[f.key] ? new Date(String(data[f.key])) : null;
      await this.delegate(def, tx).update({ where: { id }, data });
      updated = (await this.load(def, id, tx))!;
    }
    await st.onDone?.(tx, updated, input.user);
    const amount = st.amountField ? updated[st.amountField] : undefined;
    return {
      event: st.event ?? st.key,
      ...(amount !== undefined ? { amount: amount as Prisma.Decimal, currency: String(updated.currency ?? '') || null } : {}),
      data: (st.store ?? 'doc') === 'event' ? parsed : Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v])),
    };
  }

  def(code: string): DocDef {
    const d = this.defs.get(code);
    if (!d) throw new BizException('common.notFound', 404);
    return d;
  }

  listDefs() {
    return [...this.defs.values()];
  }

  /**
   * 业务模块:单据标了 module(见 core/biz-modules.ts)时,当前公司须开通该模块才能新建、提交、下推生成。
   * 公司没设行业 = 全部开通;管理员选「全部公司」(无当前公司)不限制;已有单据的查看与审批不受影响。
   * 前端菜单已按同一规则隐藏(nav.tsx moduleOn),这里防绕过界面直接调接口
   */
  private async assertModule(def: DocDef) {
    if (!def.module) return;
    const companyId = currentCompanyId();
    if (!companyId) return;
    const org = await this.prisma.org.findUnique({ where: { id: companyId }, select: { modules: true, nameZh: true } });
    if (org && !moduleOn(def.module, org.modules)) {
      throw new BizException('doc.moduleOff', 403, { doc: def.nameZh, company: org.nameZh, module: BIZ_MODULE_MAP.get(def.module)?.nameZh ?? def.module, moduleEn: BIZ_MODULE_MAP.get(def.module)?.nameEn ?? def.module });
    }
  }

  /**
   * 审核用的系统核对结果(审批面板直接显示,AI 审核也带上)。调用方须已校验单据查看权。
   * 含金额的条目对看不到该单据金额的用户(字段权限隐藏 totalAmount)不返回;核对出错只记日志不影响审批
   */
  async reviewFacts(user: AuthUser, docType: string, docId: string): Promise<ReviewFact[]> {
    const def = this.defs.get(docType);
    if (!def?.reviewFacts) return [];
    const doc = await this.load(def, docId);
    if (!doc) return [];
    let facts: ReviewFact[];
    try {
      facts = await def.reviewFacts(this.prisma, doc);
    } catch (e) {
      this.logger.warn(`reviewFacts ${docType} ${docId}: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
    const fp = await this.fieldPerms.forUser(user);
    const hideMoney = fp.isHidden(docType, 'totalAmount') || fp.isHidden(docType, 'amount');
    const order = { risk: 0, warn: 1, ok: 2 };
    return facts.filter((f) => !(hideMoney && f.money)).sort((a, b) => order[a.level] - order[b.level]);
  }

  private delegate(def: DocDef, db: Db = this.prisma): Delegate {
    return (db as unknown as Record<string, Delegate>)[def.model];
  }

  private lineDelegate(def: DocDef, db: Db = this.prisma): Delegate | null {
    return def.lineModel ? (db as unknown as Record<string, Delegate>)[def.lineModel] : null;
  }

  /**
   * 编辑中实时试算:按与保存相同的规则算出金额与派生字段(如实付金额、扣质保金、应收净额、价税合计、毛利率),不写库。
   * 填到一半校验不过时返回 null,前端保留原显示;受字段权限隐藏的字段不返回
   */
  async previewCompute(def: DocDef, user: AuthUser, body: unknown) {
    if (!hasPerm(user, `${def.perm}:create`) && !hasPerm(user, `${def.perm}:view`)) throw new BizException('common.forbidden', 403);
    const fp = await this.fieldPerms.forUser(user);
    const hidden = new Set(Object.entries(fp.forResource(def.code)).filter(([, v]) => v === 'hidden').map(([k]) => k));
    try {
      const r = await this.build(def, this.prisma, body, fp, undefined, undefined, true);
      const out: Record<string, unknown> = { totalAmount: r.header.totalAmount, baseAmount: r.header.baseAmount, rate: r.header.rate };
      for (const k of r.derivedKeys) out[k] = (r.header as Record<string, unknown>)[k];
      for (const k of hidden) delete out[k];
      return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v instanceof Prisma.Decimal ? v.toNumber() : v instanceof Date ? v.toISOString().slice(0, 10) : v]));
    } catch {
      return null;
    }
  }

  assertCanCreate(user: AuthUser, def: DocDef) {
    this.assertPerm(user, def, 'create');
  }

  private assertPerm(user: AuthUser, def: DocDef, action: 'view' | 'create') {
    if (!hasPerm(user, `${def.perm}:${action}`)) throw new BizException('common.forbidden', 403);
  }

  // ---------------- 读取 ----------------

  meta(def: DocDef, user: AuthUser, fp: UserFieldPerms) {
    // 表单 / 列表 / 打印按 meta 渲染:并入自定义字段(放在最后的「自定义字段」区块)
    const full = this.withCustom(def);
    return {
      code: def.code, nameZh: def.nameZh, nameEn: def.nameEn, prefix: def.prefix,
      sections: full.sections,
      fields: full.fields.map((f) => { const x = FIELD_HINTS[def.code]?.[f.key]; return x ? { ...f, hintZh: x.zh, hintEn: x.en } : f; }),
      summaryHint: SUMMARY_HINTS[def.code] ?? DEFAULT_SUMMARY_HINT,
      lineColumns: def.lineColumns ?? [], amountFromHeader: !!def.amountFromHeader, amountLabel: def.amountLabel ?? null,
      plainLines: !!def.plainLines, aiReview: def.aiReview ?? null, totalFlag: def.totalFlag ?? null, tax: def.tax ?? null,
      stages: this.stagesOf(def).map(({ schema: _s, onDone: _d, ...st }) => st),
      attachmentTypes: this.attachmentTypesOf(def),
      pushRequires: def.pushRequires ?? null,
      linesTitle: def.linesTitle ?? null,
      linesWhen: def.linesWhen ?? null, linesTitleWhen: def.linesTitleWhen ?? null, customColumns: !!def.customColumns, lineEdit: def.lineEdit ?? null,
      pushTo: (def.pushTo ?? []).filter((p) => hasPerm(user, `${this.def(p.target).perm}:create`)).map((p) => ({ target: p.target, labelZh: p.labelZh, labelEn: p.labelEn })),
      canCreate: hasPerm(user, `${def.perm}:create`),
      fieldPerms: fp.forResource(def.code),
    };
  }

  async list(def: DocDef, user: AuthUser, q: z.infer<typeof listQuery>) {
    this.assertPerm(user, def, 'view');
    const scopeWhere = q.scope === 'all'
      ? this.dataScope.where(await this.dataScope.resolve(user, def.code), user, { ownerFields: ['createdById', 'ownerId'], deptField: 'deptId', projectField: this.projectField(def) })
      : { OR: [{ createdById: user.id }, { ownerId: user.id }] };
    const textFields = ['docNo', 'remark', ...def.fields.filter((f) => f.type === 'text').map((f) => f.key)];
    const where = {
      AND: [
        { ...def.fixed },
        scopeWhere,
        ...(q.status ? [{ status: q.status }] : []),
        ...(q.keyword ? [{ OR: textFields.map((f) => ({ [f]: { contains: q.keyword, mode: 'insensitive' } })) }] : []),
      ],
    };
    const d = this.delegate(def);
    const [total, rows] = await Promise.all([
      d.count({ where }),
      d.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    const fp = await this.fieldPerms.forUser(user);
    const items = rows.map((r) => fp.mask(def.code, this.serialize(r, def)));
    return { total, items, refNames: await this.refNameMap(def, items) };
  }

  async defaults(def: DocDef, user: AuthUser) {
    this.assertPerm(user, def, 'create');
    await this.assertModule(def);
    return {
      docDate: bizToday(), deptId: user.deptId, myDeptIds: user.deptIds, ownerId: user.id,
      currency: 'CNY', rate: 1, status: 'draft', totalAmount: 0, baseAmount: 0, lines: [],
      ...def.defaults?.(user),
      ...(await def.loadDefaults?.(this.prisma, user)),
    };
  }

  private async load(def: DocDef, id: string, db: Db = this.prisma): Promise<DocRecord | null> {
    const row = await this.delegate(def, db).findUnique({
      where: { id },
      ...(def.lineModel ? { include: { lines: { orderBy: { seq: 'asc' } } } } : {}),
    });
    if (!row || Object.entries(def.fixed ?? {}).some(([k, v]) => row[k] !== v)) return null;
    return row as DocRecord;
  }

  async detail(def: DocDef, user: AuthUser, id: string) {
    const doc = await this.load(def, id);
    if (!doc) throw new BizException('common.notFound', 404);
    await this.access.assertCanView(user, def.code, id);
    const fp = await this.fieldPerms.forUser(user);
    const pendingTask = await this.wf.pendingTaskFor(def.code, id, user.id);
    const progress = await this.wf.docProgress(def.code, id, user.id);
    const milestones = await this.docEvents.list(this.prisma, def.code, id);
    const pushTargets = def.pushTargets ? await def.pushTargets(doc as DocRecord, this.prisma as unknown as Prisma.TransactionClient) : (def.pushTo ?? []).map((p) => p.target);
    const pushable = (def.pushStatuses ?? ['approved']).includes(String(doc.status)) && linesOn(def, doc) && (!def.pushRequires || !(await this.flowIncludes(def, id, def.pushRequires)) || (await this.docEvents.reached(this.prisma, def.code, id, def.pushRequires)));
    const isOwner = doc.createdById === user.id;
    const canCreate = hasPerm(user, `${def.perm}:create`);
    const out = fp.mask(def.code, this.serialize(doc, def));
    // 上游单据引用:附带单据号便于显示与跳转
    const refDocs: Record<string, { docType: string; id: string; docNo: string }> = {};
    for (const f of def.fields) {
      const v = doc[f.key];
      if (!f.ref?.startsWith('doc:') || !v) continue;
      const refType = f.ref.startsWith('doc:@') ? String(doc[f.ref.slice(5)] ?? '') : f.ref.slice(4);
      const refDef = this.defs.get(refType);
      const row = refDef ? await this.delegate(refDef).findUnique({ where: { id: String(v) }, select: { docNo: true } }) : null;
      if (refDef && row) refDocs[f.key] = { docType: refDef.code, id: String(v), docNo: String(row.docNo) };
    }
    const lines = (doc.lines ?? []).map((l) => fp.mask(def.code, this.serialize(l)));
    return {
      ...out,
      refDocs,
      refNames: await this.refNameMap(def, [out, ...lines]),
      lines,
      progress: def.progress?.(doc) ?? [],
      wf: progress,
      // 金额字段被字段权限隐藏时,里程碑上的金额也不显示
      milestones: milestones.map((m) => {
        const hideAmt = fp.forResource(def.code).totalAmount === 'hidden' || fp.forResource(def.code).baseAmount === 'hidden';
        return { event: m.event, at: m.at, amount: hideAmt ? null : m.amount?.toString() ?? null, baseAmount: hideAmt ? null : m.baseAmount?.toString() ?? null, currency: m.currency, userId: m.userId, data: m.data };
      }),
      actions: {
        edit: isOwner && canCreate && EDITABLE.includes(doc.status),
        submit: isOwner && canCreate && EDITABLE.includes(doc.status),
        delete: isOwner && (def.deletableStatuses ?? ['draft']).includes(doc.status as 'draft'),
        withdraw: isOwner && doc.status === 'approving',
        push: pushable && (!def.pushTargets || pushTargets.length > 0),
        pushTargets,
        approveTaskId: pendingTask?.id ?? null,
      },
    };
  }

  /** Decimal / Date 转成前端友好的格式 */
  private serialize(row: Record<string, unknown>, def?: DocDef): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    // 单据上的 datetime 字段(如请假起止)保留完整时间
    const dt = def ? new Set(def.fields.filter((f) => f.type === 'datetime').map((f) => f.key)) : null;
    for (const [k, v] of Object.entries(row)) {
      // 自定义字段的值展开成顶层 cf_ 键(表单 / 列表 / 导出直接按字段 key 取)
      if (k === 'custom') { if (v && typeof v === 'object') Object.assign(out, v); continue; }
      if (v instanceof Prisma.Decimal) out[k] = v.toString();
      // 业务日期(数据库 @db.Date)输出 YYYY-MM-DD;时间戳类字段保留完整时间
      else if (v instanceof Date && !TIMESTAMP_FIELDS.has(k) && !dt?.has(k)) out[k] = v.toISOString().slice(0, 10);
      else out[k] = v;
    }
    return out;
  }

  /** 单据的项目字段(用于「参与项目」数据范围);没有项目字段的单据不按项目共享 */
  private projectField(def: DocDef) {
    return def.fields.some((f) => f.key === 'projectId') ? 'projectId' : undefined;
  }

  async canViewByScope(def: DocDef, user: AuthUser, id: string) {
    // 按数据范围查看还需要该单据的查看权限(审批人 / 抄送人走流程参与人那条路,不受此限)
    if (!hasPerm(user, `${def.perm}:view`)) return false;
    const pf = this.projectField(def);
    const row = await this.delegate(def).findUnique({ where: { id }, select: { createdById: true, ownerId: true, deptId: true, ...(pf ? { [pf]: true } : {}) } });
    if (!row) return false;
    const scope = await this.dataScope.resolve(user, def.code);
    return this.dataScope.canSee(scope, user, {
      ownerIds: [row.createdById as string, row.ownerId as string], deptId: row.deptId as string, projectId: pf ? (row[pf] as string | null) : null,
    });
  }

  // ---------------- 写入 ----------------

  /** 校验 + 金额重算;受限字段(隐藏/只读)保留原值 */
  /**
   * 校验 + 金额重算。
   * 受字段权限限制的字段不信任前端:修改时取原值;下推新建时取服务端按来源单据重新计算的值(pushed)
   */
  private async build(def: DocDef, db: Db, body: unknown, fp: UserFieldPerms, old?: DocRecord, pushed?: { header: Record<string, unknown>; lines: Record<string, unknown>[] }, lenient = false) {
    const bodyObj = (body ?? {}) as Record<string, unknown>;
    const restricted = fp.forResource(def.code);
    const oldS = old ? this.serialize(old, def) : pushed?.header;
    const merged: Record<string, unknown> = { ...bodyObj };
    for (const f of Object.keys(restricted)) if (f !== 'lines') merged[f] = oldS ? oldS[f] : undefined;
    // 只读的单据引用(如来源合同 / 订单 / 计划):新建下推时取服务端按来源算出的值,修改时保留原值,前端传的一律忽略
    if (!lenient) {
      for (const f of def.fields) {
        if (!f.readonly || !f.ref?.startsWith('doc:')) continue;
        merged[f.key] = old ? this.serialize(old, def)[f.key] ?? null : pushed ? pushed.header[f.key] ?? null : null;
      }
    }
    // 明细的来源行只能是下推时带出的(新建)或原单已有的(修改),防止指向其他合同 / 订单的行
    const allowedSource = new Set([...(pushed?.lines ?? []), ...(old?.lines ?? [])].map((l) => l.sourceLine).filter(Boolean).map(String));

    const base = builtinSchema.parse(merged);
    // lenient:实时试算时允许填到一半(缺的表头字段先不校验,不完整的明细行跳过)
    const biz = lenient ? def.headerSchema.partial().parse(Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== null && v !== ''))) : def.headerSchema.parse(merged);
    // 汇率按单据日期取日期汇率表(查不到用币种默认汇率),折算成表头部门所属公司的本位币,不信任前端传入
    const fx = await rateOn(db, base.currency, base.docDate, await deptCurrency(db, base.deptId));
    if (!fx) throw new BizException('validation.failed', 400, undefined, [{ path: 'currency', message: 'invalid currency' }]);
    const rate = fx.rate;

    let total = new Prisma.Decimal(0);
    let lines: Record<string, unknown>[] = [];
    /** 与 lines 同序的原明细行 id(修改时原位保留,手工指定批次等按行 id 关联的数据不丢) */
    const rowIds: (string | undefined)[] = [];
    // 用校验后的表头判断(未传合同性质时取默认值「经营合同」)
    const withLines = linesOn(def, { ...merged, ...biz });
    // 自定义明细列:表头存列定义,明细 extra 只保留已定义的列
    const extraCols = def.customColumns ? extraColumnsSchema.parse(merged.extraColumns ?? []) : [];
    if (def.customColumns) (biz as Record<string, unknown>).extraColumns = extraCols;
    if (def.lineSchema && withLines) {
      let rawLines = z.array(z.unknown()).max(MAX_LINES).parse(bodyObj.lines ?? []);
      if (def.dropZeroQty) rawLines = rawLines.filter((l) => Number((l as Record<string, unknown>).qty ?? 0) !== 0);
      if (lenient) rawLines = rawLines.filter((raw) => def.lineSchema!.safeParse(raw).success);
      else if (!rawLines.length && !def.linesOptional) throw new BizException('doc.noLines');
      const oldLines = new Map<string, Record<string, unknown>>([
        ...(old?.lines ?? []).map((l) => [String(l.id), this.serialize(l)] as [string, Record<string, unknown>]),
        // 下推的明细按来源行匹配
        ...(pushed?.lines ?? []).filter((l) => l.sourceLine).map((l) => [`src:${l.sourceLine}`, l] as [string, Record<string, unknown>]),
      ]);
      lines = rawLines.map((raw, i) => {
        rowIds[i] = typeof (raw as Record<string, unknown>)?.id === 'string' ? String((raw as Record<string, unknown>).id) : undefined;
        const r = { ...(raw as Record<string, unknown>) };
        // 受限的明细列(如单价隐藏):按行 id 取原值
        if (!lenient && r.sourceLine && !allowedSource.has(String(r.sourceLine))) r.sourceLine = null;
        const prev = r.id ? oldLines.get(String(r.id)) : r.sourceLine ? oldLines.get(`src:${r.sourceLine}`) : undefined;
        // 受字段权限限制的明细列:有原行取原值;新加的行不允许自己填(如库管员看不到的单价),数值列按 0、其余为空
        for (const f of Object.keys(restricted)) {
          if (prev) r[f] = prev[f];
          else if (f in r && !lenient) r[f] = typeof r[f] === 'number' || /^-?\d+(\.\d+)?$/.test(String(r[f] ?? '')) ? 0 : null;
        }
        const parsed = def.lineSchema!.parse(r) as Record<string, unknown>;
        if (def.customColumns) parsed.extra = pickExtra(r.extra, extraCols);
        const l = def.computeLine ? { ...parsed, ...def.computeLine(parsed) } : parsed;
        if (def.plainLines) return { ...l, seq: i + 1 };
        const qty = D(l.qty).toDecimalPlaces(3);
        const price = D(l.price).toDecimalPlaces(4);
        const amount = qty.mul(price).toDecimalPlaces(2);
        if (!def.totalFlag || l[def.totalFlag]) total = total.add(amount);
        return { ...l, seq: i + 1, qty, price, amount };
      });
    }
    if (def.amountFromHeader) {
      // 条件允许为 0(如合同「不涉及金额」):金额留空或 0 都按 0 记
      // true = 金额始终可为 0(如停止合同的终止结算金额:没收付也没欠款时就是 0)
      const opt = def.amountOptionalWhen;
      const zeroOk = opt === true || (!!opt && (merged[opt.field] ?? biz[opt.field]) === opt.equals);
      total = D(zeroOk ? z.coerce.number().min(0).max(1e13).parse(merged.totalAmount || 0) : z.coerce.number().positive().parse(merged.totalAmount)).toDecimalPlaces(2);
    } else if (!withLines) {
      // 无明细的合同(框架协议填上限金额,意向书 / 普通协议可为 0)
      total = D(z.coerce.number().min(0).max(1e13).parse(merged.totalAmount || 0)).toDecimalPlaces(2);
    }
    // 业务日期字段:字符串 → Date
    for (const f of def.fields) {
      if ((f.type === 'date' || f.type === 'datetime') && f.key in biz) (biz as Record<string, unknown>)[f.key] = biz[f.key] ? new Date(String(biz[f.key])) : null;
    }
    // 整单明细派生(可读库,如工资表按档案与本年累计算个税);金额以钩子返回的 qty × price 重算
    // 明细可为空的单据(linesOptional)也要走钩子:钩子可在明细为空时自动带出(佣金结算、出口退税申报)
    if (def.computeLines && (lines.length || def.linesOptional)) {
      const derivedLines = await def.computeLines(db as Prisma.TransactionClient, { ...biz, ...base, rate, totalAmount: total }, lines);
      if (def.plainLines) {
        // 无数量单价的明细(盘点、到岸费用分摊):钩子返回什么就存什么,不重算金额
        lines = derivedLines;
      } else {
        lines = derivedLines.map((l) => {
          const qty = D(l.qty).toDecimalPlaces(3);
          const price = D(l.price).toDecimalPlaces(4);
          return { ...l, qty, price, amount: qty.mul(price).toDecimalPlaces(2) };
        });
        total = lines.reduce((s, l) => (!def.totalFlag || l[def.totalFlag] ? s.add(l.amount as Prisma.Decimal) : s), new Prisma.Decimal(0));
      }
    }
    // 自动带税:合计改为价税合计,表头另存不含税金额与税额(doc-tax.ts)
    let taxHeader: Record<string, unknown> = {};
    if (def.tax && lines.length) {
      const r = await applyTax(db as Prisma.TransactionClient, def.tax.side, !!(biz as Record<string, unknown>).taxInclusive, lines, { docDate: base.docDate, deptId: base.deptId });
      lines = r.lines;
      total = r.gross;
      taxHeader = { netAmount: r.net, taxAmount: r.tax };
    }
    const derived: Record<string, unknown> = def.computeHeader ? await def.computeHeader(db as Prisma.TransactionClient, { ...biz, ...base, rate }, total, lines) : {};
    // 普通明细(无数量单价)的单据:单据金额可由 computeHeader 给出
    if (def.plainLines && derived.totalAmount !== undefined) total = D(derived.totalAmount).toDecimalPlaces(2);
    delete derived.totalAmount;
    return {
      rowIds,
      derivedKeys: [...Object.keys(derived), ...Object.keys(taxHeader)],
      header: {
        ...biz, ...base, ...derived, ...taxHeader, docDate: new Date(base.docDate), rate, totalAmount: total, baseAmount: total.mul(rate).toDecimalPlaces(2), ...def.fixed,
        // 自定义字段:按定义校验后整体写入 custom 列(停用字段旧值保留);实时试算不处理
        ...(!lenient && this.cf.supports(def.model)
          ? { custom: this.cf.parse(def.code, merged, old?.custom, (sec) => whenHolds(def.sections.find((s) => s.key === sec)?.showWhen, { ...merged, ...biz })) as Prisma.InputJsonValue }
          : {}),
      },
      lines,
    };
  }

  /**
   * AI 填写留痕与核对:前端提交 _ai = { filled: AI 填过的字段, confirmed: 人已逐个核对的字段 },
   * 有未核对的 AI 字段不允许保存(防止不看就交);返回写入审计的摘要
   */
  private aiMark(def: DocDef, body: unknown) {
    const ai = (body as { _ai?: unknown })?._ai;
    if (!ai) return null;
    const p = z.object({ filled: z.array(z.string().max(64)).max(300).default([]), confirmed: z.array(z.string().max(64)).max(300).default([]) }).parse(ai);
    const left = p.filled.filter((k) => !p.confirmed.includes(k));
    if (left.length) {
      const builtin: Record<string, string> = { docDate: '单据日期', deptId: '部门', ownerId: '业务员', currency: '币种', remark: '内容简介', totalAmount: '金额' };
      const label = (k: string) => builtin[k] ?? def.fields.find((f) => f.key === k)?.labelZh ?? (def.lineColumns ?? []).find((c) => k.endsWith(`.${c.key}`))?.labelZh ?? k;
      throw new BizException('ai.unconfirmed', 400, { fields: [...new Set(left.map(label))].slice(0, 10).join('、') });
    }
    return p.filled.length ? { aiFilled: p.filled } : null;
  }

  async create(def: DocDef, user: AuthUser, body: unknown) {
    this.assertPerm(user, def, 'create');
    await this.assertModule(def);
    const ai = this.aiMark(def, body);
    const fp = await this.fieldPerms.forUser(user);
    // 由下推打开的新单据会带 _source;保存时重新校验来源并建立关联
    const raw = (body ?? {}) as Record<string, unknown>;
    const source = raw._source ? z.object({ type: z.string().max(64), id: z.string().max(40) }).parse(raw._source) : undefined;
    const pushed = source ? await this.pushDraft(this.def(source.type), user, source.id, def.code) : undefined;
    const doc = await this.prisma.$transaction(async (tx) => {
      const { header, lines } = await this.build(def, tx, body, fp, undefined, pushed);
      await this.dataScope.assertDeptAllowed(user, String(header.deptId), def.code);
      const docNo = await this.numbering.next(tx, def.prefix, header.docDate as Date);
      return this.delegate(def, tx).create({
        data: { ...header, docNo, status: 'draft', createdById: user.id, ...(def.lineModel ? { lines: { create: lines } } : {}) },
      });
    }, { timeout: 120_000 }).catch(friendlyDbError);
    const id = String(doc.id);
    if (source) await this.links.link(source, { type: def.code, id }, 'push');
    // 由暂存稿转正式:暂存期间上传的附件转挂到正式单据,删除暂存稿
    const draftId = typeof raw._draftId === 'string' ? raw._draftId.slice(0, 40) : null;
    if (draftId) {
      const draft = await this.prisma.docDraft.findUnique({ where: { id: draftId } });
      if (draft && draft.userId === user.id && draft.docType === def.code) {
        await this.prisma.$transaction([
          this.prisma.attachment.updateMany({ where: { docType: 'doc_draft', docId: draftId }, data: { docType: def.code, docId: id } }),
          this.prisma.docDraft.delete({ where: { id: draftId } }),
        ]);
      }
    }
    await this.afterChange(def, user, id, `${def.code}.create`, { docNo: doc.docNo, source, ...(ai ?? {}) });
    return { id, docNo: doc.docNo };
  }

  async update(def: DocDef, user: AuthUser, id: string, body: unknown) {
    this.assertPerm(user, def, 'create');
    const ai = this.aiMark(def, body);
    const fp = await this.fieldPerms.forUser(user);
    let changes: { field: string; label: string; from: unknown; to: unknown }[] = [];
    // 由下推生成的单据:修改时仍可选用来源单据的明细行(如变更签证重新加回某条合同清单),按来源重新取一遍
    const link = await this.prisma.docLink.findFirst({ where: { toType: def.code, toId: id, relation: 'push' } });
    const pushed = link && this.defs.has(link.fromType)
      ? await this.pushDraft(this.def(link.fromType), user, link.fromId, def.code).catch(() => undefined)
      : undefined;
    await this.prisma.$transaction(async (tx) => {
      // 锁单据行后再判断状态:防止与提交同时发生时把审批中的单据改掉
      await lockRow(tx, def.model, id);
      const old = await this.load(def, id, tx);
      if (!old) throw new BizException('common.notFound', 404);
      if (old.createdById !== user.id) throw new BizException('doc.notOwner', 403);
      if (!EDITABLE.includes(old.status)) throw new BizException('doc.notEditable');
      const { header, lines, rowIds } = await this.build(def, tx, body, fp, old, pushed);
      changes = this.diff(def, old, header, lines);
      const oldIds = new Set((old.lines ?? []).map((l) => String(l.id)));
      // 部门变更才校验,避免人员调岗后无法修改历史单据
      if (String(header.deptId) !== String(old.deptId)) await this.dataScope.assertDeptAllowed(user, String(header.deptId), def.code);
      if (def.lineModel) {
        await this.lineDelegate(def, tx)!.deleteMany({ where: { docId: id } });
        // 原有的明细行沿用原 id 重建(其他数据按行 id 关联,如领料单手工指定的批次)
        await this.delegate(def, tx).update({ where: { id }, data: { ...header, lines: { create: lines.map(({ id: _i, ...l }, i) => { const rid = rowIds[i]; if (rid && oldIds.has(rid)) { oldIds.delete(rid); return { id: rid, ...l }; } return l; }) } } });
      } else {
        await this.delegate(def, tx).update({ where: { id }, data: header });
      }
    }, { timeout: 120_000 }).catch(friendlyDbError);
    await this.afterChange(def, user, id, `${def.code}.update`, changes.length ? { changes, source: ai ? 'ai' : 'user', ...(ai ?? {}) } : undefined);
    return { id };
  }

  async remove(def: DocDef, user: AuthUser, id: string) {
    let wfTrail: unknown[] = [];
    const old = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, def.model, id);
      const o = await this.load(def, id, tx);
      if (!o) throw new BizException('common.notFound', 404);
      if (o.createdById !== user.id) throw new BizException('doc.notOwner', 403);
      // 默认只有制单可删;单据可放宽到「从未审批通过」的状态(如合同:撤回 / 驳回后也可删,保持台账干净)
      if (!(def.deletableStatuses ?? ['draft']).includes(o.status as 'draft')) throw new BizException('doc.notDeletable');
      // 走过审批的(撤回 / 驳回):审批记录写进审计日志后清掉流程实例(待办级联删除),流程中心不留点不开的条目
      const insts = await tx.wfInstance.findMany({
        where: { docType: def.code, docId: id }, orderBy: { createdAt: 'asc' },
        select: { id: true, status: true, createdAt: true, tasks: { orderBy: { createdAt: 'asc' }, select: { stepNameZh: true, assigneeId: true, status: true, comment: true, actedAt: true } } },
      });
      wfTrail = insts.map((i) => ({ status: i.status, at: i.createdAt, tasks: i.tasks }));
      if (insts.length) await tx.wfInstance.deleteMany({ where: { id: { in: insts.map((i) => i.id) } } });
      await this.delegate(def, tx).delete({ where: { id } });
      await tx.docLink.deleteMany({ where: { OR: [{ fromType: def.code, fromId: id }, { toType: def.code, toId: id }] } });
      await tx.docComment.deleteMany({ where: { docType: def.code, docId: id } });
      await tx.attachment.deleteMany({ where: { docType: def.code, docId: id } });
      return o;
    });
    await this.afterChange(def, user, id, `${def.code}.delete`, { docNo: old.docNo, status: old.status, ...(wfTrail.length ? { wfTrail } : {}) });
    return true;
  }

  async submit(def: DocDef, user: AuthUser, id: string, ccUserIds: string[]) {
    this.assertPerm(user, def, 'create');
    await this.assertModule(def);
    let warnings: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      // 锁单据行:双击 / 网关重试同时提交两次时,第二次会看到「审批中」而被拒绝,不会生成两个流程
      await lockRow(tx, def.model, id);
      const doc = await this.load(def, id, tx);
      if (!doc) throw new BizException('common.notFound', 404);
      if (doc.createdById !== user.id) throw new BizException('doc.notOwner', 403);
      if (!EDITABLE.includes(doc.status)) throw new BizException('doc.notEditable');
      await def.validate?.(tx, doc);
      // 黑名单往来单位不能发起业务单据
      const partnerIds = def.fields.filter((f) => f.ref === 'partner' && doc[f.key]).map((f) => String(doc[f.key]));
      for (const l of doc.lines ?? []) for (const c of def.lineColumns ?? []) if (c.ref === 'partner' && l[c.key]) partnerIds.push(String(l[c.key]));
      if (partnerIds.length) {
        const bad = await tx.partner.findFirst({ where: { id: { in: partnerIds }, riskLevel: 'blacklist' }, select: { nameZh: true } });
        if (bad) throw new BizException('doc.partnerBlacklisted', 400, { name: bad.nameZh });
      }
      const required = this.attachmentTypesOf(def).filter((a) => a.requiredOnSubmit && !a.stage);
      if (required.length) {
        const have = new Set((await tx.attachment.findMany({ where: { docType: def.code, docId: id, category: { in: required.map((a) => a.key) } }, select: { category: true } })).map((a) => a.category));
        const lacking = required.filter((a) => !have.has(a.key));
        if (lacking.length) throw new BizException('doc.attachmentRequired', 400, { names: lacking.map((a) => a.labelZh).join('、') });
      }
      // 跨模块提交前检查(如预算控制):拦截直接抛错,提醒随提交结果返回
      warnings = await this.registry.runSubmitGuards(tx, def.code, id);
      // 流程金额条件统一按折算基准币比较(单据 baseAmount 是所属公司本位币,不同本位币的公司共用一套审批阈值)
      const pivot = await pivotCurrency(tx);
      const docCur = await deptCurrency(tx, String(doc.deptId));
      const toPivot = docCur === pivot ? null : await rateOn(tx, docCur, (doc.docDate as Date | undefined) ?? new Date(), pivot);
      const inst = await this.wf.start(tx, {
        docType: def.code, docId: id, docNo: doc.docNo, title: def.title(doc),
        amount: toPivot ? D(doc.baseAmount).mul(toPivot.rate).toDecimalPlaces(2) : D(doc.baseAmount), currency: pivot, initiator: user, deptId: String(doc.deptId), ccUserIds,
        facts: this.facts(doc),
      });
      // 流程没有审批节点(第一个就是经办)时发起即批复,单据状态已由批复回调置为已审批
      await this.delegate(def, tx).update({ where: { id }, data: inst.approvedAt ? { wfInstanceId: inst.id } : { status: 'approving', wfInstanceId: inst.id } });
      return inst;
    }, { timeout: 120_000 }).then((inst) => {
      if (inst.approvedAt) this.events.emit('workflow.finished', { instanceId: inst.id, docType: def.code, docId: id, result: 'approved' });
    });
    await this.afterChange(def, user, id, `${def.code}.submit`, { ccUserIds, ...(warnings.length ? { warnings } : {}) });
    return warnings.length ? { ok: true, warnings } : true;
  }

  async withdraw(def: DocDef, user: AuthUser, id: string) {
    await this.prisma.$transaction((tx) => this.wf.withdraw(tx, def.code, id, user));
    await this.afterChange(def, user, id, `${def.code}.withdraw`);
    return true;
  }

  /** 审批结束回调:更新状态;通过时执行过账(库存、执行量),失败则整个审批事务回滚 */
  private async onWorkflowFinished(def: DocDef, db: Db, id: string, result: WfResult) {
    const tx = db as Prisma.TransactionClient;
    if (result === 'approved') {
      const doc = await this.load(def, id, tx);
      if (!doc) return;
      await def.validate?.(tx, doc);
      await def.onApproved?.(tx, doc);
    }
    await this.delegate(def, tx).update({ where: { id }, data: { status: result } });
  }

  /** 下推的服务端映射:校验来源可见且已完成,按规则生成下游单据的表头与明细 */
  private async pushDraft(srcDef: DocDef, user: AuthUser, id: string, target: string) {
    const rule = srcDef.pushTo?.find((p) => p.target === target);
    if (!rule) throw new BizException('common.notFound', 404);
    await this.access.assertCanView(user, srcDef.code, id);
    const src = await this.load(srcDef, id);
    if (!src) throw new BizException('common.notFound', 404);
    if (!(srcDef.pushStatuses ?? ['approved']).includes(String(src.status))) throw new BizException('doc.pushNeedApproved');
    if (srcDef.pushTargets && !(await srcDef.pushTargets(src, this.prisma as unknown as Prisma.TransactionClient)).includes(target)) throw new BizException('doc.pushTargetNotAllowed');
    // 框架协议、意向书、普通协议等没有明细的合同不能下推计量 / 结算 / 收付款
    if (!linesOn(srcDef, src)) throw new BizException('doc.pushNotBusiness');
    if (srcDef.pushRequires && (await this.flowIncludes(srcDef, id, srcDef.pushRequires)) && !(await this.docEvents.reached(this.prisma, srcDef.code, id, srcDef.pushRequires))) {
      const st = this.stagesOf(srcDef).find((x) => (x.event ?? x.key) === srcDef.pushRequires);
      throw new BizException('doc.pushNeedMilestone', 400, { name: st?.nameZh ?? srcDef.pushRequires });
    }
    const { header, lines } = await rule.map(src, this.prisma as unknown as Prisma.TransactionClient);
    // 来源有明细但已全部执行完,才算「无可下推」;来源本身无明细(如投标转合同)允许空明细
    if (this.def(target).lineSchema && !lines.length && (src.lines?.length ?? 0) > 0) throw new BizException('doc.pushNothingLeft');
    return { src, header: { currency: src.currency, ...header }, lines };
  }

  /**
   * 下推:返回预填好的下游单据(不入库),前端在新建页补全后保存;
   * 保存时带 _source,服务端重新校验来源并自动建立单据关联
   */
  async push(def: DocDef, user: AuthUser, id: string, target: string) {
    this.assertPerm(user, this.def(target), 'create');
    const { src, header, lines } = await this.pushDraft(def, user, id, target);
    const fp = await this.fieldPerms.forUser(user);
    const draft = {
      ...(await this.defaults(this.def(target), user)),
      remark: `${def.nameZh} ${src.docNo}`, ...header,
      lines: lines.map((l) => fp.mask(target, l)),
      _source: { type: def.code, id, docNo: src.docNo },
    };
    return fp.mask(target, draft);
  }

  // ---------------- 关系整理:项目全景 ----------------

  /**
   * 项目全景:PJ 下的全部单据,按来源关系组织成树。
   *   第一层:直接挂在项目上的单据(立项、投标、合同、计量、结算……)
   *   下层:通过引用字段(contractId / orderId / sourceId 等)指向上层的后续单据
   * 只返回当前用户有权查看的单据。
   */
  async projectTree(user: AuthUser, projectId: string) {
    type Node = { docType: string; id: string; docNo: string; contractCode: string | null; title: string; status: string; amount: string; currency: string; children: Node[] };
    const toNode = (def: DocDef, r: Record<string, unknown>): Node => ({
      docType: def.code, id: String(r.id), docNo: String(r.docNo), contractCode: (r.contractCode as string) ?? null,
      title: def.title(r), status: String(r.status), amount: String(r.totalAmount ?? 0), currency: String(r.currency ?? ''), children: [],
    });
    const visible = async (def: DocDef, rows: Record<string, unknown>[]) => {
      const out: Record<string, unknown>[] = [];
      for (const r of rows) if (await this.access.canView(user, def.code, String(r.id))) out.push(r);
      return out;
    };

    // 指向某类单据的引用字段:[下游单据定义, 字段名, 固定的来源类型字段]
    const refsTo = (type: string) => this.listDefs().flatMap((d) => d.fields
      .filter((f) => f.ref === `doc:${type}` || f.ref === 'doc:@sourceType')
      .map((f) => ({ def: d, field: f.key, dynamic: f.ref === 'doc:@sourceType' })));

    const expand = async (node: Node, depth: number) => {
      if (depth > 4) return;
      for (const { def, field, dynamic } of refsTo(node.docType)) {
        const where = { ...def.fixed, [field]: node.id, ...(dynamic ? { sourceType: node.docType } : {}) };
        const rows = await visible(def, await this.delegate(def).findMany({ where, orderBy: { createdAt: 'asc' } }));
        for (const r of rows) {
          const child = toNode(def, r);
          await expand(child, depth + 1);
          node.children.push(child);
        }
      }
    };

    // 第一层:有 projectId 字段、且不是由上游单据带出的单据(避免在树里重复出现)
    const roots: Node[] = [];
    for (const def of this.listDefs()) {
      if (!def.fields.some((f) => f.key === 'projectId')) continue;
      const parentRef = def.fields.find((f) => f.ref?.startsWith('doc:') && f.ref !== 'doc:@sourceType');
      const rows = await this.delegate(def).findMany({ where: { ...def.fixed, projectId }, orderBy: { createdAt: 'asc' } });
      for (const r of await visible(def, rows)) {
        if (parentRef && r[parentRef.key]) continue; // 由合同等上游带出的,放到上游节点下面
        const node = toNode(def, r);
        await expand(node, 1);
        roots.push(node);
      }
    }
    return roots;
  }

  // ---------------- 导出 ----------------

  async exportExcel(def: DocDef, user: AuthUser, q: z.infer<typeof listQuery>, lang: 'zh-CN' | 'en-US') {
    const { items } = await this.list(def, user, { ...q, page: 1, pageSize: 500 });
    const full = this.withCustom(def);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(lang === 'en-US' ? def.nameEn : def.nameZh);
    const label = (zh: string, en: string) => (lang === 'en-US' ? en : zh);
    const cols = [
      { key: 'docNo', header: label('单据编号', 'Doc No.'), width: 18 },
      { key: 'docDate', header: label('单据日期', 'Date'), width: 12 },
      { key: 'status', header: label('状态', 'Status'), width: 10 },
      ...def.fields.filter((f) => f.list).map((f) => ({ key: f.key, header: label(f.labelZh, f.labelEn), width: 18 })),
      // 自定义字段全部导出(不论是否列表显示)
      ...this.customOf(def).map((f) => ({ key: f.key, header: label(f.labelZh, f.labelEn), width: 18 })),
      { key: 'currency', header: label('币种', 'Currency'), width: 8 },
      { key: 'totalAmount', header: label('金额', 'Amount'), width: 16 },
      { key: 'baseAmount', header: label('本位币金额', 'Base Amount'), width: 16 },
    ];
    ws.columns = cols;
    ws.getRow(1).font = { bold: true };
    const names = await this.refNames(def, items);
    for (const r of items) {
      const row: Record<string, unknown> = {};
      for (const c of cols) {
        const f = full.fields.find((x) => x.key === c.key);
        const v = r[c.key];
        row[c.key] = f?.ref ? names.get(String(v)) ?? v : ['totalAmount', 'baseAmount'].includes(c.key) ? Number(v ?? 0) : f?.type === 'boolean' && typeof v === 'boolean' ? label(v ? '是' : '否', v ? 'Yes' : 'No') : v;
      }
      ws.addRow(row);
    }
    ['totalAmount', 'baseAmount'].forEach((k) => (ws.getColumn(k).numFmt = '#,##0.00'));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** 引用字段 id → 名称(导出、AI 描述用) */
  private async refNames(def: DocDef, rows: Record<string, unknown>[]) {
    return new Map([...(await this.refNameRows(def, rows))].map(([id, x]) => [id, x.nameZh]));
  }

  /**
   * 引用字段 id → { code, nameZh, nameEn }(详情 / 列表随数据返回):前端的基础数据缓存只含启用项,
   * 老单据引用了已停用的往来单位、仓库、物料等时靠它显示名称,不再露出内部 id。
   * 传入的 rows 应是按字段权限遮蔽之后的数据,被隐藏字段的名称不会带出
   */
  private async refNameMap(def: DocDef, rows: Record<string, unknown>[]) {
    const out: Record<string, { code?: string; nameZh: string; nameEn: string }> = {};
    for (const [id, x] of await this.refNameRows(def, rows)) out[id] = x;
    return out;
  }

  private async refNameRows(def: DocDef, rows: Record<string, unknown>[]) {
    const ids = new Set<string>();
    for (const r of rows) {
      for (const f of [...def.fields, ...(def.lineColumns ?? [])]) {
        if (f.ref && r[f.key]) ids.add(String(r[f.key]));
        // 结构化字段(如费用摊销)里的项目 id / 科目编码也一并解析成名称
        if (f.type === 'json' && Array.isArray(r[f.key])) {
          for (const row of r[f.key] as Record<string, unknown>[]) for (const v of Object.values(row ?? {})) if (typeof v === 'string' && v) ids.add(v);
        }
      }
    }
    const list = [...ids];
    const [partners, items, projects, warehouses, orgs, users, accounts, banks, taxCodes, positions, laborTeams, equipments, stores, channels, members, vehicles, roomTypes, dormRooms, contractTypes, contractTemplates] = await Promise.all([
      this.prisma.partner.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.item.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.project.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.warehouse.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.org.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true, nameEn: true } }),
      this.prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true, nameEn: true } }),
      this.prisma.account.findMany({ where: { code: { in: list } }, select: { code: true, nameZh: true, nameEn: true } }),
      this.prisma.bankAccount.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.taxCode.findMany({ where: { code: { in: list } }, select: { code: true, nameZh: true, nameEn: true } }),
      this.prisma.position.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true, nameEn: true } }),
      this.prisma.laborTeam.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.equipment.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.store.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.paymentChannel.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.member.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.vehicle.findMany({ where: { id: { in: list } }, select: { id: true, code: true, plateNo: true, nameZh: true, nameEn: true } }),
      this.prisma.roomType.findMany({ where: { id: { in: list } }, select: { id: true, code: true, nameZh: true, nameEn: true } }),
      this.prisma.dormRoom.findMany({ where: { id: { in: list } }, select: { id: true, building: true, roomNo: true } }),
      this.prisma.contractType.findMany({ where: { code: { in: list } }, select: { code: true, nameZh: true, nameEn: true } }),
      this.prisma.contractTemplate.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true, nameEn: true, version: true } }),
    ]);
    type Row = { code?: string; nameZh: string; nameEn: string };
    const m = new Map<string, Row>();
    for (const x of [...partners, ...items, ...projects, ...warehouses, ...banks, ...laborTeams, ...equipments, ...stores, ...channels, ...members]) m.set(x.id, { code: x.code, nameZh: x.nameZh, nameEn: x.nameEn });
    // 车辆显示车牌号
    for (const x of vehicles) m.set(x.id, { code: x.plateNo, nameZh: x.nameZh, nameEn: x.nameEn });
    for (const x of roomTypes) m.set(x.id, { code: x.code, nameZh: x.nameZh, nameEn: x.nameEn });
    // 宿舍房间显示「楼栋 房号」
    for (const x of dormRooms) m.set(x.id, { nameZh: `${x.building} ${x.roomNo}`, nameEn: `${x.building} ${x.roomNo}` });
    // 部门 / 人员 / 岗位只显示名称
    for (const x of [...orgs, ...users, ...positions]) m.set(x.id, { nameZh: x.nameZh, nameEn: x.nameEn });
    for (const x of accounts) m.set(x.code, { code: x.code, nameZh: `${x.code} ${x.nameZh}`, nameEn: `${x.code} ${x.nameEn}` });
    for (const x of taxCodes) m.set(x.code, { code: x.code, nameZh: x.nameZh, nameEn: x.nameEn });
    // 合同类型按编码、合同范本按 id;范本名带版本号
    for (const x of contractTypes) m.set(x.code, { code: x.code, nameZh: x.nameZh, nameEn: x.nameEn });
    for (const x of contractTemplates) m.set(x.id, { nameZh: `${x.nameZh} ${x.version}`, nameEn: `${x.nameEn || x.nameZh} ${x.version}` });
    return m;
  }

  /** 某人已保存未提交(制单 / 驳回 / 撤回)的单据 */
  unsubmittedOf(def: DocDef, userId: string) {
    return this.delegate(def).findMany({
      where: { ...def.fixed, createdById: userId, status: { in: ['draft', 'rejected', 'withdrawn'] } },
      orderBy: { updatedAt: 'desc' }, take: 100,
    });
  }

  /** 全部人员在某时间之前保存、至今未提交的单据(提醒用) */
  staleUnsubmitted(def: DocDef, before: Date) {
    return this.delegate(def).findMany({
      where: { ...def.fixed, status: { in: ['draft', 'rejected', 'withdrawn'] }, updatedAt: { lt: before } },
      select: { id: true, docNo: true, createdById: true, updatedAt: true }, take: 2000,
    });
  }

  /** 修改留痕:表头字段前后值 + 明细行数 / 金额变化 */
  private diff(def: DocDef, old: DocRecord, header: Record<string, unknown>, lines: Record<string, unknown>[]) {
    const dt = new Set(def.fields.filter((f) => f.type === 'datetime').map((f) => f.key));
    // datetime 字段留痕显示到分钟;其余日期只显示日期
    const norm = (v: unknown, k = '') => (v instanceof Prisma.Decimal ? v.toString() : v instanceof Date ? (dt.has(k) ? v.toISOString() : v.toISOString().slice(0, 10)) : v === undefined ? null : v);
    const o = this.serialize(old, def);
    const keys: { key: string; label: string }[] = [
      { key: 'docDate', label: '单据日期' }, { key: 'deptId', label: '部门' }, { key: 'ownerId', label: '业务员' }, { key: 'currency', label: '币种' },
      { key: 'remark', label: '内容简介' }, ...this.withCustom(def).fields.map((f) => ({ key: f.key, label: f.labelZh })), { key: 'totalAmount', label: '金额' },
    ];
    // 自定义字段在新表头里是 custom 对象,展开后与原值(serialize 已展开)逐项比
    if (header.custom !== undefined) {
      header = this.cf.flatten(header);
      // 清空的自定义字段不在 custom 里,按 null 参与比较,清空也留痕
      for (const f of this.customOf(def)) if (!(f.key in header)) header[f.key] = null;
    }
    const out: { field: string; label: string; from: unknown; to: unknown }[] = [];
    for (const k of keys) {
      if (!(k.key in header)) continue;
      const a = norm(o[k.key], k.key);
      const b = norm(header[k.key], k.key);
      const same = typeof a === 'string' && typeof b === 'string' && !Number.isNaN(Number(a)) && !Number.isNaN(Number(b)) && a !== '' && b !== '' ? Number(a) === Number(b) : String(a ?? '') === String(b ?? '');
      if (!same) out.push({ field: k.key, label: k.label, from: a, to: b });
    }
    if (def.lineModel && (old.lines?.length ?? 0) !== lines.length) out.push({ field: 'lines', label: '明细行数', from: old.lines?.length ?? 0, to: lines.length });
    return out;
  }

  /** 修改记录(审计日志里的字段变更) */
  async changeLog(def: DocDef, user: AuthUser, id: string) {
    await this.access.assertCanView(user, def.code, id);
    const rows = await this.prisma.auditLog.findMany({ where: { target: `${def.code}:${id}` }, orderBy: { createdAt: 'desc' }, take: 200 });
    const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId).filter(Boolean) as string[] } }, select: { id: true, nameZh: true, nameEn: true } });
    // 修改留痕里被字段权限隐藏的字段(如库管员看不到的单价、金额)不显示前后值
    const hidden = new Set(Object.entries((await this.fieldPerms.forUser(user)).forResource(def.code)).filter(([, a]) => a === 'hidden').map(([k]) => k));
    const scrub = (detail: unknown) => {
      const d = detail as { changes?: { field: string }[] } | null;
      if (!hidden.size || !d?.changes) return detail;
      return { ...d, changes: d.changes.map((c) => (hidden.has(c.field.split('#')[0].split('.').pop() ?? c.field) || hidden.has(c.field) ? { ...c, from: '***', to: '***' } : c)) };
    };
    return rows.map((r) => ({ id: r.id, action: r.action.replace(`${def.code}.`, ''), at: r.createdAt, user: users.find((u) => u.id === r.userId) ?? null, detail: scrub(r.detail) }));
  }

  // ---------------- 检索 / AI / 审批条件 ----------------

  private facts(doc: DocRecord): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    // 自定义字段展开成 cf_ 键,审批条件可直接引用
    for (const [k, v] of Object.entries(this.cf.flatten(doc))) if (k !== 'lines') out[k] = v instanceof Prisma.Decimal ? Number(v) : v;
    return out;
  }

  private async indexDoc(def: DocDef, id: string): Promise<SearchDoc | null> {
    const doc = await this.load(def, id);
    if (!doc) return null;
    // 自定义的文本 / 下拉字段也进全局检索
    const flat = this.cf.flatten(doc);
    const texts = this.withCustom(def).fields.filter((f) => f.type === 'text' || f.type === 'textarea' || (f.type === 'select' && f.key.startsWith('cf_'))).map((f) => flat[f.key]);
    // 关系编码:所属项目 PJ、本合同 CT、上游单据号及其 CT —— 输入任一编码都能搜到相关单据
    const codes: unknown[] = [doc.contractCode];
    if (doc.projectId) codes.push((await this.prisma.project.findUnique({ where: { id: String(doc.projectId) }, select: { code: true } }))?.code);
    for (const f of def.fields) {
      if (!f.ref?.startsWith('doc:') || !doc[f.key]) continue;
      const refType = f.ref.startsWith('doc:@') ? String(doc[f.ref.slice(5)] ?? '') : f.ref.slice(4);
      const refDef = this.defs.get(refType);
      const ref = refDef ? await this.delegate(refDef).findUnique({ where: { id: String(doc[f.key]) } }) : null;
      if (ref) codes.push(ref.docNo, ref.contractCode);
    }
    return {
      docNo: doc.docNo, title: def.title(doc),
      content: [doc.remark, ...codes, ...texts, ...(doc.lines ?? []).map((l) => l.remark)].filter(Boolean).join(' '),
      amount: doc.totalAmount, currency: String(doc.currency), status: doc.status,
      ownerIds: [...new Set([String(doc.createdById), String(doc.ownerId)])], deptId: String(doc.deptId), docDate: doc.docDate as Date,
    };
  }

  /** 单据转成给 AI 看的文字:引用显示名称、下拉显示选项名、日期按本地时间、结构化字段逐行展开 */
  private async describe(def: DocDef, id: string) {
    const doc = await this.load(def, id);
    if (!doc) return '';
    const names = await this.refNames(def, [doc, ...(doc.lines ?? [])]);
    const pad = (n: number) => String(n).padStart(2, '0');
    const fmtDate = (d: Date, withTime: boolean) =>
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}${withTime ? ` ${pad(d.getHours())}:${pad(d.getMinutes())}` : ''}`;
    const value = (f: FieldMeta, v: unknown): string => {
      if (v === null || v === undefined || v === '') return '-';
      if (v instanceof Date) return fmtDate(v, f.type === 'datetime');
      if (f.type === 'boolean') return v ? '是' : '否';
      if (f.options) return f.options.find((o) => o.value === v)?.labelZh ?? String(v);
      if (f.type === 'json') {
        const rows = Array.isArray(v) ? (v as Record<string, unknown>[]) : [v as Record<string, unknown>];
        return rows.map((row, i) => `(${i + 1}) ${Object.values(row ?? {}).filter((x) => x !== null && x !== '').map((x) => names.get(String(x)) ?? String(x)).join(' / ')}`).join(';');
      }
      if (f.ref) return names.get(String(v)) ?? String(v);
      return String(v);
    };
    const show = (f: FieldMeta, r: Record<string, unknown>) => `${f.labelZh}: ${value(f, r[f.key])}`;
    // 自定义字段一并给 AI(值在 custom 列,展开后按字段取)
    const flatDoc = this.cf.flatten(doc as Record<string, unknown>);
    const header = this.withCustom(def).fields.map((f) => show(f, flatDoc)).join('\n');
    const lines = (doc.lines ?? []).map((l) => `#${l.seq} ${(def.lineColumns ?? []).map((c) => show(c, l)).join(' | ')} | 金额: ${l.amount}`).join('\n');
    return `单据: ${def.nameZh} ${doc.docNo}\n日期: ${String(this.serialize(doc).docDate)}\n币种: ${doc.currency} 汇率: ${doc.rate}\n合计: ${doc.totalAmount} (本位币 ${doc.baseAmount})\n${header}\n备注: ${doc.remark ?? '-'}\n明细:\n${lines}`;
  }

  private async afterChange(def: DocDef, user: AuthUser, id: string, action: string, detail?: Record<string, unknown>) {
    await this.audit.log(user.id, action, `${def.code}:${id}`, detail);
    await this.search.index(def.code, id);
    this.events.emit(action, { docType: def.code, docId: id });
  }
}
