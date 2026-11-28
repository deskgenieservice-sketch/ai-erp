// ============================================================
// 财务预警(P2)
//   ① 代码先算出异常(每条规则一个 collect 函数,纯代码计算,不靠模型):
//      voucher_failure 凭证生成失败 / reconcile 上月账实核对有差异 / cash_gap 资金缺口 / budget 预算执行率 / plan_overdue 收付款计划逾期 / fx_pending 汇率待确认 / tax_deadline 税务申报截止日(P3 国家包税务日历) / einvoice_missing 销项发票电子发票未完成(P3 国家包,只预警不阻断)
//   ② 落表 FinanceAlert:新出现 = open;条件仍在 = 刷新 lastAt / 级别 / 内容;条件消失 = 自动 closed;
//      已确认(ack)的预警级别升高会改回 open;已关闭的再次出现重新 open(首次时间重置)。
//   ③ 调度复用提醒服务(每小时一次):finance_alert 先扫描再把未关闭的预警通知财务;finance_digest 每天一份摘要(AI 解读,失败回退模板)。
//   ponytail: 预警标题 / 内容按中文落表(与站内通知一致),界面不随语言切换;要多语言时 data 里已带结构化参数,可改成前端按 rule + data 渲染。
//   ponytail: 扫描用进程内串行,多实例同时手动扫描可能撞唯一键(报错重试即可);定时扫描已被提醒服务的 advisory lock 串行化。
// ============================================================
import { Body, Controller, Get, Injectable, Logger, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { companyOfOrg } from '../../core/books';
import { bizToday, bizTodayDate } from '../../core/biz-date';
import { AuditService } from '../../core/core.module';
import { Registry } from '../../core/registry';
import { companyBookWhere, currentCompanyId, setCurrentCompany } from '../../core/request-context';
import { LlmService, withAiTag } from '../ai/llm.service';
import type { ReminderItem, ReminderService } from '../collab/reminders';
import { deptExecution } from './budget';
import { TaxCalendarService } from './country/calendar.service';
import { EInvoiceService } from './country/einvoice.service';
import { financeAdmins } from './fx-fetch';
import { FundPlanService } from './fund-plan';
import { AlertSettings, FinanceSettings } from './posting';
import { ReconcileService } from './reconcile.service';
import { VoucherService } from './voucher.service';

export const ALERT_RULES = ['voucher_failure', 'reconcile', 'cash_gap', 'budget', 'plan_overdue', 'fx_pending', 'tax_deadline', 'einvoice_missing', 'contract_over_receipt'] as const;
export type AlertRule = (typeof ALERT_RULES)[number];
export type AlertLevel = 'info' | 'warn' | 'critical';

/**
 * 预警文字的多语言:t / c = 标题 / 内容的词条(前端 falert.m.<词条>),p = 参数;
 * 名称类参数给 { zh, en },前端按界面语言取。存在 data._i18n;title / content 仍存中文(推送消息、日报、旧前端用)
 */
export interface AlertI18n { t: string; c?: string; p?: Record<string, unknown> }
const bi = (zh: string | null | undefined, en: string | null | undefined) => ({ zh: zh ?? '', en: en || zh || '' });

export interface AlertCandidate {
  rule: AlertRule; key: string; level: AlertLevel; companyId: string | null; title: string; content?: string | null;
  data?: Record<string, unknown>; docType?: string | null; docId?: string | null; i18n?: AlertI18n;
}

export interface AlertDigest { date: string; text: string; ai: boolean }

const DIGEST_KEY = 'finance:alerts:digest';
const AUTO_CLOSE_NOTE = '条件已消失,自动关闭';
const RANK: Record<string, number> = { info: 0, warn: 1, critical: 2 };
const LEVEL_ZH: Record<string, string> = { critical: '严重', warn: '警告', info: '提示' };
const r2 = (v: number) => Math.round(v * 100) / 100;
const prevPeriod = (today: string) => {
  const [y, m] = today.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};
const json = (v: unknown) => v as Prisma.InputJsonValue;

@Injectable()
export class FinanceAlertService {
  private readonly logger = new Logger('FinanceAlert');
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly vouchers: VoucherService,
    private readonly reconcile: ReconcileService,
    private readonly fundPlan: FundPlanService,
    private readonly taxCalendar: TaxCalendarService,
    private readonly einvoice: EInvoiceService,
    private readonly registry: Registry,
    private readonly llm: LlmService,
  ) {}

  // ---------------- 规则:每条一个 collect ----------------

  /** 凭证生成失败:每个失败单据一条,拖过 voucherFailureDays 天升为严重 */
  private async collectVoucherFailure(st: AlertSettings): Promise<AlertCandidate[]> {
    const cut = Date.now() - st.voucherFailureDays * 864e5;
    return (await this.vouchers.failures()).map((f) => ({
      rule: 'voucher_failure' as const, key: `${f.docType}:${f.docId}`, level: f.createdAt.getTime() < cut ? 'critical' as const : 'warn' as const,
      companyId: f.companyId, title: `凭证生成失败:${f.docNo ?? f.docId}`,
      content: `${f.textZh}(已重试 ${f.attempts} 次,首次失败 ${f.createdAt.toISOString().slice(0, 10)})`,
      data: { message: f.message, attempts: f.attempts, createdAt: f.createdAt }, docType: f.docType, docId: f.docId,
      i18n: { t: 'voucherFailure', c: 'voucherFailureC', p: { doc: f.docNo ?? f.docId, text: bi(f.textZh, f.textEn), attempts: f.attempts, since: f.createdAt.toISOString().slice(0, 10) } },
    }));
  }

  /** 上月账实核对有差异(缺凭证 / 孤儿凭证 / 子账差异 / 折旧未计提 / 仓库未归属公司);生成失败已由 voucher_failure 覆盖,这里不重复计 */
  // ponytail: 只扫上个月、只扫公司默认帐套;要看更早期间或项目帐套时在这里循环 period / 帐套
  private async collectReconcile(st: AlertSettings): Promise<AlertCandidate[]> {
    if (!st.reconcile) return [];
    const period = prevPeriod(bizToday());
    const books = await this.prisma.accountBook.findMany({ where: { type: 'company', isDefault: true, isActive: true }, orderBy: { code: 'asc' } });
    const out: AlertCandidate[] = [];
    for (const b of books) {
      const s = await this.reconcile.summary(b.id, period);
      const parts: string[] = [];
      if (s.missing) parts.push(`${s.missing} 张已批单据缺凭证`);
      if (s.orphans) parts.push(`${s.orphans} 张孤儿凭证`);
      if (s.subledgerDiffs.length) parts.push(`子账与总账有差异(${s.subledgerDiffs.join('、')})`);
      if (s.unassignedWarehouses) parts.push(`${s.unassignedWarehouses} 个仓库未归属公司`);
      if (s.depreciationPending) parts.push('折旧尚未计提');
      if (!parts.length) continue;
      out.push({
        rule: 'reconcile', key: `${b.id}:${period}`, level: 'warn', companyId: b.companyId, title: `账实核对有差异:${b.nameZh} ${period}`,
        content: `${parts.join(';')}。请在「账实核对」处理后再结账。`, data: { bookId: b.id, period, ...s },
        i18n: { t: 'reconcile', c: 'reconcileC', p: { book: bi(b.nameZh, b.nameEn), period, missing: s.missing, orphans: s.orphans, subledger: s.subledgerDiffs.join(', '), warehouses: s.unassignedWarehouses, depreciation: !!s.depreciationPending } },
      });
    }
    return out;
  }

  /** 资金缺口:按币种找未来 cashGapWeeks 周内第一个期末余额为负的周 */
  private async collectCashGap(st: AlertSettings): Promise<AlertCandidate[]> {
    const f = await this.fundPlan.forecast({ granularity: 'week', n: st.cashGapWeeks });
    const out: AlertCandidate[] = [];
    for (const c of f.currencies) {
      const i = c.closing.findIndex((v) => v < -0.005);
      if (i < 0) continue;
      const b = f.buckets[i];
      const when = b.key === 'overdue' ? '逾期 / 马上' : `${String(b.from).slice(0, 10)} 起的一周`;
      out.push({
        rule: 'cash_gap', key: c.currency, level: 'critical', companyId: null, title: `资金缺口:${c.currency} 将出现负余额`,
        content: `${c.currency} 在「${when}」期末余额为 ${c.closing[i]},缺口 ${r2(-c.closing[i])}(期初 ${c.opening})。请安排回款或融资。`,
        data: { currency: c.currency, bucket: b.key, from: b.from, closing: c.closing[i], gap: r2(-c.closing[i]), opening: c.opening },
        i18n: { t: 'cashGap', c: b.key === 'overdue' ? 'cashGapNowC' : 'cashGapC', p: { currency: c.currency, from: String(b.from).slice(0, 10), closing: c.closing[i], gap: r2(-c.closing[i]), opening: c.opening } },
      });
    }
    return out;
  }

  /** 预算:本财年当前期间部门预算执行率 ≥ budgetWarnPct 预警,≥ 100 严重 */
  // ponytail: 财年按自然年算(与预算执行页默认一致);财年起始月不是 1 月的公司,在这里按帐套 fiscalStartMonth 换算
  private async collectBudget(st: AlertSettings, settings: FinanceSettings): Promise<AlertCandidate[]> {
    const today = bizToday();
    const period = today.slice(0, 7);
    const res = await deptExecution(this.prisma, this.registry, settings, { fiscalYear: Number(today.slice(0, 4)), period });
    const out: AlertCandidate[] = [];
    for (const r of res.rows) {
      if (r.rate === null || r.rate < st.budgetWarnPct) continue;
      const acc = await this.prisma.account.findUnique({ where: { code: r.accountCode }, select: { nameZh: true, nameEn: true } });
      out.push({
        rule: 'budget', key: `${r.budgetId}:${r.accountCode}:${period}`, level: r.rate >= 100 ? 'critical' : 'warn', companyId: await companyOfOrg(this.prisma, r.deptId),
        title: `预算${r.rate >= 100 ? '超支' : '预警'}:${r.deptNameZh} ${r.accountCode} ${acc?.nameZh ?? ''} 执行率 ${r.rate}%`.replace(/\s+/g, ' '),
        content: `${period} 截至本期预算 ${r.budgetToDate},已发生 ${r.actual},在途 ${r.committed},可用 ${r.available}(${r.currency})。预算单 ${r.docNo}。`,
        data: { ...r },
        i18n: {
          t: r.rate >= 100 ? 'budgetOver' : 'budgetWarn', c: 'budgetC',
          p: { dept: bi(r.deptNameZh, r.deptNameEn), account: r.accountCode, accountName: bi(acc?.nameZh, acc?.nameEn), rate: r.rate, period, budget: r.budgetToDate, actual: r.actual, committed: r.committed, available: r.available, currency: r.currency, docNo: r.docNo },
        },
      });
    }
    return out;
  }

  /** 收付款计划逾期:已审批合同的计划节点到期后未收付清,超过 planOverdueDays 天预警,超过 planCriticalDays 天严重 */
  private async collectPlanOverdue(st: AlertSettings): Promise<AlertCandidate[]> {
    const today = bizTodayDate();
    const overdue = await this.prisma.contractPaymentPlan.findMany({ where: { dueDate: { lt: today } }, select: { contractType: true, contractId: true } });
    const contracts = [...new Map(overdue.map((p) => [`${p.contractType}|${p.contractId}`, p])).values()];
    const out: AlertCandidate[] = [];
    for (const ref of contracts) {
      try {
        const c = await this.fundPlan.contract(ref.contractType as Parameters<FundPlanService['contract']>[0], ref.contractId);
        if (c.status !== 'approved') continue;
        const lines = await this.prisma.contractPaymentPlan.findMany({ where: { contractType: ref.contractType, contractId: ref.contractId }, orderBy: [{ dueDate: 'asc' }, { seq: 'asc' }] });
        const alloc = this.fundPlan.allocate(lines, c.actual);
        const companyId = await companyOfOrg(this.prisma, c.deptId);
        lines.forEach((l, i) => {
          const days = Math.floor((today.getTime() - l.dueDate.getTime()) / 864e5);
          if (alloc[i].remaining <= 0.005 || days <= st.planOverdueDays) return;
          const dir = c.direction === 'in' ? '收' : '付';
          out.push({
            rule: 'plan_overdue', key: l.id, level: days > st.planCriticalDays ? 'critical' : 'warn', companyId,
            title: `${c.direction === 'in' ? '应收款' : '应付款'}逾期:${c.docNo} ${l.term} 逾期 ${days} 天`,
            content: `计划 ${l.dueDate.toISOString().slice(0, 10)} ${dir}款,尚未${dir}清 ${alloc[i].remaining} ${c.currency}(计划 ${Number(l.amount)},已冲抵 ${alloc[i].settled})。`,
            data: { contractType: ref.contractType, contractId: ref.contractId, planId: l.id, term: l.term, dueDate: l.dueDate, days, remaining: alloc[i].remaining, currency: c.currency, direction: c.direction },
            docType: ref.contractType, docId: ref.contractId,
            i18n: {
              t: c.direction === 'in' ? 'receivableOverdue' : 'payableOverdue', c: c.direction === 'in' ? 'planOverdueInC' : 'planOverdueOutC',
              p: { docNo: c.docNo, term: l.term, days, due: l.dueDate.toISOString().slice(0, 10), remaining: alloc[i].remaining, currency: c.currency, amount: Number(l.amount), settled: alloc[i].settled },
            },
          });
        });
      } catch (e) {
        this.logger.warn(`plan_overdue ${ref.contractType}:${ref.contractId} skipped: ${e instanceof BizException ? e.key : e}`);
      }
    }
    return out;
  }

  /** 汇率待确认:自动抓取时因波动超阈值存为停用的汇率 */
  private async collectFxPending(st: AlertSettings): Promise<AlertCandidate[]> {
    if (!st.fxPending) return [];
    const rows = await this.prisma.exchangeRate.findMany({ where: { source: 'auto', isActive: false }, orderBy: { effectiveDate: 'desc' }, take: 200 });
    return rows.map((r) => ({
      rule: 'fx_pending' as const, key: r.id, level: 'warn' as const, companyId: null,
      title: `汇率待确认:${r.currency} ${r.effectiveDate.toISOString().slice(0, 10)}`,
      content: `自动抓取的 ${r.currency} 汇率 ${Number(r.rate)} 较上次波动超过阈值,已存为停用。请在「日期汇率」核对后启用(或改为人工录入)。`,
      data: { currency: r.currency, quoteCurrency: r.quoteCurrency, rate: Number(r.rate), effectiveDate: r.effectiveDate },
      i18n: { t: 'fxPending', c: 'fxPendingC', p: { currency: r.currency, date: r.effectiveDate.toISOString().slice(0, 10), rate: Number(r.rate) } },
    }));
  }

  /** 税务申报截止日:即将到期(≤ taxDueDays 天)warn,逾期 critical;已标记申报的不出候选(预警自动关闭) */
  private async collectTaxDeadline(): Promise<AlertCandidate[]> {
    return (await this.taxCalendar.collectCandidates()).map((c) => ({ rule: 'tax_deadline' as const, ...c }));
  }

  /**
   * 电子发票未完成:已审批、按国家包需要电子发票、且状态不是 validated / reported 的销项发票。
   * B2B / B2G:开票日起即 warn,超过 7 天 critical;B2C:超过 24 小时 warn,超过 7 天 critical;被拒(rejected)直接 critical。
   * ponytail: 开票日只有日期没有时刻,B2C「24 小时」按开票日次日起算;要精确到小时时在发票上记开票时刻。
   */
  /**
   * 合同超收(合同商法):直进财务的收入合同已收超过现行合同额。收款不拦,超出部分在这里跟进——
   * 发起补充合同调增合同额,或安排退款;条件消失(补充合同生效 / 退款冲回)后预警自动关闭
   */
  private async collectContractOverReceipt(): Promise<AlertCandidate[]> {
    const rows = await this.prisma.$queryRaw<{ id: string; docNo: string; contractName: string; deptId: string; currency: string; currentAmount: Prisma.Decimal; settledAmount: Prisma.Decimal }[]>`
      SELECT id, "docNo", "contractName", "deptId", currency, "currentAmount", "settledAmount" FROM "ContractApproval"
      WHERE status = 'approved' AND "financeMode" = 'direct' AND "incomeExpense" = 'income' AND "settledAmount" > "currentAmount" LIMIT 500`;
    const out: AlertCandidate[] = [];
    for (const r of rows) {
      const over = Number(r.settledAmount) - Number(r.currentAmount);
      out.push({
        rule: 'contract_over_receipt', key: r.id, level: 'warn', companyId: await companyOfOrg(this.prisma, r.deptId),
        title: `合同超收:${r.docNo} ${r.contractName} 超收 ${r.currency} ${over.toFixed(2)}`,
        content: `已收 ${Number(r.settledAmount).toFixed(2)},现行合同额 ${Number(r.currentAmount).toFixed(2)}。请发起补充合同调增合同额,或安排退款。`,
        data: { currency: r.currency, over, settled: Number(r.settledAmount), current: Number(r.currentAmount) }, docType: 'contract_approval', docId: r.id,
        i18n: { t: 'contractOver', c: 'contractOverC', p: { docNo: r.docNo, name: r.contractName, currency: r.currency, over: over.toFixed(2), settled: Number(r.settledAmount).toFixed(2), current: Number(r.currentAmount).toFixed(2) } },
      });
    }
    return out;
  }

  private async collectEinvoiceMissing(): Promise<AlertCandidate[]> {
    const today = bizTodayDate();
    const rows = await this.prisma.invoice.findMany({ where: { direction: 'out', status: 'approved', einvStatus: { notIn: ['validated', 'reported'] } }, orderBy: { invoiceDate: 'asc' } });
    const cache: Parameters<EInvoiceService['einvRequired']>[2] = new Map();
    const comp = new Map<string, string | null>();
    const out: AlertCandidate[] = [];
    for (const r of rows) {
      if (!comp.has(r.deptId)) comp.set(r.deptId, await companyOfOrg(this.prisma, r.deptId));
      const companyId = comp.get(r.deptId) ?? null;
      if (!(await this.einvoice.einvRequired(companyId, r.invoiceDate, cache))) continue;
      const days = Math.floor((today.getTime() - r.invoiceDate.getTime()) / 864e5);
      const rejected = r.einvStatus === 'rejected';
      if (r.einvB2c && !rejected && days < 1) continue;
      const level: AlertLevel = rejected || days > 7 ? 'critical' : 'warn';
      out.push({
        rule: 'einvoice_missing', key: r.id, level, companyId,
        title: `${rejected ? '电子发票被拒' : '电子发票未完成'}:${r.invoiceNo}`,
        content: `${r.einvB2c ? 'B2C' : 'B2B/B2G'} 销项发票 ${r.invoiceNo}(${r.docNo},开票日 ${r.invoiceDate.toISOString().slice(0, 10)})尚未取得 NRS 校验回执,已拖 ${Math.max(days, 0)} 天${rejected ? `;接入商返回:${r.einvMessage ?? '被拒'}` : ''}。请在发票详情「电子发票」面板提交或回填。`,
        data: { invoiceId: r.id, invoiceNo: r.invoiceNo, einvStatus: r.einvStatus, b2c: r.einvB2c, days }, docType: 'sales_invoice', docId: r.id,
        i18n: {
          t: rejected ? 'einvRejected' : 'einvMissing', c: rejected ? 'einvRejectedC' : 'einvMissingC',
          p: { invoiceNo: r.invoiceNo, kind: r.einvB2c ? 'B2C' : 'B2B/B2G', docNo: r.docNo, date: r.invoiceDate.toISOString().slice(0, 10), days: Math.max(days, 0), reason: r.einvMessage ?? '' },
        },
      });
    }
    return out;
  }

  // ---------------- 扫描 ----------------

  /** 扫描全部规则并落表;串行执行。一条规则失败只记日志、保留其已有预警(不自动关闭) */
  scan() {
    const run = this.chain.then(() => this.doScan());
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async doScan() {
    // 预警是全公司口径:手动扫描来自带「当前公司」的请求时,临时取消公司限定,否则别家公司的预警会被误判为条件消失而关闭
    const prevCompany = currentCompanyId();
    const prevScope = companyBookWhere().companyId?.in ?? [];
    setCurrentCompany(null, []);
    try {
      const settings = await this.vouchers.settings();
      const st = settings.alerts;
      const collectors: Record<AlertRule, () => Promise<AlertCandidate[]>> = {
        voucher_failure: () => this.collectVoucherFailure(st),
        reconcile: () => this.collectReconcile(st),
        cash_gap: () => this.collectCashGap(st),
        budget: () => this.collectBudget(st, settings),
        plan_overdue: () => this.collectPlanOverdue(st),
        fx_pending: () => this.collectFxPending(st),
        tax_deadline: () => this.collectTaxDeadline(),
        einvoice_missing: () => this.collectEinvoiceMissing(),
        contract_over_receipt: () => this.collectContractOverReceipt(),
      };
      const counts: Record<string, number> = {};
      const failedRules: string[] = [];
      const cands: AlertCandidate[] = [];
      for (const rule of ALERT_RULES) {
        try {
          const list = await collectors[rule]();
          counts[rule] = list.length;
          cands.push(...list);
        } catch (e) {
          failedRules.push(rule);
          this.logger.warn(`finance alert rule ${rule} failed: ${e instanceof Error ? e.message : e}`);
        }
      }
      const { created, reopened, closed } = await this.apply(cands, ALERT_RULES.filter((r) => !failedRules.includes(r)));
      return { rules: counts, created, reopened, closed, failedRules };
    } finally {
      setCurrentCompany(prevCompany, prevScope);
    }
  }

  /** 候选与库里的预警对账:新增 / 刷新 / 升级 / 重开 / 自动关闭(只处理本次成功执行的规则) */
  private async apply(cands: AlertCandidate[], ranRules: readonly AlertRule[]) {
    const now = new Date();
    const seen = new Set<string>();
    let created = 0, reopened = 0, closed = 0;
    for (const c of cands) {
      const id = `${c.rule}\u0000${c.key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const fields = {
        level: c.level, companyId: c.companyId, title: c.title, content: c.content ?? null,
        data: c.data === undefined && !c.i18n ? Prisma.DbNull : json(JSON.parse(JSON.stringify({ ...(c.data ?? {}), ...(c.i18n ? { _i18n: c.i18n } : {}) }))),
        docType: c.docType ?? null, docId: c.docId ?? null, lastAt: now,
      };
      const old = await this.prisma.financeAlert.findUnique({ where: { rule_key: { rule: c.rule, key: c.key } } });
      if (!old) {
        await this.prisma.financeAlert.create({ data: { rule: c.rule, key: c.key, ...fields, status: 'open', firstAt: now } });
        created++;
      } else if (old.status === 'closed' && old.handledBy && (RANK[c.level] ?? 0) <= (RANK[old.level] ?? 0)) {
        // 人工关闭 = 忽略:条件仍在且级别没升高时保持关闭,只刷新数据,不再反复打扰
        await this.prisma.financeAlert.update({ where: { id: old.id }, data: fields });
      } else if (old.status === 'closed') {
        // 自动关闭后条件再现,或人工关闭后级别升高 → 重新打开
        await this.prisma.financeAlert.update({ where: { id: old.id }, data: { ...fields, status: 'open', firstAt: now, closedAt: null, handledBy: null, handledAt: null, note: null } });
        reopened++;
      } else {
        const escalate = old.status === 'ack' && (RANK[c.level] ?? 0) > (RANK[old.level] ?? 0);
        await this.prisma.financeAlert.update({ where: { id: old.id }, data: { ...fields, ...(escalate ? { status: 'open', handledBy: null, handledAt: null } : {}) } });
        if (escalate) reopened++;
      }
    }
    const live = await this.prisma.financeAlert.findMany({ where: { rule: { in: [...ranRules] }, status: { in: ['open', 'ack'] } }, select: { id: true, rule: true, key: true } });
    for (const a of live) {
      if (seen.has(`${a.rule}\u0000${a.key}`)) continue;
      await this.prisma.financeAlert.update({ where: { id: a.id }, data: { status: 'closed', closedAt: now, note: AUTO_CLOSE_NOTE } });
      closed++;
    }
    // 人工关闭的预警条件已消失 → 转为自动关闭,以后条件再现时照常重开(保留原备注到审计日志,这里只清处理人)
    const ignored = await this.prisma.financeAlert.findMany({ where: { rule: { in: [...ranRules] }, status: 'closed', handledBy: { not: null } }, select: { id: true, rule: true, key: true } });
    for (const a of ignored) {
      if (seen.has(`${a.rule}\u0000${a.key}`)) continue;
      await this.prisma.financeAlert.update({ where: { id: a.id }, data: { handledBy: null, note: AUTO_CLOSE_NOTE } });
    }
    return { created, reopened, closed };
  }

  // ---------------- 摘要 ----------------

  /** 今日摘要:当天已生成就直接返回(force = 立即重新生成)。清单由代码算好,AI 只做解读,失败回退模板 */
  async digest(force = false, now = new Date()): Promise<AlertDigest> {
    const date = bizToday(now);
    const row = await this.prisma.setting.findUnique({ where: { key: DIGEST_KEY } });
    const saved = row?.value as unknown as AlertDigest | undefined;
    if (!force && saved?.date === date) return saved;

    const alerts = (await this.prisma.financeAlert.findMany({ where: { status: { in: ['open', 'ack'] } }, orderBy: { lastAt: 'desc' } }))
      .sort((a, b) => (RANK[b.level] ?? 0) - (RANK[a.level] ?? 0));
    const template = this.digestTemplate(date, alerts);
    let text = template;
    let ai = false;
    if (alerts.length && (await this.vouchers.settings()).alerts.digestAi) {
      try {
        const reply = await this.aiInterpret(template);
        if (reply) { text = reply; ai = true; }
      } catch (e) {
        this.logger.warn(`digest AI failed, fallback to template: ${e instanceof Error ? e.message : e}`);
      }
    }
    const value: AlertDigest = { date, text, ai };
    await this.prisma.setting.upsert({ where: { key: DIGEST_KEY }, create: { key: DIGEST_KEY, value: json(value) }, update: { value: json(value) } });
    return value;
  }

  private digestTemplate(date: string, alerts: { level: string; title: string }[]) {
    if (!alerts.length) return `${date} 财务预警日报:当前没有未关闭的预警。`;
    const n = (lv: string) => alerts.filter((a) => a.level === lv).length;
    const lines = [`${date} 财务预警日报:未关闭预警共 ${alerts.length} 条,其中严重 ${n('critical')} 条、警告 ${n('warn')} 条、提示 ${n('info')} 条。`];
    for (const lv of ['critical', 'warn'] as const) {
      const list = alerts.filter((a) => a.level === lv);
      if (!list.length) continue;
      lines.push(`${LEVEL_ZH[lv]}:`);
      list.slice(0, 15).forEach((a) => lines.push(`- ${a.title}`));
      if (list.length > 15) lines.push(`- 另有 ${list.length - 15} 条,见「财务预警」页`);
    }
    return lines.join('\n');
  }

  private async aiInterpret(list: string) {
    let timer: NodeJS.Timeout | undefined;
    try {
      const reply = await Promise.race([
        withAiTag({ kind: 'finance_digest' }, () => this.llm.chat([
          { role: 'system', content: '你是企业财务助手。下面是系统已经算好的财务预警清单。请用中文写一段 200 字以内的解读:先概括整体态势,再指出最需要优先处理的事项。只解读给定清单,不得编造清单里没有的数字、单据或原因;不要使用 Markdown 格式。' },
          { role: 'user', content: list },
        ], { temperature: 0.2 })),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 60_000); }),
      ]);
      return reply.trim().slice(0, 600);
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------------- 提醒调度 ----------------

  /** 注册两条提醒规则:finance_alert(扫描 + 通知未关闭的预警)与 finance_digest(每日摘要);由提醒服务每小时驱动 */
  registerReminders(reminders: ReminderService) {
    reminders.register({
      code: 'finance_alert', nameZh: '财务预警', nameEn: 'Finance alerts',
      defaults: { enabled: true, days: 0, repeatDays: 1, maxTimes: 3 },
      collect: async () => {
        await this.scan();
        const alerts = await this.prisma.financeAlert.findMany({ where: { status: 'open', level: { not: 'info' } }, orderBy: { lastAt: 'desc' }, take: 500 });
        if (!alerts.length) return [];
        const userIds = await financeAdmins(this.prisma);
        return alerts.map<ReminderItem>((a) => ({
          key: `${a.id}:${a.level}`, userIds, title: `【财务预警·${LEVEL_ZH[a.level] ?? a.level}】${a.title}`, content: a.content ?? undefined,
          ...(a.docType && a.docId ? { docType: a.docType, docId: a.docId } : {}),
        }));
      },
    });
    // ponytail: 摘要在每天第一次提醒扫描时生成(不限定几点);要定在上班前时,在这里加小时判断
    reminders.register({
      code: 'finance_digest', nameZh: '财务预警日报', nameEn: 'Finance alert digest',
      defaults: { enabled: true, days: 0, repeatDays: 1, maxTimes: 1 },
      collect: async (_st, now) => {
        const d = await this.digest(false, now);
        return [{ key: d.date, userIds: await financeAdmins(this.prisma), title: `【财务预警日报】${d.date}`, content: d.text }];
      },
    });
  }
}

// ---------------- 接口 ----------------

const idParam = z.string().min(1).max(40);
const noteBody = z.object({ note: z.string().trim().max(500).optional() }).default({});
const listQuery = z.object({
  status: z.enum(['open', 'ack', 'closed', 'active']).optional(),
  level: z.enum(['info', 'warn', 'critical']).optional(),
  rule: z.enum(ALERT_RULES).optional(),
});

@Controller('finance/alerts')
export class FinanceAlertController {
  constructor(
    private readonly svc: FinanceAlertService, private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly registry: Registry,
  ) {}

  /** 当前公司可见:本公司的 + 不属于任何公司的(汇率 / 资金缺口等) */
  private scopeWhere(): Prisma.FinanceAlertWhereInput {
    const scope = companyBookWhere().companyId?.in;
    return scope ? { OR: [{ companyId: { in: scope } }, { companyId: null }] } : {};
  }

  @Get()
  @RequirePerm('finance:voucher:view')
  async list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    const status = q.status === 'active' ? { in: ['open', 'ack'] } : q.status;
    const rows = await this.prisma.financeAlert.findMany({
      where: { AND: [this.scopeWhere(), { ...(status ? { status } : {}), ...(q.level ? { level: q.level } : {}), ...(q.rule ? { rule: q.rule } : {}) }] },
      orderBy: { lastAt: 'desc' }, take: 500,
    });
    const grouped = await this.prisma.financeAlert.groupBy({ by: ['level'], where: { AND: [this.scopeWhere(), { status: 'open' }] }, _count: { _all: true } });
    const counts = { critical: 0, warn: 0, info: 0 };
    for (const g of grouped) if (g.level in counts) counts[g.level as keyof typeof counts] = g._count._all;
    const list = rows
      .map((a) => ({ ...a, route: a.docType && a.docId ? this.registry.docType(a.docType)?.route(a.docId) ?? null : null }))
      .sort((a, b) => (RANK[b.level] ?? 0) - (RANK[a.level] ?? 0));
    return { list, counts };
  }

  private async load(id: string) {
    const a = await this.prisma.financeAlert.findFirst({ where: { AND: [{ id }, this.scopeWhere()] } });
    if (!a) throw new BizException('common.notFound', 404);
    return a;
  }

  private async transit(u: AuthUser, id: string, from: string[], to: 'ack' | 'closed' | 'open', action: string, note?: string) {
    const a = await this.load(id);
    if (!from.includes(a.status)) throw new BizException('finance.alertState', 400);
    const now = new Date();
    const res = await this.prisma.financeAlert.update({
      where: { id },
      data: {
        status: to, handledBy: u.id, handledAt: now, closedAt: to === 'closed' ? now : null,
        ...(note !== undefined ? { note: note || null } : to === 'open' ? { note: null } : {}),
      },
    });
    await this.audit.log(u.id, `finance.alert.${action}`, 'finance:alert', { id, rule: a.rule, key: a.key, from: a.status, to, note });
    return res;
  }

  @Put(':id/ack')
  @RequirePerm('finance:voucher:manage')
  ack(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: string, @Body(new ZodPipe(noteBody)) dto: z.infer<typeof noteBody>) {
    return this.transit(u, id, ['open'], 'ack', 'ack', dto.note);
  }

  @Put(':id/close')
  @RequirePerm('finance:voucher:manage')
  close(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: string, @Body(new ZodPipe(noteBody)) dto: z.infer<typeof noteBody>) {
    return this.transit(u, id, ['open', 'ack'], 'closed', 'close', dto.note);
  }

  @Put(':id/reopen')
  @RequirePerm('finance:voucher:manage')
  reopen(@CurrentUser() u: AuthUser, @Param('id', new ZodPipe(idParam)) id: string) {
    return this.transit(u, id, ['ack', 'closed'], 'open', 'reopen');
  }

  /** 立即扫描,返回各规则条数 */
  @Post('scan')
  @RequirePerm('finance:voucher:manage')
  async scan(@CurrentUser() u: AuthUser) {
    const res = await this.svc.scan();
    await this.audit.log(u.id, 'finance.alert.scan', 'finance:alert', res as unknown as Record<string, unknown>);
    return res;
  }

  @Get('digest')
  @RequirePerm('finance:voucher:view')
  async digest() {
    return (await this.prisma.setting.findUnique({ where: { key: DIGEST_KEY } }))?.value ?? null;
  }

  /** 立即重新生成今日摘要 */
  @Post('digest')
  @RequirePerm('finance:voucher:manage')
  async regenerate(@CurrentUser() u: AuthUser) {
    const res = await this.svc.digest(true);
    await this.audit.log(u.id, 'finance.alert.digest', 'finance:alert', { date: res.date, ai: res.ai });
    return res;
  }
}
