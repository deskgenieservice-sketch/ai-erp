// ============================================================
// 税务日历:按国家包的截止日规则,为每家有国家包的公司列出「上期起 + 未来 3 个月」的申报事项
//   状态:已申报(TaxFiling)/ 未到期 / 即将到期(距截止日 ≤ 财务设置 alerts.taxDueDays)/ 逾期
//   申报记录只是标记:不阻断任何业务流程,也不校验发票;标记后预警自动关闭。
//   预警(alerts.ts 的 tax_deadline 规则)用 collectCandidates():即将到期 warn、逾期 critical、已申报不出候选。
// ponytail: 年度事项只回看 366 天(更早未申报的不再提示);要补报更早年度时,先在「标记已申报」里补记录或放宽 ANNUAL_LOOKBACK_DAYS。
// ponytail: 截止日遇周末 / 公共假日不顺延(各国顺延规则不一),按法定日期原样提示;要顺延时在 DeadlineDef.rule 里加节假日表。
// ============================================================
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { BizException } from '../../../common/http';
import { PrismaService } from '../../../common/prisma';
import { bizToday } from '../../../core/biz-date';
import { AuditService } from '../../../core/core.module';
import { companyBookWhere } from '../../../core/request-context';
import { VoucherService } from '../voucher.service';
import { CompanyTaxProfileService } from './profile.service';
import { countryPack } from './registry';
import type { DeadlineDef } from './types';

export type FilingStatus = 'filed' | 'upcoming' | 'due_soon' | 'overdue';

export interface CalendarItem {
  companyId: string; item: string; nameZh: string; nameEn: string; freq: 'monthly' | 'annual'; period: string; dueDate: string;
  status: FilingStatus; daysLeft: number;
  filing: { id: string; filedAt: Date; filedBy: string | null; reference: string | null; note: string | null } | null;
}

export interface TaxCandidate {
  key: string; level: 'warn' | 'critical'; companyId: string; title: string; content: string; data: Record<string, unknown>;
  /** 预警文字的多语言词条与参数(见 alerts.ts AlertI18n) */
  i18n: { t: string; c: string; p: Record<string, unknown> };
}

const HORIZON_MONTHS = 3;
const ANNUAL_LOOKBACK_DAYS = 366;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const FY_RE = /^FY\d{4}$/;

export const filingSchema = z.object({
  companyId: z.string().min(1).max(40),
  item: z.string().trim().min(1).max(40),
  period: z.string().trim().regex(/^(\d{4}-(0[1-9]|1[0-2])|FY\d{4})$/),
  reference: z.string().trim().max(100).nullish().transform((v) => v || null),
  note: z.string().trim().max(500).nullish().transform((v) => v || null),
});

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const dayNum = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
const addMonths = (period: string, n: number) => {
  const [y, m] = period.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};

@Injectable()
export class TaxCalendarService {
  constructor(
    private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly vouchers: VoucherService,
    private readonly profiles: CompanyTaxProfileService,
  ) {}

  /** 某频率下要列的期间:月度 = 上期起到截止日落在窗口内;年度 = 近三个财年标签 */
  private periods(def: DeadlineDef, today: string) {
    const cur = today.slice(0, 7);
    if (def.freq === 'monthly') return Array.from({ length: HORIZON_MONTHS + 2 }, (_, i) => addMonths(cur, i - 1));
    const y = Number(today.slice(0, 4));
    return [y - 2, y - 1, y, y + 1].map((x) => `FY${x}`);
  }

  private status(due: string, filed: boolean, today: string, soonDays: number): { status: FilingStatus; daysLeft: number } {
    const daysLeft = dayNum(due) - dayNum(today);
    if (filed) return { status: 'filed', daysLeft };
    if (daysLeft < 0) return { status: 'overdue', daysLeft };
    return { status: daysLeft <= soonDays ? 'due_soon' : 'upcoming', daysLeft };
  }

