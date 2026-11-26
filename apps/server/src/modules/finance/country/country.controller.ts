// 国家包接口:参数 / 公司税务档案 / 税务日历与申报标记。读 finance:voucher:view,改 finance:settings
import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../../common/auth';
import { ZodPipe } from '../../../common/http';
import { countryPacks } from './registry';
import { CountryParamService } from './params.service';
import { CompanyTaxProfileService, profileSchema } from './profile.service';
import { filingSchema, TaxCalendarService } from './calendar.service';

const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/);
const paramKey = z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9_]+$/);
const idParam = z.string().min(1).max(40);
const paramBody = z.object({ value: z.union([z.number(), z.boolean(), z.string()]), note: z.string().trim().max(300).optional() });
const calendarQuery = z.object({ companyId: idParam.optional() });

@Controller('finance/country')
export class CountryController {
  constructor(private readonly params: CountryParamService, private readonly profiles: CompanyTaxProfileService, private readonly calendar: TaxCalendarService) {}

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
}
