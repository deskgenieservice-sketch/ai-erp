// ============================================================
// 合同台账:销售合同 / 采购订单 / 主合同 / 分包合同 / 合同审批单 统一视图
//   按里程碑(提交、批复、签订、备案、完结)的发生时间筛选,如「10 月签订了哪些合同、金额多少」
//   只列当前用户有查看权限、且在数据范围内的合同
// 合同到期提醒;往来单位履约概况(合同当事方资信参考)
// ============================================================
import { Controller, Get, Module, OnModuleInit, Param, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, hasPerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { Registry } from '../../core/registry';
import { ReminderService } from '../collab/reminders';
import type { DocDef } from '../docengine/doc-def';
import { DocEngineService } from '../docengine/doc-engine.service';
import { bizDayEnd, bizDayStart, bizTodayDate } from '../../core/biz-date';
import { ContractLegalController, TEMPLATE_DOC, TEMPLATE_PERM } from './contract-legal';

/** 合同类单据:相对方字段、执行金额字段(已收 / 已付)、到期字段 */
const CONTRACTS: { code: string; partner: string; executed?: string; invoiced?: string; end?: string; direction: 'income' | 'expense' | 'mixed' }[] = [
  { code: 'sales_contract', partner: 'customerId', executed: 'receivedAmount', invoiced: 'invoicedAmount', end: 'endDate', direction: 'income' },
  { code: 'main_contract', partner: 'clientId', end: 'endDate', direction: 'income' },
  { code: 'purchase_order', partner: 'supplierId', executed: 'paidAmount', invoiced: 'invoicedAmount', direction: 'expense' },
  { code: 'sub_contract', partner: 'subcontractorId', end: 'endDate', direction: 'expense' },
  { code: 'contract_approval', partner: 'counterpartyId', executed: 'settledAmount', end: 'endDate', direction: 'mixed' },
];
const EVENTS = ['submitted', 'approved', 'signed', 'filed', 'completed'] as const;

const ledgerQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** 按哪个里程碑的时间筛选;不填 = 按单据日期 */
  event: z.enum(EVENTS).optional(),
  types: z.string().max(200).optional(),
  partnerId: z.string().max(40).optional(),
  status: z.string().max(20).optional(),
  keyword: z.string().trim().max(100).optional(),
});

@Controller('contracts')
class ContractController {
  constructor(private readonly prisma: PrismaService, private readonly engine: DocEngineService) {}

  private defs(u: AuthUser, types?: string) {
    const want = types ? new Set(types.split(',')) : null;
    return CONTRACTS
      .filter((c) => !want || want.has(c.code))
      .map((c) => ({ cfg: c, def: this.engine.listDefs().find((d) => d.code === c.code) }))
      .filter((x): x is { cfg: (typeof CONTRACTS)[number]; def: DocDef } => !!x.def && hasPerm(u, `${x.def.perm}:view`));
  }

