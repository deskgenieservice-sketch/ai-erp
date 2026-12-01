// ============================================================
// 部门 / 岗位 / 人员录入从简:英文名选填、编码可不填
//   英文名没填 = 存中文名(界面 pickName 本来也会回退;存一份是让导出、通知等直接读 nameEn 的地方也有值)。
//   只用于组织与人员;项目、往来单位、合同仍要求双语(海外业务给国内集团汇总用)。
//   编码不填:部门按编码规则 'dept'(默认 DP001,后台「编码规则」可改),岗位 = 部门编码-01、-02…
// ============================================================
import { z } from 'zod';
import type { Db } from '../common/prisma';
import { generateCode } from './code-rules';

/** 英文名字段:选填,最长 max */
export const optNameEn = (max: number) => z.string().trim().max(max).optional().default('');

/** 编码字段:选填(空 = 自动生成),填了须是字母数字与 _ . - */
export const optCode = z.string().trim().max(40).regex(/^[A-Za-z0-9_.-]*$/, 'letters, digits, _ . -').optional().default('');

/**
 * 英文名为空时用中文名。修改时传 before:原英文名就是自动跟中文名的(两者相同)、这次表单又原样带回,
 * 则继续跟新中文名走,免得只改中文名后英文界面还显示旧名字。
 */
export function fillNameEn<T extends { nameZh: string; nameEn?: string | null }>(d: T, before?: { nameZh: string; nameEn: string } | null): T & { nameEn: string } {
  const en = d.nameEn?.trim();
  const following = !!before && before.nameEn === before.nameZh && en === before.nameEn;
  return { ...d, nameEn: (following ? '' : en) || d.nameZh };
}

/** 新部门编码:按编码规则取号,撞上已有组织编码(手工建过同号)就继续往下取 */
export async function newDeptCode(db: Db): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const c = await generateCode(db, 'dept');
    if (!await db.org.findUnique({ where: { code: c }, select: { id: true } })) return c;
  }
  throw new Error('dept code rule exhausted');
}

/** 新岗位编码:部门编码-两位序号,取第一个没被占用的;taken 是本批已经分配、还没写库的编码 */
export async function newPositionCode(db: Db, deptCode: string, taken: Set<string> = new Set()): Promise<string> {
  const used = new Set((await db.position.findMany({ where: { code: { startsWith: `${deptCode}-` } }, select: { code: true } })).map((p) => p.code));
  for (let k = 1; k < 1000; k++) {
    const c = `${deptCode}-${String(k).padStart(2, '0')}`;
    if (!used.has(c) && !taken.has(c)) { taken.add(c); return c; }
  }
  throw new Error(`position code exhausted for ${deptCode}`);
}
