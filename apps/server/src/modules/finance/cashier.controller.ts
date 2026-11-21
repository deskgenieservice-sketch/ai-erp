// 出纳接口:资金日报、日记账、银行流水导入、对账勾兑、余额调节表(权限 finance:cashier)
import { Body, Controller, Get, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { autoMatchSchema, CashierService, matchSchema, stmtVoucherSchema } from './cashier.service';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const range = z.object({ from: isoDate, to: isoDate });
const ids = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(1000) });
const MAX_FILE = 5 * 1024 * 1024;

@Controller('finance/cashier')
@RequirePerm('finance:cashier')
export class CashierController {
  constructor(private readonly cashier: CashierService) {}

  @Get('fund-report')
  fundReport(@Query(new ZodPipe(range)) q: z.infer<typeof range>) {
    return this.cashier.fundReport(q.from, q.to);
  }

  @Get(':bankId/journal')
  journal(@Param('bankId') bankId: string, @Query(new ZodPipe(range)) q: z.infer<typeof range>) {
    return this.cashier.journal(bankId, q.from, q.to);
  }

  @Get(':bankId/statements')
  statements(
    @Param('bankId') bankId: string,
    @Query(new ZodPipe(z.object({ from: isoDate.optional(), to: isoDate.optional(), status: z.enum(['matched', 'unmatched']).optional() }))) q: { from?: string; to?: string; status?: 'matched' | 'unmatched' },
  ) {
    return this.cashier.statements(bankId, q);
  }

  @Post(':bankId/statements/import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE } }))
  importStatements(
    @CurrentUser() u: AuthUser,
    @Param('bankId') bankId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body(new ZodPipe(z.object({ dateOrder: z.enum(['auto', 'DMY', 'MDY', 'YMD']).optional() }))) dto: { dateOrder?: 'auto' | 'DMY' | 'MDY' | 'YMD' },
  ) {
    if (!file) throw new BizException('validation.failed');
    // multer 按 latin1 解码文件名,中文名需转回 UTF-8
    return this.cashier.importStatements(u, bankId, { buffer: file.buffer, originalname: Buffer.from(file.originalname, 'latin1').toString('utf8') }, dto.dateOrder);
  }

  @Post(':bankId/statements/delete')
  deleteStatements(@CurrentUser() u: AuthUser, @Param('bankId') bankId: string, @Body(new ZodPipe(ids)) dto: z.infer<typeof ids>) {
    return this.cashier.deleteStatements(u, bankId, dto.ids);
  }

  @Post(':bankId/statements/:id/voucher')
  voucherFromStatement(
    @CurrentUser() u: AuthUser, @Param('bankId') bankId: string, @Param('id') id: string,
    @Body(new ZodPipe(stmtVoucherSchema)) dto: z.infer<typeof stmtVoucherSchema>,
  ) {
    return this.cashier.voucherFromStatement(u, bankId, id, dto);
  }

  @Get(':bankId/workbench')
  workbench(@Param('bankId') bankId: string) {
    return this.cashier.workbench(bankId);
  }

  @Post(':bankId/auto-match')
  autoMatch(@CurrentUser() u: AuthUser, @Param('bankId') bankId: string, @Body(new ZodPipe(autoMatchSchema)) dto: z.infer<typeof autoMatchSchema>) {
    return this.cashier.autoMatch(u, bankId, dto.toleranceDays);
  }

  @Post(':bankId/match')
  match(@CurrentUser() u: AuthUser, @Param('bankId') bankId: string, @Body(new ZodPipe(matchSchema)) dto: z.infer<typeof matchSchema>) {
    return this.cashier.manualMatch(u, bankId, dto);
  }

  @Get(':bankId/matches')
  matches(@Param('bankId') bankId: string, @Query(new ZodPipe(z.object({ from: isoDate.optional(), to: isoDate.optional() }))) q: { from?: string; to?: string }) {
    return this.cashier.matches(bankId, q.from, q.to);
  }

  @Post(':bankId/unmatch')
  unmatch(@CurrentUser() u: AuthUser, @Param('bankId') bankId: string, @Body(new ZodPipe(ids)) dto: z.infer<typeof ids>) {
    return this.cashier.unmatch(u, bankId, dto.ids);
  }

  @Get(':bankId/reconciliation')
  reconciliation(@Param('bankId') bankId: string, @Query(new ZodPipe(z.object({ asOf: isoDate }))) q: { asOf: string }) {
    return this.cashier.reconciliation(bankId, q.asOf);
  }
}
