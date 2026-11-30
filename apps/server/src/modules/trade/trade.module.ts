// 贸易业务模块:注册单据定义、权限点、工作台应用;提供库存查询
import { StockOpeningController } from './stock-opening';
import { Controller, Get, Module, OnModuleInit, Param, Query, Res, StreamableFile } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { DocAccessService } from '../../core/doc-access';
import { FieldPermsService } from '../../core/field-perms';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { STOCK_FIELD_RESOURCE, unitCostOf } from './stock-cost';
import { TRADE_REVIEW } from './trade.review';

/** 单据所属业务模块(见 core/biz-modules.ts):销售侧 = sales,收款单 / 付款单属财务(常开,不标),其余采购与库存 = scm(佣金与出口退税属外贸行业包) */
const SALES_DOCS = ['quotation', 'sales_contract', 'delivery_note', 'sales_return'];
const FUND_DOCS = ['receipt', 'payment'];
const tradeModuleOf = (code: string) =>
  (SALES_DOCS.includes(code) ? 'sales' : FUND_DOCS.includes(code) ? undefined : 'scm');
import { TRADE_DEFS } from './trade.defs';
import { TRADE_LOOP_DEFS } from './trade-loop.defs';
import { extraPushOf } from './trade-hooks';
import { ShipmentController, shipmentOverdueRule } from './shipments';
import { ReminderService } from '../collab/reminders';

/** 贸易单据 + 闭环单据(退货 / 盘点 / 调拨 / 到岸费用);佣金结算 / 出口退税申报属外贸行业包 */
const ALL_DEFS = [...TRADE_DEFS, ...TRADE_LOOP_DEFS];

const stockQuery = z.object({
  itemId: z.string().max(40).optional(),
  warehouseId: z.string().max(40).optional(),
  keyword: z.string().trim().max(60).optional(),
});

const customsQuery = z.object({ origin: z.string().trim().max(40).default('中国') });

@Controller('trade')
class TradeController {
  constructor(private readonly prisma: PrismaService, private readonly fieldPerms: FieldPermsService, private readonly access: DocAccessService) {}

  /** 库存余额:按物料 + 仓库汇总台账;结存单价 = 结存金额 / 结存数量(移动加权平均) */
  @Get('stock')
  @RequirePerm('trade:stock:view')
  async stock(@CurrentUser() u: AuthUser, @Query(new ZodPipe(stockQuery)) q: z.infer<typeof stockQuery>) {
    const itemFilter = q.keyword
      ? (await this.prisma.item.findMany({ where: { OR: [{ code: { contains: q.keyword, mode: 'insensitive' } }, { nameZh: { contains: q.keyword } }, { nameEn: { contains: q.keyword, mode: 'insensitive' } }] }, select: { id: true } })).map((i) => i.id)
      : undefined;
    const where: Prisma.StockMoveWhereInput = {
      ...(q.itemId ? { itemId: q.itemId } : itemFilter ? { itemId: { in: itemFilter } } : {}),
      ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
    };
    const rows = await this.prisma.stockMove.groupBy({ by: ['itemId', 'warehouseId'], where, _sum: { qty: true, amount: true }, _max: { moveDate: true } });
    const [items, whs] = await Promise.all([
      this.prisma.item.findMany({ where: { id: { in: rows.map((r) => r.itemId) } } }),
      this.prisma.warehouse.findMany({ where: { id: { in: rows.map((r) => r.warehouseId) } } }),
    ]);
    const fp = await this.fieldPerms.forUser(u);
    return rows.map((r) => {
      const it = items.find((i) => i.id === r.itemId);
      const qty = r._sum.qty ?? new Prisma.Decimal(0);
      const amount = r._sum.amount ?? new Prisma.Decimal(0);
      return {
        ...fp.mask(STOCK_FIELD_RESOURCE.code, { amount: amount.toString(), avgCost: unitCostOf(amount, qty).toString() }),
        itemId: r.itemId, warehouseId: r.warehouseId, qty: qty.toString(), lastMove: r._max.moveDate,
        item: it && { code: it.code, nameZh: it.nameZh, nameEn: it.nameEn, spec: it.spec, uom: it.uom },
        warehouse: whs.find((w) => w.id === r.warehouseId),
      };
    });
  }

