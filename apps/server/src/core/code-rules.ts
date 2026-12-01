// ============================================================
// 编码规则:全系统统一的编码生成
//   项目 PJ20260001 / 合同 CT20260001 / 往来单位 BP20260001 / 物料 MT20260001 / 仓库 WH001
//   业务单据 前缀 + yyyyMMdd + 4 位流水(如 BX202611190001)
// 规则(前缀、日期段、流水位数)存在系统设置 codeRules 里,管理员可改;未配置的用下面的默认值。
// 写成普通函数:单据定义的审批回调里只有事务客户端,也能直接调用。
// ============================================================
import { Prisma } from '@prisma/client';
import type { Db } from '../common/prisma';

export type DatePart = 'yyyy' | 'yyyyMM' | 'yyyyMMdd' | 'none';

export interface CodeRule {
  key: string;
  nameZh: string;
  nameEn: string;
  prefix: string;
  datePart: DatePart;
  seqWidth: number;
}

/** 默认规则的排序位置:核心规则按书写顺序,行业规则按注册时给的 sort */
const ORDER = new Map<string, number>();
export const DEFAULT_CODE_RULES: CodeRule[] = [
  { key: 'project', nameZh: '项目编码', nameEn: 'Project code', prefix: 'PJ', datePart: 'yyyy', seqWidth: 4 },
  { key: 'contract', nameZh: '合同编码', nameEn: 'Contract code', prefix: 'CT', datePart: 'yyyy', seqWidth: 4 },
  { key: 'partner', nameZh: '往来单位编码', nameEn: 'Business partner code', prefix: 'BP', datePart: 'yyyy', seqWidth: 4 },
  { key: 'item', nameZh: '物料编码', nameEn: 'Item code', prefix: 'MT', datePart: 'yyyy', seqWidth: 4 },
  { key: 'warehouse', nameZh: '仓库编码', nameEn: 'Warehouse code', prefix: 'WH', datePart: 'none', seqWidth: 3 },
  // 部门编码:新建部门不填编码时按此生成(开通引导推荐的部门用模板里的 GMO / FIN 等);岗位编码随部门 = 部门编码-01
  { key: 'dept', nameZh: '部门编码', nameEn: 'Department code', prefix: 'DP', datePart: 'none', seqWidth: 3 },
];
DEFAULT_CODE_RULES.forEach((r, i) => ORDER.set(r.key, i * 10));

/** 行业包注册自己的编码规则(班组 / 设备 / 门店 / 会员 / 车辆等);sort 是在默认规则里的位置(核心规则依次为 0、10、20…),重复注册报错 */
export function registerCodeRule(rule: CodeRule, sort: number) {
  if (DEFAULT_CODE_RULES.some((r) => r.key === rule.key)) throw new Error(`code rule already registered: ${rule.key}`);
  ORDER.set(rule.key, sort);
  DEFAULT_CODE_RULES.push(rule);
  DEFAULT_CODE_RULES.sort((a, b) => (ORDER.get(a.key) ?? 0) - (ORDER.get(b.key) ?? 0));
}

/** 业务单据的默认规则:前缀取单据定义,日期段按日 */
export function docRule(prefix: string): CodeRule {
  return { key: `doc:${prefix}`, nameZh: `单据编号 ${prefix}`, nameEn: `Document no. ${prefix}`, prefix, datePart: 'yyyyMMdd', seqWidth: 4 };
}

/** 读取规则:系统设置覆盖默认值 */
export async function getCodeRule(db: Db, key: string, fallback?: CodeRule): Promise<CodeRule> {
  const base = DEFAULT_CODE_RULES.find((r) => r.key === key) ?? fallback;
  if (!base) throw new Error(`unknown code rule: ${key}`);
  const setting = await db.setting.findUnique({ where: { key: 'codeRules' } });
  const override = ((setting?.value ?? {}) as Record<string, Partial<CodeRule>>)[key];
  return { ...base, ...(override ?? {}), key };
}

function datePart(part: DatePart, d: Date): string {
  const y = String(d.getFullYear());
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return part === 'yyyy' ? y : part === 'yyyyMM' ? `${y}${m}` : part === 'yyyyMMdd' ? `${y}${m}${day}` : '';
}

/** 生成编码:同一「前缀 + 日期段」共用一个流水,并发首次创建撞唯一约束时重试 */
export async function generateCode(db: Db, key: string, date = new Date(), fallback?: CodeRule): Promise<string> {
  const rule = await getCodeRule(db, key, fallback);
  const head = `${rule.prefix}${datePart(rule.datePart, date)}`;
  for (let attempt = 0; ; attempt++) {
    try {
      const row = await db.docSequence.upsert({ where: { key: head }, create: { key: head, value: 1 }, update: { value: { increment: 1 } } });
      return `${head}${String(row.value).padStart(rule.seqWidth, '0')}`;
    } catch (e) {
      if (attempt < 2 && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
      throw e;
    }
  }
}
