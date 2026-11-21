#!/usr/bin/env bash
# 用法:bash scripts/db-up.sh   —— 启动开发用 PostgreSQL(带 pgvector,pgvector 已用于制度知识库的向量检索)
# 本机没有 docker compose 插件,所以直接用 docker run;有 compose 的环境可用 docker-compose.yml
set -euo pipefail
NAME=ai-erp-db
if docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then
  docker start "$NAME" >/dev/null
else
  docker run -d --name "$NAME" --restart unless-stopped \
    -e POSTGRES_USER=erp -e POSTGRES_PASSWORD=erp_dev_pwd -e POSTGRES_DB=ai_erp \
    -p 127.0.0.1:5433:5432 -v ai-erp-pgdata:/var/lib/postgresql/data \
    pgvector/pgvector:pg16 >/dev/null
fi
echo "等待数据库就绪..."
for i in $(seq 1 30); do
  docker exec "$NAME" pg_isready -U erp -d ai_erp >/dev/null 2>&1 && { echo "数据库已就绪:127.0.0.1:5433"; exit 0; }
  sleep 1
done
echo "数据库启动超时" >&2; exit 1
