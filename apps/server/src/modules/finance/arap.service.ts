// ============================================================
// 往来核销与账龄
// 往来科目 = 带「往来单位」或「员工」辅助核算的末级科目(应收、预付、应付、预收、员工借款、应付报销款……)。
// 每条已过账分录按科目余额方向分成:
//   增加方(如应收的借方:开票确认应收)与减少方(如应收的贷方:收款);红字分录金额为负,自然落到反方向。
// 核销 = 同一科目、同一往来对象的增加方与减少方配对冲销,支持部分核销(一张发票分几次收款)。
//   - 自动核销:先在同一合同内、再在整个往来单位内,按日期先进先出
//   - 手工核销:指定分录与金额,两边合计相等
// 账龄 = 截至某日仍未核销的增加方,按入账日期分段;账龄分析先扣已做的核销,剩余部分再按先进先出虚拟冲抵,
//        所以不做核销也能得到准确账龄,做了核销则按实际指定的对应关系。
// 金额一律用本位币(外币往来以入账汇率折算,期末调汇分录作为增减项参与)。
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser } from '../../common/auth';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { companyBookWhere } from '../../core/request-context';
import { AuditService } from '../../core/core.module';
import { POSTED } from './pl-closing';

export const DEFAULT_BUCKETS = [30, 60, 90, 180, 365];
export const settleSchema = z.object({
  accountCode: z.string().trim().min(1).max(40),
  items: z.array(z.object({ voucherLineId: z.string().min(1).max(40), amount: z.coerce.number().positive().max(1e13) })).min(2).max(500),
});

type Dim = 'partnerId' | 'employeeId';
const r2 = (v: number) => Math.round(v * 100) / 100;
const day = (d: Date) => d.toISOString().slice(0, 10);
const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

export interface OpenItem {
  id: string; date: string; voucherId: string; voucherNo: string; sourceNo: string; summary: string; contractCode: string | null; projectId: string | null;
  dimValue: string; side: 'inc' | 'dec'; amount: number; settled: number; open: number;
}

