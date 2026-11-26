// 国家包接口:参数 / 公司税务档案 / 税务日历与申报标记。读 finance:voucher:view,改 finance:settings
import { Body, Controller, Delete, Get, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../../common/auth';
import { ZodPipe } from '../../../common/http';
import { capitalClasses, countryPacks } from './registry';
import { CountryParamService } from './params.service';
import { CompanyTaxProfileService, profileSchema } from './profile.service';
import { filingSchema, TaxCalendarService } from './calendar.service';
import { AnnualPackService } from './annual-pack.service';
import { caBodySchema, CapitalAllowanceService, caQuerySchema } from './capital-allowance.service';
import { TaxComputationService, taxCompSaveSchema } from './tax-computation.service';

const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/);
const paramKey = z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9_]+$/);
const idParam = z.string().min(1).max(40);
const paramBody = z.object({ value: z.union([z.number(), z.boolean(), z.string()]), note: z.string().trim().max(300).optional() });
const calendarQuery = z.object({ companyId: idParam.optional() });

@Controller('finance/country')
export class CountryController {
  constructor(
    private readonly params: CountryParamService, private readonly profiles: CompanyTaxProfileService, private readonly calendar: TaxCalendarService,
    private readonly ca: CapitalAllowanceService, private readonly comp: TaxComputationService, private readonly pack: AnnualPackService,
  ) {}

  @Get('packs')
  @RequirePerm('finance:voucher:view')
  packs() {
    return countryPacks().map((p) => ({ code: p.code, nameZh: p.nameZh, nameEn: p.nameEn, deadlines: p.deadlines.map((d) => ({ code: d.code, nameZh: d.nameZh, nameEn: d.nameEn, freq: d.freq })) }));
  }

  @Get('params/:country')
  @RequirePerm('finance:voucher:view')
  listParams(@Param('country', new ZodPipe(country)) c: string) {
    return this.params.list(c);
  }

  @Put('params/:country/:key')
  @RequirePerm('finance:settings')
  updateParam(@CurrentUser() u: AuthUser, @Param('country', new ZodPipe(country)) c: string, @Param('key', new ZodPipe(paramKey)) key: string, @Body(new ZodPipe(paramBody)) dto: z.infer<typeof paramBody>) {
    return this.params.update(u.id, c, key, dto.value, dto.note);
  }

  @Post('params/:country/:key/confirm')
  @RequirePerm('finance:settings')
  confirmParam(@CurrentUser() u: AuthUser, @Param('country', new ZodPipe(country)) c: string, @Param('key', new ZodPipe(paramKey)) key: string) {
    return this.params.confirm(u.id, c, key);
  }

  @Get('profile/:companyId')
  @RequirePerm('finance:voucher:view')
  profile(@Param('companyId', new ZodPipe(idParam)) id: string) {
    return this.profiles.get(id);
  }

  @Put('profile/:companyId')
  @RequirePerm('finance:settings')
  saveProfile(@CurrentUser() u: AuthUser, @Param('companyId', new ZodPipe(idParam)) id: string, @Body(new ZodPipe(profileSchema)) dto: z.infer<typeof profileSchema>) {
    return this.profiles.save(u.id, id, dto);
  }

  @Get('calendar')
  @RequirePerm('finance:voucher:view')
  cal(@Query(new ZodPipe(calendarQuery)) q: z.infer<typeof calendarQuery>) {
    return this.calendar.calendar(q.companyId);
  }

  @Post('filings')
  @RequirePerm('finance:settings')
  file(@CurrentUser() u: AuthUser, @Body(new ZodPipe(filingSchema)) dto: z.infer<typeof filingSchema>) {
    return this.calendar.file(u.id, dto);
  }

  @Delete('filings/:id')
  @RequirePerm('finance:settings')
  undo(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: string) {
    return this.calendar.undo(u.id, id);
  }

  // ---------------- 资本免税额 / 税务计算表 / 年度申报资料包 ----------------

  @Get('capital-classes')
  @RequirePerm('finance:voucher:view')
  classes() {
    return capitalClasses();
  }

  @Get('capital-allowance')
  @RequirePerm('finance:voucher:view')
  caGet(@Query(new ZodPipe(caQuerySchema)) q: z.infer<typeof caQuerySchema>) {
    return this.ca.get(q.companyId, q.fiscalYear);
  }

  @Post('capital-allowance/save')
  @RequirePerm('finance:settings')
  caSave(@CurrentUser() u: AuthUser, @Body(new ZodPipe(caBodySchema)) dto: z.infer<typeof caBodySchema>) {
    return this.ca.save(u.id, dto.companyId, dto.fiscalYear);
  }

  @Post('capital-allowance/finalize')
  @RequirePerm('finance:settings')
  caFinalize(@CurrentUser() u: AuthUser, @Body(new ZodPipe(caBodySchema)) dto: z.infer<typeof caBodySchema>) {
    return this.ca.finalize(u.id, dto.companyId, dto.fiscalYear);
  }

  @Post('capital-allowance/unfinalize')
  @RequirePerm('finance:settings')
  caUnfinalize(@CurrentUser() u: AuthUser, @Body(new ZodPipe(caBodySchema)) dto: z.infer<typeof caBodySchema>) {
    return this.ca.unfinalize(u.id, dto.companyId, dto.fiscalYear);
  }

  @Get('tax-computation')
  @RequirePerm('finance:voucher:view')
  compGet(@Query(new ZodPipe(caQuerySchema)) q: z.infer<typeof caQuerySchema>) {
    return this.comp.get(q.companyId, q.fiscalYear);
  }

  @Put('tax-computation')
  @RequirePerm('finance:settings')
  compSave(@CurrentUser() u: AuthUser, @Body(new ZodPipe(taxCompSaveSchema)) dto: z.infer<typeof taxCompSaveSchema>) {
    return this.comp.save(u.id, dto);
  }

  @Post('tax-computation/finalize')
  @RequirePerm('finance:settings')
  compFinalize(@CurrentUser() u: AuthUser, @Body(new ZodPipe(caBodySchema)) dto: z.infer<typeof caBodySchema>) {
    return this.comp.finalize(u.id, dto.companyId, dto.fiscalYear);
  }

  @Post('tax-computation/unfinalize')
  @RequirePerm('finance:settings')
  compUnfinalize(@CurrentUser() u: AuthUser, @Body(new ZodPipe(caBodySchema)) dto: z.infer<typeof caBodySchema>) {
    return this.comp.unfinalize(u.id, dto.companyId, dto.fiscalYear);
  }

  @Get('annual-pack')
  @RequirePerm('finance:voucher:view')
  async annualPack(@Query(new ZodPipe(caQuerySchema)) q: z.infer<typeof caQuerySchema>, @Res({ passthrough: true }) res: Response) {
    const buf = await this.pack.build(q.companyId, q.fiscalYear);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`年度申报资料包-FY${q.fiscalYear}.xlsx`)}`,
    });
    return new StreamableFile(buf);
  }
}
