// 总账接口:手工凭证、期初余额、账簿、期末结账、财务报表、报送包
import { Body, Controller, Delete, Get, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { GlService, manualSchema, openingSchema } from './gl.service';
import { CF_ITEMS } from './cash-flow';
import { StatementsService } from './statements.service';
import { ReconcileService } from './reconcile.service';

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const flag = z.enum(['1', '0']).default('0').transform((v) => v === '1');
const rangeQuery = z.object({ bookId: z.string().min(1).max(40), from: period, to: period, includeChildren: flag });
const auxDim = z.enum(['deptId', 'projectId', 'partnerId', 'employeeId', 'contractCode']);
const cfItem = z.enum(CF_ITEMS.filter((i) => i.kind).map((i) => i.code) as [string, ...string[]]);
const cashFlowMapSchema = z.record(z.string().regex(/^[0-9.]{1,40}$/), z.tuple([cfItem, cfItem])).refine((m) => Object.keys(m).length <= 500, 'too many');
const bookPeriod = z.object({ bookId: z.string().min(1).max(40), period, includeChildren: flag.optional() });
// 报表口径:standard=cas|ifrs(默认 cas);presentCurrency 仅 ifrs 生效,留空不折算
const statementQuery = bookPeriod.extend({ standard: z.enum(['cas', 'ifrs']).default('cas'), presentCurrency: z.string().regex(/^[A-Z]{3}$/).optional() });

@Controller('finance')
export class GlController {
  constructor(private readonly gl: GlService, private readonly statements: StatementsService, private readonly reconcile: ReconcileService) {}

  // ---- 手工凭证 ----
  @Post('vouchers/manual')
  @RequirePerm('finance:voucher:manage')
  createManual(@CurrentUser() u: AuthUser, @Body(new ZodPipe(manualSchema)) dto: z.infer<typeof manualSchema>) {
    return this.gl.createManual(u, dto);
  }

  @Put('vouchers/manual/:id')
  @RequirePerm('finance:voucher:manage')
  updateManual(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(manualSchema)) dto: z.infer<typeof manualSchema>) {
    return this.gl.updateManual(u, id, dto);
  }

  @Delete('vouchers/manual/:id')
  @RequirePerm('finance:voucher:manage')
  deleteManual(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.gl.deleteManual(u, id);
  }

  // ---- 期初余额 ----
  @Get('opening/:bookId')
  @RequirePerm('finance:voucher:view')
  opening(@Param('bookId') bookId: string) {
    return this.gl.opening(bookId);
  }

  @Put('opening/:bookId')
  @RequirePerm('finance:voucher:manage')
  saveOpening(@CurrentUser() u: AuthUser, @Param('bookId') bookId: string, @Body(new ZodPipe(openingSchema)) dto: z.infer<typeof openingSchema>) {
    return this.gl.saveOpening(u, bookId, dto);
  }

  // ---- 账簿 ----
  @Get('ledger/summary')
  @RequirePerm('finance:voucher:view')
  summary(@Query(new ZodPipe(rangeQuery.extend({ projectId: z.string().max(40).optional() }))) q: z.infer<typeof rangeQuery> & { projectId?: string }) {
    return this.gl.summary(q);
  }

  @Get('ledger/detail')
  @RequirePerm('finance:voucher:view')
  detail(@Query(new ZodPipe(rangeQuery.extend({
    accountCode: z.string().min(1).max(40), deptId: z.string().max(40).optional(), projectId: z.string().max(40).optional(),
    partnerId: z.string().max(40).optional(), employeeId: z.string().max(40).optional(), contractCode: z.string().max(40).optional(),
  }))) q: Parameters<GlService['detail']>[0]) {
    return this.gl.detail(q);
  }

  @Get('ledger/aux')
  @RequirePerm('finance:voucher:view')
  aux(@Query(new ZodPipe(rangeQuery.extend({ accountCode: z.string().min(1).max(40), dim: auxDim }))) q: Parameters<GlService['auxBalance']>[0]) {
    return this.gl.auxBalance(q);
  }

  // ---- 期末 ----
  @Get('close/status')
  @RequirePerm('finance:voucher:view')
  closeStatus(@Query(new ZodPipe(bookPeriod)) q: z.infer<typeof bookPeriod>) {
    return this.gl.closeStatus(q.bookId, q.period);
  }

  @Post('close/pl')
  @RequirePerm('finance:voucher:manage')
  closePl(@CurrentUser() u: AuthUser, @Body(new ZodPipe(bookPeriod)) dto: z.infer<typeof bookPeriod>) {
    return this.gl.closePl(u, dto.bookId, dto.period);
  }

  @Post('close')
  @RequirePerm('finance:voucher:manage')
  close(@CurrentUser() u: AuthUser, @Body(new ZodPipe(bookPeriod.extend({ forceReason: z.string().trim().max(300).optional() }))) dto: z.infer<typeof bookPeriod> & { forceReason?: string }) {
    return this.gl.close(u, dto.bookId, dto.period, dto.forceReason ? { reason: dto.forceReason } : undefined);
  }

  // ---- 账实核对 ----
  @Get('reconcile/missing')
  @RequirePerm('finance:voucher:view')
  reconcileMissing(@Query(new ZodPipe(bookPeriod)) q: z.infer<typeof bookPeriod>) {
    return this.reconcile.missing(q.bookId, q.period);
  }

  @Get('reconcile/orphans')
  @RequirePerm('finance:voucher:view')
  reconcileOrphans(@Query(new ZodPipe(bookPeriod)) q: z.infer<typeof bookPeriod>) {
    return this.reconcile.orphans(q.bookId, q.period);
  }

  @Get('reconcile/subledgers')
  @RequirePerm('finance:voucher:view')
  reconcileSubledgers(@Query(new ZodPipe(bookPeriod)) q: z.infer<typeof bookPeriod>) {
    return this.reconcile.subledgers(q.bookId, q.period);
  }

  @Post('close/reopen')
  @RequirePerm('finance:voucher:manage')
  reopen(@CurrentUser() u: AuthUser, @Body(new ZodPipe(z.object({ bookId: z.string().min(1).max(40) }))) dto: { bookId: string }) {
    return this.gl.reopen(u, dto.bookId);
  }

  // ---- 报表 ----
  @Get('statements/balance-sheet')
  @RequirePerm('finance:voucher:view')
  balanceSheet(@Query(new ZodPipe(statementQuery)) q: z.infer<typeof statementQuery>) {
    return this.statements.balanceSheet(q.bookId, q.period, !!q.includeChildren, q.standard, q.presentCurrency);
  }

  @Get('statements/income')
  @RequirePerm('finance:voucher:view')
  income(@Query(new ZodPipe(statementQuery)) q: z.infer<typeof statementQuery>) {
    return this.statements.incomeStatement(q.bookId, q.period, !!q.includeChildren, q.standard, q.presentCurrency);
  }

  @Get('statements/cash-flow')
  @RequirePerm('finance:voucher:view')
  cashFlow(@Query(new ZodPipe(statementQuery)) q: z.infer<typeof statementQuery>) {
    return this.statements.cashFlow(q.bookId, q.period, !!q.includeChildren, q.standard, q.presentCurrency);
  }

  @Get('statements/cash-flow/detail')
  @RequirePerm('finance:voucher:view')
  cashFlowDetail(@Query(new ZodPipe(z.object({ bookId: z.string().min(1).max(40), from: period, to: period, includeChildren: flag, item: z.string().regex(/^C\d{2}$/) }))) q: { bookId: string; from: string; to: string; includeChildren: boolean; item: string }) {
    return this.statements.cashFlowDetail(q.bookId, q.from, q.to, q.includeChildren, q.item);
  }

  /** 可归属的现金流量项目(凭证分录逐笔指定用) */
  @Get('cash-flow-items')
  @RequirePerm('finance:voucher:view')
  cashFlowItems() {
    return CF_ITEMS.filter((i) => i.kind).map((i) => ({ code: i.code, nameZh: i.nameZh, nameEn: i.nameEn, kind: i.kind }));
  }

  @Get('cash-flow-map')
  @RequirePerm('finance:voucher:view')
  cashFlowMap() {
    return this.statements.cashFlowMap();
  }

  /** 自定义科目 → 现金流量项目对照(覆盖默认表;传空对象恢复默认) */
  @Put('cash-flow-map')
  @RequirePerm('finance:settings')
  saveCashFlowMap(@CurrentUser() u: AuthUser, @Body(new ZodPipe(cashFlowMapSchema)) dto: Record<string, [string, string]>) {
    return this.statements.saveCashFlowMap(dto, u.id);
  }

  @Get('statements/export')
  @RequirePerm('finance:voucher:view')
  async exportStatements(@Query(new ZodPipe(statementQuery)) q: z.infer<typeof statementQuery>, @Res({ passthrough: true }) res: Response) {
    const buf = await this.statements.exportExcel(q.bookId, q.period, !!q.includeChildren, q.standard, q.presentCurrency);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`财务报表-${q.period}.xlsx`)}`,
    });
    return new StreamableFile(buf);
  }

  /** 报送包(标准 JSON):预留给将来向上级 / 集团报送,也可供外部系统拉取 */
  @Get('report-package')
  @RequirePerm('finance:voucher:view')
  reportPackage(@Query(new ZodPipe(statementQuery)) q: z.infer<typeof statementQuery>) {
    return this.statements.reportPackage(q.bookId, q.period, !!q.includeChildren, q.standard, q.presentCurrency);
  }

  @Post('report-package/push')
  @RequirePerm('finance:settings')
  pushReportPackage(@Body(new ZodPipe(statementQuery)) dto: z.infer<typeof statementQuery>) {
    return this.statements.pushReportPackage(dto.bookId, dto.period, !!dto.includeChildren, dto.standard, dto.presentCurrency);
  }
}
