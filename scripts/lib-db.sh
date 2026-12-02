#!/usr/bin/env bash
# 数据库命令公共函数(backup.sh、restore.sh、factory-reset.sh 引用,不单独执行)
# 目标库以 DATABASE_URL 为准(库名、端口):
#   数据库容器 DB_CONTAINER(默认 ai-erp-db)在跑、且它映射出来的端口与 DATABASE_URL 一致 → 在容器里执行(本机可不装客户端),库名取 DATABASE_URL 的;
#   否则用本机客户端直连 DATABASE_URL。
#   (原来容器模式固定用容器默认库 POSTGRES_DB:同一容器里的另一个库(如单机版 ai_erp_solo)备份 / 还原会落到主库上)
# 调用方先设 ROOT;.env 只在 DATABASE_URL 没设置时加载(服务端调用时用服务自己的环境,不被 .env 覆盖)。

if [ -z "${DATABASE_URL:-}" ] && [ -f "$ROOT/.env" ]; then
  set -a; . "$ROOT/.env"; set +a
fi
[ -n "${DATABASE_URL:-}" ] || { echo "未设置 DATABASE_URL" >&2; exit 1; }

DB_CONTAINER="${DB_CONTAINER:-ai-erp-db}"
UPLOAD_DIR="${UPLOAD_DIR:-$ROOT/uploads}"
DB_URL="${DATABASE_URL%%\?*}"
DB_NAME="${DB_URL##*/}"
DB_PORT="$(printf '%s' "$DB_URL" | sed -nE 's#^[^/]*//[^/]*:([0-9]+)/.*#\1#p')"
DB_PORT="${DB_PORT:-5432}"
# 等锁最多 60 秒(服务在跑时,正在执行的查询会短暂占锁),超时报错而不是一直挂着
export PGOPTIONS="${PGOPTIONS:--c lock_timeout=60s}"

USE_CONTAINER=0
if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$DB_CONTAINER" \
  && docker port "$DB_CONTAINER" 5432/tcp 2>/dev/null | grep -qE ":${DB_PORT}\$"; then
  USE_CONTAINER=1
fi

# 在容器里执行命令:$1 是要执行的命令名,后面是参数;连接用容器的 POSTGRES_USER + DATABASE_URL 的库名
_in_db_container() {
  docker exec -i -e PGOPTIONS="$PGOPTIONS" -e PGDATABASE="$DB_NAME" "$DB_CONTAINER" sh -c 'cmd="$1"; shift; exec "$cmd" -U "$POSTGRES_USER" "$@"' _ "$@"
}

# 执行 SQL(从标准输入读),出错即停
db_psql() {
  if [ "$USE_CONTAINER" = 1 ]; then _in_db_container psql -q -v ON_ERROR_STOP=1 -d "$DB_NAME"
  else psql -q -v ON_ERROR_STOP=1 "$DB_URL"; fi
}

# 导出(自定义格式)到标准输出
db_pg_dump() {
  if [ "$USE_CONTAINER" = 1 ]; then _in_db_container pg_dump -d "$DB_NAME" -Fc
  else pg_dump "$DB_URL" -Fc; fi
}

# pg_restore,备份文件从标准输入读;额外参数原样传入
db_pg_restore() {
  if [ "$USE_CONTAINER" = 1 ]; then _in_db_container pg_restore -d "$DB_NAME" "$@"
  else pg_restore -d "$DB_URL" "$@"; fi
}

# 校验是不是 pg_dump 自定义格式的完整文件(只读,不碰数据库)
db_check_dump() {
  if [ "$USE_CONTAINER" = 1 ]; then docker exec -i "$DB_CONTAINER" pg_restore --list < "$1" > /dev/null
  else pg_restore --list "$1" > /dev/null; fi
}

# 清空业务数据:删掉 public schema 再建回(表、扩展、迁移记录一起清掉)
db_wipe() {
  printf 'DROP SCHEMA IF EXISTS public CASCADE;\nCREATE SCHEMA public;\n' | db_psql
}

# 执行尚未执行的数据库迁移(还原旧版本备份后把表结构补到当前版本)
db_migrate() {
  (cd "$ROOT/apps/server" && DATABASE_URL="$DATABASE_URL" npx prisma migrate deploy)
}
