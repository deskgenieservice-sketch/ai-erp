// 自然语言查数:问题 → 查询描述(大模型)→ 白名单编译的只读 SQL → 表格 / 图表
import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { AskService } from './ask.service';

const askSchema = z.object({ question: z.string().trim().min(2).max(500) });

@Controller('ask')
class AskController {
  constructor(private readonly ask: AskService) {}

  /** 可查询的数据集与字段(按本人权限) */
  @Get('catalog')
  @RequirePerm('ask:use')
  catalog(@CurrentUser() u: AuthUser) {
    return this.ask.catalog(u);
  }

  /** 自然语言提问 */
  @Post('query')
  @RequirePerm('ask:use')
  query(@CurrentUser() u: AuthUser, @Body(new ZodPipe(askSchema)) dto: z.infer<typeof askSchema>) {
    return this.ask.ask(u, dto.question);
  }

  /** 直接按查询描述执行(界面上调整条件后重查,不经过大模型) */
  @Post('run')
  @RequirePerm('ask:use')
  run(@CurrentUser() u: AuthUser, @Body() body: { spec?: unknown; question?: string }) {
    return this.ask.run(u, body?.spec, typeof body?.question === 'string' ? body.question.slice(0, 500) : undefined);
  }
}

@Module({ controllers: [AskController], providers: [AskService] })
export class AskModule {}
