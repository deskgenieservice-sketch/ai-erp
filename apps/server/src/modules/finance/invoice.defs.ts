// ============================================================
// 发票登记:销项发票(开给客户)/ 进项发票(收到供应商)
// 只做台账与勾稽,不生成凭证——销项 / 进项税已在发货 / 入库凭证里按税码确认,这里再记账会重复。
// 勾稽:
//   - 来源单据(销售合同 / 发货单 / 采购订单 / 入库单)已开票金额回写 invoicedAmount,累计不得超过单据价税合计
//   - 发票税额须与 不含税金额 × 税率 相符(容差 1.00,多行票面逐行四舍五入会有分差)
//   - 同一往来单位同方向发票号不得重复登记(驳回 / 作废的除外)
//   - 税务台账「发票勾稽」按期间对比账面税额与已登记发票税额(tax.service.ts)
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { DocDef, DocRecord } from '../docengine/doc-def';
import { bizToday } from '../../core/biz-date';
import { assertTaxCodeUsable, dayOf } from './tax-code';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const num = (v: unknown) => Number(v ?? 0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);

export type InvoiceDirection = 'out' | 'in';

type SourceModel = 'salesContract' | 'deliveryNote' | 'purchaseOrder' | 'goodsReceipt';
/** 可开票来源单据:模型 / 往来单位字段 / 方向 */
export const INVOICE_SOURCES: Record<string, { model: SourceModel; partner: string; direction: InvoiceDirection }> = {
  sales_contract: { model: 'salesContract', partner: 'customerId', direction: 'out' },
  delivery_note: { model: 'deliveryNote', partner: 'customerId', direction: 'out' },
  purchase_order: { model: 'purchaseOrder', partner: 'supplierId', direction: 'in' },
  goods_receipt: { model: 'goodsReceipt', partner: 'supplierId', direction: 'in' },
};

type Finder = { findUnique(a: object): Promise<Record<string, unknown> | null>; update(a: object): Promise<unknown> };
const TOLERANCE = D(1);

/**
 * 来源单据下推发票:默认开剩余未开票金额,税额按单据税额同比例
 * (在 trade.defs.ts 各来源单据的 pushTo 里引用)
 */
export function invoicePush(sourceType: keyof typeof INVOICE_SOURCES) {
  const cfg = INVOICE_SOURCES[sourceType];
  return {
    target: cfg.direction === 'out' ? 'sales_invoice' : 'purchase_invoice',
    labelZh: cfg.direction === 'out' ? '登记销项发票' : '登记进项发票',
    labelEn: cfg.direction === 'out' ? 'Register Sales Invoice' : 'Register Purchase Invoice',
    map: (d: DocRecord) => {
      const total = num(d.totalAmount);
      const left = Math.round((total - num(d.invoicedAmount)) * 100) / 100;
      const tax = total ? Math.round(num(d.taxAmount) * (left / total) * 100) / 100 : 0;
      const taxCode = (d.lines ?? []).find((l) => l.taxCode)?.taxCode ?? null;
      return {
        header: { partnerId: d[cfg.partner], sourceType, sourceId: d.id, currency: d.currency, totalAmount: left, taxAmount: tax, taxCode },
        lines: [],
      };
    },
  };
}

