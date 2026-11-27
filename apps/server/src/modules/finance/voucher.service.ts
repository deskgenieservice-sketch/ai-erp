// ============================================================
// 凭证服务
//   生成:业务单据审批通过 → 按规则生成分组分录 → 按项目决定帐套 → 同帐套合并为一张凭证
//   帐套:项目有独立帐套记项目帐套,否则记默认公司帐套(按项目辅助核算区分)
//   期间:落在已关账期间的凭证顺延到下一开放期间(摘要注明)
//   审核:借贷平衡、科目为在用末级、辅助核算齐全
//   推送:按连接器推送标准凭证报文;失败可重推;manual 方式导出 Excel 后标记已推送
//   红冲:已审核 / 已推送的凭证生成红字冲销凭证(金额取负),冲销后可按来源单据重新生成蓝字凭证
//   科目余额表:按帐套 + 期间;公司帐套可含下级项目帐套(归集到公司总账,内部往来自动抵消)
// ============================================================
import { bookCurrency, companyCurrency } from '../../core/books';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AuthUser } from '../../common/auth';
import { BizException } from '../../common/http';
import { t } from '../../common/i18n';
import { PrismaService } from '../../common/prisma';
import { generateCode } from '../../core/code-rules';
import { AuditService } from '../../core/core.module';
import { Registry } from '../../core/registry';
import { companyBookWhere } from '../../core/request-context';
import { createConnector, VoucherPayload } from './connectors';
import { DEFAULT_FINANCE_SETTINGS, DraftLine, FinanceSettings, MANUAL_RULES, POSTING_RULES, PostingContext } from './posting';

const ZERO = new Prisma.Decimal(0);
/** knownDocTypes 出现之前已有的凭证规则 */
const LEGACY_DOC_TYPES = ['expense_claim', 'travel_claim', 'loan_bill', 'goods_receipt', 'delivery_note', 'receipt', 'payment', 'owner_measurement', 'sub_settlement'];
const num = (v: Prisma.Decimal | null | undefined) => Number(v ?? 0);

type VoucherWithLines = Prisma.VoucherGetPayload<{ include: { lines: true; book: { include: { parent: true } }; reversal: true } }>;

