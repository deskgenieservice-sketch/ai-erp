// ============================================================
// 账实核对(P0「账不丢、对得上」)
//   ① 单据 → 凭证:已到记账时点却没有有效凭证的单据(含生成失败的)、凭证生成失败清单
//   ② 凭证 → 单据:凭证还有效、来源单据却已不是「审批通过」(被删除 / 退回重走)的孤儿凭证
//   ③ 子账 → 总账:存货(库存流水金额 vs 库存商品 + 委托加工物资)、固定资产卡片(原值 / 累计折旧 / 减值准备 vs 1601 / 1602 / 1603)
//   ④ 本期折旧是否已计提
// 子账按公司核对(选项目帐套时按其上级公司帐套 + 全部下级帐套);总账含待审核凭证(待审核也是已入账的业务,结账前本来就要审完)。
// ============================================================
import { Injectable } from '@nestjs/common';
import { BizException } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { companyOfOrg, warehouseCompany } from '../../core/books';
import { Registry } from '../../core/registry';
import { companyBookWhere } from '../../core/request-context';
import { accumTo, costAt, holderAt, impairmentTo, withChanges } from './assets';
import { stockAccounts } from './finance-hooks';
import { periodEnd } from './fx-revaluation';
import { MANUAL_RULES, POSTING_RULES } from './posting';
import { VoucherService } from './voucher.service';

const r2 = (v: number) => Math.round(v * 100) / 100;
const prev = (p: string) => {
  const [y, m] = p.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};
/** 子账与总账差额容差(分) */
const TOL = 0.005;

export interface DocRef { docType: string; docId: string; docNo: string | null; docDate: string | null; route: string | null }

@Injectable()
export class ReconcileService {
  constructor(private readonly prisma: PrismaService, private readonly vouchers: VoucherService, private readonly registry: Registry) {}

