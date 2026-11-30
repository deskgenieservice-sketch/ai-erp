// 运输模块:注册运单 / 派车单 / 回单签收单 / 出车费用单 / 车辆维修保养单、权限点、工作台应用;
// 提供运价查询、单车单趟利润、车队看板(在途趟次 + 证照与保养到期),并注册「车辆证照与保养到期」提醒
import './logistics.posting';
import './logistics.entities';
import { Controller, Get, Module, OnModuleInit, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { bizTodayDate } from '../../core/biz-date';
import { companyOfDept } from '../../core/org';
import { Registry } from '../../core/registry';
import { currentCompanyId } from '../../core/request-context';
import { ReminderService } from '../collab/reminders';
import { DocEngineService } from '../docengine/doc-engine.service';
import { LOGISTICS_DEFS, LOGISTICS_REVIEW, rateOf } from './logistics.defs';
import { LICENSE_KINDS } from './logistics.options';
import './logistics.hints';
import './logistics.messages';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const s2 = (v: Prisma.Decimal) => v.toFixed(2);
const rateQuery = z.object({
  customerId: z.string().max(40).optional(), origin: z.string().trim().min(1).max(100), destination: z.string().trim().min(1).max(100),
  vehicleType: z.string().max(20).optional(), chargeUnit: z.string().max(10), currency: z.string().length(3), date: isoDate,
});
const profitQuery = z.object({ from: isoDate, to: isoDate, vehicleId: z.string().max(40).optional(), all: z.enum(['0', '1']).optional() });
const fleetQuery = z.object({ days: z.coerce.number().int().min(0).max(365).default(30) });

/** 车辆是否属于当前公司(按车队部门所属公司;未选公司 = 全部) */
async function inCompany(db: Prisma.TransactionClient, deptId: string | null) {
  const company = currentCompanyId();
  return !company || (await companyOfDept(db, deptId)) === company;
}

@Controller('logistics')
class LogisticsController {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma as unknown as Prisma.TransactionClient;
  }

  /** 查运价(运单录入时预览);没有返回 null */
  @Get('rate')
  @RequirePerm('logistics:yd:view')
  async rate(@Query(new ZodPipe(rateQuery)) q: z.infer<typeof rateQuery>) {
    const r = await rateOf(this.db, { ...q, customerId: q.customerId || null, vehicleType: q.vehicleType || null, at: new Date(`${q.date}T00:00:00.000Z`) });
    return r ? { id: r.id, price: r.price.toString(), customerId: r.customerId, vehicleType: r.vehicleType, startDate: iso(r.startDate) } : null;
  }

  /**
   * 单车单趟利润(本位币):期间内发车的已审批派车单
   *   收入 = 已审批回单的不含税运费;成本 = 外协运费 + 挂该趟的已审批出车费用(按类型)
   * 按车辆汇总时另加:不挂趟次的车辆费用、维修保养(按单据日期落在期间内)
   * ponytail: 直接从单据汇总;折旧、司机工资不进单车利润(工资按人、折旧按资产另算),以后按车辆分摊
   */
  @Get('trip-profit')
  @RequirePerm('logistics:report:view')
  async tripProfit(@Query(new ZodPipe(profitQuery)) q: z.infer<typeof profitQuery>) {
    const from = new Date(`${q.from}T00:00:00.000Z`);
    const to = new Date(`${q.to}T00:00:00.000Z`);
    const vehicles = [];
    // 默认只看在用车辆,all=1 含已停用 / 报废车辆(查历史)
    for (const v of await this.prisma.vehicle.findMany({ where: q.all === '1' ? {} : { isActive: true }, orderBy: { code: 'asc' } })) {
      if ((!q.vehicleId || v.id === q.vehicleId) && (await inCompany(this.db, v.deptId))) vehicles.push(v);
    }
    const vids = vehicles.map((v) => v.id);
    const trips = await this.prisma.trip.findMany({ where: { vehicleId: { in: vids }, status: 'approved', departDate: { gte: from, lte: to } }, orderBy: [{ departDate: 'asc' }, { docNo: 'asc' }] });
    const tripIds = trips.map((t) => t.id);
    const [pods, tripExp, vehExp, services] = await Promise.all([
      this.prisma.tripPod.findMany({ where: { tripId: { in: tripIds }, status: 'approved' } }),
      this.prisma.tripExpense.findMany({ where: { tripId: { in: tripIds }, status: 'approved' }, include: { lines: true } }),
      this.prisma.tripExpense.findMany({ where: { tripId: null, vehicleId: { in: vids }, status: 'approved', docDate: { gte: from, lte: to } }, include: { lines: true } }),
      this.prisma.vehicleService.findMany({ where: { vehicleId: { in: vids }, status: 'approved', docDate: { gte: from, lte: to } } }),
    ]);
    type Cost = Record<string, Prisma.Decimal>;
    const addKinds = (into: Cost, e: (typeof tripExp)[number]) => {
      for (const l of e.lines) into[l.kind] = (into[l.kind] ?? ZERO).add(l.amount.mul(e.rate).toDecimalPlaces(2));
    };
    const noInvoice = (e: (typeof tripExp)[number]) => e.lines.filter((l) => !l.hasInvoice).reduce((s, l) => s.add(l.amount.mul(e.rate).toDecimalPlaces(2)), ZERO);
    const sum = (c: Cost) => Object.values(c).reduce((s, v) => s.add(v), ZERO);

    const rows = trips.map((t) => {
      const pod = pods.find((p) => p.tripId === t.id);
      const exps = tripExp.filter((e) => e.tripId === t.id);
      const kinds: Cost = {};
      exps.forEach((e) => addKinds(kinds, e));
      const revenue = pod ? pod.netAmount.mul(pod.rate).toDecimalPlaces(2) : ZERO;
      const hire = t.hireFee.mul(t.rate).toDecimalPlaces(2);
      const cost = sum(kinds).add(hire);
      const km = t.odometerStart && t.odometerEnd ? t.odometerEnd.sub(t.odometerStart) : null;
      const litres = exps.flatMap((e) => e.lines).filter((l) => l.kind === 'fuel').reduce((s, l) => s.add(l.qty), ZERO);
      return {
        id: t.id, docNo: t.docNo, vehicleId: t.vehicleId, driverId: t.driverId, customerId: t.customerId, origin: t.origin, destination: t.destination,
        departDate: iso(t.departDate), returnDate: t.returnDate ? iso(t.returnDate) : null, signed: !!pod, podNo: pod?.docNo ?? null,
        revenue: s2(revenue), hireFee: s2(hire), costs: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, s2(v)])), cost: s2(cost),
        profit: s2(revenue.sub(cost)), margin: revenue.gt(0) ? revenue.sub(cost).div(revenue).mul(100).toFixed(1) : null,
        noInvoice: s2(exps.reduce((s, e) => s.add(noInvoice(e)), ZERO)),
        km: km?.toString() ?? null, litres: litres.toString(), per100: km && km.gt(0) && litres.gt(0) ? litres.div(km).mul(100).toFixed(1) : null,
      };
    });

    const byVehicle = vehicles.map((v) => {
      const mine = rows.filter((r) => r.vehicleId === v.id);
      const other: Cost = {};
      vehExp.filter((e) => e.vehicleId === v.id).forEach((e) => addKinds(other, e));
      const service = services.filter((x) => x.vehicleId === v.id).reduce((s, x) => s.add(x.totalAmount.mul(x.rate).toDecimalPlaces(2)), ZERO);
      const revenue = mine.reduce((s, r) => s.add(D(r.revenue)), ZERO);
      const tripCost = mine.reduce((s, r) => s.add(D(r.cost)), ZERO);
      const cost = tripCost.add(sum(other)).add(service);
      const km = mine.reduce((s, r) => s.add(D(r.km)), ZERO);
      return {
        vehicleId: v.id, plateNo: v.plateNo, code: v.code, ownership: v.ownership, trips: mine.length, signed: mine.filter((r) => r.signed).length, km: km.toString(),
        revenue: s2(revenue), tripCost: s2(tripCost), otherCost: s2(sum(other)), service: s2(service), cost: s2(cost), profit: s2(revenue.sub(cost)),
        margin: revenue.gt(0) ? revenue.sub(cost).div(revenue).mul(100).toFixed(1) : null,
        perKm: km.gt(0) ? revenue.sub(cost).div(km).toFixed(2) : null,
      };
    }).filter((v) => v.trips || D(v.cost).gt(0));
    const names = Object.fromEntries(vehicles.map((v) => [v.id, v.nameZh && v.nameZh !== v.plateNo ? `${v.plateNo} ${v.nameZh}` : v.plateNo]));
    return { trips: rows, vehicles: byVehicle, names };
  }

  /** 车队看板:车辆状态与在途趟次、证照到期(含已过期)、保养到期 */
  @Get('fleet')
  @RequirePerm('logistics:report:view')
  async fleet(@Query(new ZodPipe(fleetQuery)) q: z.infer<typeof fleetQuery>) {
    const today = bizTodayDate();
    const until = new Date(today.getTime() + q.days * 864e5);
    const vehicles = [];
    for (const v of await this.prisma.vehicle.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } })) if (await inCompany(this.db, v.deptId)) vehicles.push(v);
    const vids = vehicles.map((v) => v.id);
    const open = await this.prisma.trip.findMany({ where: { vehicleId: { in: vids }, status: { in: ['approving', 'approved'] }, podId: null }, orderBy: { departDate: 'asc' } });
    const driverIds = [...new Set(vehicles.map((v) => v.driverId).filter((x): x is string => !!x))];
    const licenses = await this.prisma.vehicleLicense.findMany({
      where: { isActive: true, expiryDate: { lte: until }, OR: [{ vehicleId: { in: vids } }, { driverId: { in: driverIds } }] }, orderBy: { expiryDate: 'asc' },
    });
    const left = (d: Date) => Math.round((d.getTime() - today.getTime()) / 864e5);
    return {
      today: iso(today),
      vehicles: vehicles.map((v) => {
        const t = open.find((x) => x.vehicleId === v.id);
        const serviceDue = (v.nextServiceDate && v.nextServiceDate <= until) || (v.nextServiceKm && v.odometer.gte(v.nextServiceKm.sub(500)));
        return {
          id: v.id, code: v.code, plateNo: v.plateNo, vehicleType: v.vehicleType, ownership: v.ownership, status: v.status, driverId: v.driverId,
          odometer: v.odometer.toString(), nextServiceKm: v.nextServiceKm?.toString() ?? null, nextServiceDate: v.nextServiceDate ? iso(v.nextServiceDate) : null, serviceDue: !!serviceDue,
          trip: t ? {
            id: t.id, docNo: t.docNo, status: t.status, origin: t.origin, destination: t.destination, departDate: iso(t.departDate),
            planReturnDate: t.planReturnDate ? iso(t.planReturnDate) : null, overdue: !!t.planReturnDate && t.planReturnDate < today,
          } : null,
        };
      }),
      licenses: licenses.map((l) => ({
        id: l.id, vehicleId: l.vehicleId, driverId: l.driverId, kind: l.kind, number: l.number, expiryDate: iso(l.expiryDate), daysLeft: left(l.expiryDate),
      })),
    };
  }
}