  /** 单家公司的日历;没有国家包或档案 / 注册国家未设置时 items 为空 */
  async forCompany(companyId: string, today = bizToday()) {
    const org = await this.profiles.company(companyId);
    const soonDays = (await this.vouchers.settings()).alerts.taxDueDays;
    const base = { companyId, nameZh: org.nameZh, nameEn: org.nameEn, country: null as string | null, packAvailable: false, items: [] as CalendarItem[] };
    const c = await this.profiles.context(companyId);
    const pack = countryPack(c?.country);
    if (!c || !pack) return base;

    const horizonDate = new Date(`${today}T00:00:00Z`);
    horizonDate.setUTCMonth(horizonDate.getUTCMonth() + HORIZON_MONTHS);
    const horizon = ymd(horizonDate);
    const floorDay = ymd(new Date((dayNum(today) - ANNUAL_LOOKBACK_DAYS) * 864e5));
    const filings = await this.prisma.taxFiling.findMany({ where: { companyId } });
    const filedOf = new Map(filings.map((f) => [`${f.item}|${f.period}`, f]));
    const items: CalendarItem[] = [];
    for (const def of pack.deadlines) {
      if (!def.appliesTo(c.ctx)) continue;
      for (const period of this.periods(def, today)) {
        const due = def.rule(period, c.params, c.ctx);
        if (!due || due > horizon) continue;
        if (def.freq === 'annual' && due < floorDay) continue;
        const f = filedOf.get(`${def.code}|${period}`) ?? null;
        items.push({
          companyId, item: def.code, nameZh: def.nameZh, nameEn: def.nameEn, freq: def.freq, period, dueDate: due,
          ...this.status(due, !!f, today, soonDays),
          filing: f ? { id: f.id, filedAt: f.filedAt, filedBy: f.filedBy, reference: f.reference, note: f.note } : null,
        });
      }
    }
    items.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.item.localeCompare(b.item));
    return { ...base, country: pack.code, packAvailable: true, items };
  }

  /** 当前请求公司范围内的全部公司(含没有国家包的,items 为空;便于前端选择与设置国家);companyId 给定时只取这一家 */
  async calendar(companyId?: string, today = bizToday()) {
    const scope = companyBookWhere().companyId?.in;
    const orgs = companyId
      ? [await this.profiles.company(companyId)]
      : await this.prisma.org.findMany({ where: { type: 'company', ...(scope ? { id: { in: scope } } : {}) }, orderBy: [{ sort: 'asc' }, { code: 'asc' }] });
    const companies = [];
    for (const o of orgs) companies.push(await this.forCompany(o.id, today));
    return { today, taxDueDays: (await this.vouchers.settings()).alerts.taxDueDays, companies };
  }

  // ---------------- 预警候选 ----------------

  /** 全部有国家包的公司的待办申报:即将到期 warn、逾期 critical;已申报不出候选(预警随之自动关闭) */
  async collectCandidates(today = bizToday()): Promise<TaxCandidate[]> {
    const out: TaxCandidate[] = [];
    const orgs = await this.prisma.org.findMany({ where: { type: 'company' }, select: { id: true, nameZh: true, nameEn: true } });
    for (const o of orgs) {
      const cal = await this.forCompany(o.id, today);
      for (const it of cal.items) {
        if (it.status !== 'due_soon' && it.status !== 'overdue') continue;
        const overdue = it.status === 'overdue';
        out.push({
          key: `${o.id}:${it.item}:${it.period}`, level: overdue ? 'critical' : 'warn', companyId: o.id,
          title: `税务申报${overdue ? `已逾期 ${-it.daysLeft} 天` : `即将到期(${it.daysLeft} 天)`}:${o.nameZh} ${it.nameZh} ${it.period}`,
          content: `截止日 ${it.dueDate}。申报后在「税务日历」点「标记已申报」,预警自动关闭。`,
          i18n: {
            t: overdue ? 'taxOverdue' : 'taxDueSoon', c: 'taxC',
            p: { days: overdue ? -it.daysLeft : it.daysLeft, company: { zh: o.nameZh, en: o.nameEn || o.nameZh }, item: { zh: it.nameZh, en: it.nameEn || it.nameZh }, period: it.period, due: it.dueDate },
          },
          data: { item: it.item, period: it.period, dueDate: it.dueDate, daysLeft: it.daysLeft, country: cal.country },
        });
      }
    }
    return out;
  }

  // ---------------- 标记 / 撤销 ----------------

  async file(userId: string, dto: z.infer<typeof filingSchema>) {
    await this.profiles.company(dto.companyId);
    const c = await this.profiles.context(dto.companyId);
    const def = countryPack(c?.country)?.deadlines.find((d) => d.code === dto.item);
    if (!def) throw new BizException('finance.taxItemInvalid', 400, { item: dto.item });
    if (!(def.freq === 'monthly' ? MONTH_RE : FY_RE).test(dto.period)) throw new BizException('finance.taxItemInvalid', 400, { item: `${dto.item} ${dto.period}` });
    if (await this.prisma.taxFiling.findUnique({ where: { companyId_item_period: { companyId: dto.companyId, item: dto.item, period: dto.period } } })) {
      throw new BizException('finance.taxFilingExists', 400, { item: dto.item, period: dto.period });
    }
    const row = await this.prisma.taxFiling.create({ data: { ...dto, filedBy: userId } });
    await this.audit.log(userId, 'finance.tax.file', `company:${dto.companyId}`, { ...dto, id: row.id });
    return row;
  }

  /** 撤销申报标记:仅限标记当月内(跨月后属于已归档的申报事实,不可随意撤销) */
  async undo(userId: string, id: string) {
    const row = await this.prisma.taxFiling.findUnique({ where: { id } });
    if (!row) throw new BizException('common.notFound', 404);
    await this.profiles.company(row.companyId);
    if (bizToday(row.filedAt).slice(0, 7) !== bizToday().slice(0, 7)) throw new BizException('finance.taxFilingUndoLocked', 400);
    await this.prisma.taxFiling.delete({ where: { id } });
    await this.audit.log(userId, 'finance.tax.unfile', `company:${row.companyId}`, { id, companyId: row.companyId, item: row.item, period: row.period, filedAt: row.filedAt });
    return { ok: true };
  }
}
