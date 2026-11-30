// 酒店模块:注册夜审日报、权限点与工作台应用;酒店经营指标 GET /hotel/kpi
import './hotel.entities';
import { Controller, Get, Module, OnModuleInit, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { companyOfDept } from '../../core/org';
import { Registry } from '../../core/registry';
import { currentCompanyId } from '../../core/request-context';
import { DocEngineService } from '../docengine/doc-engine.service';
import { HOTEL_DEFS, HOTEL_REVIEW, settlementRoomRevenue } from './hotel.defs';
import './hotel.hints';
import './hotel.messages';

type Db = Prisma.TransactionClient;
const ZERO = new Prisma.Decimal(0);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const kpiQuery = z.object({ from: isoDate, to: isoDate, storeId: z.string().max(40).optional() });
const iso = (d: Date) => d.toISOString().slice(0, 10);

async function inCompany(db: Db, deptId: string | null) {
  const company = currentCompanyId();
  return !company || (await companyOfDept(db, deptId)) === company;
}

@Controller('hotel')
class HotelController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 酒店经营指标:期间内已审批夜审日报逐日列出可售 / 售出 / 免费 / 自用 / 维修、出租率、ADR、RevPAR、房费,
   * 并附当天日结单的房费与营业总额(含税)对照;金额为单据币种(一家酒店一个币种)
   */
  @Get('kpi')
  @RequirePerm('hotel:report:view')
  async kpi(@Query(new ZodPipe(kpiQuery)) q: z.infer<typeof kpiQuery>) {
    const db = this.prisma as unknown as Db;
    const hotels = [];
    for (const s of await this.prisma.store.findMany({ where: { kind: 'hotel' }, orderBy: { code: 'asc' } })) {
      if ((!q.storeId || s.id === q.storeId) && (s.isActive || s.id === q.storeId) && (await inCompany(db, s.deptId))) hotels.push(s);
    }
    const audits = await this.prisma.nightAudit.findMany({
      where: { storeId: { in: hotels.map((h) => h.id) }, status: 'approved', docDate: { gte: new Date(`${q.from}T00:00:00.000Z`), lte: new Date(`${q.to}T00:00:00.000Z`) } },
      include: { lines: true }, orderBy: [{ docDate: 'asc' }],
    });
    const rows = await Promise.all(audits.map(async (a) => {
      const sum = (k: 'outOfOrder' | 'complimentary' | 'houseUse') => a.lines.reduce((s, l) => s + l[k], 0);
      const st = await settlementRoomRevenue(db, a.storeId, a.docDate);
      const total = await this.prisma.dailySettlement.aggregate({ where: { storeId: a.storeId, docDate: a.docDate, status: 'approved' }, _sum: { totalAmount: true } });
      return {
        id: a.id, docNo: a.docNo, storeId: a.storeId, date: iso(a.docDate), currency: a.currency, guests: a.guests,
        available: a.roomsAvailable, sold: a.roomsSold, complimentary: sum('complimentary'), houseUse: sum('houseUse'), outOfOrder: sum('outOfOrder'),
        occupancy: a.occupancy.toFixed(1), adr: a.adr.toFixed(2), revpar: a.revpar.toFixed(2), roomRevenue: a.roomRevenue.toFixed(2),
        settledRoom: st?.revenue.toFixed(2) ?? null, totalRevenue: (total._sum.totalAmount ?? ZERO).toFixed(2),
      };
    }));
    const totals = hotels.map((h) => {
      const mine = rows.filter((r) => r.storeId === h.id);
      const available = mine.reduce((s, r) => s + r.available, 0);
      const sold = mine.reduce((s, r) => s + r.sold, 0);
      const rev = mine.reduce((s, r) => s + Number(r.roomRevenue), 0);
      return {
        storeId: h.id, code: h.code, nameZh: h.nameZh, nameEn: h.nameEn, days: mine.length, available, sold, guests: mine.reduce((s, r) => s + r.guests, 0),
        occupancy: available ? ((sold / available) * 100).toFixed(1) : null, adr: sold ? (rev / sold).toFixed(2) : null, revpar: available ? (rev / available).toFixed(2) : null,
        roomRevenue: rev.toFixed(2), totalRevenue: mine.reduce((s, r) => s + Number(r.totalRevenue), 0).toFixed(2), currency: mine[0]?.currency ?? null,
      };
    });
    return { hotels: totals, rows };
  }
}

@Module({ controllers: [HotelController] })
export class HotelModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    HOTEL_DEFS.forEach((d) => this.engine.register({ ...d, reviewFacts: d.reviewFacts ?? HOTEL_REVIEW[d.code] }));
    this.registry.registerModule({
      code: 'hotel', nameZh: '酒店业务', nameEn: 'Hotel',
      permissions: [
        ...HOTEL_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'hotel:report:view', nameZh: '酒店经营指标', nameEn: 'Hotel KPIs' },
        { code: 'hotel:master:manage', nameZh: '酒店设置(客房房型)', nameEn: 'Hotel settings (room types)' },
      ],
      apps: [
        ...HOTEL_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'hotel_kpi', category: 'hotel', nameZh: '酒店经营指标', nameEn: 'Hotel KPIs', icon: 'LineChartOutlined', color: '#722ed1', route: '/hotel/kpi', status: 'ready', perm: 'hotel:report:view', module: 'hotel', sort: 2 },
      ],
    });
  }
}