  /**
   * 报关单草稿导出:表头 + 明细 + 按 HS 编码汇总页;缺 HS 编码的行标红并提示(仍可导出)
   * 只是填报草稿,以实际报关资料为准
   */
  @Get('delivery-notes/:id/customs-draft')
  @RequirePerm('trade:dn:view')
  async customsDraft(
    @CurrentUser() u: AuthUser, @Param('id') id: string, @Query(new ZodPipe(customsQuery)) q: z.infer<typeof customsQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.access.assertCanView(u, 'delivery_note', id);
    const dn = await this.prisma.deliveryNote.findUnique({
      where: { id },
      include: { lines: { orderBy: { seq: 'asc' }, include: { item: true } }, customer: { select: { nameZh: true, nameEn: true } } },
    });
    if (!dn) throw new BizException('common.notFound', 404);
    const sc = dn.contractId ? await this.prisma.salesContract.findUnique({ where: { id: dn.contractId }, select: { docNo: true, incoterm: true } }) : null;
    // 单价 / 金额受字段权限控制,被隐藏时导出留空
    const fp = await this.fieldPerms.forUser(u);
    const hidePrice = fp.isHidden('delivery_note', 'price') || fp.isHidden('delivery_note', 'amount');

    const rows = dn.lines.map((l, i) => ({
      seq: i + 1, hs: l.item.hsCode?.trim() ?? '', nameZh: l.item.nameZh, nameEn: l.item.nameEn, spec: l.item.spec ?? '',
      qty: Number(l.qty), uom: l.item.uom, price: Number(l.price), amount: Number(l.amount),
    }));
    const missing = rows.filter((r) => !r.hs).length;

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('报关单草稿');
    const info: [string, string][] = [
      ['发货单号', dn.docNo], ['客户', `${dn.customer.nameZh} / ${dn.customer.nameEn}`], ['目的港', dn.destPort ?? ''],
      ['贸易术语', sc?.incoterm ?? ''], ['来源销售合同', sc?.docNo ?? ''], ['提单号', dn.blNo ?? ''], ['船名航次', dn.vessel ?? ''], ['币种', dn.currency],
    ];
    if (missing) {
      const r = ws.addRow([`${missing} 行缺 HS 编码,请到物料主数据补充或使用智能建议`]);
      r.font = { bold: true, color: { argb: 'FFFF0000' } };
    }
    info.forEach(([k, v]) => {
      const r = ws.addRow([k, v]);
      r.getCell(1).font = { bold: true };
    });
    ws.addRow([]);
    const head = ws.addRow(['序号', 'HS 编码', '品名(中文)', '品名(英文)', '规格', '数量', '单位', '单价', '总价', '原产国']);
    head.font = { bold: true };
    const RED = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFC7CE' } };
    for (const r of rows) {
      const row = ws.addRow([r.seq, r.hs, r.nameZh, r.nameEn, r.spec, r.qty, r.uom, hidePrice ? null : r.price, hidePrice ? null : r.amount, q.origin]);
      if (!r.hs) row.eachCell({ includeEmpty: true }, (c) => { c.fill = RED; });
    }
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].forEach((n, i) => (ws.getColumn(n).width = [8, 16, 24, 28, 22, 12, 8, 14, 16, 10][i]));
    ws.getColumn(8).numFmt = '#,##0.0000';
    ws.getColumn(9).numFmt = '#,##0.00';

