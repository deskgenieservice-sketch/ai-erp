// ============================================================
// 自然语言查数
// 安全设计:
//   1. 大模型不写 SQL,只输出「查询描述」(数据集 / 指标 / 分组 / 筛选 / 排序),由本服务按白名单编译成参数化 SQL;
//      表名、列名全部来自单据定义,用户输入只作为参数绑定,杜绝注入。
//   2. 只能查本人有查看权限的单据类型;按该单据的数据范围(本人 / 部门 / 参与项目……)加过滤条件;
//      被字段权限隐藏的字段不能用于指标、分组或筛选。
//   3. 在只读事务里执行,语句超时 5 秒,最多返回 200 行。
// 数据集 = 通用单据引擎的单据(表头)+ 报销明细。默认只统计已审批单据(可在描述里选择包含全部状态)。
// ============================================================
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, hasPerm } from '../../common/auth';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { DataScopeService } from '../../core/datascope';
import { FieldPermsService } from '../../core/field-perms';
import { LlmService, setAiTag } from '../ai/llm.service';
import { DocEngineService } from '../docengine/doc-engine.service';
import { bizToday } from '../../core/biz-date';

type ColType = 'text' | 'number' | 'date' | 'select' | 'ref';
interface Column {
  key: string; labelZh: string; labelEn: string; type: ColType;
  /** SQL 表达式(已带表别名) */
  expr: string;
  /** 引用:展示名称的 SQL 表达式与需要的 JOIN */
  label?: { expr: string; join: string; search: string };
  options?: { value: string; labelZh: string; labelEn: string }[];
}
interface Dataset {
  code: string; nameZh: string; nameEn: string; perm: string; resource: string;
  from: string; columns: Column[];
  /** 数据范围用到的列 */
  scope: { owner: string[]; dept: string; project?: string; status?: string };
  /** 按公司 / 部门筛选用的 SQL:dept = 部门 id 列;user = 人员 id 列(按此人所在部门筛) */
  org?: { dept?: string; user?: string };
  /** 明细台账每行可点开的单据:单据类型、单据 id 的 SQL 表达式 */
  link?: { type: string; id: string };
}

// label:分组时显示的名称;search:按名称筛选时匹配的文本(编码 + 中英文名)
const REF_JOIN: Record<string, { table: string; label: string; search: string; key?: string }> = {
  partner: { table: 'Partner', label: `{a}."code" || ' ' || {a}."nameZh"`, search: `concat_ws(' ', {a}."code", {a}."nameZh", {a}."nameEn")` },
  project: { table: 'Project', label: `{a}."code" || ' ' || {a}."nameZh"`, search: `concat_ws(' ', {a}."code", {a}."nameZh", {a}."nameEn")` },
  company: { table: 'Org', label: `{a}."nameZh"`, search: `concat_ws(' ', {a}."code", {a}."nameZh", {a}."nameEn")` },
  dept: { table: 'Org', label: `{a}."nameZh"`, search: `concat_ws(' ', {a}."code", {a}."nameZh", {a}."nameEn")` },
  user: { table: 'User', label: `{a}."nameZh"`, search: `concat_ws(' ', {a}."username", {a}."nameZh", {a}."nameEn")` },
  item: { table: 'Item', label: `{a}."code" || ' ' || {a}."nameZh"`, search: `concat_ws(' ', {a}."code", {a}."nameZh", {a}."nameEn")` },
  position: { table: 'Position', label: `{a}."nameZh"`, search: `concat_ws(' ', {a}."code", {a}."nameZh", {a}."nameEn")` },
  warehouse: { table: 'Warehouse', label: `{a}."nameZh"`, search: `concat_ws(' ', {a}."code", {a}."nameZh", {a}."nameEn")` },
  // 费用科目 = 会计科目,按科目编码关联
  expenseAccount: { table: 'Account', key: 'code', label: `{a}."code" || ' ' || {a}."nameZh"`, search: `concat_ws(' ', {a}."code", {a}."nameZh", {a}."nameEn")` },
};

