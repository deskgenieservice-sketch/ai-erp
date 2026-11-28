// 酒店与员工宿舍模块:注册夜审日报、宿舍入住 / 退宿单,权限点与工作台应用;
// 酒店经营指标 GET /hotel/kpi;床位看板 GET /dorm/board;按月住宿费清单 GET /dorm/charges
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
import { DORM_DEFS } from './dorm.defs';
import { HOTEL_DEFS, HOTEL_REVIEW, settlementRoomRevenue } from './hotel.defs';

type Db = Prisma.TransactionClient;
const ZERO = new Prisma.Decimal(0);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const kpiQuery = z.object({ from: isoDate, to: isoDate, storeId: z.string().max(40).optional() });
const chargeQuery = z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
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

@Controller('dorm')
class DormController {
  constructor(private readonly prisma: PrismaService) {}

  /** 当前公司可见的宿舍房间(按管理部门所属公司;没设管理部门的都可见) */
  private async rooms() {
    const db = this.prisma as unknown as Db;
    const out = [];
    for (const r of await this.prisma.dormRoom.findMany({ where: { isActive: true }, orderBy: [{ building: 'asc' }, { roomNo: 'asc' }] })) {
      if (!r.deptId || (await inCompany(db, r.deptId))) out.push(r);
    }
    return out;
  }

  /** 床位看板:每个房间的床位、在住人员(已审批未退宿)、空床 */
  @Get('board')
  @RequirePerm('dorm:report:view')
  async board() {
    const rooms = await this.rooms();
    const stays = await this.prisma.dormCheckin.findMany({
      where: { roomId: { in: rooms.map((r) => r.id) }, status: 'approved', checkoutId: null },
      select: { id: true, docNo: true, roomId: true, bedNo: true, occupantId: true, occupantName: true, checkinDate: true, expectedOut: true, costDeptId: true },
      orderBy: { bedNo: 'asc' },
    });
    const beds = rooms.reduce((s, r) => s + r.beds, 0);
    return {
      summary: { rooms: rooms.length, beds, occupied: stays.length, vacant: beds - stays.length },
      rooms: rooms.map((r) => {
        const mine = stays.filter((s) => s.roomId === r.id);
        return {
          id: r.id, building: r.building, roomNo: r.roomNo, beds: r.beds, gender: r.gender, monthlyRate: r.monthlyRate.toFixed(2), currency: r.currency,
          vacant: r.beds - mine.length,
          stays: mine.map((s) => ({ ...s, checkinDate: iso(s.checkinDate), expectedOut: s.expectedOut ? iso(s.expectedOut) : null })),
        };
      }),
    };
  }

  /**
   * 按月住宿费清单:本月有在住天数的入住登记(已审批),天数 = 本月内入住日到退宿日前一天(未退宿算到月末),
   * 金额 = 月住宿费 × 天数 ÷ 本月天数;按费用归属部门 / 项目汇总,用于工资扣款或成本分摊
   */
  @Get('charges')
  @RequirePerm('dorm:report:view')
  async charges(@Query(new ZodPipe(chargeQuery)) q: z.infer<typeof chargeQuery>) {
    const [y, m] = q.period.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1, 1));
    const next = new Date(Date.UTC(y, m, 1));
    const daysInMonth = Math.round((next.getTime() - start.getTime()) / 864e5);
    const rooms = await this.rooms();
    const stays = await this.prisma.dormCheckin.findMany({
      where: { roomId: { in: rooms.map((r) => r.id) }, status: 'approved', checkinDate: { lt: next }, OR: [{ checkoutDate: null }, { checkoutDate: { gt: start } }] },
      orderBy: [{ checkinDate: 'asc' }],
    });
    const rows = stays.map((s) => {
      const from = s.checkinDate > start ? s.checkinDate : start;
      const to = s.checkoutDate && s.checkoutDate < next ? s.checkoutDate : next;
      const days = Math.max(0, Math.round((to.getTime() - from.getTime()) / 864e5));
      const amount = s.monthlyRate.mul(days).div(daysInMonth).toDecimalPlaces(2);
      const r = rooms.find((x) => x.id === s.roomId)!;
      return {
        id: s.id, docNo: s.docNo, occupantId: s.occupantId, occupantName: s.occupantName, room: `${r.building} ${r.roomNo}`, bedNo: s.bedNo,
        from: iso(from), to: iso(new Date(to.getTime() - 864e5)), days, monthlyRate: s.monthlyRate.toFixed(2), amount: amount.toFixed(2), currency: s.currency,
        costDeptId: s.costDeptId, projectId: s.projectId,
      };
    }).filter((r) => r.days > 0);
    return { period: q.period, daysInMonth, rows };
  }
}

@Module({ controllers: [HotelController, DormController] })
export class HotelModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    HOTEL_DEFS.forEach((d) => this.engine.register({ ...d, reviewFacts: d.reviewFacts ?? HOTEL_REVIEW[d.code] }));
    DORM_DEFS.forEach((d) => this.engine.register({ ...d, module: 'dorm' }));
    const perms = (defs: typeof HOTEL_DEFS) => defs.flatMap((d) => [
      { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
      { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
    ]);
    const apps = (defs: typeof HOTEL_DEFS) => defs.map((d) => ({
      code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
      route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
    }));
    this.registry.registerModule({
      code: 'hotel', nameZh: '酒店业务', nameEn: 'Hotel',
      permissions: [
        ...perms(HOTEL_DEFS),
        { code: 'hotel:report:view', nameZh: '酒店经营指标', nameEn: 'Hotel KPIs' },
        { code: 'hotel:master:manage', nameZh: '酒店设置(客房房型)', nameEn: 'Hotel settings (room types)' },
      ],
      apps: [
        ...apps(HOTEL_DEFS),
        { code: 'hotel_kpi', category: 'hotel', nameZh: '酒店经营指标', nameEn: 'Hotel KPIs', icon: 'LineChartOutlined', color: '#722ed1', route: '/hotel/kpi', status: 'ready', perm: 'hotel:report:view', module: 'hotel', sort: 2 },
      ],
    });
    this.registry.registerModule({
      code: 'dorm', nameZh: '员工宿舍', nameEn: 'Staff Dormitory',
      permissions: [
        ...perms(DORM_DEFS),
        { code: 'dorm:report:view', nameZh: '床位看板与住宿费清单', nameEn: 'Bed board & housing charges' },
        { code: 'dorm:master:manage', nameZh: '宿舍设置(宿舍房间)', nameEn: 'Dormitory settings (dorm rooms)' },
      ],
      apps: [
        ...apps(DORM_DEFS),
        { code: 'dorm_board', category: 'dorm', module: 'dorm', nameZh: '床位看板', nameEn: 'Bed Board', icon: 'AppstoreOutlined', color: '#13a8a8', route: '/dorm/board', status: 'ready', perm: 'dorm:report:view', sort: 3 },
      ],
    });
  }
}