function invoiceDef(direction: InvoiceDirection): DocDef {
  const out = direction === 'out';
  const sourceTypes = Object.entries(INVOICE_SOURCES).filter(([, c]) => c.direction === direction).map(([k]) => k) as [string, ...string[]];
  return {
    code: out ? 'sales_invoice' : 'purchase_invoice',
    nameZh: out ? '销项发票登记' : '进项发票登记', nameEn: out ? 'Sales Invoice Register' : 'Purchase Invoice Register',
    prefix: out ? 'XF' : 'JF', perm: 'finance:invoice', model: 'invoice', fixed: { direction },
    amountFromHeader: true,
    sections: [
      { key: 'basic', titleZh: '票面信息', titleEn: 'Invoice' },
      { key: 'biz', titleZh: '关联单据', titleEn: 'Source' },
    ],
    fields: [
      { key: 'partnerId', labelZh: out ? '购买方(客户)' : '销售方(供应商)', labelEn: out ? 'Buyer (Customer)' : 'Seller (Supplier)', type: 'ref', ref: 'partner', refFilter: { kind: out ? 'customer' : 'supplier' }, required: true, section: 'basic', list: true },
      { key: 'invoiceNo', labelZh: '发票号码', labelEn: 'Invoice No.', type: 'text', required: true, section: 'basic', list: true },
      { key: 'invoiceDate', labelZh: '开票日期', labelEn: 'Invoice Date', type: 'date', required: true, section: 'basic', list: true },
      { key: 'irn', labelZh: '发票识别码(FIRS IRN / 发票代码)', labelEn: 'IRN / Invoice Code', type: 'text', section: 'basic' },
      { key: 'taxCode', labelZh: '税码', labelEn: 'Tax Code', type: 'ref', ref: 'taxCode', refFilter: { kind: out ? 'vat_output' : 'vat_input' }, section: 'basic' },
      { key: 'taxAmount', labelZh: '税额(票面)', labelEn: 'Tax Amount (as printed)', type: 'number', precision: 2, section: 'basic', list: true },
      { key: 'netAmount', labelZh: '不含税金额', labelEn: 'Net Amount', type: 'money', readonly: true, section: 'basic' },
      ...(out ? [
        { key: 'einvB2c', labelZh: 'B2C 发票(24 小时内上报)', labelEn: 'B2C invoice (report within 24h)', type: 'boolean' as const, section: 'basic' },
        // 电子发票状态由「电子发票」面板 / 接入商回执回写,这里只读展示
        { key: 'einvStatus', labelZh: '电子发票状态', labelEn: 'E-invoice Status', type: 'select' as const, readonly: true, section: 'basic', list: true, options: [
          { value: 'none', labelZh: '无', labelEn: 'None' }, { value: 'pending', labelZh: '待回执', labelEn: 'Pending' }, { value: 'validated', labelZh: '已校验', labelEn: 'Validated' },
          { value: 'reported', labelZh: '已上报', labelEn: 'Reported' }, { value: 'rejected', labelZh: '被拒', labelEn: 'Rejected' },
        ] },
      ] : []),
      { key: 'sourceId', labelZh: '来源单据', labelEn: 'Source Document', type: 'ref', ref: 'doc:@sourceType', readonly: true, section: 'biz' },
    ],
    headerSchema: z.object({
      partnerId: z.string().min(1).max(40),
      invoiceNo: z.string().trim().min(1).max(60),
      invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      irn: optStr(120),
      taxCode: optStr(40),
      taxAmount: z.coerce.number().min(0).max(1e12).default(0),
      sourceType: z.enum(sourceTypes).nullish().transform((v) => v || null),
      sourceId: optId,
      ...(out ? { einvB2c: z.boolean().optional() } : {}),
    }),
    title: (d) => `${out ? '销项' : '进项'}发票 ${d.invoiceNo}`,
    computeHeader: async (_db, h, total) => ({ netAmount: total.sub(D(h.taxAmount)) }),
    validate: async (db, d) => {
      const total = D(d.totalAmount);
      const tax = D(d.taxAmount);
      if (tax.gt(total)) throw new BizException('invoice.taxOverTotal');
      if (d.taxCode) {
        // 税码须启用、方向对,且在开票日期有效(共享校验)
        const tc = await assertTaxCodeUsable(db, String(d.taxCode), out ? 'vat_output' : 'vat_input', dayOf(d.invoiceDate));
        const expect = total.sub(tax).mul(tc.rate).div(100).toDecimalPlaces(2);
        if (expect.sub(tax).abs().gt(TOLERANCE)) throw new BizException('invoice.taxMismatch', 400, { expect: expect.toString(), actual: tax.toString() });
      } else if (tax.gt(0)) {
        throw new BizException('invoice.taxCodeRequired');
      }
      const dup = await db.invoice.findFirst({
        where: { direction, partnerId: String(d.partnerId), invoiceNo: String(d.invoiceNo), id: { not: d.id }, status: { notIn: ['rejected', 'cancelled'] } },
        select: { docNo: true },
      });
      if (dup) throw new BizException('invoice.duplicate', 400, { doc: dup.docNo });
      const cfg = d.sourceType ? INVOICE_SOURCES[String(d.sourceType)] : undefined;
      if (!cfg || !d.sourceId) return;
      const src = await (db[cfg.model] as unknown as Finder).findUnique({ where: { id: String(d.sourceId) } });
      if (!src) throw new BizException('common.notFound', 404);
      if (src[cfg.partner] !== d.partnerId) throw new BizException('invoice.partnerMismatch');
      if (src.currency !== d.currency) throw new BizException('trade.currencyMismatch', 400, { currency: String(src.currency) });
      const left = D(src.totalAmount).sub(D(src.invoicedAmount));
      if (total.gt(left.add(0.01))) throw new BizException('invoice.overInvoiced', 400, { left: left.toString() });
    },
    onApproved: async (db, d) => {
      const cfg = d.sourceType ? INVOICE_SOURCES[String(d.sourceType)] : undefined;
      if (!cfg || !d.sourceId) return;
      await (db[cfg.model] as unknown as Finder).update({ where: { id: String(d.sourceId) }, data: { invoicedAmount: { increment: D(d.totalAmount) } } });
    },
    defaults: () => ({ invoiceDate: bizToday() }),
    app: { category: 'finance', icon: 'FileTextOutlined', color: out ? '#52c41a' : '#fa8c16', sort: out ? 30 : 31 },
    launchGroup: { code: 'finance', nameZh: '财务部', nameEn: 'Finance', color: '#13c2c2' },
  };
}

export const salesInvoice = invoiceDef('out');
export const purchaseInvoice = invoiceDef('in');
export const INVOICE_DEFS = [salesInvoice, purchaseInvoice];