    // 汇总页:按 HS 编码合并(缺编码的归为一组)
    const sum = wb.addWorksheet('按HS汇总');
    if (missing) {
      const r = sum.addRow([`${missing} 行缺 HS 编码,请到物料主数据补充或使用智能建议`]);
      r.font = { bold: true, color: { argb: 'FFFF0000' } };
    }
    const sh = sum.addRow(['HS 编码', '品名(中文)', '品名(英文)', '数量', '总价', '原产国']);
    sh.font = { bold: true };
    const groups = new Map<string, { hs: string; zh: Set<string>; en: Set<string>; qty: number; amount: number }>();
    for (const r of rows) {
      const g = groups.get(r.hs) ?? { hs: r.hs, zh: new Set<string>(), en: new Set<string>(), qty: 0, amount: 0 };
      g.zh.add(r.nameZh);
      g.en.add(r.nameEn);
      g.qty += r.qty;
      g.amount += r.amount;
      groups.set(r.hs, g);
    }
    for (const g of groups.values()) {
      const row = sum.addRow([g.hs, [...g.zh].join(';'), [...g.en].join(';'), g.qty, hidePrice ? null : Math.round(g.amount * 100) / 100, q.origin]);
      if (!g.hs) row.eachCell({ includeEmpty: true }, (c) => { c.fill = RED; });
    }
    [16, 28, 32, 12, 16, 10].forEach((w, i) => (sum.getColumn(i + 1).width = w));
    sum.getColumn(5).numFmt = '#,##0.00';

    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`报关单草稿-${dn.docNo}.xlsx`)}`,
    });
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
  }

  /** 库存流水 */
  @Get('stock/moves')
  @RequirePerm('trade:stock:view')
  async moves(@CurrentUser() u: AuthUser, @Query(new ZodPipe(stockQuery)) q: z.infer<typeof stockQuery>) {
    // 流水的单价与金额跟随台账「结存金额」的字段权限
    const hideMoney = (await this.fieldPerms.forUser(u)).isHidden(STOCK_FIELD_RESOURCE.code, 'amount');
    const rows = await this.prisma.stockMove.findMany({
      where: { ...(q.itemId ? { itemId: q.itemId } : {}), ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}) },
      orderBy: [{ moveDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    return hideMoney ? rows.map((r) => ({ ...r, unitCost: null, amount: null })) : rows;
  }
}

@Module({ controllers: [TradeController, StockOpeningController, ShipmentController] })
export class TradeModule implements OnModuleInit {
  constructor(
    private readonly engine: DocEngineService, private readonly registry: Registry, private readonly reminders: ReminderService, private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    // 物流到港逾期提醒:预计到港日已过仍没有到港节点,每天提醒经办人一次
    this.reminders.register(shipmentOverdueRule(this.prisma));
    // 行业包追加的下推目标(如外贸:发货单 → 出口退税申报)在这里并入
    ALL_DEFS.forEach((d) => {
      const extra = extraPushOf(d.code);
      this.engine.register({ ...d, module: d.module ?? tradeModuleOf(d.code), reviewFacts: d.reviewFacts ?? TRADE_REVIEW[d.code], ...(extra.length ? { pushTo: [...(d.pushTo ?? []), ...extra] } : {}) });
    });
    this.registry.registerModule({
      code: 'trade',
      nameZh: '贸易业务',
      nameEn: 'Trading',
      permissions: [
        ...ALL_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'trade:stock:view', nameZh: '库存查询', nameEn: 'View inventory' },
        { code: 'scm:settings', nameZh: '供应链设置(仓库、期初库存)', nameEn: 'Supply chain settings (warehouses, opening stock)' },
      ],
      apps: [
        ...ALL_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'stock', category: 'trade', module: 'scm', nameZh: '库存查询', nameEn: 'Inventory', icon: 'DatabaseOutlined', color: '#faad14', route: '/trade/stock', status: 'ready', perm: 'trade:stock:view', sort: 8 },
      ],
    });
  }
}
