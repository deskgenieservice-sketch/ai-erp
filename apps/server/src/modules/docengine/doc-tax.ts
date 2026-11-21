// ============================================================
// 单据自动带税(销售 / 采购类单据,DocDef.tax 声明)
// 每行税码取值顺序:行上选的税码 → 物料默认税码(销项 / 进项)→ 财务设置默认税码 → 不计税
// 表头「单价含税」:
//   含税   税额 = 金额 × 税率 /(100 + 税率),不含税 = 金额 − 税额,价税合计 = 金额
//   不含税 税额 = 金额 × 税率 / 100,          不含税 = 金额,        价税合计 = 金额 + 税额
// 单据 totalAmount = Σ价税合计(收付款上限、应收应付都按它);另存 netAmount / taxAmount。
// 前端 BizFormPage 的实时显示与这里同口径,改算法要两边一起改。
// ============================================================
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/http';

type Db = Prisma.TransactionClient;
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));

export type TaxSide = 'sales' | 'purchase';
export const TAX_KIND: Record<TaxSide, string> = { sales: 'vat_output', purchase: 'vat_input' };

/** 财务设置里的默认税码(未设置为空串) */
export async function taxDefaults(db: Db | Prisma.TransactionClient): Promise<Record<TaxSide, string>> {
  const row = await db.setting.findUnique({ where: { key: 'finance' } });
  const v = ((row?.value ?? {}) as { taxDefaults?: Partial<Record<TaxSide, string>> }).taxDefaults ?? {};
  return { sales: v.sales ?? '', purchase: v.purchase ?? '' };
}

export interface TaxResult {
  lines: Record<string, unknown>[];
  gross: Prisma.Decimal;
  net: Prisma.Decimal;
  tax: Prisma.Decimal;
}

/** 按税码计算每行税额;lines 为引擎已算好 amount 的明细 */
export async function applyTax(db: Db, side: TaxSide, inclusive: boolean, lines: Record<string, unknown>[]): Promise<TaxResult> {
  const kind = TAX_KIND[side];
  const defaults = await taxDefaults(db);
  const itemIds = [...new Set(lines.map((l) => String(l.itemId ?? '')).filter(Boolean))];
  const items = new Map(
    (await db.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, salesTaxCode: true, purchaseTaxCode: true } }))
      .map((i) => [i.id, side === 'sales' ? i.salesTaxCode : i.purchaseTaxCode]),
  );
  const wanted = new Set<string>();
  const codeOf = lines.map((l) => {
    const c = (l.taxCode ? String(l.taxCode) : '') || items.get(String(l.itemId)) || defaults[side] || '';
    if (c) wanted.add(c);
    return c;
  });
  const codes = new Map((await db.taxCode.findMany({ where: { code: { in: [...wanted] } } })).map((c) => [c.code, c]));

  let gross = D(0), net = D(0), tax = D(0);
  const out = lines.map((l, i) => {
    const code = codeOf[i];
    const amount = D(l.amount);
    if (!code) {
      net = net.add(amount);
      gross = gross.add(amount);
      return { ...l, taxCode: null, taxRate: D(0), taxAmount: D(0), netAmount: amount };
    }
    const tc = codes.get(code);
    // 行上手选的税码必须有效且方向对(销售选销项、采购选进项);默认来源失效同样报错,提示去改物料或设置
    if (!tc || !tc.isActive || tc.kind !== kind) throw new BizException('finance.taxCodeInvalid', 400, { code });
    const rate = D(tc.rate);
    const t = inclusive
      ? amount.mul(rate).div(rate.add(100)).toDecimalPlaces(2)
      : amount.mul(rate).div(100).toDecimalPlaces(2);
    const n = inclusive ? amount.sub(t) : amount;
    net = net.add(n);
    tax = tax.add(t);
    gross = gross.add(n.add(t));
    return { ...l, taxCode: code, taxRate: rate, taxAmount: t, netAmount: n };
  });
  return { lines: out, gross, net, tax };
}
