import { config } from 'dotenv';
import { resolve } from 'node:path';
// 统一读仓库根目录的 .env
config({ path: resolve(__dirname, '../../../.env') });

import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { requestContext } from './core/request-context';

async function bootstrap() {
  if (!process.env.JWT_SECRET) throw new Error('缺少环境变量 JWT_SECRET,请检查 .env');
  if (process.env.NODE_ENV === 'production' && process.env.JWT_SECRET === 'change-me-in-production') {
    throw new Error('生产环境必须修改 JWT_SECRET');
  }
  const app = await NestFactory.create(AppModule);
  // 请求上下文(当前公司)要先于守卫建立
  app.use(requestContext);
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3100);
  await app.listen(port, '127.0.0.1');
  Logger.log(`AI-ERP server: http://127.0.0.1:${port}/api`, 'Bootstrap');
}
void bootstrap();
