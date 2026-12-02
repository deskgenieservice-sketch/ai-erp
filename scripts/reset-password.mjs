// 命令行重置登录密码(谁都登不进系统时用;平时请用「用户管理 → 重置密码」)
// 用法:node scripts/reset-password.mjs [用户名,默认 admin] [新临时密码,不填随机生成]
//   例:node scripts/reset-password.mjs                 → admin,随机临时密码
//       node scripts/reset-password.mjs admin Temp@2026a
// 效果同网页「重置密码」:首次登录强制改密、清零失败次数并解锁、原有登录全部失效;记审计 cli.reset_password。
// 目标库:DATABASE_URL 环境变量;没设置时读项目根目录 .env(与 scripts/lib-db.sh 一致)。
import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = join(ROOT, 'apps/server');
const req = createRequire(join(SERVER, 'package.json'));

if (!process.env.DATABASE_URL && existsSync(join(ROOT, '.env'))) req('dotenv').config({ path: join(ROOT, '.env'), quiet: true });
if (!process.env.DATABASE_URL) { console.error('未设置 DATABASE_URL'); process.exit(1); }

const username = process.argv[2] || 'admin';
let plain = process.argv[3];
if (plain && !(plain.length >= 8 && /[A-Za-z]/.test(plain) && /\d/.test(plain))) {
  console.error('密码至少 8 位,且同时包含字母和数字');
  process.exit(2);
}
if (!plain) {
  // 与系统临时密码同规则:6 个字母(去掉易混的 I l O o)+ 2 个数字
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  plain = Array.from({ length: 6 }, () => letters[randomInt(letters.length)]).join('') + digits[randomInt(digits.length)] + digits[randomInt(digits.length)];
}

const bcrypt = req('bcryptjs');
const { PrismaClient } = req('@prisma/client');
const db = new PrismaClient();
try {
  const user = await db.user.findUnique({ where: { username }, select: { id: true, isActive: true } });
  if (!user) { console.error(`用户不存在:${username}`); process.exit(1); }
  await db.user.update({
    where: { id: user.id },
    data: { passwordHash: await bcrypt.hash(plain, 10), mustChangePwd: true, failedLogins: 0, lockedUntil: null, tokenVersion: { increment: 1 } },
  });
  await db.auditLog.create({ data: { userId: user.id, action: 'cli.reset_password', target: `user:${user.id}` } });
  const dbName = process.env.DATABASE_URL.split('?')[0].split('/').pop();
  console.log(`已重置(库 ${dbName}):账号 ${username},临时密码 ${plain}(登录后须修改)`);
  if (!user.isActive) console.log('⚠️ 该账号是停用状态,需要另一位管理员在「用户管理」里启用');
} finally {
  await db.$disconnect();
}
