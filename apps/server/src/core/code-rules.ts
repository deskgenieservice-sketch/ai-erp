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

export const DEFAULT_CODE_RULES: CodeRule[] = [
  { key: 'project', nameZh: '项目编码', nameEn: 'Project code', prefix: 'PJ', datePart: 'yyyy', seqWidth: 4 },
  { key: 'contract', nameZh: '合同编码', nameEn: 'Contract code', prefix: 'CT', datePart: 'yyyy', seqWidth: 4 },
  { key: 'partner', nameZh: '往来单位编码', nameEn: 'Business partner code', prefix: 'BP', datePart: 'yyyy', seqWidth: 4 },
  { key: 'item', nameZh: '物料编码', nameEn: 'Item code', prefix: 'MT', datePart: 'yyyy', seqWidth: 4 },
  { key: 'warehouse', nameZh: '仓库编码', nameEn: 'Warehouse code', prefix: 'WH', datePart: 'none', seqWidth: 3 },
  { key: 'laborTeam', nameZh: '劳务班组编码', nameEn: 'Labour team code', prefix: 'LT', datePart: 'none', seqWidth: 3 },
  { key: 'equipment', nameZh: '机械设备编码', nameEn: 'Equipment code', prefix: 'EQ', datePart: 'none', seqWidth: 3 },
  { key: 'store', nameZh: '门店编码', nameEn: 'Store code', prefix: 'ST', datePart: 'none', seqWidth: 3 },
  { key: 'member', nameZh: '会员号', nameEn: 'Member number', prefix: 'VIP', datePart: 'yyyy', seqWidth: 5 },
  { key: 'vehicle', nameZh: '车辆编码', nameEn: 'Vehicle code', prefix: 'VH', datePart: 'none', seqWidth: 3 },
];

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