@Injectable()
export class VoucherService {
  private readonly logger = new Logger('Voucher');

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly registry: Registry) {}

  // ---------------- 设置 ----------------

  async settings(): Promise<FinanceSettings> {
    const row = await this.prisma.setting.findUnique({ where: { key: 'finance' } });
    const saved = (row?.value ?? {}) as Partial<FinanceSettings>;
    const merged = {
      ...DEFAULT_FINANCE_SETTINGS, ...saved,
      accounts: { ...DEFAULT_FINANCE_SETTINGS.accounts, ...(saved.accounts ?? {}) },
      budget: { ...DEFAULT_FINANCE_SETTINGS.budget, ...(saved.budget ?? {}) },
      alerts: { ...DEFAULT_FINANCE_SETTINGS.alerts, ...(saved.alerts ?? {}) },
      contractOverpay: { ...DEFAULT_FINANCE_SETTINGS.contractOverpay, ...(saved.contractOverpay ?? {}) },
    };
    // 保存设置之后新增的凭证规则默认启用(早期保存的设置没有 knownDocTypes,视为当时只有最初 9 类)
    if (saved.enabledDocTypes) {
      const known = new Set(saved.knownDocTypes ?? LEGACY_DOC_TYPES);
      merged.enabledDocTypes = [...saved.enabledDocTypes, ...DEFAULT_FINANCE_SETTINGS.enabledDocTypes.filter((t) => !known.has(t) && !saved.enabledDocTypes!.includes(t))];
    }
    return merged;
  }

  /** 连接测试:金蝶登录 / 用友取令牌 / SAP 服务可达 */
  async testConnector() {
    const s = await this.settings();
    const c = createConnector(s.connector, s.webhookUrl, s.connectorConfig);
    if (!c.test) return { ok: true, message: 'no test for this connector' };
    try {
      return { ok: true, message: await c.test() };
    } catch (e) {
      return { ok: false, message: e instanceof BizException ? `${e.key} ${JSON.stringify(e.params ?? {})}` : String(e) };
    }
  }

  async saveSettings(input: FinanceSettings, userId: string) {
    // 预算控制、付款条件模板没传时保留原值(旧版设置页不带这两项)
    const cur = await this.settings();
    const s = {
      ...input, budget: input.budget ?? cur.budget, paymentTermTemplates: input.paymentTermTemplates ?? cur.paymentTermTemplates,
      knownDocTypes: Object.keys(POSTING_RULES).filter((k) => !MANUAL_RULES.has(k)),
    };
    await this.prisma.setting.upsert({
      where: { key: 'finance' },
      create: { key: 'finance', value: s as unknown as Prisma.InputJsonValue, updatedBy: userId },
      update: { value: s as unknown as Prisma.InputJsonValue, updatedBy: userId },
    });
    await this.audit.log(userId, 'finance.settings.update', 'setting:finance', s as unknown as Record<string, unknown>);
  }

  // ---------------- 生成 ----------------

  /** 公司的默认帐套;公司未建帐套(或未知公司)时退回全局默认帐套 */
  private async defaultBook(companyId: string | null = null) {
    const book =
      (companyId && (await this.prisma.accountBook.findFirst({ where: { companyId, type: 'company', isDefault: true, isActive: true } }))) ||
      (await this.prisma.accountBook.findFirst({ where: { isDefault: true, isActive: true }, orderBy: { createdAt: 'asc' } }));
    if (!book) throw new BizException('common.notFound', 404);
    return book;
  }

  /** 项目有独立帐套 → 项目帐套;否则单据所属公司的默认帐套 */
  async bookFor(projectId: string | null, companyId: string | null = null) {
    if (projectId) {
      const own = await this.prisma.accountBook.findFirst({ where: { projectId, isActive: true } });
      if (own) return own;
    }
    return this.defaultBook(companyId);
  }

  /** 已关账期间顺延到下一个开放期间 */
  periodFor(date: Date, closedPeriod: string | null): { date: Date; period: string; shifted: boolean } {
    const period = date.toISOString().slice(0, 7);
    if (!closedPeriod || period > closedPeriod) return { date, period, shifted: false };
    const [y, m] = closedPeriod.split('-').map(Number);
    const next = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1));
    return { date: next, period: next.toISOString().slice(0, 7), shifted: true };
  }

  /** 尾差处理:四舍五入后借贷差额 ≤ 0.05 时调整到最后一条贷方 */
  private balance(lines: DraftLine[]) {
    const dr = lines.reduce((s, l) => s.add(l.debit), ZERO);
    const cr = lines.reduce((s, l) => s.add(l.credit), ZERO);
    const diff = dr.sub(cr);
    if (diff.isZero() || diff.abs().gt(0.05)) return;
    const last = [...lines].reverse().find((l) => l.credit.gt(0));
    if (last) last.credit = last.credit.add(diff);
  }

  /** 某单据在某帐套的有效蓝字凭证(未作废、未被红冲、本身不是红字凭证) */
  private activeVoucher(db: Prisma.TransactionClient, sourceType: string, sourceId: string, bookId: string) {
    return db.voucher.findFirst({ where: { sourceType, sourceId, bookId, status: { not: 'void' }, reversalOfId: null, reversal: { is: null } } });
  }

  /** 下一个凭证号与会计期间(已关账期间顺延) */
  async numberFor(tx: Prisma.TransactionClient, book: { code: string; closedPeriod: string | null }, date: Date, word: string) {
    const p = this.periodFor(date, book.closedPeriod);
    const voucherNo = await generateCode(tx, `voucher:${book.code}:${p.period}`, p.date, {
      key: `voucher:${book.code}:${p.period}`, nameZh: '凭证号', nameEn: 'Voucher No.', prefix: `${word}-${book.code}-${p.period.replace('-', '')}-`, datePart: 'none', seqWidth: 4,
    });
    return { ...p, voucherNo };
  }

  /**
   * 为单据生成凭证(幂等:同一单据在同一帐套只有一张有效蓝字凭证)。
   * 返回生成的凭证 id;单据类型未启用或无规则时返回空数组。
   */
  async generate(docType: string, docId: string): Promise<string[]> {
    const settings = await this.settings();
    const rule = POSTING_RULES[docType];
    if (!rule || (!settings.enabledDocTypes.includes(docType) && !MANUAL_RULES.has(docType))) {
      // 规则已停用:之前的失败记录不再有意义
      await this.prisma.voucherFailure.deleteMany({ where: { docType, docId } });
      return [];
    }

    const created: string[] = [];
    try {
      await this.generateIn(docType, docId, settings, rule, created);
    } catch (e) {
      // 单据类凭证生成失败落表(按帐套发起的折旧 / 结转等由操作人当场看到错误,不落表)
      if (!MANUAL_RULES.has(docType)) await this.recordFailure(docType, docId, e);
      throw e;
    }
    if (!MANUAL_RULES.has(docType)) await this.prisma.voucherFailure.deleteMany({ where: { docType, docId } });

    if (settings.autoApprove) {
      for (const id of created) {
        try {
          await this.approve(id, null);
          if (settings.autoPush) await this.push([id], null);
        } catch (e) {
          this.logger.warn(`auto approve/push ${id} failed: ${e}`);
        }
      }
    }
    return created;
  }

  private async generateIn(docType: string, docId: string, settings: FinanceSettings, rule: (typeof POSTING_RULES)[string], created: string[]) {
    await this.prisma.$transaction(async (tx) => {
      // 同一单据的生成串行执行(审批回调与补生成可能并发),保证幂等
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`voucher:${docType}:${docId}`}))`;
      // 单据类规则按单据所属公司本位币记账(单据 rate 已按它折算);按帐套发起的规则 companyOf 为空,自己取帐套本位币
      const docCompanyId = MANUAL_RULES.has(docType) ? null : ((await this.registry.docType(docType)?.companyOf?.(tx, docId)) ?? null);
      const baseCurrency = await companyCurrency(tx, docCompanyId);
      const draft = await rule(new PostingContext(tx, settings, baseCurrency), docId);
      if (!draft) return;
      // 按帐套合并分组
      const byBook = new Map<string, { book: Awaited<ReturnType<VoucherService['bookFor']>>; lines: DraftLine[] }>();
      const fixedBook = draft.bookId ? await tx.accountBook.findUnique({ where: { id: draft.bookId } }) : null;
      const companyId = fixedBook ? null : docCompanyId;
      for (const g of draft.groups) {
        const book = fixedBook ?? (await this.bookFor(g.projectId, companyId));
        const entry = byBook.get(book.id) ?? { book, lines: [] };
        entry.lines.push(...g.lines.filter((l) => !l.debit.isZero() || !l.credit.isZero()));
        byBook.set(book.id, entry);
      }
      for (const { book, lines } of byBook.values()) {
        if (!lines.length) continue;
        if (await this.activeVoucher(tx, docType, docId, book.id)) continue;
        // 金额按 baseCurrency 算出,只能记入同本位币的帐套(如项目帐套挂在另一本位币的公司下时拒绝,避免混币记账)
        // 按帐套发起的手工规则(折旧 / 处置等)分录币种由规则自己按资产所属公司定,不在此校验
        if (!fixedBook && !MANUAL_RULES.has(docType) && (await bookCurrency(tx, book.id)) !== baseCurrency) {
          throw new BizException('finance.bookCurrencyMismatch', 400, { book: book.code, currency: baseCurrency });
        }
        this.balance(lines);
        const word = settings.voucherWord || '记';
        const { date, period, shifted, voucherNo } = await this.numberFor(tx, book, draft.date, word);
        const totalDebit = lines.reduce((s, l) => s.add(l.debit), ZERO);
        const totalCredit = lines.reduce((s, l) => s.add(l.credit), ZERO);
        const v = await tx.voucher.create({
          data: {
            bookId: book.id, voucherNo, voucherDate: date, period, word, sourceType: docType, sourceId: docId, sourceNo: draft.sourceNo,
            summary: shifted ? `${draft.summary}(原期间已关账,顺延至 ${period})` : draft.summary,
            totalDebit, totalCredit, attachments: draft.attachments,
            lines: { create: lines.map((l, i) => ({ ...l, seq: i + 1 })) },
          },
        });
        created.push(v.id);
      }
    });
  }

  // ---------------- 生成失败记录 / 重试 ----------------

  /** 记一条生成失败(同一单据只留一条,累计次数);记录本身失败只写日志,不掩盖原错误 */
  private async recordFailure(docType: string, docId: string, e: unknown) {
    try {
      const message = e instanceof BizException ? e.key : String(e instanceof Error ? e.message : e).slice(0, 480);
      const params = e instanceof BizException && e.params ? (e.params as Prisma.InputJsonValue) : Prisma.JsonNull;
      const dt = this.registry.docType(docType);
      const [companyId, idx] = await Promise.all([
        dt?.companyOf?.(this.prisma, docId).catch(() => null) ?? null,
        dt?.indexDoc?.(docId).catch(() => null) ?? null,
      ]);
      await this.prisma.voucherFailure.upsert({
        where: { docType_docId: { docType, docId } },
        create: { docType, docId, docNo: idx?.docNo ?? null, companyId: companyId ?? null, message, params },
        update: { message, params, attempts: { increment: 1 }, lastAt: new Date(), ...(idx?.docNo ? { docNo: idx.docNo } : {}) },
      });
    } catch (err) {
      this.logger.error(`record voucher failure ${docType}:${docId} failed: ${err}`);
    }
  }

  /** 生成失败清单(当前公司;集团视图看全部) */
  async failures() {
    const scope = companyBookWhere().companyId?.in;
    const where: Prisma.VoucherFailureWhereInput = scope ? { OR: [{ companyId: { in: scope } }, { companyId: null }] } : {};
    const rows = await this.prisma.voucherFailure.findMany({ where, orderBy: { lastAt: 'desc' }, take: 500 });
    // 错误键按服务端词条译好(中英各一),前端直接显示
    const text = (r: (typeof rows)[number], lang: 'zh-CN' | 'en-US') => t(r.message, lang, (r.params ?? undefined) as Record<string, unknown> | undefined);
    return rows.map((r) => ({ ...r, route: this.registry.docType(r.docType)?.route(r.docId) ?? null, textZh: text(r, 'zh-CN'), textEn: text(r, 'en-US') }));
  }

  /** 重试:ids 为空 = 重试全部(当前公司) */
  async retryFailures(user: AuthUser, ids?: string[]) {
    const list = ids?.length ? await this.prisma.voucherFailure.findMany({ where: { id: { in: ids } } }) : await this.failures();
    let ok = 0;
    const errors: { docType: string; docId: string; message: string }[] = [];
    for (const f of list) {
      try {
        // 来源单据已不是审批通过状态(被删除 / 退回)时生成规则返回空,失败记录随之清除
        await this.generate(f.docType, f.docId);
        ok++;
      } catch (e) {
        errors.push({ docType: f.docType, docId: f.docId, message: e instanceof BizException ? e.key : String(e) });
      }
    }
    await this.audit.log(user.id, 'finance.voucher.retry', 'finance:voucher', { ok, errors: errors.length });
    return { ok, errors: errors.slice(0, 50) };
  }

  // ---------------- 审核 / 修改 / 作废 ----------------

  async load(id: string): Promise<VoucherWithLines> {
    const v = await this.prisma.voucher.findUnique({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } }, book: { include: { parent: true } }, reversal: true } });
    if (!v) throw new BizException('common.notFound', 404);
    return v;
  }

  /** 审核校验:借贷平衡、科目为在用末级、辅助核算齐全 */
  async check(v: { lines: Pick<VoucherWithLines['lines'][number], 'seq' | 'accountCode' | 'debit' | 'credit' | 'deptId' | 'projectId' | 'partnerId' | 'employeeId' | 'contractCode'>[] }) {
    const dr = v.lines.reduce((s, l) => s.add(l.debit), ZERO);
    const cr = v.lines.reduce((s, l) => s.add(l.credit), ZERO);
    if (!dr.equals(cr)) throw new BizException('finance.unbalanced', 400, { debit: dr.toString(), credit: cr.toString() });
    const accounts = await this.prisma.account.findMany({ where: { code: { in: v.lines.map((l) => l.accountCode) } } });
    for (const l of v.lines) {
      const a = accounts.find((x) => x.code === l.accountCode);
      if (!a || !a.isActive || !a.isLeaf) throw new BizException('finance.accountInvalid', 400, { row: l.seq, code: l.accountCode });
      const missing = [
        a.auxDept && !l.deptId && '部门', a.auxProject && !l.projectId && '项目', a.auxPartner && !l.partnerId && '往来单位',
        a.auxEmployee && !l.employeeId && '员工', a.auxContract && !l.contractCode && '合同',
      ].filter(Boolean);
      if (missing.length) throw new BizException('finance.auxRequired', 400, { row: l.seq, code: l.accountCode, aux: missing.join('、') });
    }
  }

  async approve(id: string, user: AuthUser | null) {
    const v = await this.load(id);
    if (v.status !== 'pending') throw new BizException('finance.voucherState');
    // 不相容职务分离:手工凭证的制单人不能审核自己的凭证
    if (v.createdById && user && v.createdById === user.id) throw new BizException('finance.selfApprove');
    await this.check(v);
    await this.prisma.voucher.update({ where: { id }, data: { status: 'approved', reviewerId: user?.id ?? null, reviewedAt: new Date() } });
    await this.audit.log(user?.id ?? null, 'finance.voucher.approve', `voucher:${id}`, { voucherNo: v.voucherNo });
  }

  /** 反审核:已审核未推送的退回待审核 */
  async unapprove(id: string, user: AuthUser) {
    const v = await this.load(id);
    if (v.status !== 'approved' && v.status !== 'failed') throw new BizException('finance.voucherState');
    if (v.reversal) throw new BizException('finance.voucherReversed', 400, { no: v.reversal.voucherNo });
    await this.prisma.voucher.update({ where: { id }, data: { status: 'pending', reviewerId: null, reviewedAt: null } });
    await this.audit.log(user.id, 'finance.voucher.unapprove', `voucher:${id}`);
  }

  /** 待审核凭证可调整科目与辅助核算(金额不可改,金额以业务单据为准) */
  async updateLines(id: string, user: AuthUser, lines: { id: string; accountCode: string; deptId?: string | null; projectId?: string | null; partnerId?: string | null; employeeId?: string | null; contractCode?: string | null }[]) {
    const v = await this.load(id);
    if (v.status !== 'pending') throw new BizException('finance.voucherState');
    await this.prisma.$transaction(lines.filter((l) => v.lines.some((x) => x.id === l.id)).map((l) => this.prisma.voucherLine.update({
      where: { id: l.id },
      data: { accountCode: l.accountCode, deptId: l.deptId ?? null, projectId: l.projectId ?? null, partnerId: l.partnerId ?? null, employeeId: l.employeeId ?? null, contractCode: l.contractCode ?? null },
    })));
    await this.audit.log(user.id, 'finance.voucher.edit', `voucher:${id}`, { lines });
  }

  /** 作废:已推送的凭证不能在本系统作废(需在财务系统红冲) */
  async void(id: string, user: AuthUser) {
    const v = await this.load(id);
    if (v.status === 'pushed' || v.status === 'void') throw new BizException('finance.voucherState');
    if (v.reversal) throw new BizException('finance.voucherReversed', 400, { no: v.reversal.voucherNo });
    // 红字凭证作废后解除与原凭证的冲销关系,原凭证恢复有效,可再次红冲
    await this.prisma.voucher.update({ where: { id }, data: { status: 'void', reversalOfId: null } });
    await this.audit.log(user.id, 'finance.voucher.void', `voucher:${id}`, { voucherNo: v.voucherNo });
  }

  /** 重新生成:删除未推送凭证后按当前规则与映射重新生成(科目映射调整后使用) */
  /**
   * 重新生成:
   *  - 未推送、未被红冲的凭证:删除后按当前规则与映射重新生成(科目映射调整后使用)
   *  - 已被红冲的凭证(含已推送):保留原凭证与红字凭证,按来源单据生成新的蓝字凭证
   */
  async regenerate(id: string, user: AuthUser) {
    const v = await this.load(id);
    // 手工凭证 / 期初没有来源单据,不能「重新生成」(否则删掉后生成不回来)
    if (v.reversalOfId || !POSTING_RULES[v.sourceType]) throw new BizException('finance.voucherState');
    if (v.reversal) {
      if (v.reversal.status === 'pending') throw new BizException('finance.reversalPending', 400, { no: v.reversal.voucherNo });
    } else {
      if (v.status === 'pushed') throw new BizException('finance.voucherState');
      await this.prisma.voucher.delete({ where: { id } });
    }
    const ids = await this.generate(v.sourceType, v.sourceId);
    await this.audit.log(user.id, 'finance.voucher.regenerate', `voucher:${id}`, { newIds: ids });
    return ids;
  }

  /**
   * 红冲:为已审核 / 已推送的凭证生成一张红字冲销凭证(同帐套、同科目与辅助核算,金额取负),状态为待审核。
   * 冲销日期默认今天,落在已关账期间的顺延到下一开放期间。已推送凭证的红字凭证审核后同样推送到财务系统。
   */
  async reverse(id: string, user: AuthUser, reason: string, date?: string) {
    const v = await this.load(id);
    if (v.reversalOfId) throw new BizException('finance.reverseReversal');
    if (v.status !== 'approved' && v.status !== 'pushed') throw new BizException('finance.voucherState');
    if (v.reversal) throw new BizException('finance.voucherReversed', 400, { no: v.reversal.voucherNo });
    const settings = await this.settings();
    const neg = (d: Prisma.Decimal) => d.neg();
    const created = await this.prisma.$transaction(async (tx) => {
      const { date: vDate, period, shifted, voucherNo } = await this.numberFor(tx, v.book, date ? new Date(date) : new Date(new Date().toISOString().slice(0, 10)), v.word || settings.voucherWord || '记');
      const summary = `冲销 ${v.voucherNo}:${reason}`.slice(0, 480);
      return tx.voucher.create({
        data: {
          bookId: v.bookId, voucherNo, voucherDate: vDate, period, word: v.word, sourceType: v.sourceType, sourceId: v.sourceId, sourceNo: v.sourceNo,
          summary: shifted ? `${summary}(原期间已关账,顺延至 ${period})` : summary,
          totalDebit: neg(v.totalDebit), totalCredit: neg(v.totalCredit), attachments: 0, reversalOfId: v.id,
          lines: {
            create: v.lines.map((l) => ({
              seq: l.seq, summary: `冲销 ${l.summary}`.slice(0, 480), accountCode: l.accountCode, debit: neg(l.debit), credit: neg(l.credit),
              currency: l.currency, rate: l.rate, origAmount: neg(l.origAmount),
              deptId: l.deptId, projectId: l.projectId, partnerId: l.partnerId, employeeId: l.employeeId, contractCode: l.contractCode,
              taxCode: l.taxCode, taxBase: l.taxBase ? neg(l.taxBase) : null, cashFlowItem: l.cashFlowItem,
            })),
          },
        },
      });
    }).catch((e: unknown) => {
      // 并发红冲同一凭证:reversalOfId 唯一约束兜底
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BizException('finance.voucherReversed', 400, { no: '' });
      throw e;
    });
    await this.audit.log(user.id, 'finance.voucher.reverse', `voucher:${id}`, { voucherNo: v.voucherNo, reversalNo: created.voucherNo, reason });
    return { id: created.id, voucherNo: created.voucherNo };
  }

  /** 各类记账单据「审批通过」的单据 id(补生成、单据—凭证对账共用) */
  approvedSources(): Record<string, () => Promise<{ id: string }[]>> {
    return {
      expense_claim: () => this.prisma.expenseClaim.findMany({ where: { status: 'approved' }, select: { id: true } }),
      travel_claim: () => this.prisma.travelClaim.findMany({ where: { status: 'approved' }, select: { id: true } }),
      loan_bill: () => this.prisma.loanBill.findMany({ where: { status: 'approved' }, select: { id: true } }),
      goods_receipt: () => this.prisma.goodsReceipt.findMany({ where: { status: 'approved' }, select: { id: true } }),
      delivery_note: () => this.prisma.deliveryNote.findMany({ where: { status: 'approved' }, select: { id: true } }),
      receipt: () => this.prisma.fundBill.findMany({ where: { status: 'approved', docType: 'receipt' }, select: { id: true } }),
      payment: () => this.prisma.fundBill.findMany({ where: { status: 'approved', docType: 'payment' }, select: { id: true } }),
      owner_measurement: () => this.prisma.ownerMeasurement.findMany({ where: { status: 'approved' }, select: { id: true } }),
      sub_settlement: () => this.prisma.subSettlement.findMany({ where: { status: 'approved' }, select: { id: true } }),
      final_settlement: () => this.prisma.finalSettlement.findMany({ where: { status: 'approved', contractKind: 'main' }, select: { id: true } }),
      sub_final_settlement: () => this.prisma.finalSettlement.findMany({ where: { status: 'approved', contractKind: 'sub' }, select: { id: true } }),
      retention_release: () => this.prisma.retentionRelease.findMany({ where: { status: 'approved', contractKind: 'main' }, select: { id: true } }),
      sub_retention_release: () => this.prisma.retentionRelease.findMany({ where: { status: 'approved', contractKind: 'sub' }, select: { id: true } }),
      labor_timesheet: () => this.prisma.laborTimesheet.findMany({ where: { status: 'approved' }, select: { id: true } }),
      equipment_usage: () => this.prisma.equipmentUsage.findMany({ where: { status: 'approved' }, select: { id: true } }),
      material_issue: () => this.prisma.materialIssue.findMany({ where: { status: 'approved' }, select: { id: true } }),
      material_return: () => this.prisma.materialReturn.findMany({ where: { status: 'approved' }, select: { id: true } }),
      sales_return: () => this.prisma.salesReturn.findMany({ where: { status: 'approved' }, select: { id: true } }),
      purchase_return: () => this.prisma.purchaseReturn.findMany({ where: { status: 'approved' }, select: { id: true } }),
      stock_count: () => this.prisma.stockCount.findMany({ where: { status: 'approved' }, select: { id: true } }),
      landed_cost: () => this.prisma.landedCost.findMany({ where: { status: 'approved' }, select: { id: true } }),
      commission_settlement: () => this.prisma.commissionSettlement.findMany({ where: { status: 'approved' }, select: { id: true } }),
      export_refund: () => this.prisma.exportRefund.findMany({ where: { status: 'approved' }, select: { id: true } }),
      production_issue: () => this.prisma.productionIssue.findMany({ where: { status: 'approved' }, select: { id: true } }),
      production_return: () => this.prisma.productionReturn.findMany({ where: { status: 'approved' }, select: { id: true } }),
      daily_settlement: () => this.prisma.dailySettlement.findMany({ where: { status: 'approved' }, select: { id: true } }),
      member_topup: () => this.prisma.memberTopup.findMany({ where: { status: 'approved' }, select: { id: true } }),
      trip_pod: () => this.prisma.tripPod.findMany({ where: { status: 'approved' }, select: { id: true } }),
      trip_expense: () => this.prisma.tripExpense.findMany({ where: { status: 'approved' }, select: { id: true } }),
      vehicle_service: () => this.prisma.vehicleService.findMany({ where: { status: 'approved' }, select: { id: true } }),
      kitchen_issue: () => this.prisma.kitchenIssue.findMany({ where: { status: 'approved' }, select: { id: true } }),
      group_meal: () => this.prisma.groupMeal.findMany({ where: { status: 'approved' }, select: { id: true } }),
      cost_allocation: () => this.prisma.costAllocation.findMany({ where: { status: 'approved' }, select: { id: true } }),
      production_receipt: () => this.prisma.productionReceipt.findMany({ where: { status: 'approved' }, select: { id: true } }),
      payment_request: () => this.prisma.paymentRequest.findMany({ where: { status: 'approved' }, select: { id: true } }),
      deposit_payment: () => this.prisma.depositPayment.findMany({ where: { status: 'approved' }, select: { id: true } }),
      payroll: () => this.prisma.payroll.findMany({ where: { status: 'approved' }, select: { id: true } }),
      fixed_asset: () => this.prisma.fixedAsset.findMany({ where: { status: 'approved' }, select: { id: true } }),
      asset_change: () => this.prisma.assetChange.findMany({ where: { status: 'approved' }, select: { id: true } }),
    };
  }

  /**
   * 单据是否已到记账时点:单据定义了 postOn(如付款类 = 出纳付款)且本单流程确实配了该经办节点时,要到达该里程碑才记账;
   * 否则审批通过即记账(与审批回调里的判断一致)
   */
  async dueForPosting(docType: string, docId: string) {
    const dt = this.registry.docType(docType);
    if (!dt?.postOn || dt.postOn === 'approved') return true;
    if (!(await dt.flowIncludes?.(docId, dt.postOn))) return true;
    const last = await this.prisma.docEvent.findFirst({ where: { docType, docId, event: { in: [dt.postOn, 'voided'] } }, orderBy: { at: 'desc' } });
    return last?.event === dt.postOn;
  }

  /**
   * 已到记账时点却没有有效凭证的单据(只看已启用的单据类凭证规则)。
   * 「有凭证」= 有任何未作废的凭证(含已红冲的一对:红冲后是否重新生成由会计决定);只有作废凭证的单据算缺凭证。
   */
  async missingVoucherDocs(): Promise<{ docType: string; docId: string }[]> {
    const settings = await this.settings();
    const sources = this.approvedSources();
    const out: { docType: string; docId: string }[] = [];
    for (const docType of settings.enabledDocTypes) {
      const ids = ((await sources[docType]?.()) ?? []).map((r) => r.id);
      if (!ids.length) continue;
      const has = new Set((await this.prisma.voucher.findMany({ where: { sourceType: docType, sourceId: { in: ids }, status: { not: 'void' } }, select: { sourceId: true }, distinct: ['sourceId'] })).map((v) => v.sourceId));
      for (const id of ids) if (!has.has(id) && (await this.dueForPosting(docType, id)) && (await this.wouldPost(docType, id, settings))) out.push({ docType, docId: id });
    }
    return out;
  }

  /** 试算规则:会产生非零分录才算「应有凭证」(如盘点无差异、金额为 0 的单据本来就不出凭证);规则报错视为应有(会落到失败清单) */
  private async wouldPost(docType: string, docId: string, settings: FinanceSettings) {
    const rule = POSTING_RULES[docType];
    if (!rule) return false;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const companyId = (await this.registry.docType(docType)?.companyOf?.(tx, docId)) ?? null;
        const draft = await rule(new PostingContext(tx, settings, await companyCurrency(tx, companyId)), docId);
        return !!draft && draft.groups.some((g) => g.lines.some((l) => !l.debit.isZero() || !l.credit.isZero()));
      });
    } catch {
      return true;
    }
  }

  /** 已启用但补生成 / 对账取不到单据清单的规则(新增单据类型忘了登记时在这里暴露,不再静默跳过) */
  async unsupportedDocTypes() {
    const settings = await this.settings();
    const sources = this.approvedSources();
    return settings.enabledDocTypes.filter((t) => !sources[t] && !MANUAL_RULES.has(t));
  }

  /** 补生成:为已到记账时点但还没有有效凭证的单据生成(上线前的历史单据、规则启用后的补录、凭证被作废的单据) */
  async backfill(user: AuthUser) {
    let created = 0;
    const errors: { docType: string; docId: string; message: string }[] = [];
    for (const { docType, docId } of await this.missingVoucherDocs()) {
      try {
        created += (await this.generate(docType, docId)).length;
      } catch (e) {
        errors.push({ docType, docId, message: e instanceof BizException ? e.key : String(e) });
      }
    }
    const unsupported = await this.unsupportedDocTypes();
    await this.audit.log(user.id, 'finance.voucher.backfill', 'finance:voucher', { created, errors: errors.length, unsupported });
    return { created, errors: errors.slice(0, 50), unsupported };
  }

  // ---------------- 推送 ----------------

  /** 组装标准凭证报文:科目、辅助核算转换为外部系统编码(有对照用对照,没有用本系统编码) */
  private async payload(v: Omit<VoucherWithLines, 'reversal'>): Promise<VoucherPayload> {
    const lines = v.lines;
    const ids = (k: 'deptId' | 'projectId' | 'partnerId' | 'employeeId') => [...new Set(lines.map((l) => l[k]).filter(Boolean) as string[])];
    const [accounts, orgs, projects, partners, users, maps] = await Promise.all([
      this.prisma.account.findMany({ where: { code: { in: lines.map((l) => l.accountCode) } } }),
      this.prisma.org.findMany({ where: { id: { in: ids('deptId') } } }),
      this.prisma.project.findMany({ where: { id: { in: ids('projectId') } } }),
      this.prisma.partner.findMany({ where: { id: { in: ids('partnerId') } } }),
      this.prisma.user.findMany({ where: { id: { in: ids('employeeId') } } }),
      this.prisma.externalMapping.findMany({ where: { system: 'finance' } }),
    ]);
    const ext = (kind: string, id: string | null, fallback?: string) => (id ? maps.find((m) => m.kind === kind && m.localId === id)?.externalCode ?? fallback : undefined);
    // 项目帐套未配置外部帐套号:推到上级公司帐套,靠项目辅助核算归集到公司总账
    const book = v.book.externalCode ?? v.book.parent?.externalCode ?? v.book.code;
    return {
      book, voucherNo: v.voucherNo, word: v.word, date: v.voucherDate.toISOString().slice(0, 10), period: v.period, summary: v.summary,
      attachments: v.attachments, source: { type: v.sourceType, id: v.sourceId, no: v.sourceNo },
      lines: lines.map((l) => {
        const a = accounts.find((x) => x.code === l.accountCode);
        return {
          seq: l.seq, summary: l.summary, account: a?.externalCode || l.accountCode, accountName: a?.nameZh ?? '',
          debit: num(l.debit), credit: num(l.credit), currency: l.currency, rate: num(l.rate), origAmount: num(l.origAmount),
          aux: {
            dept: ext('dept', l.deptId, orgs.find((o) => o.id === l.deptId)?.code),
            project: ext('project', l.projectId, projects.find((p) => p.id === l.projectId)?.code),
            partner: ext('partner', l.partnerId, partners.find((p) => p.id === l.partnerId)?.code),
            employee: ext('employee', l.employeeId, users.find((u) => u.id === l.employeeId)?.username),
            contract: l.contractCode ?? undefined,
          },
        };
      }),
    };
  }

  async push(ids: string[], user: AuthUser | null) {
    const settings = await this.settings();
    const connector = createConnector(settings.connector, settings.webhookUrl, settings.connectorConfig);
    const results: { id: string; voucherNo: string; ok: boolean; externalId?: string | null; message?: string }[] = [];
    for (const id of ids) {
      const v = await this.load(id);
      if (v.status !== 'approved' && v.status !== 'failed') {
        results.push({ id, voucherNo: v.voucherNo, ok: false, message: 'status' });
        continue;
      }
      try {
        const r = await connector.push(await this.payload(v));
        await this.prisma.voucher.update({ where: { id }, data: { status: 'pushed', pushedAt: new Date(), externalId: r.externalId, pushError: null, pushCount: { increment: 1 } } });
        results.push({ id, voucherNo: v.voucherNo, ok: true, externalId: r.externalId });
      } catch (e) {
        if (e instanceof BizException && e.key === 'finance.connectorManual') throw e;
        const message = e instanceof BizException ? `${e.key} ${JSON.stringify(e.params ?? {})}` : String(e);
        await this.prisma.voucher.update({ where: { id }, data: { status: 'failed', pushError: message.slice(0, 500), pushCount: { increment: 1 } } });
        results.push({ id, voucherNo: v.voucherNo, ok: false, message });
      }
    }
    await this.audit.log(user?.id ?? null, 'finance.voucher.push', 'finance:voucher', { connector: settings.connector, ok: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length });
    return results;
  }

  /** 导出 Excel 方式:财务系统导入成功后标记已推送(可填外部凭证号) */
  async markPushed(items: { id: string; externalId?: string }[], user: AuthUser) {
    for (const it of items) {
      const v = await this.load(it.id);
      if (v.status !== 'approved' && v.status !== 'failed') continue;
      await this.prisma.voucher.update({ where: { id: it.id }, data: { status: 'pushed', pushedAt: new Date(), externalId: it.externalId ?? null, pushError: null } });
    }
    await this.audit.log(user.id, 'finance.voucher.mark_pushed', 'finance:voucher', { count: items.length });
  }

  /** 导出凭证(通用导入格式:一行一条分录,科目与辅助核算为外部编码) */
  async exportExcel(where: Prisma.VoucherWhereInput) {
    const list = await this.prisma.voucher.findMany({ where, include: { lines: { orderBy: { seq: 'asc' } }, book: { include: { parent: true } } }, orderBy: [{ bookId: 'asc' }, { voucherNo: 'asc' }], take: 2000 });
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('凭证');
    ws.columns = [
      ['帐套', 'book', 12], ['凭证字', 'word', 8], ['凭证号', 'voucherNo', 22], ['日期', 'date', 12], ['期间', 'period', 9], ['附件数', 'attachments', 8],
      ['分录号', 'seq', 7], ['摘要', 'summary', 36], ['科目编码', 'account', 12], ['科目名称', 'accountName', 22], ['借方', 'debit', 14], ['贷方', 'credit', 14],
      ['币种', 'currency', 7], ['汇率', 'rate', 10], ['原币金额', 'origAmount', 14], ['部门', 'dept', 10], ['项目', 'project', 14], ['往来单位', 'partner', 14],
      ['员工', 'employee', 12], ['合同', 'contract', 14], ['来源单据', 'sourceNo', 18],
    ].map(([header, key, width]) => ({ header: header as string, key: key as string, width: width as number }));
    ws.getRow(1).font = { bold: true };
    for (const v of list) {
      const p = await this.payload(v);
      for (const l of p.lines) {
        ws.addRow({ book: p.book, word: p.word, voucherNo: p.voucherNo, date: p.date, period: p.period, attachments: p.attachments, seq: l.seq, summary: l.summary, account: l.account, accountName: l.accountName, debit: l.debit || null, credit: l.credit || null, currency: l.currency, rate: l.rate, origAmount: l.origAmount, ...l.aux, sourceNo: p.source.no });
      }
    }
    ['debit', 'credit', 'origAmount'].forEach((k) => (ws.getColumn(k).numFmt = '#,##0.00'));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ---------------- 科目余额表 ----------------

  /**
   * 科目余额表(已审核 + 已推送的凭证):期初 / 本期借方 / 本期贷方 / 期末,按余额方向列示。
   * includeChildren:公司帐套含下级项目帐套 → 公司总账口径(内部往来科目双方方向相反,汇总后自动抵消)
   * projectId:只看某个项目(按项目辅助核算)
   */
  async trialBalance(bookId: string, period: string, includeChildren: boolean, projectId?: string) {
    if (!(await this.prisma.accountBook.findFirst({ where: { id: bookId, ...companyBookWhere() }, select: { id: true } }))) throw new BizException('common.notFound', 404);
    const bookIds = [bookId];
    if (includeChildren) {
      const stack = [bookId];
      while (stack.length) {
        const kids = await this.prisma.accountBook.findMany({ where: { parentId: stack.pop()! }, select: { id: true } });
        kids.forEach((k) => { bookIds.push(k.id); stack.push(k.id); });
      }
    }
    const base: Prisma.VoucherLineWhereInput = {
      voucher: { bookId: { in: bookIds }, status: { in: ['approved', 'pushed'] } },
      ...(projectId ? { projectId } : {}),
    };
    const [opening, current, accounts] = await Promise.all([
      this.prisma.voucherLine.groupBy({ by: ['accountCode'], where: { ...base, voucher: { ...(base.voucher as object), period: { lt: period } } }, _sum: { debit: true, credit: true } }),
      this.prisma.voucherLine.groupBy({ by: ['accountCode'], where: { ...base, voucher: { ...(base.voucher as object), period } }, _sum: { debit: true, credit: true } }),
      this.prisma.account.findMany({ orderBy: { code: 'asc' } }),
    ]);
    const codes = [...new Set([...opening, ...current].map((r) => r.accountCode))].sort();
    const rows = codes.map((code) => {
      const a = accounts.find((x) => x.code === code);
      const sign = a?.direction === 'credit' ? -1 : 1;
      const o = opening.find((r) => r.accountCode === code);
      const c = current.find((r) => r.accountCode === code);
      const openingBal = sign * (num(o?._sum.debit) - num(o?._sum.credit));
      const debit = num(c?._sum.debit);
      const credit = num(c?._sum.credit);
      return {
        code, nameZh: a?.nameZh ?? code, nameEn: a?.nameEn ?? code, direction: a?.direction ?? 'debit', category: a?.category,
        opening: openingBal, debit, credit, closing: openingBal + sign * (debit - credit),
      };
    });
    const total = rows.reduce((s, r) => ({ debit: s.debit + r.debit, credit: s.credit + r.credit }), { debit: 0, credit: 0 });
    return { bookIds, rows, total: { debit: Math.round(total.debit * 100) / 100, credit: Math.round(total.credit * 100) / 100 } };
  }
}
