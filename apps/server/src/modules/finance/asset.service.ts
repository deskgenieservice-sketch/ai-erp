// 固定资产:资产清单(按期间的原值 / 累计折旧 / 净值)、计提折旧、处置
import { Body, Controller, Get, Injectable, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { accumTo, costAt, depFor, holderAt, impairmentTo, netAt, plan, withChanges } from './assets';
import { capitalClasses } from './country/registry';
import { VoucherService } from './voucher.service';

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const disposeSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().min(1).max(200) });
/** 资产税务字段(尼日利亚资本免税额):缺失不阻断任何操作,只影响税务口径 */
export const assetTaxSchema = z.object({
  taxClass: z.string().trim().max(40).nullable(),
  taxVatPaid: z.enum(['yes', 'no', 'unknown']),
  taxOpeningWdv: z.number().finite().min(0).max(1e15).nullable(),
  taxOpeningYearsUsed: z.number().int().min(0).max(200).nullable(),
});
const r2 = (v: number) => Math.round(v * 100) / 100;

@Injectable()
export class AssetService {
  constructor(private readonly prisma: PrismaService, private readonly vouchers: VoucherService, private readonly audit: AuditService) {}

  /** 资产清单:截至期间 p 的累计折旧与净值,本期折旧额;以及本期折旧凭证 */
  async register(p: string) {
    // 处置月之后的资产已不在账上,不再列出
    const assets = (await withChanges(this.prisma, await this.prisma.fixedAsset.findMany({ where: { status: 'approved' }, orderBy: { docNo: 'asc' } })))
      .filter((a) => !a.disposalDate || a.disposalDate.toISOString().slice(0, 7) >= p);
    // 归属按期间 p 还原(变更单调拨前的期间显示原部门 / 项目)
    const held = new Map(assets.map((a) => [a.id, holderAt(a, p)]));
    const projects = await this.prisma.project.findMany({ where: { id: { in: [...held.values()].map((h) => h.projectId).filter((x): x is string => !!x) } }, select: { id: true, code: true, nameZh: true, nameEn: true } });
    const depts = await this.prisma.org.findMany({ where: { id: { in: [...held.values()].map((h) => h.deptId).filter((x): x is string => !!x) } }, select: { id: true, nameZh: true, nameEn: true } });
    const rows = assets.map((a) => {
      const pl = plan(a, p);
      const h = held.get(a.id)!;
      const accum = accumTo(a, p);
      const disposed = !!a.disposalDate && a.disposalDate.toISOString().slice(0, 7) <= p;
      const done = pl.end !== null && p >= pl.end;
      return {
        id: a.id, docNo: a.docNo, assetName: a.assetName, category: a.category, spec: a.spec, docDate: a.docDate.toISOString().slice(0, 10),
        dept: depts.find((d) => d.id === h.deptId) ?? null, project: projects.find((x) => x.id === h.projectId) ?? null,
        original: costAt(a, p), impairment: impairmentTo(a, p), salvageRate: Number(a.salvageRate), usefulLifeMonths: a.usefulLifeMonths,
        start: pl.start, end: pl.end, monthly: pl.monthly / 100, current: depFor(a, p), accum, net: netAt(a, p),
        state: disposed ? 'disposed' : done ? 'done' : p < pl.start ? 'pending' : 'active',
        disposalDate: a.disposalDate?.toISOString().slice(0, 10) ?? null, disposalReason: a.disposalReason,
        taxClass: a.taxClass, taxVatPaid: a.taxVatPaid, taxOpeningWdv: a.taxOpeningWdv === null ? null : Number(a.taxOpeningWdv), taxOpeningYearsUsed: a.taxOpeningYearsUsed,
      };
    });
    const vouchers = await this.prisma.voucher.findMany({
      where: { sourceType: 'depreciation', sourceId: p, status: { not: 'void' }, reversalOfId: null, reversal: { is: null } },
      select: { id: true, voucherNo: true, status: true, totalDebit: true, book: { select: { code: true } } },
    });
    const sum = (k: 'original' | 'impairment' | 'current' | 'accum' | 'net') => r2(rows.filter((r) => r.state !== 'disposed').reduce((s, r) => s + r[k], 0));
    return {
      period: p, rows,
      total: { original: sum('original'), impairment: sum('impairment'), current: r2(rows.reduce((s, r) => s + r.current, 0)), accum: sum('accum'), net: sum('net') },
      vouchers: vouchers.map((v) => ({ id: v.id, voucherNo: v.voucherNo, status: v.status, amount: Number(v.totalDebit), book: v.book.code })),
    };
  }

