#!/usr/bin/env bash
# 用法:bash scripts/factory-reset.sh
# 清空到出厂状态:删光全部业务数据 → 建表 → 初始化(seed --prod:科目、币种、角色、编码规则等基础配置 + admin 账号),
# 登录后重新走「开通引导」。附件目录不动(变成孤立附件,可在数据维护台清理)。
# 执行前务必先 bash scripts/backup.sh(网页「数据维护台 → 清空到出厂」会自动先备份,失败自动回滚)。
# 环境变量:RESET_YES=1 跳过确认(网页用);INIT_ADMIN_PASSWORD admin 初始密码(不填随机生成并打印,首次登录须修改)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
. "$ROOT/scripts/lib-db.sh"

if [ "${RESET_YES:-}" != "1" ]; then
  echo "⚠️  即将删除数据库 $DB_NAME(端口 $DB_PORT)的全部业务数据,恢复到刚安装的状态。"
  read -r -p "确认请输入 RESET: " answer
  [ "$answer" = "RESET" ] || { echo "已取消"; exit 1; }
fi

db_wipe
db_migrate
(cd "$ROOT/apps/server" && npx tsx prisma/seed.ts --prod)
echo "已恢复到出厂状态"