@Injectable()
export class ArapService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** 往来科目清单 */
  async accounts() {
    const list = await this.prisma.account.findMany({
      where: { isLeaf: true, isActive: true, OR: [{ auxPartner: true }, { auxEmployee: true }] }, orderBy: { code: 'asc' },
    });
    return list.map((a) => ({ code: a.code, nameZh: a.nameZh, nameEn: a.nameEn, direction: a.direction, category: a.category, dim: (a.auxPartner ? 'partnerId' : 'employeeId') as Dim }));
  }

  private async account(code: string) {
    const a = await this.prisma.account.findUnique({ where: { code } });
    if (!a || !a.isLeaf || (!a.auxPartner && !a.auxEmployee)) throw new BizException('finance.arapAccount', 400, { code });
    return { ...a, dim: (a.auxPartner ? 'partnerId' : 'employeeId') as Dim, sign: a.direction === 'credit' ? -1 : 1 };
  }

  /** 凭证作废 / 反审核 / 删除后,包含它的核销整组解除 */
  private async prune(accountCode: string) {
    const stale = await this.prisma.arApSettlement.findMany({
      where: { accountCode, OR: [{ lines: { some: { voucherLine: { voucher: { status: { notIn: POSTED } } } } } }, { lines: { none: {} } }] },
      select: { id: true },
    });
    if (stale.length) await this.prisma.arApSettlement.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });
  }

  /**
   * 往来分录及其已核销、未核销金额。
   * asOf:只取该日及以前的分录;核销只认两边分录都不晚于该日的(截至该日已经能对上的)。
   */
  async items(accountCode: string, opts: { dimValue?: string; asOf?: string } = {}): Promise<{ dim: Dim; items: OpenItem[] }> {
    const a = await this.account(accountCode);
    await this.prune(accountCode);
    const end = opts.asOf ? toDate(opts.asOf) : undefined;
    const lines = await this.prisma.voucherLine.findMany({
      where: {
        accountCode, [a.dim]: opts.dimValue ? opts.dimValue : { not: null },
        voucher: { status: { in: POSTED }, book: { isActive: true, ...companyBookWhere() }, ...(end ? { voucherDate: { lte: end } } : {}) },
      },
      include: {
        voucher: { select: { id: true, voucherNo: true, voucherDate: true, sourceNo: true } },
        settlements: { include: { settlement: { include: { lines: { select: { voucherLine: { select: { voucher: { select: { voucherDate: true } } } } } } } } } },
      },
      orderBy: [{ voucher: { voucherDate: 'asc' } }, { voucher: { voucherNo: 'asc' } }, { seq: 'asc' }],
      take: 20000,
    });
    const items = lines.map((l) => {
      const effect = r2(a.sign * (Number(l.debit) - Number(l.credit)));
      const settled = r2(l.settlements
        .filter((s) => !end || s.settlement.lines.every((x) => x.voucherLine.voucher.voucherDate <= end))
        .reduce((sum, s) => sum + Number(s.amount), 0));
      return {
        id: l.id, date: day(l.voucher.voucherDate), voucherId: l.voucher.id, voucherNo: l.voucher.voucherNo, sourceNo: l.voucher.sourceNo, summary: l.summary,
        contractCode: l.contractCode, projectId: l.projectId, dimValue: String(l[a.dim]),
        side: (effect >= 0 ? 'inc' : 'dec') as 'inc' | 'dec', amount: Math.abs(effect), settled, open: r2(Math.abs(effect) - settled),
      };
    }).filter((x) => x.amount > 0);
    return { dim: a.dim, items };
  }

  /** 某往来对象的未核销分录(核销工作台) */
  async openItems(accountCode: string, dimValue: string) {
    const { dim, items } = await this.items(accountCode, { dimValue });
    const open = items.filter((x) => x.open > 0);
    return {
      dim, increases: open.filter((x) => x.side === 'inc'), decreases: open.filter((x) => x.side === 'dec'),
      balance: r2(items.reduce((s, x) => s + (x.side === 'inc' ? x.amount : -x.amount), 0)),
    };
  }

  /** 手工核销:指定分录与金额,增加方合计 = 减少方合计 */
  async settle(user: AuthUser, input: z.infer<typeof settleSchema>) {
    const a = await this.account(input.accountCode);
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`arap:${a.code}`}))`;
      const ids = input.items.map((i) => i.voucherLineId);
      if (new Set(ids).size !== ids.length) throw new BizException('validation.failed');
      const lines = await tx.voucherLine.findMany({
        where: { id: { in: ids }, accountCode: a.code, voucher: { status: { in: POSTED }, book: { isActive: true, ...companyBookWhere() } } },
        include: { settlements: { select: { amount: true } } },
      });
      if (lines.length !== ids.length) throw new BizException('finance.arapItem', 400);
      const dims = new Set(lines.map((l) => l[a.dim]));
      if (dims.size !== 1 || !lines[0][a.dim]) throw new BizException('finance.arapMixed', 400);
      let inc = 0;
      let dec = 0;
      for (const it of input.items) {
        const l = lines.find((x) => x.id === it.voucherLineId)!;
        const effect = a.sign * (Number(l.debit) - Number(l.credit));
        const open = r2(Math.abs(effect) - l.settlements.reduce((s, x) => s + Number(x.amount), 0));
        if (r2(it.amount) > open) throw new BizException('finance.arapOver', 400, { summary: l.summary, open: open.toFixed(2) });
        if (effect >= 0) inc += it.amount; else dec += it.amount;
      }
      if (!inc || !dec || r2(inc) !== r2(dec)) throw new BizException('finance.arapUnbalanced', 400, { inc: r2(inc).toFixed(2), dec: r2(dec).toFixed(2) });
      const s = await tx.arApSettlement.create({
        data: {
          accountCode: a.code, dim: a.dim, dimValue: String(lines[0][a.dim]), amount: new Prisma.Decimal(r2(inc)), createdById: user.id,
          lines: { create: input.items.map((i) => ({ voucherLineId: i.voucherLineId, amount: new Prisma.Decimal(r2(i.amount)) })) },
        },
      });
      return s.id;
    });
    await this.audit.log(user.id, 'finance.arap.settle', `account:${a.code}`, { settlementId: id, items: input.items.length });
    return { id };
  }

  /** 自动核销:先同一合同、再整个往来对象,按日期先进先出;不传 dimValue 则对该科目全部往来对象执行 */
  async autoSettle(user: AuthUser, accountCode: string, dimValue?: string) {
    const a = await this.account(accountCode);
    let count = 0;
    let total = 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`arap:${a.code}`}))`;
      const { items } = await this.items(accountCode, { dimValue });
      const open = items.filter((x) => x.open > 0).map((x) => ({ ...x }));
      const byDim = new Map<string, typeof open>();
      for (const x of open) byDim.set(x.dimValue, [...(byDim.get(x.dimValue) ?? []), x]);
      for (const [dv, list] of byDim) {
        const passes: ((x: OpenItem, y: OpenItem) => boolean)[] = [
          (x, y) => !!x.contractCode && x.contractCode === y.contractCode,
          () => true,
        ];
        for (const same of passes) {
          for (const d of list.filter((x) => x.side === 'dec')) {
            const parts: { id: string; amount: number }[] = [];
            for (const i of list.filter((x) => x.side === 'inc')) {
              if (d.open <= 0) break;
              if (i.open <= 0 || !same(i, d)) continue;
              const amt = r2(Math.min(i.open, d.open));
              parts.push({ id: i.id, amount: amt });
              i.open = r2(i.open - amt);
              d.open = r2(d.open - amt);
            }
            if (!parts.length) continue;
            const amt = r2(parts.reduce((s, p) => s + p.amount, 0));
            await tx.arApSettlement.create({
              data: {
                accountCode: a.code, dim: a.dim, dimValue: dv, amount: new Prisma.Decimal(amt), auto: true, createdById: user.id,
                lines: { create: [{ voucherLineId: d.id, amount: new Prisma.Decimal(amt) }, ...parts.map((p) => ({ voucherLineId: p.id, amount: new Prisma.Decimal(p.amount) }))] },
              },
            });
            count += 1;
            total += amt;
          }
        }
      }
    }, { timeout: 60_000 });
    await this.audit.log(user.id, 'finance.arap.auto', `account:${a.code}`, { dimValue: dimValue ?? '*', settlements: count, amount: r2(total) });
    return { settlements: count, amount: r2(total) };
  }

  async history(accountCode: string, dimValue: string) {
    await this.prune(accountCode);
    const list = await this.prisma.arApSettlement.findMany({
      where: { accountCode, dimValue },
      include: { lines: { include: { voucherLine: { select: { summary: true, debit: true, credit: true, voucher: { select: { voucherNo: true, voucherDate: true } } } } } } },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return list.map((s) => ({
      id: s.id, amount: Number(s.amount), auto: s.auto, createdAt: s.createdAt,
      lines: s.lines.map((l) => ({ id: l.voucherLineId, amount: Number(l.amount), summary: l.voucherLine.summary, voucherNo: l.voucherLine.voucher.voucherNo, date: day(l.voucherLine.voucher.voucherDate) })),
    }));
  }

  async unsettle(user: AuthUser, accountCode: string, ids: string[]) {
    const res = await this.prisma.arApSettlement.deleteMany({ where: { id: { in: ids }, accountCode } });
    await this.audit.log(user.id, 'finance.arap.unsettle', `account:${accountCode}`, { n: res.count });
    return { removed: res.count };
  }

  /**
   * 账龄分析:截至 asOf 各往来对象的余额与账龄分段。
   * 已核销的先扣;剩余的减少方(收款、红字)按先进先出冲抵最早的增加方;仍冲不完的列为「未核销反向余额」(如预收性质的多收款)。
   */
  async aging(accountCode: string, asOf: string, buckets: number[] = DEFAULT_BUCKETS) {
    const a = await this.account(accountCode);
    const { items } = await this.items(accountCode, { asOf });
    const end = toDate(asOf).getTime();
    const byDim = new Map<string, OpenItem[]>();
    for (const x of items) byDim.set(x.dimValue, [...(byDim.get(x.dimValue) ?? []), x]);
    const rows = [];
    for (const [dv, list] of byDim) {
      const inc = list.filter((x) => x.side === 'inc' && x.open > 0).map((x) => ({ ...x }));
      let unapplied = r2(list.filter((x) => x.side === 'dec').reduce((s, x) => s + x.open, 0));
      for (const i of inc) {
        if (unapplied <= 0) break;
        const amt = Math.min(i.open, unapplied);
        i.open = r2(i.open - amt);
        unapplied = r2(unapplied - amt);
      }
      const segs = new Array(buckets.length + 1).fill(0);
      let oldest: string | null = null;
      for (const i of inc.filter((x) => x.open > 0)) {
        const age = Math.floor((end - toDate(i.date).getTime()) / 86_400_000);
        const k = buckets.findIndex((b) => age <= b);
        segs[k === -1 ? buckets.length : k] += i.open;
        oldest ??= i.date;
      }
      const balance = r2(list.reduce((s, x) => s + (x.side === 'inc' ? x.amount : -x.amount), 0));
      if (!balance && !segs.some((v) => v) && !unapplied) continue;
      rows.push({ dimValue: dv, balance, buckets: segs.map(r2), unapplied: r2(unapplied), oldest });
    }
    const names = await this.names(a.dim, rows.map((r) => r.dimValue));
    const out = rows.map((r) => ({ ...r, name: names.get(r.dimValue) ?? null })).sort((x, y) => y.balance - x.balance);
    const total = { balance: r2(out.reduce((s, r) => s + r.balance, 0)), buckets: buckets.concat([0]).map((_, k) => r2(out.reduce((s, r) => s + r.buckets[k], 0))), unapplied: r2(out.reduce((s, r) => s + r.unapplied, 0)) };
    return { account: { code: a.code, nameZh: a.nameZh, nameEn: a.nameEn, direction: a.direction }, dim: a.dim, asOf, buckets, rows: out, total };
  }

  private async names(dim: Dim, ids: string[]) {
    if (dim === 'partnerId') {
      const list = await this.prisma.partner.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, nameZh: true, nameEn: true } });
      return new Map(list.map((p) => [p.id, { code: p.code, nameZh: p.nameZh, nameEn: p.nameEn }]));
    }
    const list = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, nameZh: true, nameEn: true } });
    return new Map(list.map((u) => [u.id, { code: u.username, nameZh: u.nameZh, nameEn: u.nameEn }]));
  }

  /** 账龄分析导出 Excel */
  async agingExcel(accountCode: string, asOf: string, buckets?: number[]) {
    const ExcelJS = (await import('exceljs')).default;
    const r = await this.aging(accountCode, asOf, buckets);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('账龄分析');
    const segLabels = r.buckets.map((b, i) => `${i ? r.buckets[i - 1] + 1 : 0}-${b}天`).concat([`${r.buckets[r.buckets.length - 1]}天以上`]);
    ws.addRow([`${r.account.code} ${r.account.nameZh} 账龄分析(截至 ${asOf})`]);
    ws.addRow(['编码', '名称', '余额', ...segLabels, '未核销反向余额', '最早未清日期']);
    for (const x of r.rows) ws.addRow([x.name?.code ?? x.dimValue, x.name?.nameZh ?? '', x.balance, ...x.buckets, x.unapplied, x.oldest ?? '']);
    ws.addRow(['合计', '', r.total.balance, ...r.total.buckets, r.total.unapplied, '']);
    ws.getRow(2).font = { bold: true };
    ws.columns.forEach((c, i) => { c.width = i === 1 ? 30 : 14; if (i >= 2) c.numFmt = '#,##0.00'; });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
