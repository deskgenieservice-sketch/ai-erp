// ============================================================
// 账号(登录名)编码:7 位数字
//   - 普通员工:系统在 1000100–9999999 里随机分配一个未占用的号
//   - VIP 号段:7 位数的前 100 个号 1000000–1000099,只能由管理员手动指定(给 VIP 员工)
//   - 存量账号(如 admin、三员管理账号)不受影响,照常登录
// 用户管理新建、批量导入、入职办理开通账号三处共用,规则只在这里写一次
// ============================================================
import { randomInt } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';

export const VIP_MIN = 1_000_000;
export const VIP_MAX = 1_000_099;
const RANDOM_MIN = VIP_MAX + 1;
const RANDOM_MAX = 9_999_999;

type Db = Prisma.TransactionClient | { user: Prisma.TransactionClient['user'] };

export const isVipCode = (s: string) => /^\d{7}$/.test(s) && Number(s) >= VIP_MIN && Number(s) <= VIP_MAX;

/**
 * 分配账号:不指定则随机生成;指定则必须是 VIP 号段内且未占用。
 * 并发下两人抽到同一个号的概率极低,万一撞上由 username 唯一约束兜底(调用方按「账号已存在」报错)。
 */
export async function allocateUsername(db: Db, requested?: string | null): Promise<string> {
  const want = requested?.trim();
  if (want) {
    if (!isVipCode(want)) throw new BizException('iam.usernameNotVip', 400, { min: String(VIP_MIN), max: String(VIP_MAX) });
    if (await db.user.findUnique({ where: { username: want }, select: { id: true } })) throw new BizException('iam.usernameTaken');
    return want;
  }
  // 号段近 900 万个,随机几次必中空号;20 次都撞上说明号段快满了
  for (let i = 0; i < 20; i++) {
    const code = String(randomInt(RANDOM_MIN, RANDOM_MAX + 1));
    if (!(await db.user.findUnique({ where: { username: code }, select: { id: true } }))) return code;
  }
  throw new BizException('iam.usernameExhausted');
}

/** VIP 号段的占用情况:空闲的号与已用的号(含使用人) */
export async function vipCodes(db: Db) {
  const all = Array.from({ length: VIP_MAX - VIP_MIN + 1 }, (_, i) => String(VIP_MIN + i));
  const used = await db.user.findMany({ where: { username: { in: all } }, select: { username: true, nameZh: true, nameEn: true } });
  const usedSet = new Set(used.map((u) => u.username));
  return { free: all.filter((c) => !usedSet.has(c)), used: used.sort((a, b) => a.username.localeCompare(b.username)) };
}