  @Get('ledger')
  async ledger(@CurrentUser() u: AuthUser, @Query(new ZodPipe(ledgerQuery)) q: z.infer<typeof ledgerQuery>) {
    // 业务时区的日期起止(里程碑是时间戳;单据日期存 UTC 零点,也落在该区间内)
    const from = q.from ? bizDayStart(q.from) : null;
    const to = q.to ? bizDayEnd(q.to) : null;
    const rows: Record<string, unknown>[] = [];
    for (const { cfg, def } of this.defs(u, q.types)) {
      // ponytail: 每类合同最多取 500 条(数据范围内);合同量上万后改为 SQL 分页 + 汇总
      const { items } = await this.engine.list(def, u, { page: 1, pageSize: 500, scope: 'all', status: q.status, keyword: q.keyword });
      let list = items.filter((r) => !q.partnerId || r[cfg.partner] === q.partnerId);
      const ids = list.map((r) => String(r.id));
      const events = ids.length ? await this.prisma.docEvent.findMany({ where: { docType: def.code, docId: { in: ids }, event: { in: [...EVENTS] } }, orderBy: { at: 'asc' } }) : [];
      const last = (id: string, ev: string) => [...events].reverse().find((e) => e.docId === id && e.event === ev);
      if (from || to) {
        list = list.filter((r) => {
          const at = q.event ? last(String(r.id), q.event)?.at : new Date(String(r.docDate));
          return !!at && (!from || at >= from) && (!to || at <= to);
        });
      }
      const partners = await this.prisma.partner.findMany({ where: { id: { in: list.map((r) => String(r[cfg.partner] ?? '')) } }, select: { id: true, nameZh: true, nameEn: true, riskLevel: true } });
      // 流程里配置了签订节点的合同才谈得上「已批未签」(取各合同最近一次流程实例的节点)
      const insts = list.length ? await this.prisma.wfInstance.findMany({ where: { docType: def.code, docId: { in: list.map((r) => String(r.id)) } }, orderBy: { createdAt: 'asc' }, select: { docId: true, steps: true } }) : [];
      const signFlow = new Map<string, boolean>();
      for (const i of insts) signFlow.set(i.docId, ((i.steps as { list?: { kind?: string; stage?: string | null }[] } | null)?.list ?? []).some((st) => st.kind === 'handle' && st.stage === 'sign'));
      for (const r of list) {
        const id = String(r.id);
        const p = partners.find((x) => x.id === r[cfg.partner]);
        const signed = last(id, 'signed');
        rows.push({
          docType: def.code, typeNameZh: def.nameZh, typeNameEn: def.nameEn, id, docNo: r.docNo, contractCode: r.contractCode ?? null,
          title: def.title(r), partner: p ?? null, direction: cfg.direction === 'mixed' ? (r.incomeExpense ?? 'expense') : cfg.direction,
          currency: r.currency, totalAmount: r.totalAmount, baseAmount: r.baseAmount, status: r.status, docDate: r.docDate,
          submittedAt: last(id, 'submitted')?.at ?? null, approvedAt: last(id, 'approved')?.at ?? null,
          signedDate: r.signedDate ?? (signed?.data as { signedDate?: string } | null)?.signedDate ?? null,
          filedAt: last(id, 'filed')?.at ?? null, completedAt: last(id, 'completed')?.at ?? null,
          signRequired: signFlow.get(id) ?? false,
          endDate: cfg.end ? r[cfg.end] ?? null : null,
          executedAmount: cfg.executed ? r[cfg.executed] : null, invoicedAmount: cfg.invoiced ? r[cfg.invoiced] : null,
        });
      }
    }
    // 汇总:按类型、按收支方向(本位币)
    const sum = (list: Record<string, unknown>[]) => list.reduce((s, r) => s.add(new Prisma.Decimal(String(r.baseAmount ?? 0))), new Prisma.Decimal(0)).toString();
    const byType = [...new Set(rows.map((r) => String(r.docType)))].map((t) => {
      const l = rows.filter((r) => r.docType === t);
      return { docType: t, typeNameZh: l[0].typeNameZh, typeNameEn: l[0].typeNameEn, count: l.length, baseAmount: sum(l) };
    });
    return {
      items: rows.sort((a, b) => String(b.docDate).localeCompare(String(a.docDate))),
      summary: {
        count: rows.length, baseAmount: sum(rows), byType,
        income: sum(rows.filter((r) => r.direction === 'income')), expense: sum(rows.filter((r) => r.direction === 'expense')),
        signed: rows.filter((r) => r.signedDate).length, unsigned: rows.filter((r) => r.status === 'approved' && r.signRequired && !r.signedDate).length,
      },
    };
  }

