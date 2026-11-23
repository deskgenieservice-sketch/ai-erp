# AI-ERP 生产镜像:一个容器同时提供接口与前端页面(端口 3100),数据库用 docker-compose.prod.yml 里的 PostgreSQL(pgvector)
# 构建:docker build -t ai-erp .     运行:见 docs/DEPLOY.md
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter server exec prisma generate \
 && pnpm --filter web build \
 && pnpm --filter server build

FROM node:22-bookworm-slim
# pg_dump 用于定时备份(scripts/backup.sh 在没有数据库容器时直接连 DATABASE_URL)
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client ca-certificates \
 && rm -rf /var/lib/apt/lists/* && corepack enable
WORKDIR /app
COPY --from=build /app /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3100 WEB_DIST=/app/apps/web/dist UPLOAD_DIR=/data/uploads BACKUP_DIR=/data/backups
VOLUME ["/data"]
EXPOSE 3100
# 启动前自动执行数据库迁移(只执行未执行过的,不会删数据)
CMD ["sh", "-c", "cd apps/server && npx prisma migrate deploy && cd /app && node apps/server/dist/main.js"]
