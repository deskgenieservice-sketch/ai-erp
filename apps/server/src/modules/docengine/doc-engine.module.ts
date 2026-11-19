// 通用单据引擎:接口 /biz/:docType/*
import { Body, Controller, Delete, Get, Global, Headers, Module, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/auth';
import { langFromHeader } from '../../common/i18n';
import { ZodPipe } from '../../common/http';
import { FieldPermsService } from '../../core/field-perms';
import { WorkflowModule } from '../workflow/workflow.module';
import { DocEngineService, listQuery } from './doc-engine.service';

const submitSchema = z.object({ ccUserIds: z.array(z.string().max(40)).max(20).default([]) }).default({ ccUserIds: [] });

@Controller('biz/:docType')
class DocEngineController {
  constructor(private readonly engine: DocEngineService, private readonly fieldPerms: FieldPermsService) {}

  @Get('meta')
  async meta(@CurrentUser() u: AuthUser, @Param('docType') docType: string) {
    return this.engine.meta(this.engine.def(docType), u, await this.fieldPerms.forUser(u));
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.engine.list(this.engine.def(docType), u, q);
  }

  @Get('export')
  async export(
    @CurrentUser() u: AuthUser, @Param('docType') docType: string, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>,
    @Headers('accept-language') al: string, @Res({ passthrough: true }) res: Response,
  ) {
    const def = this.engine.def(docType);
    const buf = await this.engine.exportExcel(def, u, q, langFromHeader(al));
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${def.nameZh}-${new Date().toISOString().slice(0, 10)}.xlsx`)}`,
    });
    return new StreamableFile(buf);
  }

  @Get('defaults')
  defaults(@CurrentUser() u: AuthUser, @Param('docType') docType: string) {
    return this.engine.defaults(this.engine.def(docType), u);
  }

  @Get(':id')
  detail(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string) {
    return this.engine.detail(this.engine.def(docType), u, id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Body() body: unknown) {
    return this.engine.create(this.engine.def(docType), u, body);
  }

  @Put(':id')
  update(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string, @Body() body: unknown) {
    return this.engine.update(this.engine.def(docType), u, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string) {
    return this.engine.remove(this.engine.def(docType), u, id);
  }

  @Post(':id/submit')
  submit(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string, @Body(new ZodPipe(submitSchema)) dto: z.infer<typeof submitSchema>) {
    return this.engine.submit(this.engine.def(docType), u, id, dto.ccUserIds);
  }

  @Post(':id/withdraw')
  withdraw(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string) {
    return this.engine.withdraw(this.engine.def(docType), u, id);
  }

  @Post(':id/push/:target')
  push(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Param('id') id: string, @Param('target') target: string) {
    return this.engine.push(this.engine.def(docType), u, id, target);
  }
}

@Global()
@Module({ imports: [WorkflowModule], controllers: [DocEngineController], providers: [DocEngineService], exports: [DocEngineService] })
export class DocEngineModule {}