  /** 往来单位履约概况:各类合同数量与金额、最近合同、资信信息(合同当事方「资信与履约能力」参考) */
  @Get('partner-summary/:partnerId')
  async partnerSummary(@CurrentUser() u: AuthUser, @Param('partnerId') partnerId: string) {
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
      select: { id: true, code: true, nameZh: true, nameEn: true, regNo: true, taxNo: true, riskLevel: true, qualificationExpiry: true, creditNote: true, country: true },
    });
    if (!partner) return null;
    const byType: { docType: string; nameZh: string; count: number; baseAmount: string }[] = [];
    const recent: { docType: string; id: string; docNo: string; title: string; status: string; baseAmount: string; docDate: unknown }[] = [];
    for (const { cfg, def } of this.defs(u)) {
      const rows = await (this.prisma as unknown as Record<string, { findMany(a: object): Promise<Record<string, unknown>[]> }>)[def.model].findMany({
        where: { ...def.fixed, [cfg.partner]: partnerId, status: { in: ['approved', 'approving'] } },
        orderBy: { docDate: 'desc' }, take: 200,
      });
      if (!rows.length) continue;
      byType.push({ docType: def.code, nameZh: def.nameZh, count: rows.length, baseAmount: rows.reduce((s, r) => s.add(new Prisma.Decimal(String(r.baseAmount ?? 0))), new Prisma.Decimal(0)).toString() });
      recent.push(...rows.slice(0, 5).map((r) => ({ docType: def.code, id: String(r.id), docNo: String(r.docNo), title: def.title(r), status: String(r.status), baseAmount: String(r.baseAmount), docDate: r.docDate })));
    }
    return { partner, byType, recent: recent.sort((a, b) => String(b.docDate).localeCompare(String(a.docDate))).slice(0, 10) };
  }
}

@Module({ controllers: [ContractController, ContractLegalController] })
export class ContractsModule implements OnModuleInit {
  constructor(
    private readonly registry: Registry,
    private readonly reminders: ReminderService,
    private readonly prisma: PrismaService,
    private readonly engine: DocEngineService,
  ) {}

  onModuleInit() {
    this.registry.registerModule({
      code: 'contracts', nameZh: '合同台账', nameEn: 'Contract Ledger',
      permissions: [{ code: TEMPLATE_PERM, nameZh: '合同设置(合同类型、范本维护)', nameEn: 'Contract settings (contract types, templates)' }],
      apps: [
        { code: 'contract-ledger', category: 'office', nameZh: '合同台账', nameEn: 'Contract Ledger', icon: 'ContainerOutlined', color: '#13c2c2', route: '/contracts/ledger', status: 'ready', sort: 15 },
        { code: 'contract-templates', category: 'office', nameZh: '合同范本库', nameEn: 'Contract Templates', icon: 'FileWordOutlined', color: '#13c2c2', route: '/contracts/templates', status: 'ready', sort: 16 },
      ],
    });
    // 合同范本文件挂通用附件:所有登录用户可查看 / 下载;上传要「合同范本管理」权限(附件接口里校验)
    this.registry.registerDocType({
      code: TEMPLATE_DOC, nameZh: '合同范本', nameEn: 'Contract Template', prefix: 'FB',
      route: () => '/contracts/templates',
      canViewByScope: async () => true,
    });
    // 合同到期提醒:已审批合同到期前 N 天起提醒承办人与制单人
    this.reminders.register({
      code: 'contract_expiry', nameZh: '合同到期提醒', nameEn: 'Contract expiry',
      defaults: { enabled: true, days: 30, repeatDays: 7, maxTimes: 4 },
      collect: async (st, now) => {
        const today = bizTodayDate(now);
        const until = new Date(today.getTime() + st.days * 864e5);
        const items = [];
        for (const cfg of CONTRACTS.filter((c) => c.end)) {
          const def = this.engine.listDefs().find((d) => d.code === cfg.code);
          if (!def) continue;
          const rows = await (this.prisma as unknown as Record<string, { findMany(a: object): Promise<Record<string, unknown>[]> }>)[def.model].findMany({
            where: { ...def.fixed, status: 'approved', [cfg.end!]: { not: null, gte: today, lte: until } },
            select: { id: true, docNo: true, ownerId: true, createdById: true, [cfg.end!]: true }, take: 2000,
          });
          for (const r of rows) {
            const end = r[cfg.end!] as Date;
            const left = Math.round((end.getTime() - today.getTime()) / 864e5);
            items.push({
              key: `${def.code}:${r.id}:${end.toISOString().slice(0, 10)}`, userIds: [String(r.ownerId), String(r.createdById)], docType: def.code, docId: String(r.id),
              title: `【合同到期】${def.nameZh} ${r.docNo} 将于 ${left} 天后(${end.toISOString().slice(0, 10)})到期,请确认续签或结算`,
            });
          }
        }
        return items;
      },
    });
  }
}
