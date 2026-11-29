import { config } from 'dotenv';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
// 统一读仓库根目录的 .env
config({ path: resolve(__dirname, '../../../.env') });

import 'reflect-metadata';
// 行业包清单必须在应用其他代码之前加载(见 core/load-packs.ts)
import './core/load-packs';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { requestContext } from './core/request-context';

async function bootstrap() {
  if (!process.env.JWT_SECRET) throw new Error('缺少环境变量 JWT_SECRET,请检查 .env');
  if (process.env.NODE_ENV === 'production' && process.env.JWT_SECRET === 'change-me-in-production') {
    throw new Error('生产环境必须修改 JWT_SECRET');
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // 请求上下文(当前公司)要先于守卫建立
  app.use(requestContext);
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  // 生产环境:同一个进程直接提供前端页面(apps/web 构建产物),不再需要单独的前端服务;非 /api 的页面请求都回到 index.html(前端路由)
  const webDist = resolve(process.env.WEB_DIST || join(__dirname, '../../web/dist'));
  if (existsSync(join(webDist, 'index.html'))) {
    app.useStaticAssets(webDist, { index: false, maxAge: '7d', setHeaders: (res, path) => { if (path.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); } });
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path === '/api') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(webDist, 'index.html'));
    });
    Logger.log(`前端页面:${webDist}`, 'Bootstrap');
  }
  const port = Number(process.env.PORT ?? 3100);
  // 默认只监听本机;放到服务器上由反向代理(HTTPS)转发,或容器内设 HOST=0.0.0.0
  const host = process.env.HOST || '127.0.0.1';
  await app.listen(port, host);
  Logger.log(`AI-ERP server: http://${host}:${port}/api`, 'Bootstrap');
}
void bootstrap();