  /** 计提本期折旧:按项目拆到各帐套;已生成的帐套不重复生成(红冲后可重新计提) */
  async depreciate(user: AuthUser, p: string) {
    const reg = await this.register(p);
    if (!reg.total.current) throw new BizException('finance.depNothing', 400, { period: p });
    const ids = await this.vouchers.generate('depreciation', p);
    if (ids.length) await this.prisma.voucher.updateMany({ where: { id: { in: ids } }, data: { createdById: user.id } });
    await this.audit.log(user.id, 'finance.asset.depreciate', `period:${p}`, { vouchers: ids, amount: reg.total.current });
    return { ids, amount: reg.total.current };
  }

  /** 改资产税务字段(类别须是国家包里的资本免税额类别);不影响折旧与凭证 */
  async setTax(user: AuthUser, id: string, input: z.infer<typeof assetTaxSchema>) {
    const a = await this.prisma.fixedAsset.findUnique({ where: { id } });
    if (!a) throw new BizException('common.notFound', 404);
    if (input.taxClass && !capitalClasses().some((c) => c.key === input.taxClass)) throw new BizException('finance.assetTaxClassInvalid', 400, { key: input.taxClass });
    const data = {
      taxClass: input.taxClass || null, taxVatPaid: input.taxVatPaid,
      taxOpeningWdv: input.taxOpeningWdv === null ? null : new Prisma.Decimal(input.taxOpeningWdv), taxOpeningYearsUsed: input.taxOpeningYearsUsed,
    };
    await this.prisma.fixedAsset.update({ where: { id }, data });
    await this.audit.log(user.id, 'finance.asset.tax', `fixed_asset:${id}`, {
      from: { taxClass: a.taxClass, taxVatPaid: a.taxVatPaid, taxOpeningWdv: a.taxOpeningWdv?.toString() ?? null, taxOpeningYearsUsed: a.taxOpeningYearsUsed }, to: input,
    });
    return { id, ...input };
  }

  /** 处置(报废 / 出售):记处置日期并生成处置凭证;处置当月照提折旧 */
  async dispose(user: AuthUser, id: string, input: z.infer<typeof disposeSchema>) {
    const a = await this.prisma.fixedAsset.findUnique({ where: { id } });
    if (!a) throw new BizException('common.notFound', 404);
    if (a.status !== 'approved' || a.disposalDate) throw new BizException('finance.assetState');
    const date = new Date(`${input.date}T00:00:00.000Z`);
    if (date < a.docDate) throw new BizException('finance.assetDisposeDate');
    await this.prisma.fixedAsset.update({ where: { id }, data: { disposalDate: date, disposalReason: input.reason } });
    const ids = await this.vouchers.generate('asset_disposal', id);
    if (ids.length) await this.prisma.voucher.updateMany({ where: { id: { in: ids } }, data: { createdById: user.id } });
    await this.audit.log(user.id, 'finance.asset.dispose', `fixed_asset:${id}`, { date: input.date, vouchers: ids });
    return { ids };
  }
}

@Controller('finance/assets')
export class AssetController {
  constructor(private readonly assets: AssetService) {}

  @Get('register')
  @RequirePerm('finance:asset:view')
  register(@Query(new ZodPipe(z.object({ period }))) q: { period: string }) {
    return this.assets.register(q.period);
  }

  @Post('depreciation')
  @RequirePerm('finance:voucher:manage')
  depreciate(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ period }))) dto: { period: string }) {
    return this.assets.depreciate(u, dto.period);
  }

  @Put(':id/tax')
  @RequirePerm('finance:settings')
  setTax(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(assetTaxSchema)) dto: z.infer<typeof assetTaxSchema>) {
    return this.assets.setTax(u, id, dto);
  }

  @Post(':id/dispose')
  @RequirePerm('finance:voucher:manage')
  dispose(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(disposeSchema)) dto: z.infer<typeof disposeSchema>) {
    return this.assets.dispose(u, id, dto);
  }
}
