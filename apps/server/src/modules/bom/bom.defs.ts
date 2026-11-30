// ============================================================
// 物料清单 BOM(核心单据:制造的生产工单、餐饮的菜品配方、门店日结按配方扣料共用,故不放在任何行业包里)
//   审批后生效,同一产品取最近审批的一版;权限码沿用 mfg:bom:*,单据编码 bom、表 bom / bom_line 不变
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { DocDef, SectionMeta } from '../docengine/doc-def';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

// 工作台分类 / 业务发起分组沿用「生产制造」,与既有菜单、应用目录保持一致
const BOM_GROUP = { code: 'manufacturing', nameZh: '生产制造部', nameEn: 'Manufacturing', color: '#2f54eb' };
const BOM_SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '数量与成本', titleEn: 'Quantity & Cost' },
];

export async function itemName(db: Prisma.TransactionClient, id: string) {
  return (await db.item.findUnique({ where: { id }, select: { nameZh: true } }))?.nameZh ?? id;
}

/** 产品当前生效的 BOM:最近审批(单据日期、单号最大)的一版 */
export async function currentBom(db: Prisma.TransactionClient, productId: string) {
  return db.bom.findFirst({
    where: { productId, status: 'approved' }, orderBy: [{ docDate: 'desc' }, { docNo: 'desc' }], include: { lines: { orderBy: { seq: 'asc' } } },
  });
}

/** 单位产品用量(含损耗)= 明细用量 ÷ 基准数量 × (1 + 损耗率) */
export function unitQtyOf(line: { qty: Prisma.Decimal; lossRate: Prisma.Decimal }, baseQty: Prisma.Decimal) {
  return line.qty.div(baseQty.gt(0) ? baseQty : D(1)).mul(D(1).add(line.lossRate.div(100))).toDecimalPlaces(6);
}

// ---------------- 物料清单 BOM ----------------

export const bom: DocDef = {
  code: 'bom', nameZh: '物料清单', nameEn: 'Bill of Materials', prefix: 'BM', perm: 'mfg:bom',
  // 餐饮的菜品配方同样用 BOM(日结按配方扣原料)
  model: 'bom', lineModel: 'bomLine', sections: BOM_SECTIONS, module: 'bom',
  amountLabel: { zh: '参考材料成本', en: 'Reference Material Cost' },
  linesTitle: { titleZh: '用料明细(用量 = 生产「基准数量」个产品所需)', titleEn: 'Components (qty per base quantity of product)' },
  fields: [
    { key: 'productId', labelZh: '产品', labelEn: 'Product', type: 'ref', ref: 'item', required: true, section: 'basic', span: 12, list: true },
    { key: 'version', labelZh: '版本号', labelEn: 'Version', type: 'text', required: true, section: 'basic', list: true },
    { key: 'baseQty', labelZh: '基准数量', labelEn: 'Base Quantity', type: 'number', required: true, section: 'basic', precision: 3 },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Component', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'qty', labelZh: '用量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 4, aliases: ['数量', '单耗', 'Quantity'] },
    { key: 'lossRate', labelZh: '损耗率(%)', labelEn: 'Loss (%)', type: 'number', width: 100, precision: 2, aliases: ['损耗', 'Scrap', 'Loss'] },
    { key: 'price', labelZh: '参考单价', labelEn: 'Ref. Price', type: 'number', width: 120, precision: 4, aliases: ['单价', 'Price'] },
    { key: 'amount', labelZh: '参考金额', labelEn: 'Ref. Amount', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({
    productId: z.string().min(1).max(40), version: z.string().trim().min(1).max(30), baseQty: z.coerce.number().positive().max(1e9).default(1),
  }),
  lineSchema: z.object({
    itemId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9), lossRate: z.coerce.number().min(0).max(100).default(0),
    price: z.coerce.number().min(0).max(1e9).default(0), remark: optStr(200),
  }),
  defaults: () => ({ baseQty: 1, version: 'V1.0' }),
  title: (d) => `BOM ${d.version ?? ''}`.trim(),
  /** 产品不能出现在自己的用料里;同一物料不重复;同一产品版本号不重复(作废的除外) */
  validate: async (db, d) => {
    const seen = new Set<string>();
    for (const l of d.lines ?? []) {
      const id = String(l.itemId);
      if (id === d.productId) throw new BizException('mfg.bomSelf');
      if (seen.has(id)) throw new BizException('mfg.bomDupItem', 400, { item: await itemName(db, id) });
      seen.add(id);
    }
    const dup = await db.bom.findFirst({
      where: { productId: String(d.productId), version: String(d.version), id: { not: d.id }, status: { in: ['approving', 'approved'] } }, select: { docNo: true },
    });
    if (dup) throw new BizException('mfg.bomDupVersion', 400, { version: String(d.version), docNo: dup.docNo });
  },
  app: { category: 'manufacturing', icon: 'PartitionOutlined', color: '#2f54eb', sort: 1 },
  launchGroup: BOM_GROUP,
};

export const BOM_DEFS: DocDef[] = [bom];
