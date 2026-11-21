// ============================================================
// 通用单据引擎:服务
// 状态:draft(制单)→ approving(审批中)→ approved(已完成)/ rejected(已驳回)/ withdrawn(已撤回)
// 只有制单/驳回/撤回状态可修改;只有已完成的单据可下推
// ============================================================
import { Injectable } from '@nestjs/common';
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
import { rateOn } from '../../core/fx';
import { Registry, SearchDoc, WfResult } from '../../core/registry';
import { DocLinkService } from '../collab/collab.module';
import { SearchService } from '../search/search.module';
import { WorkflowService } from '../workflow/workflow.service';
import { DocDef, DocRecord } from './doc-def';
import { applyTax } from './doc-tax';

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
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** 引擎内置字段校验 */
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
  ) {}

  // ---------------- 注册 ----------------

  /** 注册单据定义,同时向框架注册单据类型(审批回调、检索、权限、路由) */
  register(def: DocDef) {
    this.defs.set(def.code, def);
    this.registry.registerDocType({
      code: def.code,
      nameZh: def.nameZh,
      nameEn: def.nameEn,
      prefix: def.prefix,
      createRoute: `/biz/${def.code}/new`,
      launchGroup: def.launchGroup,
      route: (id) => `/biz/${def.code}/${id}`,
      canViewByScope: (user, id) => this.canViewByScope(def, user, id),
      indexDoc: (id) => this.indexDoc(def, id),
      listIds: async () => (await this.delegate(def).findMany({ where: { ...def.fixed }, select: { id: true } })).map((r) => String(r.id)),
      onWorkflowFinished: (db, id, result) => this.onWorkflowFinished(def, db, id, result),
      describeForAi: (id) => this.describe(def, id),
      conditionFields: def.conditionFields,
    });
  }

  def(code: string): DocDef {
    const d = this.defs.get(code);
    if (!d) throw new BizException('common.notFound', 404);
    return d;
  }

  listDefs() {
    return [...this.defs.values()];
  }

  private delegate(def: DocDef, db: Db = this.prisma): Delegate {
    return (db as unknown as Record<string, Delegate>)[def.model];
  }

  private lineDelegate(def: DocDef, db: Db = this.prisma): Delegate | null {
    return def.lineModel ? (db as unknown as Record<string, Delegate>)[def.lineModel] : null;
  }

  private assertPerm(user: AuthUser, def: DocDef, action: 'view' | 'create') {
    if (!hasPerm(user, `${def.perm}:${action}`)) throw new BizException('common.forbidden', 403);
  }

  // ---------------- 读取 ----------------

  meta(def: DocDef, user: AuthUser, fp: UserFieldPerms) {
    return {
      code: def.code, nameZh: def.nameZh, nameEn: def.nameEn, prefix: def.prefix,
      sections: def.sections, fields: def.fields, lineColumns: def.lineColumns ?? [], amountFromHeader: !!def.amountFromHeader,
      plainLines: !!def.plainLines, aiReview: def.aiReview ?? null, totalFlag: def.totalFlag ?? null, tax: def.tax ?? null,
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
    return { total, items: rows.map((r) => fp.mask(def.code, this.serialize(r))) };
  }

  async defaults(def: DocDef, user: AuthUser) {
    this.assertPerm(user, def, 'create');
    return {
      docDate: new Date().toISOString().slice(0, 10), deptId: user.deptId, myDeptIds: user.deptIds, ownerId: user.id,
      currency: 'CNY', rate: 1, status: 'draft', totalAmount: 0, baseAmount: 0, lines: [],
      ...def.defaults?.(user),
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
    const isOwner = doc.createdById === user.id;
    const canCreate = hasPerm(user, `${def.perm}:create`);
    const out = fp.mask(def.code, this.serialize(doc));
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
    return {
      ...out,
      refDocs,
      lines: (doc.lines ?? []).map((l) => fp.mask(def.code, this.serialize(l))),
      progress: def.progress?.(doc) ?? [],
      actions: {
        edit: isOwner && canCreate && EDITABLE.includes(doc.status),
        submit: isOwner && canCreate && EDITABLE.includes(doc.status),
        delete: isOwner && doc.status === 'draft',
        withdraw: isOwner && doc.status === 'approving',
        push: doc.status === 'approved',
        approveTaskId: pendingTask?.id ?? null,
      },
    };
  }

  /** Decimal / Date 转成前端友好的格式 */
  private serialize(row: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (v instanceof Prisma.Decimal) out[k] = v.toString();
      // 业务日期(数据库 @db.Date)输出 YYYY-MM-DD;时间戳类字段保留完整时间
      else if (v instanceof Date && !TIMESTAMP_FIELDS.has(k)) out[k] = v.toISOString().slice(0, 10);
      else out[k] = v;
    }
    return out;
  }

  /** 单据的项目字段(用于「参与项目」数据范围);没有项目字段的单据不按项目共享 */
  private projectField(def: DocDef) {
    return def.fields.some((f) => f.key === 'projectId') ? 'projectId' : undefined;
  }

  async canViewByScope(def: DocDef, user: AuthUser, id: string) {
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
  private async build(def: DocDef, db: Db, body: unknown, fp: UserFieldPerms, old?: DocRecord, pushed?: { header: Record<string, unknown>; lines: Record<string, unknown>[] }) {
    const bodyObj = (body ?? {}) as Record<string, unknown>;
    const restricted = fp.forResource(def.code);
    const oldS = old ? this.serialize(old) : pushed?.header;
    const merged: Record<string, unknown> = { ...bodyObj };
    for (const f of Object.keys(restricted)) if (f !== 'lines') merged[f] = oldS ? oldS[f] : undefined;

    const base = builtinSchema.parse(merged);
    const biz = def.headerSchema.parse(merged);
    // 汇率按单据日期取日期汇率表(查不到用币种默认汇率),不信任前端传入
    const fx = await rateOn(db, base.currency, base.docDate);
    if (!fx) throw new BizException('validation.failed', 400, undefined, [{ path: 'currency', message: 'invalid currency' }]);
    const rate = fx.rate;

    let total = new Prisma.Decimal(0);
    let lines: Record<string, unknown>[] = [];
    if (def.lineSchema) {
      let rawLines = z.array(z.unknown()).max(1000).parse(bodyObj.lines ?? []);
      if (def.dropZeroQty) rawLines = rawLines.filter((l) => Number((l as Record<string, unknown>).qty ?? 0) !== 0);
      if (!rawLines.length) throw new BizException('doc.noLines');
      const oldLines = new Map<string, Record<string, unknown>>([
        ...(old?.lines ?? []).map((l) => [String(l.id), this.serialize(l)] as [string, Record<string, unknown>]),
        // 下推的明细按来源行匹配
        ...(pushed?.lines ?? []).filter((l) => l.sourceLine).map((l) => [`src:${l.sourceLine}`, l] as [string, Record<string, unknown>]),
      ]);
      lines = rawLines.map((raw, i) => {
        const r = { ...(raw as Record<string, unknown>) };
        // 受限的明细列(如单价隐藏):按行 id 取原值
        const prev = r.id ? oldLines.get(String(r.id)) : r.sourceLine ? oldLines.get(`src:${r.sourceLine}`) : undefined;
        for (const f of Object.keys(restricted)) if (f in r || prev) r[f] = prev ? prev[f] : r[f];
        const parsed = def.lineSchema!.parse(r) as Record<string, unknown>;
        const l = def.computeLine ? { ...parsed, ...def.computeLine(parsed) } : parsed;
        if (def.plainLines) return { ...l, seq: i + 1 };
        const qty = D(l.qty).toDecimalPlaces(3);
        const price = D(l.price).toDecimalPlaces(4);
        const amount = qty.mul(price).toDecimalPlaces(2);
        if (!def.totalFlag || l[def.totalFlag]) total = total.add(amount);
        return { ...l, seq: i + 1, qty, price, amount };
      });
    } else if (def.amountFromHeader) {
      total = D(z.coerce.number().positive().parse(merged.totalAmount)).toDecimalPlaces(2);
    }
    // 业务日期字段:字符串 → Date
    for (const f of def.fields) {
      if (f.type === 'date' && f.key in biz) (biz as Record<string, unknown>)[f.key] = biz[f.key] ? new Date(String(biz[f.key])) : null;
    }
    // 整单明细派生(可读库,如工资表按档案与本年累计算个税);金额以钩子返回的 qty × price 重算
    if (def.computeLines && lines.length) {
      lines = (await def.computeLines(db as Prisma.TransactionClient, { ...biz, ...base }, lines)).map((l) => {
        const qty = D(l.qty).toDecimalPlaces(3);
        const price = D(l.price).toDecimalPlaces(4);
        return { ...l, qty, price, amount: qty.mul(price).toDecimalPlaces(2) };
      });
      total = lines.reduce((s, l) => (!def.totalFlag || l[def.totalFlag] ? s.add(l.amount as Prisma.Decimal) : s), new Prisma.Decimal(0));
    }
    // 自动带税:合计改为价税合计,表头另存不含税金额与税额(doc-tax.ts)
    let taxHeader: Record<string, unknown> = {};
    if (def.tax && lines.length) {
      const r = await applyTax(db as Prisma.TransactionClient, def.tax.side, !!(biz as Record<string, unknown>).taxInclusive, lines);
      lines = r.lines;
      total = r.gross;
      taxHeader = { netAmount: r.net, taxAmount: r.tax };
    }
    const derived = def.computeHeader ? await def.computeHeader(db as Prisma.TransactionClient, { ...biz, ...base }, total, lines) : {};
    return {
      header: { ...biz, ...base, ...derived, ...taxHeader, docDate: new Date(base.docDate), rate, totalAmount: total, baseAmount: total.mul(rate).toDecimalPlaces(2), ...def.fixed },
      lines,
    };
  }

  async create(def: DocDef, user: AuthUser, body: unknown) {
    this.assertPerm(user, def, 'create');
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
    }).catch(friendlyDbError);
    const id = String(doc.id);
    if (source) await this.links.link(source, { type: def.code, id }, 'push');
    await this.afterChange(def, user, id, `${def.code}.create`, { docNo: doc.docNo, source });
    return { id, docNo: doc.docNo };
  }

  async update(def: DocDef, user: AuthUser, id: string, body: unknown) {
    this.assertPerm(user, def, 'create');
    const old = await this.load(def, id);
    if (!old) throw new BizException('common.notFound', 404);
    if (old.createdById !== user.id) throw new BizException('doc.notOwner', 403);
    if (!EDITABLE.includes(old.status)) throw new BizException('doc.notEditable');
    const fp = await this.fieldPerms.forUser(user);
    await this.prisma.$transaction(async (tx) => {
      const { header, lines } = await this.build(def, tx, body, fp, old);
      // 部门变更才校验,避免人员调岗后无法修改历史单据
      if (String(header.deptId) !== String(old.deptId)) await this.dataScope.assertDeptAllowed(user, String(header.deptId), def.code);
      if (def.lineModel) {
        await this.lineDelegate(def, tx)!.deleteMany({ where: { docId: id } });
        await this.delegate(def, tx).update({ where: { id }, data: { ...header, lines: { create: lines.map(({ id: _i, ...l }) => l) } } });
      } else {
        await this.delegate(def, tx).update({ where: { id }, data: header });
      }
    }).catch(friendlyDbError);
    await this.afterChange(def, user, id, `${def.code}.update`);
    return { id };
  }

  async remove(def: DocDef, user: AuthUser, id: string) {
    const old = await this.load(def, id);
    if (!old) throw new BizException('common.notFound', 404);
    if (old.createdById !== user.id) throw new BizException('doc.notOwner', 403);
    if (old.status !== 'draft') throw new BizException('doc.notDeletable');
    await this.prisma.$transaction([
      this.delegate(def).delete({ where: { id } }) as never,
      this.prisma.docLink.deleteMany({ where: { OR: [{ fromType: def.code, fromId: id }, { toType: def.code, toId: id }] } }),
      this.prisma.docComment.deleteMany({ where: { docType: def.code, docId: id } }),
      this.prisma.attachment.deleteMany({ where: { docType: def.code, docId: id } }),
    ]);
    await this.afterChange(def, user, id, `${def.code}.delete`, { docNo: old.docNo });
    return true;
  }

  async submit(def: DocDef, user: AuthUser, id: string, ccUserIds: string[]) {
    this.assertPerm(user, def, 'create');
    await this.prisma.$transaction(async (tx) => {
      const doc = await this.load(def, id, tx);
      if (!doc) throw new BizException('common.notFound', 404);
      if (doc.createdById !== user.id) throw new BizException('doc.notOwner', 403);
      if (!EDITABLE.includes(doc.status)) throw new BizException('doc.notEditable');
      await def.validate?.(tx, doc);
      const inst = await this.wf.start(tx, {
        docType: def.code, docId: id, docNo: doc.docNo, title: def.title(doc),
        amount: D(doc.baseAmount), currency: 'CNY', initiator: user, deptId: String(doc.deptId), ccUserIds,
        facts: this.facts(doc),
      });
      await this.delegate(def, tx).update({ where: { id }, data: { status: 'approving', wfInstanceId: inst.id } });
    });
    await this.afterChange(def, user, id, `${def.code}.submit`, { ccUserIds });
    return true;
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
    if (src.status !== 'approved') throw new BizException('doc.pushNeedApproved');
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
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(lang === 'en-US' ? def.nameEn : def.nameZh);
    const label = (zh: string, en: string) => (lang === 'en-US' ? en : zh);
    const cols = [
      { key: 'docNo', header: label('单据编号', 'Doc No.'), width: 18 },
      { key: 'docDate', header: label('单据日期', 'Date'), width: 12 },
      { key: 'status', header: label('状态', 'Status'), width: 10 },
      ...def.fields.filter((f) => f.list).map((f) => ({ key: f.key, header: label(f.labelZh, f.labelEn), width: 18 })),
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
        const f = def.fields.find((x) => x.key === c.key);
        const v = r[c.key];
        row[c.key] = f?.ref ? names.get(String(v)) ?? v : ['totalAmount', 'baseAmount'].includes(c.key) ? Number(v ?? 0) : v;
      }
      ws.addRow(row);
    }
    ['totalAmount', 'baseAmount'].forEach((k) => (ws.getColumn(k).numFmt = '#,##0.00'));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** 引用字段 id → 名称(导出、AI 描述用) */
  private async refNames(def: DocDef, rows: Record<string, unknown>[]) {
    const ids = new Set<string>();
    for (const r of rows) for (const f of [...def.fields, ...(def.lineColumns ?? [])]) if (f.ref && r[f.key]) ids.add(String(r[f.key]));
    const list = [...ids];
    const [partners, items, projects, warehouses, orgs, users, accounts, banks, taxCodes] = await Promise.all([
      this.prisma.partner.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true } }),
      this.prisma.item.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true } }),
      this.prisma.project.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true } }),
      this.prisma.warehouse.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true } }),
      this.prisma.org.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true } }),
      this.prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true } }),
      this.prisma.account.findMany({ where: { code: { in: list } }, select: { code: true, nameZh: true } }),
      this.prisma.bankAccount.findMany({ where: { id: { in: list } }, select: { id: true, nameZh: true } }),
      this.prisma.taxCode.findMany({ where: { code: { in: list } }, select: { code: true, nameZh: true } }),
    ]);
    return new Map([...partners, ...items, ...projects, ...warehouses, ...orgs, ...users, ...accounts.map((x) => ({ id: x.code, nameZh: `${x.code} ${x.nameZh}` })), ...banks, ...taxCodes.map((x) => ({ id: x.code, nameZh: x.nameZh }))].map((x) => [x.id, x.nameZh]));
  }

  // ---------------- 检索 / AI / 审批条件 ----------------

  private facts(doc: DocRecord): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(doc)) if (k !== 'lines') out[k] = v instanceof Prisma.Decimal ? Number(v) : v;
    return out;
  }

  private async indexDoc(def: DocDef, id: string): Promise<SearchDoc | null> {
    const doc = await this.load(def, id);
    if (!doc) return null;
    const texts = def.fields.filter((f) => f.type === 'text' || f.type === 'textarea').map((f) => doc[f.key]);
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

  private async describe(def: DocDef, id: string) {
    const doc = await this.load(def, id);
    if (!doc) return '';
    const names = await this.refNames(def, [doc, ...(doc.lines ?? [])]);
    const show = (f: { key: string; labelZh: string; ref?: string }, r: Record<string, unknown>) =>
      `${f.labelZh}: ${f.ref ? names.get(String(r[f.key])) ?? r[f.key] ?? '-' : r[f.key] ?? '-'}`;
    const header = def.fields.map((f) => show(f, doc)).join('\n');
    const lines = (doc.lines ?? []).map((l) => `#${l.seq} ${(def.lineColumns ?? []).map((c) => show(c, l)).join(' | ')} | 金额: ${l.amount}`).join('\n');
    return `单据: ${def.nameZh} ${doc.docNo}\n日期: ${String(this.serialize(doc).docDate)}\n币种: ${doc.currency} 汇率: ${doc.rate}\n合计: ${doc.totalAmount} (本位币 ${doc.baseAmount})\n${header}\n备注: ${doc.remark ?? '-'}\n明细:\n${lines}`;
  }

  private async afterChange(def: DocDef, user: AuthUser, id: string, action: string, detail?: Record<string, unknown>) {
    await this.audit.log(user.id, action, `${def.code}:${id}`, detail);
    await this.search.index(def.code, id);
    this.events.emit(action, { docType: def.code, docId: id });
  }
}