  /** 帐套所属公司(项目帐套取上级公司帐套)与公司帐套(核对子账用) */
  private async scopeOf(bookId: string) {
    const book = await this.prisma.accountBook.findFirst({ where: { id: bookId, ...companyBookWhere() }, include: { parent: true } });
    if (!book) throw new BizException('common.notFound', 404);
    const companyId = book.companyId ?? book.parent?.companyId ?? null;
    const companyBook = book.type === 'company' ? book : book.parent ?? book;
    // 全局默认帐套(最早建的默认帐套)兜底收「判断不出公司」的单据
    const globalDefault = await this.prisma.accountBook.findFirst({ where: { isDefault: true, isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    // 单据凭证只记入公司默认帐套(及其下项目帐套);同公司另建的非默认帐套(手工账、测试账)不承担单据核对与子账核对
    return { book, companyId, companyBook, isGlobalDefault: globalDefault?.id === companyBook.id, primary: companyBook.isDefault };
  }

  private async bookTree(rootId: string) {
    const ids = [rootId];
    const stack = [rootId];
    while (stack.length) {
      const kids = await this.prisma.accountBook.findMany({ where: { parentId: stack.pop()! }, select: { id: true } });
      kids.forEach((k) => { ids.push(k.id); stack.push(k.id); });
    }
    return ids;
  }

  private async docRef(docType: string, docId: string, docNo?: string | null): Promise<DocRef> {
    const dt = this.registry.docType(docType);
    const idx = await dt?.indexDoc?.(docId).catch(() => null);
    return { docType, docId, docNo: idx?.docNo ?? docNo ?? null, docDate: idx?.docDate ? idx.docDate.toISOString().slice(0, 10) : null, route: dt?.route(docId) ?? null };
  }

  /** 单据是否属于该公司(判断不出公司的单据归全局默认帐套) */
  private async belongs(docType: string, docId: string, scope: { companyId: string | null; isGlobalDefault: boolean }) {
    const c = (await this.registry.docType(docType)?.companyOf?.(this.prisma, docId).catch(() => null)) ?? null;
    return c ? c === scope.companyId : scope.isGlobalDefault;
  }

  /** ① 缺凭证单据(截至期间末)+ 生成失败清单 */
  async missing(bookId: string, period: string) {
    const scope = await this.scopeOf(bookId);
    if (!scope.primary) return { failures: [], missing: [], unsupported: [] as string[], primary: false };
    const end = periodEnd(period).toISOString().slice(0, 10);
    const failures = (await this.vouchers.failures()).filter((f) => (f.companyId ? f.companyId === scope.companyId : scope.isGlobalDefault));
    const failed = new Set(failures.map((f) => `${f.docType}|${f.docId}`));
    const missing: DocRef[] = [];
    for (const m of await this.vouchers.missingVoucherDocs()) {
      if (failed.has(`${m.docType}|${m.docId}`) || !(await this.belongs(m.docType, m.docId, scope))) continue;
      const ref = await this.docRef(m.docType, m.docId);
      if (ref.docDate && ref.docDate > end) continue;
      missing.push(ref);
    }
    return {
      failures: failures.map((f) => ({ id: f.id, docType: f.docType, docId: f.docId, docNo: f.docNo, route: f.route, message: f.message, textZh: f.textZh, textEn: f.textEn, attempts: f.attempts, lastAt: f.lastAt })),
      missing,
      unsupported: await this.vouchers.unsupportedDocTypes(),
      primary: true,
    };
  }

  /** ② 孤儿凭证:有效凭证的来源单据已不是审批通过状态 */
  async orphans(bookId: string, period: string) {
    const { book } = await this.scopeOf(bookId);
    const sources = this.vouchers.approvedSources();
    const vs = await this.prisma.voucher.findMany({
      where: {
        bookId: book.id, period: { lte: period }, status: { not: 'void' }, reversalOfId: null, reversal: { is: null },
        sourceType: { in: Object.keys(sources).filter((t) => POSTING_RULES[t] && !MANUAL_RULES.has(t)) },
      },
      select: { id: true, voucherNo: true, status: true, sourceType: true, sourceId: true, sourceNo: true },
    });
    const approved = new Map<string, Set<string>>();
    const out: { voucherId: string; voucherNo: string; status: string; doc: DocRef }[] = [];
    for (const v of vs) {
      if (!approved.has(v.sourceType)) approved.set(v.sourceType, new Set((await sources[v.sourceType]()).map((r) => r.id)));
      if (approved.get(v.sourceType)!.has(v.sourceId)) continue;
      out.push({ voucherId: v.id, voucherNo: v.voucherNo, status: v.status, doc: await this.docRef(v.sourceType, v.sourceId, v.sourceNo) });
    }
    return out;
  }

  /** 科目余额(借 − 贷,含下级科目;未作废凭证) */
  private async glBalance(bookIds: string[], period: string, prefixes: string[]) {
    const agg = await this.prisma.voucherLine.aggregate({
      where: {
        voucher: { bookId: { in: bookIds }, status: { not: 'void' }, period: { lte: period } },
        OR: prefixes.flatMap((c) => [{ accountCode: c }, { accountCode: { startsWith: `${c}.` } }]),
      },
      _sum: { debit: true, credit: true },
    });
    return Number(agg._sum.debit ?? 0) - Number(agg._sum.credit ?? 0);
  }

  /** ③④ 子账 vs 总账 + 折旧 */
  async subledgers(bookId: string, period: string) {
    const scope = await this.scopeOf(bookId);
    if (!scope.primary) {
      return { scope: { bookId: scope.companyBook.id, bookCode: scope.companyBook.code, includeChildren: true }, primary: false, rows: [] as { key: string; accounts: string[]; ledger: number; gl: number; diff: number; ok: boolean }[], unassignedWarehouses: [] as { code: string; nameZh: string; nameEn: string; amount: number }[], depreciation: { period, done: true, due: 0 } };
    }
    const bookIds = await this.bookTree(scope.companyBook.id);
    const end = periodEnd(period);
    const settings = await this.vouchers.settings();
    const acc = (k: string, dflt: string) => settings.accounts[k] || dflt;

    // 存货:按仓库所属公司归集库存流水金额
    const warehouses = await this.prisma.warehouse.findMany({ select: { id: true, code: true, nameZh: true, nameEn: true } });
    const whCompany = new Map<string, string | null>();
    for (const w of warehouses) whCompany.set(w.id, await warehouseCompany(this.prisma, w.id));
    const moveSums = await this.prisma.stockMove.groupBy({ by: ['warehouseId'], where: { moveDate: { lte: end } }, _sum: { amount: true } });
    let stock = 0;
    const unassigned: { code: string; nameZh: string; nameEn: string; amount: number }[] = [];
    for (const m of moveSums) {
      const amt = Number(m._sum.amount ?? 0);
      const c = whCompany.get(m.warehouseId) ?? null;
      if (c === null) {
        const w = warehouses.find((x) => x.id === m.warehouseId);
        if (w && Math.abs(amt) >= TOL) unassigned.push({ code: w.code, nameZh: w.nameZh, nameEn: w.nameEn, amount: r2(amt) });
        // 判断不出公司的仓库只在全局默认帐套里计入,避免各公司重复计
        if (scope.isGlobalDefault) stock += amt;
      } else if (c === scope.companyId) stock += amt;
    }
    const invAccounts = [acc('inventory', '1405'), ...stockAccounts().map(([k, c]) => acc(k, c))];
    const invGl = await this.glBalance(bookIds, period, invAccounts);

    // 固定资产卡片:截至期末仍在账上的资产(已入账、未处置),按当期保管部门所属公司
    const depDone = !!(await this.prisma.voucher.findFirst({ where: { sourceType: 'depreciation', sourceId: period, status: { not: 'void' }, reversalOfId: null, reversal: { is: null } }, select: { id: true } }));
    const accPeriod = depDone ? period : prev(period);
    const assets = (await withChanges(this.prisma, await this.prisma.fixedAsset.findMany({ where: { status: 'approved', docDate: { lte: end } } })))
      .filter((a) => !a.disposalDate || a.disposalDate.toISOString().slice(0, 7) > period);
    let cost = 0, accum = 0, impair = 0, depDue = 0;
    for (const a of assets) {
      const h = holderAt(a, period);
      if ((await companyOfOrg(this.prisma, h.deptId)) !== scope.companyId) continue;
      cost += costAt(a, period);
      accum += accumTo(a, accPeriod);
      impair += impairmentTo(a, period);
      depDue += accumTo(a, period) - accumTo(a, prev(period));
    }
    const [faGl, adGl, imGl] = await Promise.all([
      this.glBalance(bookIds, period, [acc('fixedAsset', '1601')]),
      this.glBalance(bookIds, period, [acc('accumDep', '1602')]),
      this.glBalance(bookIds, period, [acc('assetImpairment', '1603')]),
    ]);
    const row = (key: string, accounts: string[], ledger: number, gl: number) => ({ key, accounts, ledger: r2(ledger), gl: r2(gl), diff: r2(ledger - gl), ok: Math.abs(ledger - gl) < TOL });
    return {
      scope: { bookId: scope.companyBook.id, bookCode: scope.companyBook.code, includeChildren: true }, primary: true,
      rows: [
        row('inventory', invAccounts, stock, invGl),
        row('fixedAsset', [acc('fixedAsset', '1601')], cost, faGl),
        // 累计折旧、减值准备是贷方科目:总账取 贷 − 借
        row('accumDep', [acc('accumDep', '1602')], accum, -adGl),
        row('impairment', [acc('assetImpairment', '1603')], impair, -imGl),
      ],
      unassignedWarehouses: unassigned,
      depreciation: { period, done: depDone, due: r2(depDue) },
    };
  }

  /** 结账检查用汇总:阻断项(失败 / 缺凭证)与提醒项(孤儿凭证 / 子账差异 / 未计提折旧) */
  async summary(bookId: string, period: string) {
    const [m, o, s] = await Promise.all([this.missing(bookId, period), this.orphans(bookId, period), this.subledgers(bookId, period)]);
    return {
      failures: m.failures.length, missing: m.missing.length, unsupported: m.unsupported,
      orphans: o.length, subledgerDiffs: s.rows.filter((r) => !r.ok).map((r) => r.key),
      unassignedWarehouses: s.unassignedWarehouses.length,
      depreciationPending: !s.depreciation.done && Math.abs(s.depreciation.due) >= TOL,
    };
  }
}

export type ReconcileSummary = Awaited<ReturnType<ReconcileService['summary']>>;
