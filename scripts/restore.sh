#!/usr/bin/env bash
# 用法:bash scripts/restore.sh backups/db-20261119-020000.dump [backups/files-20261119-020000.tar.gz]
# 用备份覆盖当前数据库:先校验备份文件 → 清空数据库 → 单事务导入(导入失败则库里什么都没有,用之前的备份再还原一次即可)
#   → 执行数据库迁移(旧版本的备份补到当前表结构)。附件包会解压到附件目录(只增不删)。
# 执行前务必先 bash scripts/backup.sh 留一份现状(网页「数据维护台 → 还原」会自动先备份,失败自动回滚)。
# 命令行执行时建议先停 server,完成后重启。
# 环境变量:RESTORE_YES=1 跳过确认(网页还原用);DB_CONTAINER、UPLOAD_DIR、DATABASE_URL 同 backup.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
. "$ROOT/scripts/lib-db.sh"
DB_FILE="${1:?请指定数据库备份文件}"
FILES_FILE="${2:-}"
[ -f "$DB_FILE" ] || { echo "文件不存在:$DB_FILE" >&2; exit 1; }
[ -z "$FILES_FILE" ] || [ -f "$FILES_FILE" ] || { echo "文件不存在:$FILES_FILE" >&2; exit 1; }

db_check_dump "$DB_FILE" || { echo "不是有效的数据库备份文件:$DB_FILE" >&2; exit 1; }
if [ -n "$FILES_FILE" ]; then
  tar -tzf "$FILES_FILE" > /dev/null || { echo "附件包损坏:$FILES_FILE" >&2; exit 1; }
fi

if [ "${RESTORE_YES:-}" != "1" ]; then
  echo "⚠️  即将用 $DB_FILE 覆盖数据库 $DB_NAME(端口 $DB_PORT)。"
  read -r -p "确认请输入 RESTORE: " answer
  [ "$answer" = "RESTORE" ] || { echo "已取消"; exit 1; }
fi

db_wipe
db_pg_restore --no-owner --single-transaction --exit-on-error < "$DB_FILE"
echo "数据库已恢复"
db_migrate
echo "表结构已更新到当前版本"

if [ -n "$FILES_FILE" ]; then
  mkdir -p "$UPLOAD_DIR"
  tar -xzf "$FILES_FILE" -C "$UPLOAD_DIR"
  echo "附件已恢复到 $UPLOAD_DIR"
fi