const q = (ident: string) => `"${ident.replace(/"/g, '')}"`;
const STATUS_OPTIONS = ['draft', 'approving', 'approved', 'rejected', 'withdrawn'].map((v) => ({
  value: v, labelZh: { draft: '草稿', approving: '审批中', approved: '已审批', rejected: '已驳回', withdrawn: '已撤回' }[v]!, labelEn: v,
}));

// ---------------- 查询描述 ----------------

const fieldRef = z.string().min(1).max(60);
export const specSchema = z.object({
  dataset: z.string().min(1).max(60),
  /** summary = 汇总(按维度分组统计);list = 明细台账(逐张单据列出,可点开) */
  mode: z.enum(['summary', 'list']).default('summary'),
  metrics: z.array(z.object({ field: fieldRef, agg: z.enum(['sum', 'count', 'avg', 'max', 'min']) })).max(4).default([]),
  /** 明细台账要显示的列 */
  columns: z.array(fieldRef).max(12).default([]),
  /** 只看某公司 / 某部门(含下级部门) */
  orgId: z.string().max(40).nullish(),
  groupBy: z.array(z.object({ field: fieldRef, granularity: z.enum(['day', 'month', 'quarter', 'year']).nullish() })).max(2).default([]),
  filters: z.array(z.object({
    field: fieldRef,
    op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains', 'between']),
    value: z.union([z.string().max(200), z.number(), z.array(z.union([z.string().max(200), z.number()])).max(50)]),
  })).max(8).default([]),
  includeAllStatus: z.boolean().default(false),
  orderBy: z.object({ target: z.enum(['metric', 'group']), index: z.number().int().min(0).max(3), dir: z.enum(['asc', 'desc']) }).nullish(),
  limit: z.number().int().min(1).max(500).default(50),
  chart: z.enum(['table', 'bar', 'line', 'pie']).default('table'),
  title: z.string().max(100).nullish(),
});
export type QuerySpec = z.infer<typeof specSchema>;

