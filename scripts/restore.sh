#!/usr/bin/env bash
# 用法:bash scripts/restore.sh backups/db-20261119-020000.dump [backups/files-20261119-020000.tar.gz]
# 恢复会覆盖当前数据库,执行前务必先 bash scripts/backup.sh 留一份现状。
# 恢复期间请停止 server,恢复完成后重启。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$ROOT/.env" ] && set -a && . "$ROOT/.env" && set +a
DB_FILE="${1:?请指定数据库备份文件}"
FILES_FILE="${2:-}"
DB_CONTAINER="${DB_CONTAINER:-ai-erp-db}"
UPLOAD_DIR="${UPLOAD_DIR:-$ROOT/uploads}"
[ -f "$DB_FILE" ] || { echo "文件不存在:$DB_FILE" >&2; exit 1; }

echo "⚠️  即将用 $DB_FILE 覆盖当前数据库。"
read -r -p "确认请输入 RESTORE: " answer
[ "$answer" = "RESTORE" ] || { echo "已取消"; exit 1; }

if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$DB_CONTAINER"; then
  docker exec -i "$DB_CONTAINER" sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < "$DB_FILE"
else
  pg_restore -d "${DATABASE_URL%%\?*}" --clean --if-exists --no-owner "$DB_FILE"
fi
echo "数据库已恢复"

if [ -n "$FILES_FILE" ]; then
  mkdir -p "$UPLOAD_DIR"
  tar -xzf "$FILES_FILE" -C "$UPLOAD_DIR"
  echo "附件已恢复到 $UPLOAD_DIR"
fi
