// ============================================================
// 审核核对(ReviewFact)公共片段:格式化、比例分级、往来单位风险
// 各业务模块的 *.review.ts 用这里的工具拼核对结果,规则本身写在业务模块里
// ============================================================
import { Prisma } from '@prisma/client';
import { bizTodayDate } from '../../core/biz-date';
import type { ReviewFact } from './doc-def';

type Db = Prisma.TransactionClient;
export const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));

/** 金额:千分位两位小数,带币种 */
export function money(v: Prisma.Decimal | number, currency?: unknown) {
  const s = Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${currency} ${s}` : s;
}

/** 百分比(一位小数);分母为 0 返回 null */
export function pct(part: Prisma.Decimal, whole: Prisma.Decimal): number | null {
  if (whole.lte(0)) return null;
  return Math.round(part.div(whole).mul(1000).toNumber()) / 10;
}

export const risk = (zh: string, en: string, m = false): ReviewFact => ({ level: 'risk', zh, en, ...(m ? { money: true } : {}) });
export const warn = (zh: string, en: string, m = false): ReviewFact => ({ level: 'warn', zh, en, ...(m ? { money: true } : {}) });
export const ok = (zh: string, en: string, m = false): ReviewFact => ({ level: 'ok', zh, en, ...(m ? { money: true } : {}) });

/**
 * 累计执行占上限的比例分级:超过 100% 红,超过 warnAt% 黄,否则绿
 * label 如「累计计量(含本单)」,capLabel 如「合同额」
 */
export function ratioFact(
  done: Prisma.Decimal, cap: Prisma.Decimal, currency: unknown,
  label: { zh: string; en: string }, capLabel: { zh: string; en: string }, warnAt = 90,
): ReviewFact | null {
  const p = pct(done, cap);
  if (p === null) return null;
  const zh = `${label.zh} ${money(done, currency)},占${capLabel.zh} ${money(cap, currency)} 的 ${p}%`;
  const en = `${label.en} ${money(done, currency)} = ${p}% of ${capLabel.en} ${money(cap, currency)}`;
  if (p > 100) return risk(`${zh},已超出`, `${en} — exceeded`, true);
  if (p > warnAt) return warn(`${zh},接近上限`, `${en} — close to the limit`, true);
  return ok(zh, en, true);
}

/** 往来单位风险:黑名单 / 高风险 / 关注 / 资质过期(正常且资质有效时不出结果,避免刷屏) */
export async function partnerFacts(db: Db, partnerId: unknown, role: { zh: string; en: string }): Promise<ReviewFact[]> {
  if (!partnerId) return [];
  const p = await db.partner.findUnique({ where: { id: String(partnerId) }, select: { nameZh: true, nameEn: true, riskLevel: true, qualificationExpiry: true, creditNote: true } });
  if (!p) return [];
  const out: ReviewFact[] = [];
  const note = p.creditNote ? `(${p.creditNote.slice(0, 60)})` : '';
  if (p.riskLevel === 'blacklist') out.push(risk(`${role.zh}「${p.nameZh}」在黑名单中${note}`, `${role.en} "${p.nameEn}" is blacklisted${note}`));
  else if (p.riskLevel === 'high') out.push(risk(`${role.zh}「${p.nameZh}」风险等级为高${note}`, `${role.en} "${p.nameEn}" is rated high risk${note}`));
  else if (p.riskLevel === 'watch') out.push(warn(`${role.zh}「${p.nameZh}」在关注名单中${note}`, `${role.en} "${p.nameEn}" is on the watch list${note}`));
  if (p.qualificationExpiry && p.qualificationExpiry < bizTodayDate()) {
    const d = p.qualificationExpiry.toISOString().slice(0, 10);
    out.push(warn(`${role.zh}「${p.nameZh}」资质已于 ${d} 过期`, `${role.en} "${p.nameEn}" qualification expired on ${d}`));
  }
  return out;
}

/** 有效状态:已审批 + 审批中(审批中的也会占用额度,单独提示) */
export const LIVE = ['approved', 'approving'];