@Injectable()
export class AskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: DocEngineService,
    private readonly dataScope: DataScopeService,
    private readonly fieldPerms: FieldPermsService,
    private readonly llm: LlmService,
    private readonly audit: AuditService,
  ) {}

  // ---------------- 数据集目录 ----------------

  private datasets(): Dataset[] {
    const out: Dataset[] = [];
    for (const def of this.engine.listDefs()) {
      const table = def.model.charAt(0).toUpperCase() + def.model.slice(1);
      const col = (key: string, labelZh: string, labelEn: string, type: ColType, ref?: string, options?: Column['options']): Column => {
        const c: Column = { key, labelZh, labelEn, type, expr: `t.${q(key)}`, options };
        if (type === 'ref' && ref && REF_JOIN[ref]) {
          const alias = `j_${key}`;
          c.label = {
            expr: REF_JOIN[ref].label.replace(/\{a\}/g, alias), search: REF_JOIN[ref].search.replace(/\{a\}/g, alias),
            join: `LEFT JOIN ${q(REF_JOIN[ref].table)} ${alias} ON ${alias}.${q(REF_JOIN[ref].key ?? 'id')} = t.${q(key)}`,
          };
        }
        return c;
      };
      const columns: Column[] = [
        col('docNo', '单据编号', 'Doc No.', 'text'),
        col('docDate', '单据日期', 'Date', 'date'),
        col('status', '状态', 'Status', 'select', undefined, STATUS_OPTIONS),
        col('deptId', '部门', 'Department', 'ref', 'dept'),
        col('ownerId', '业务员', 'Owner', 'ref', 'user'),
        col('currency', '币种', 'Currency', 'text'),
        col('totalAmount', '金额(原币)', 'Amount', 'number'),
        col('baseAmount', '本位币金额', 'Base Amount', 'number'),
      ];
      for (const f of def.fields) {
        if (f.ref?.startsWith('doc:') || f.type === 'textarea' || f.type === 'boolean') continue;
        if (columns.some((c) => c.key === f.key)) continue;
        const type: ColType = f.type === 'money' || f.type === 'number' ? 'number' : (f.type === 'date' || f.type === 'datetime') ? 'date' : f.type === 'select' ? 'select' : f.type === 'ref' ? 'ref' : 'text';
        columns.push(col(f.key, f.labelZh, f.labelEn, type, f.ref, f.options));
      }
      out.push({
        code: def.code, nameZh: def.nameZh, nameEn: def.nameEn, perm: `${def.perm}:view`, resource: def.code,
        from: `${q(table)} t`, columns,
        scope: { owner: ['createdById', 'ownerId'], dept: 'deptId', project: def.fields.some((f) => f.key === 'projectId') ? 'projectId' : undefined, status: 'status' },
        org: { dept: 't."deptId"' }, link: { type: `'${def.code}'`, id: 't."id"' },
      });
    }
    // 报销明细:按费用科目 / 项目 / 承担部门统计报销
    const L = (key: string, labelZh: string, labelEn: string, type: ColType, ref?: string, expr?: string): Column => {
      const c: Column = { key, labelZh, labelEn, type, expr: expr ?? `l.${q(key)}` };
      if (ref) {
        const alias = `j_${key}`;
        c.label = {
          expr: REF_JOIN[ref].label.replace(/\{a\}/g, alias), search: REF_JOIN[ref].search.replace(/\{a\}/g, alias),
          join: `LEFT JOIN ${q(REF_JOIN[ref].table)} ${alias} ON ${alias}.${q(REF_JOIN[ref].key ?? 'id')} = ${c.expr}`,
        };
      }
      return c;
    };
    out.push({
      code: 'expense_claim_line', nameZh: '报销明细', nameEn: 'Expense Claim Lines', perm: 'expense:claim:view', resource: 'expense_claim',
      from: `"ExpenseClaimLine" l JOIN "ExpenseClaim" t ON t."id" = l."claimId"`,
      columns: [
        L('docNo', '报销单号', 'Claim No.', 'text', undefined, 't."docNo"'),
        L('docDate', '报销日期', 'Claim Date', 'date', undefined, 't."docDate"'),
        L('status', '状态', 'Status', 'select', undefined, 't."status"'),
        L('claimantId', '报销人', 'Claimant', 'ref', 'user', 't."claimantId"'),
        L('deptId', '部门', 'Department', 'ref', 'dept', 't."deptId"'),
        L('accountCode', '费用科目', 'Expense Account', 'ref', 'expenseAccount'),
        L('projectId', '项目', 'Project', 'ref', 'project'),
        L('costDeptId', '费用承担部门', 'Cost Department', 'ref', 'dept'),
        L('occurDate', '发生日期', 'Occurred', 'date'),
        L('currency', '原币币种', 'Currency', 'text'),
        L('amount', '原币金额', 'Amount', 'number'),
        L('baseAmount', '本位币金额', 'Base Amount', 'number'),
      ].map((c) => (c.key === 'status' ? { ...c, options: STATUS_OPTIONS } : c)),
      scope: { owner: ['createdById', 'claimantId'], dept: 'deptId', project: undefined, status: 'status' },
      org: { dept: 't."deptId"' }, link: { type: `'expense_claim'`, id: 't."id"' },
    });
    // 单据里程碑:某段时间提交 / 批复 / 签订 / 付款……了多少(数据中心权限,全公司口径)
    const E = (key: string, labelZh: string, labelEn: string, type: ColType, ref?: string, expr?: string, options?: Column['options']): Column => {
      const c: Column = { key, labelZh, labelEn, type, expr: expr ?? `t.${q(key)}`, options };
      if (ref) {
        const alias = `j_${key}`;
        c.label = {
          expr: REF_JOIN[ref].label.replace(/\{a\}/g, alias), search: REF_JOIN[ref].search.replace(/\{a\}/g, alias),
          join: `LEFT JOIN ${q(REF_JOIN[ref].table)} ${alias} ON ${alias}.${q(REF_JOIN[ref].key ?? 'id')} = ${c.expr}`,
        };
      }
      return c;
    };
    const docTypeOptions = this.engine.listDefs().map((d) => ({ value: d.code, labelZh: d.nameZh, labelEn: d.nameEn }));
    const eventOptions = [['submitted', '提交', 'Submitted'], ['approved', '批复', 'Approved'], ['rejected', '驳回', 'Rejected'], ['withdrawn', '撤回', 'Withdrawn'], ['completed', '完结', 'Completed'],
      ['signed', '签订', 'Signed'], ['sealed', '用印', 'Sealed'], ['filed', '备案', 'Filed'], ['paid', '付款 / 到账', 'Paid'], ['confirmed', '签认', 'Confirmed'], ['returned', '退回重办', 'Returned']]
      .map(([value, labelZh, labelEn]) => ({ value, labelZh, labelEn }));
    out.push({
      code: 'doc_event', nameZh: '单据里程碑', nameEn: 'Document Milestones', perm: 'data:center', resource: 'doc_event',
      from: `"DocEvent" t`,
      columns: [
        E('docType', '单据类型', 'Document Type', 'select', undefined, undefined, docTypeOptions),
        E('docNo', '单据编号', 'Doc No.', 'text'),
        E('event', '里程碑', 'Milestone', 'select', undefined, undefined, eventOptions),
        E('at', '发生时间', 'Time', 'date'),
        E('deptId', '部门', 'Department', 'ref', 'dept'),
        E('userId', '经办人', 'Handled By', 'ref', 'user'),
        E('currency', '原币币种', 'Currency', 'text'),
        E('amount', '原币金额', 'Amount', 'number'),
        E('baseAmount', '本位币金额', 'Base Amount', 'number'),
      ],
      scope: { owner: ['userId'], dept: 'deptId' },
      org: { dept: 't."deptId"' }, link: { type: 't."docType"', id: 't."docId"' },
    });
    // 审批记录:各节点 / 处理人的处理时长(数据中心权限)
    out.push({
      code: 'wf_task', nameZh: '审批记录', nameEn: 'Approval Tasks', perm: 'data:center', resource: 'wf_task',
      from: `"WfTask" t JOIN "WfInstance" i ON i."id" = t."instanceId"`,
      columns: [
        E('docType', '单据类型', 'Document Type', 'select', undefined, 'i."docType"', docTypeOptions),
        E('docNo', '单据编号', 'Doc No.', 'text', undefined, 'i."docNo"'),
        E('stepNameZh', '节点', 'Step', 'text'),
        E('assigneeId', '处理人', 'Assignee', 'ref', 'user'),
        E('status', '处理结果', 'Result', 'select', undefined, undefined, [['pending', '待处理', 'Pending'], ['approved', '同意 / 已办', 'Approved'], ['rejected', '驳回', 'Rejected'], ['returned', '退回', 'Returned'], ['transferred', '转办', 'Transferred'], ['cancelled', '取消', 'Cancelled']].map(([value, labelZh, labelEn]) => ({ value, labelZh, labelEn }))),
        E('createdAt', '收到时间', 'Received', 'date'),
        E('actedAt', '处理时间', 'Handled', 'date'),
        E('hours', '处理时长(小时)', 'Hours', 'number', undefined, 'EXTRACT(EPOCH FROM (t."actedAt" - t."createdAt")) / 3600'),
        E('remindCount', '被催办次数', 'Reminders', 'number'),
      ],
      scope: { owner: ['assigneeId'], dept: 'assigneeId' },
      org: { user: 't."assigneeId"' }, link: { type: 'i."docType"', id: 'i."docId"' },
    });
    return out;
  }

  /** 当前用户可查的数据集(给前端与提示词) */
  catalog(user: AuthUser) {
    return this.datasets().filter((d) => hasPerm(user, d.perm)).map((d) => ({
      code: d.code, nameZh: d.nameZh, nameEn: d.nameEn,
      columns: d.columns.map((c) => ({ key: c.key, labelZh: c.labelZh, labelEn: c.labelEn, type: c.type, options: c.options?.map((o) => o.value) })),
    }));
  }

  // ---------------- 编译 ----------------

  private async compile(user: AuthUser, spec: QuerySpec) {
    const ds = this.datasets().find((d) => d.code === spec.dataset);
    if (!ds || !hasPerm(user, ds.perm)) throw new BizException('ask.dataset', 400, { name: spec.dataset });
    const hidden = new Set(Object.entries((await this.fieldPerms.forUser(user)).forResource(ds.resource)).filter(([, a]) => a === 'hidden').map(([k]) => k));
    const colOf = (key: string) => {
      const c = ds.columns.find((x) => x.key === key);
      if (!c) throw new BizException('ask.field', 400, { name: key });
      if (hidden.has(key)) throw new BizException('ask.hiddenField', 403, { name: c.labelZh });
      return c;
    };
    const params: unknown[] = [];
    const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    const joins = new Set<string>();
    const list = spec.mode === 'list';
    if (!list && !spec.metrics.length) throw new BizException('validation.failed', 400, undefined, [{ path: 'metrics', message: 'at least one metric' }]);
    if (list && !spec.columns.length) throw new BizException('validation.failed', 400, undefined, [{ path: 'columns', message: 'at least one column' }]);

    // 指标
    const metrics = spec.metrics.map((m, i) => {
      if (m.agg === 'count') return { sql: `COUNT(${m.field === '*' ? '*' : `DISTINCT ${colOf(m.field).expr}`})`, alias: `m${i}`, m, col: null as Column | null };
      const c = colOf(m.field);
      if (c.type !== 'number') throw new BizException('ask.metricType', 400, { name: c.labelZh });
      return { sql: `${m.agg.toUpperCase()}(${c.expr})`, alias: `m${i}`, m, col: c };
    });
    // 分组
    const groups = spec.groupBy.map((g, i) => {
      const c = colOf(g.field);
      let sql = c.expr;
      if (c.type === 'date') {
        const gran = g.granularity ?? 'month';
        sql = { day: `to_char(${c.expr}, 'YYYY-MM-DD')`, month: `to_char(${c.expr}, 'YYYY-MM')`, quarter: `to_char(${c.expr}, 'YYYY-"Q"Q')`, year: `to_char(${c.expr}, 'YYYY')` }[gran];
      } else if (c.label) {
        joins.add(c.label.join);
        sql = `COALESCE(${c.label.expr}, '—')`;
      }
      return { sql, alias: `g${i}`, col: c, gran: c.type === 'date' ? (g.granularity ?? 'month') : null };
    });
    // 筛选
    const where: string[] = [];
    for (const f of spec.filters) {
      const c = colOf(f.field);
      const vals = Array.isArray(f.value) ? f.value : [f.value];
      if (c.type === 'ref') {
        // 引用字段按名称 / 编码匹配(模型不知道 id)
        if (!c.label) throw new BizException('ask.field', 400, { name: f.field });
        joins.add(c.label.join);
        const one = (v: unknown) => `(${c.label!.search} ILIKE ${p(`%${String(v)}%`)} OR ${c.expr} = ${p(String(v))})`;
        if (f.op === 'eq' || f.op === 'contains') where.push(one(vals[0]));
        else if (f.op === 'in') where.push(`(${vals.map(one).join(' OR ')})`);
        else if (f.op === 'ne') where.push(`NOT ${one(vals[0])}`);
        else throw new BizException('ask.op', 400, { name: c.labelZh, op: f.op });
        continue;
      }
      const cast = (v: unknown) => (c.type === 'number' ? Number(v) : c.type === 'date' ? new Date(String(v)) : String(v));
      if (c.type === 'date' && vals.some((v) => !/^\d{4}-\d{2}-\d{2}$/.test(String(v)))) throw new BizException('ask.value', 400, { name: c.labelZh });
      if (c.type === 'number' && vals.some((v) => !Number.isFinite(Number(v)))) throw new BizException('ask.value', 400, { name: c.labelZh });
      const ops: Record<string, string> = { eq: '=', ne: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
      if (ops[f.op]) where.push(`${c.expr} ${ops[f.op]} ${p(cast(vals[0]))}`);
      else if (f.op === 'in') where.push(`${c.expr} IN (${vals.map((v) => p(cast(v))).join(', ')})`);
      else if (f.op === 'contains') where.push(`${c.expr}::text ILIKE ${p(`%${String(vals[0])}%`)}`);
      else if (f.op === 'between' && vals.length === 2) where.push(`${c.expr} BETWEEN ${p(cast(vals[0]))} AND ${p(cast(vals[1]))}`);
      else throw new BizException('ask.op', 400, { name: c.labelZh, op: f.op });
    }
    // 默认只统计已审批
    if (ds.scope.status && !spec.includeAllStatus && !spec.filters.some((f) => f.field === 'status')) where.push(`t.${q(ds.scope.status)} = ${p('approved')}`);
    // 同表多单据类型(如收付款)
    const def = this.engine.listDefs().find((d) => d.code === ds.code) ?? null;
    for (const [k, v] of Object.entries(def?.fixed ?? {})) where.push(`t.${q(k)} = ${p(v)}`);
    // 数据权限
    const scope = await this.dataScope.resolve(user, ds.resource);
    if (!scope.all) {
      const or = ds.scope.owner.map((f) => `t.${q(f)} = ${p(user.id)}`);
      if (scope.deptIds.length) or.push(`t.${q(ds.scope.dept)} = ANY(${p(scope.deptIds)})`);
      if (ds.scope.project && scope.projectIds.length) or.push(`t.${q(ds.scope.project)} = ANY(${p(scope.projectIds)})`);
      where.push(`(${or.join(' OR ')})`);
    }

    // 公司 / 部门(含全部下级部门)
    if (spec.orgId && ds.org) {
      const orgs = await this.prisma.org.findMany({ select: { id: true, parentId: true } });
      const ids = new Set([spec.orgId]);
      for (let grew = true; grew;) {
        grew = false;
        for (const o of orgs) if (o.parentId && ids.has(o.parentId) && !ids.has(o.id)) { ids.add(o.id); grew = true; }
      }
      const arr = p([...ids]);
      where.push(ds.org.dept ? `${ds.org.dept} = ANY(${arr})` : `${ds.org.user} IN (SELECT u."id" FROM "User" u WHERE u."deptId" = ANY(${arr}))`);
    }

    // 明细台账:逐行列出所选列,附带可点开的单据类型 / id
    if (list) {
      const cols = spec.columns.map((key, i) => {
        const c = colOf(key);
        let sql = c.expr;
        if (c.type === 'date') sql = `to_char(${c.expr}, 'YYYY-MM-DD')`;
        else if (c.label) { joins.add(c.label.join); sql = c.label.expr; }
        return { sql, alias: `c${i}`, col: c };
      });
      const dateCol = cols.find((c) => c.col.type === 'date');
      const sql = `SELECT ${cols.map((c) => `${c.sql} AS ${c.alias}`).join(', ')}${ds.link ? `, ${ds.link.type} AS _dt, ${ds.link.id} AS _did` : ''} FROM ${ds.from} ${[...joins].join(' ')}`
        + (where.length ? ` WHERE ${where.join(' AND ')}` : '')
        + (dateCol ? ` ORDER BY ${dateCol.sql} DESC NULLS LAST` : '')
        + ` LIMIT ${spec.limit}`;
      return { ds, sql, params, groups: [] as typeof groups, metrics: [] as typeof metrics, cols };
    }

    const select = [...groups.map((g) => `${g.sql} AS ${g.alias}`), ...metrics.map((m) => `${m.sql} AS ${m.alias}`)].join(', ');
    let order = '';
    if (spec.orderBy) {
      const list = spec.orderBy.target === 'metric' ? metrics : groups;
      const target = list[spec.orderBy.index];
      if (target) order = ` ORDER BY ${target.alias} ${spec.orderBy.dir.toUpperCase()} NULLS LAST`;
    } else if (groups.some((g) => g.gran)) order = ` ORDER BY ${groups.find((g) => g.gran)!.alias} ASC`;
    else if (groups.length) order = ` ORDER BY ${metrics[0].alias} DESC NULLS LAST`;
    const sql = `SELECT ${select} FROM ${ds.from} ${[...joins].join(' ')}`
      + (where.length ? ` WHERE ${where.join(' AND ')}` : '')
      + (groups.length ? ` GROUP BY ${groups.map((g) => g.alias).join(', ')}` : '')
      + `${order} LIMIT ${spec.limit}`;
    return { ds, sql, params, groups, metrics, cols: null };
  }

  // ---------------- 执行 ----------------

  async run(user: AuthUser, input: unknown, question?: string) {
    const parsed = specSchema.safeParse(input);
    if (!parsed.success) {
      throw new BizException('validation.failed', 400, undefined, parsed.error.issues.slice(0, 5).map((i) => ({ path: i.path.join('.'), message: i.message })));
    }
    const spec = parsed.data;
    const { ds, sql, params, groups, metrics, cols } = await this.compile(user, spec);
    const rows = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '5s'`);
      return tx.$queryRawUnsafe<Record<string, unknown>[]>(sql, ...params);
    }).catch((e: unknown) => {
      throw new BizException('ask.execFailed', 400, { reason: e instanceof Error ? e.message.split('\n').slice(-1)[0].slice(0, 200) : String(e) });
    });
    if (cols) {
      const columns = cols.map((c) => ({ key: c.alias, labelZh: c.col.labelZh, labelEn: c.col.labelEn, kind: (c.col.type === 'number' ? 'metric' : 'dimension') as 'metric' | 'dimension' }));
      const out = rows.map((r) => {
        const o: Record<string, unknown> = { _docType: r._dt ?? null, _docId: r._did ?? null };
        for (const c of cols) {
          const v = r[c.alias];
          o[c.alias] = c.col.type === 'number' ? (v === null || v === undefined ? null : Number(v)) : (c.col.options?.find((x) => x.value === v)?.labelZh ?? v);
        }
        return o;
      });
      await this.audit.log(user.id, 'ask.query', `dataset:${ds.code}`, { question: question?.slice(0, 200), spec });
      return { question: question ?? null, spec, dataset: { code: ds.code, nameZh: ds.nameZh, nameEn: ds.nameEn }, interpretation: this.describe(ds, spec), columns, rows: out };
    }
    const aggZh = { sum: '合计', count: '数量', avg: '平均', max: '最大', min: '最小' };
    const aggEn = { sum: 'Sum', count: 'Count', avg: 'Avg', max: 'Max', min: 'Min' };
    const columns = [
      ...groups.map((g) => ({ key: g.alias, labelZh: g.col.labelZh + (g.gran ? `(${{ day: '日', month: '月', quarter: '季度', year: '年' }[g.gran]})` : ''), labelEn: g.col.labelEn, kind: 'dimension' as const })),
      ...metrics.map((m) => ({
        key: m.alias, kind: 'metric' as const,
        labelZh: m.col ? `${m.col.labelZh}${aggZh[m.m.agg]}` : `${ds.nameZh}${aggZh.count}`,
        labelEn: m.col ? `${aggEn[m.m.agg]} of ${m.col.labelEn}` : `${aggEn.count} of ${ds.nameEn}`,
      })),
    ];
    // select 字段值转中文名称
    const out = rows.map((r) => {
      const o: Record<string, unknown> = {};
      for (const g of groups) {
        const v = r[g.alias];
        o[g.alias] = g.col.options?.find((x) => x.value === v)?.labelZh ?? v;
      }
      for (const m of metrics) o[m.alias] = r[m.alias] === null || r[m.alias] === undefined ? null : Number(r[m.alias]);
      return o;
    });
    await this.audit.log(user.id, 'ask.query', `dataset:${ds.code}`, { question: question?.slice(0, 200), spec });
    return { question: question ?? null, spec, dataset: { code: ds.code, nameZh: ds.nameZh, nameEn: ds.nameEn }, interpretation: this.describe(ds, spec), columns, rows: out };
  }

  /** 把查询描述翻成人话,让用户核对系统是怎么理解问题的 */
  private describe(ds: Dataset, spec: QuerySpec) {
    const label = (k: string) => (k === '*' ? '单据' : ds.columns.find((c) => c.key === k)?.labelZh ?? k);
    const opZh: Record<string, string> = { eq: '=', ne: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤', in: '属于', contains: '包含', between: '介于' };
    const aggZh: Record<string, string> = { sum: '合计', count: '计数', avg: '平均', max: '最大', min: '最小' };
    return {
      dataset: ds.nameZh,
      metrics: spec.metrics.map((m) => `${label(m.field)} ${aggZh[m.agg]}`),
      groupBy: spec.groupBy.map((g) => `${label(g.field)}${g.granularity ? `(按${{ day: '日', month: '月', quarter: '季度', year: '年' }[g.granularity]})` : ''}`),
      filters: [
        ...spec.filters.map((f) => {
          // 下拉字段显示选项名称(如状态 approved → 已审批)
          const opts = ds.columns.find((c) => c.key === f.field)?.options;
          const show = (v: string | number) => opts?.find((o) => o.value === String(v))?.labelZh ?? v;
          return `${label(f.field)} ${opZh[f.op]} ${Array.isArray(f.value) ? f.value.map(show).join(' ~ ') : show(f.value)}`;
        }),
        ...(!spec.includeAllStatus && !spec.filters.some((f) => f.field === 'status') ? ['只统计已审批单据'] : []),
      ],
    };
  }

  // ---------------- 自然语言 ----------------

  async ask(user: AuthUser, question: string) {
    const catalog = this.catalog(user);
    if (!catalog.length) throw new BizException('common.forbidden', 403);
    const today = bizToday();
    const lines = catalog.map((d) => `- ${d.code}(${d.nameZh}):${d.columns.map((c) => `${c.key}[${c.type}${c.options ? `:${c.options.join('/')}` : ''}]=${c.labelZh}`).join(', ')}`);
    const system = [
      '你把业务人员的统计问题翻译成查询描述 JSON,只输出 JSON,不要解释。格式:',
      '{"dataset":"数据集编码","metrics":[{"field":"数值字段或 *","agg":"sum|count|avg|max|min"}],"groupBy":[{"field":"字段","granularity":"day|month|quarter|year(仅日期字段)"}],',
      '"filters":[{"field":"字段","op":"eq|ne|gt|gte|lt|lte|in|contains|between","value":"值 / 数字 / 数组"}],"includeAllStatus":false,"orderBy":{"target":"metric|group","index":0,"dir":"desc"},"limit":20,"chart":"table|bar|line|pie","title":"简短标题"}',
      '规则:金额默认用 baseAmount(本位币);计数用 {"field":"*","agg":"count"};引用类字段(ref)筛选时 value 填名称或编码;日期筛选用 YYYY-MM-DD;',
      `「今年」「本月」「上个月」等按今天 ${today} 换算成 between 日期范围;默认只统计已审批单据,用户问到草稿 / 审批中时设 includeAllStatus=true 并按 status 筛选;`,
      '按时间趋势用 line,按类别对比用 bar,占比用 pie,明细或单个数用 table。',
      '可用数据集(编码:字段[类型]=名称):',
      ...lines,
    ].join('\n');
    setAiTag({ kind: 'ask' });
    const spec = await this.llm.chatJson<unknown>([{ role: 'system', content: system }, { role: 'user', content: question }]);
    const parsed = specSchema.safeParse(spec);
    if (!parsed.success) throw new BizException('ask.understand', 400);
    return this.run(user, parsed.data, question);
  }
}
