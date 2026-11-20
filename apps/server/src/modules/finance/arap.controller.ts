// 往来核销与账龄接口:查询用 finance:voucher:view,核销 / 取消核销用 finance:voucher:manage
import { Body, Controller, Get, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { ArapService, settleSchema } from './arap.service';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const acc = z.string().trim().min(1).max(40);
const id = z.string().min(1).max(40);
/** 账龄分段,如 "30,60,90,180,365";须递增 */
const buckets = z.string().regex(/^\d{1,4}(,\d{1,4}){0,9}$/).optional()
  .transform((s) => (s ? s.split(',').map(Number) : undefined))
  .refine((v) => !v || v.every((x, i) => x > 0 && (i === 0 || x > v[i - 1])), 'buckets');
const agingQuery = z.object({ accountCode: acc, asOf: isoDate, buckets });

@Controller('finance/arap')
export class ArapController {
  constructor(private readonly arap: ArapService) {}

  @Get('accounts')
  @RequirePerm('finance:voucher:view')
  accounts() {
    return this.arap.accounts();
  }

  @Get('aging')
  @RequirePerm('finance:voucher:view')
  aging(@Query(new ZodPipe(agingQuery)) q: z.infer<typeof agingQuery>) {
    return this.arap.aging(q.accountCode, q.asOf, q.buckets);
  }

  @Get('aging/export')
  @RequirePerm('finance:voucher:view')
  async agingExport(@Query(new ZodPipe(agingQuery)) q: z.infer<typeof agingQuery>, @Res({ passthrough: true }) res: Response) {
    const buf = await this.arap.agingExcel(q.accountCode, q.asOf, q.buckets);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`账龄分析-${q.accountCode}-${q.asOf}.xlsx`)}`,
    });
    return new StreamableFile(buf);
  }

  /** 往来明细(含已核销 / 未核销金额) */
  @Get('items')
  @RequirePerm('finance:voucher:view')
  items(@Query(new ZodPipe(z.object({ accountCode: acc, dimValue: id, asOf: isoDate.optional() }))) q: { accountCode: string; dimValue: string; asOf?: string }) {
    return this.arap.items(q.accountCode, { dimValue: q.dimValue, asOf: q.asOf });
  }

  @Get('open')
  @RequirePerm('finance:voucher:view')
  open(@Query(new ZodPipe(z.object({ accountCode: acc, dimValue: id }))) q: { accountCode: string; dimValue: string }) {
    return this.arap.openItems(q.accountCode, q.dimValue);
  }

  @Get('history')
  @RequirePerm('finance:voucher:view')
  history(@Query(new ZodPipe(z.object({ accountCode: acc, dimValue: id }))) q: { accountCode: string; dimValue: string }) {
    return this.arap.history(q.accountCode, q.dimValue);
  }

  @Post('settle')
  @RequirePerm('finance:voucher:manage')
  settle(@CurrentUser() u: AuthUser, @Body(new ZodPipe(settleSchema)) dto: z.infer<typeof settleSchema>) {
    return this.arap.settle(u, dto);
  }

  @Post('auto-settle')
  @RequirePerm('finance:voucher:manage')
  autoSettle(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ accountCode: acc, dimValue: id.optional() }))) dto: { accountCode: string; dimValue?: string }) {
    return this.arap.autoSettle(u, dto.accountCode, dto.dimValue);
  }

  @Post('unsettle')
  @RequirePerm('finance:voucher:manage')
  unsettle(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ accountCode: acc, ids: z.array(id).min(1).max(500) }))) dto: { accountCode: string; ids: string[] }) {
    return this.arap.unsettle(u, dto.accountCode, dto.ids);
  }
}
