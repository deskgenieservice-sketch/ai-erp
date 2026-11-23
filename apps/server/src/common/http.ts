// 统一返回结构 / 业务异常 / 全局异常过滤器 / Zod 校验管道
import {
  ArgumentsHost, CallHandler, Catch, ExceptionFilter, ExecutionContext, HttpException,
  HttpStatus, Injectable, Logger, NestInterceptor, PipeTransform, StreamableFile,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { map, Observable } from 'rxjs';
import { z, ZodError, ZodType } from 'zod';
import { langFromHeader, t } from './i18n';

/** 统一返回:{ code: 0, message, data };出错时 code = HTTP 状态码 */
export interface ApiResult<T = unknown> {
  code: number;
  message: string;
  data: T;
}

/** 业务异常:用字典 key,由过滤器按请求语言翻译 */
export class BizException extends HttpException {
  constructor(
    public readonly key: string,
    status: number = HttpStatus.BAD_REQUEST,
    public readonly params?: Record<string, unknown>,
    public readonly details?: unknown,
  ) {
    super(key, status);
  }
}

@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<ApiResult | StreamableFile> {
    // 文件流(附件下载、导出、备份下载)原样返回,不包统一结构
    return next.handle().pipe(map((data) => (data instanceof StreamableFile ? data : { code: 0, message: 'ok', data: data ?? null })));
  }
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const lang = langFromHeader(req.headers['accept-language']);

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = t('common.serverError', lang);
    let data: unknown = null;

    if (exception instanceof BizException) {
      status = exception.getStatus();
      message = t(exception.key, lang, exception.params);
      data = exception.details ?? null;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      message = typeof body === 'string' ? body : ((body as { message?: string }).message ?? message);
      if (status === 401) message = t('auth.required', lang);
      if (status === 403) message = t('common.forbidden', lang);
      if (status === 404) message = t('common.notFound', lang);
    } else if ((exception as { type?: string })?.type === 'entity.too.large') {
      // 请求体超过上限(body-parser 抛出,不是 HttpException):给 413 和明确提示,不当成服务器故障
      status = HttpStatus.PAYLOAD_TOO_LARGE;
      message = t('common.tooLarge', lang);
    } else if ((exception as { type?: string })?.type === 'entity.parse.failed') {
      // JSON 格式坏了:是请求的问题,不是服务器故障
      status = HttpStatus.BAD_REQUEST;
      message = t('validation.failed', lang);
    } else {
      // 未知异常:记日志,不把内部细节暴露给前端
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }
    res.status(status).json({ code: status, message, data } satisfies ApiResult);
  }
}

/** 用法:@Body(new ZodPipe(schema)) dto: z.infer<typeof schema> */
export class ZodPipe<T extends ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.infer<T> {
    try {
      return this.schema.parse(value);
    } catch (e) {
      if (e instanceof ZodError) {
        throw new BizException('validation.failed', 400, undefined,
          e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      }
      throw e;
    }
  }
}

/** 分页参数 */
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});
