#!/usr/bin/env bash
# 用法:bash scripts/backup.sh
# 备份数据库(pg_dump 自定义格式)+ 附件目录,按天数清理旧备份。
# 环境变量(可在 .env 配置;服务端调用时用服务自己的环境):
#   BACKUP_DIR        备份目录,默认 <项目>/backups
#   BACKUP_KEEP_DAYS  保留天数,默认 14
#   DATABASE_URL      要备份的库(库名、端口以它为准)
#   DB_CONTAINER      数据库容器名,默认 ai-erp-db;容器端口与 DATABASE_URL 一致时在容器里执行,否则用本机 pg_dump(见 lib-db.sh)
#   UPLOAD_DIR        附件目录,默认 <项目>/uploads
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
. "$ROOT/scripts/lib-db.sh"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
TS="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

DB_FILE="$BACKUP_DIR/db-$TS.dump"
db_pg_dump > "$DB_FILE.part"
mv "$DB_FILE.part" "$DB_FILE"   # 写完再改名,避免列表里出现半截文件
echo "数据库备份:$DB_FILE ($(du -h "$DB_FILE" | cut -f1))"

if [ -d "$UPLOAD_DIR" ] && [ -n "$(ls -A "$UPLOAD_DIR" 2>/dev/null)" ]; then
  FILES_FILE="$BACKUP_DIR/files-$TS.tar.gz"
  tar -czf "$FILES_FILE.part" -C "$UPLOAD_DIR" . && mv "$FILES_FILE.part" "$FILES_FILE"
  echo "附件备份:$FILES_FILE ($(du -h "$FILES_FILE" | cut -f1))"
fi

# 只清理本脚本生成的备份文件
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'db-*.dump' -o -name 'files-*.tar.gz' \) -mtime +"$KEEP_DAYS" -print -delete
