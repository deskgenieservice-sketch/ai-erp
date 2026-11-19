// 贸易业务模块:注册单据定义、权限点、工作台应用;提供库存查询
import { Controller, Get, Module, OnModuleInit, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { FieldPermsService } from '../../core/field-perms';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { STOCK_FIELD_RESOURCE, unitCostOf } from './stock-cost';
import { TRADE_DEFS } from './trade.defs';

const stockQuery = z.object({
  itemId: z.string().max(40).optional(),
  warehouseId: z.string().max(40).optional(),
  keyword: z.string().trim().max(60).optional(),
});

@Controller('trade')
class TradeController {
  constructor(private readonly prisma: PrismaService, private readonly fieldPerms: FieldPermsService) {}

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

@Module({ controllers: [TradeController] })
export class TradeModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    TRADE_DEFS.forEach((d) => this.engine.register(d));
    this.registry.registerModule({
      code: 'trade',
      nameZh: '贸易业务',
      nameEn: 'Trading',
      permissions: [
        ...TRADE_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'trade:stock:view', nameZh: '库存查询', nameEn: 'View inventory' },
      ],
      apps: [
        ...TRADE_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'stock', category: 'trade', nameZh: '库存查询', nameEn: 'Inventory', icon: 'DatabaseOutlined', color: '#faad14', route: '/trade/stock', status: 'ready', perm: 'trade:stock:view', sort: 8 },
      ],
    });
  }
}
