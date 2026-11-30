// 本模块单据的记账规则,模块加载时注册到财务核心(finance/posting.ts registerPostingRule)
import { Prisma } from '@prisma/client';
import { registerAccountKeys, registerPostingRule, ZERO, ctOf, DraftGroup, DraftLine } from '../finance/posting';

// 外贸专属科目键:佣金费用、应收出口退税、出口退税 / 进项税额转出
registerAccountKeys({
  commission: { code: '6601.07', nameZh: '销售费用-佣金及代理费', nameEn: 'Selling - commissions & agency fees' },
  exportRefundReceivable: { code: '1221.04', nameZh: '其他应收款-应收出口退税', nameEn: 'Export VAT refund receivable' },
  vatExportRefund: { code: '2221.05', nameZh: '应交税费-应交增值税(出口退税)', nameEn: 'VAT - export refund' },
  vatTransferOut: { code: '2221.03', nameZh: '应交税费-应交增值税(进项税额转出)', nameEn: 'VAT - input tax transferred out' },
});

/**
 * 佣金结算:借 销售费用-佣金及代理费(部门 / 项目)  贷 应付账款(代理商,合同核算码取对应销售合同的 CT 码)
 * 按合同分行,按合同所属项目分组(各组借贷平衡)
 */
registerPostingRule('commission_settlement', async (ctx, id) => {
  const c = await ctx.db.commissionSettlement.findUnique({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } } } });
  if (!c) return null;
  const cur = { currency: c.currency, rate: c.rate };
  const groups = new Map<string | null, DraftLine[]>();
  for (const l of c.lines) {
    if (!l.amount.gt(0)) continue;
    const sc = await ctOf(ctx.db, 'salesContract', l.salesContractId);
    const projectId = sc?.projectId ?? null;
    const lines = groups.get(projectId) ?? [];
    lines.push(
      ctx.dr(`销售佣金 ${c.period} ${l.contractNo}`.slice(0, 200), ctx.account('commission'), l.amount, cur, { deptId: c.deptId, projectId, contractCode: sc?.contractCode ?? null }),
      ctx.cr(`销售佣金 ${c.period} ${l.contractNo} - 应付代理商`.slice(0, 200), ctx.account('ap'), l.amount, cur, { projectId, partnerId: c.agentId, contractCode: sc?.contractCode ?? null }),
    );
    groups.set(projectId, lines);
  }
  if (!groups.size) return null;
  return { date: c.docDate, summary: `销售佣金 ${c.period}`, sourceNo: c.docNo, attachments: 0, groups: [...groups.entries()].map(([projectId, lines]) => ({ projectId, lines })) };
}, { replay: (db) => db.commissionSettlement.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });

/**
 * 出口退税申报:借 其他应收款-应收出口退税  贷 应交税费-应交增值税(出口退税);借 主营业务成本  贷 应交税费-进项税额转出
 * 本位币;按发货单所属销售合同的项目分组(主营业务成本按项目核算)
 */
registerPostingRule('export_refund', async (ctx, id) => {
  const r = await ctx.db.exportRefund.findUnique({ where: { id }, include: { lines: true } });
  if (!r) return null;
  const cur = { currency: ctx.baseCurrency, rate: 1 };
  const dns = await ctx.db.deliveryNote.findMany({ where: { id: { in: [...new Set(r.lines.map((l) => l.deliveryId))] } }, select: { id: true, contractId: true } });
  const byProject = new Map<string | null, { refund: Prisma.Decimal; out: Prisma.Decimal }>();
  for (const l of r.lines) {
    const sc = await ctOf(ctx.db, 'salesContract', dns.find((x) => x.id === l.deliveryId)?.contractId);
    const projectId = sc?.projectId ?? null;
    const g = byProject.get(projectId) ?? { refund: ZERO, out: ZERO };
    byProject.set(projectId, { refund: g.refund.add(l.refundAmount), out: g.out.add(l.transferOut) });
  }
  const groups: DraftGroup[] = [];
  for (const [projectId, g] of byProject) {
    const aux = { projectId };
    const lines: DraftLine[] = [];
    if (g.refund.gt(0)) lines.push(ctx.dr(`出口退税 ${r.period} - 应收退税款`, ctx.account('exportRefundReceivable'), g.refund, cur, aux), ctx.cr(`出口退税 ${r.period} - 应退税额`, ctx.account('vatExportRefund'), g.refund, cur, aux));
    if (g.out.gt(0)) lines.push(ctx.dr(`出口退税 ${r.period} - 进项税额转出计入成本`, ctx.account('costOfSales'), g.out, cur, aux), ctx.cr(`出口退税 ${r.period} - 进项税额转出`, ctx.account('vatTransferOut'), g.out, cur, aux));
    if (lines.length) groups.push({ projectId, lines });
  }
  if (!groups.length) return null;
  return { date: r.docDate, summary: `出口退税申报 ${r.period}`, sourceNo: r.docNo, attachments: 0, groups };
}, { replay: (db) => db.exportRefund.findMany({ where: { status: 'approved' }, select: { id: true } }), defaultEnabled: true });