@Module({ controllers: [LogisticsController] })
export class LogisticsModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry, private readonly reminders: ReminderService, private readonly prisma: PrismaService) {}

  onModuleInit() {
    LOGISTICS_DEFS.forEach((d) => this.engine.register({ ...d, reviewFacts: d.reviewFacts ?? LOGISTICS_REVIEW[d.code] }));
    // 证照 N 天内到期(含已过期)与保养日期到期:提醒司机与车队负责人,每 7 天一次,最多 5 次(去重键含到期日,续期后重新计数)
    this.reminders.register({
      code: 'vehicle_due', nameZh: '车辆证照与保养到期提醒', nameEn: 'Vehicle licences & service due',
      module: 'logistics',
      defaults: { enabled: true, days: 30, repeatDays: 7, maxTimes: 5 },
      collect: async (st, now) => {
        const today = bizTodayDate(now);
        const until = new Date(today.getTime() + st.days * 864e5);
        const leaders = new Map((await this.prisma.org.findMany({ where: { leaderId: { not: null } }, select: { id: true, leaderId: true } })).map((o) => [o.id, o.leaderId!]));
        const users = new Map((await this.prisma.user.findMany({ where: { isActive: true }, select: { id: true, deptId: true, nameZh: true } })).map((u) => [u.id, u]));
        const vehicles = new Map((await this.prisma.vehicle.findMany({ where: { isActive: true } })).map((v) => [v.id, v]));
        const who = (...ids: (string | null | undefined)[]) => [...new Set(ids.filter((x): x is string => !!x && users.has(x)))];
        const items = [];
        for (const l of await this.prisma.vehicleLicense.findMany({ where: { isActive: true, expiryDate: { lte: until } }, take: 2000 })) {
          const v = l.vehicleId ? vehicles.get(l.vehicleId) : undefined;
          const driver = l.driverId ? users.get(l.driverId) : undefined;
          if (l.vehicleId && !v) continue;
          const userIds = v ? who(v.driverId, leaders.get(v.deptId)) : who(l.driverId, driver?.deptId ? leaders.get(driver.deptId) : null);
          if (!userIds.length) continue;
          const days = Math.round((l.expiryDate.getTime() - today.getTime()) / 864e5);
          const kind = LICENSE_KINDS.find((k) => k.value === l.kind)?.labelZh ?? l.kind;
          items.push({
            key: `vehicle_license:${l.id}:${iso(l.expiryDate)}`, userIds, deptId: v?.deptId ?? driver?.deptId,
            title: `【证照到期】${v ? `车辆 ${v.plateNo}` : `司机 ${driver?.nameZh ?? ''}`} ${kind}${l.number ? `(${l.number})` : ''}${days >= 0 ? `将于 ${days} 天后` : `已于 ${-days} 天前`}到期(${iso(l.expiryDate)}),请及时续办`,
          });
        }
        for (const v of vehicles.values()) {
          if (!v.nextServiceDate || v.nextServiceDate > until) continue;
          const userIds = who(v.driverId, leaders.get(v.deptId));
          if (!userIds.length) continue;
          items.push({
            key: `vehicle_service:${v.id}:${iso(v.nextServiceDate)}`, userIds, deptId: v.deptId,
            title: `【保养到期】车辆 ${v.plateNo} 下次保养日期 ${iso(v.nextServiceDate)}${v.nextServiceKm ? ` / 里程 ${v.nextServiceKm.toString()} km(当前 ${v.odometer.toString()} km)` : ''},请安排保养`,
          });
        }
        return items;
      },
    });
    this.registry.registerModule({
      code: 'logistics',
      nameZh: '运输业务',
      nameEn: 'Transport',
      permissions: [
        ...LOGISTICS_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'logistics:report:view', nameZh: '车队看板与单车单趟利润', nameEn: 'Fleet board & trip profit' },
        { code: 'logistics:master:manage', nameZh: '运输设置(车辆、证照、运价)', nameEn: 'Transport settings (vehicles, licences, freight rates)' },
      ],
      apps: [
        ...LOGISTICS_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'logistics_fleet', category: 'logistics', nameZh: '车队看板', nameEn: 'Fleet Board', icon: 'DashboardOutlined', color: '#2f54eb', route: '/logistics/fleet', status: 'ready', perm: 'logistics:report:view', module: 'logistics', sort: 6 },
        { code: 'logistics_profit', category: 'logistics', nameZh: '单车单趟利润', nameEn: 'Trip Profit', icon: 'LineChartOutlined', color: '#2f54eb', route: '/logistics/profit', status: 'ready', perm: 'logistics:report:view', module: 'logistics', sort: 7 },
      ],
    });
  }
}
