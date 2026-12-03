// 车辆管理模块(核心,各行业通用):注册用车申请单、权限点与工作台应用;
// 派车看板 GET /vehicle/board(车辆 + 当前和未来 7 天已派用车 + 证照 30 天内到期)、用车统计 GET /vehicle/usage;
// 并注册「车辆证照与保养到期」提醒(原在运输包,2026-12 挪进核心)
import './vehicle.entities';
import './vehicle.messages';
import { Controller, Get, Module, OnModuleInit, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { bizDayStart, bizTodayDate } from '../../core/biz-date';
import { companyOfDept } from '../../core/org';
import { Registry } from '../../core/registry';
import { currentCompanyId } from '../../core/request-context';
import { ReminderService } from '../collab/reminders';
import { DocEngineService } from '../docengine/doc-engine.service';
import { VEHICLE_DEFS } from './vehicle.defs';
import { LICENSE_KINDS } from './vehicle.options';

type Db = Prisma.TransactionClient;
const usageQuery = z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const BOARD_DAYS = 7;
const LICENSE_DAYS = 30;

@Controller('vehicle')
class VehicleController {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma as unknown as Db;
  }

  /** 部门是否属于当前公司(按部门所属公司;未选公司 = 全部);同一次请求内按部门缓存 */
  private companyFilter() {
    const company = currentCompanyId();
    const cache = new Map<string, boolean>();
    return async (deptId: string | null) => {
      if (!company) return true;
      const key = deptId ?? '';
      if (!cache.has(key)) cache.set(key, (await companyOfDept(this.db, deptId)) === company);
      return cache.get(key)!;
    };
  }

  /** 当前公司的在用车辆(按所属部门 / 车队所属公司) */
  private async vehicles() {
    const inCompany = this.companyFilter();
    const out = [];
    for (const v of await this.prisma.vehicle.findMany({ where: { isActive: true, status: { not: 'retired' } }, orderBy: [{ category: 'asc' }, { code: 'asc' }] })) {
      if (await inCompany(v.deptId)) out.push(v);
    }
    return out;
  }

  /**
   * 派车看板:按类别列车辆;每辆车带当前和未来 7 天内的已派用车(审批中 / 已审批、尚未还车);
   * 证照:车辆证照 30 天内到期(含已过期)
   */
  @Get('board')
  @RequirePerm('vehicle:report:view')
  async board() {
    const vehicles = await this.vehicles();
    const ids = vehicles.map((v) => v.id);
    const now = new Date();
    const until = new Date(now.getTime() + BOARD_DAYS * 864e5);
    const today = bizTodayDate(now);
    const reqs = await this.prisma.vehicleRequest.findMany({
      where: { vehicleId: { in: ids }, status: { in: ['approving', 'approved'] }, returnedAt: null, endAt: { gte: now }, startAt: { lte: until } },
      orderBy: { startAt: 'asc' },
    });
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(reqs.flatMap((r) => [r.ownerId, r.driverId].filter((x): x is string => !!x)))] } }, select: { id: true, nameZh: true } })).map((u) => [u.id, u.nameZh]));
    const licenses = await this.prisma.vehicleLicense.findMany({
      where: { isActive: true, vehicleId: { in: ids }, expiryDate: { lte: new Date(today.getTime() + LICENSE_DAYS * 864e5) } }, orderBy: { expiryDate: 'asc' },
    });
    const left = (d: Date) => Math.round((d.getTime() - today.getTime()) / 864e5);
    const rows = vehicles.map((v) => {
      const mine = reqs.filter((r) => r.vehicleId === v.id).map((r) => ({
        id: r.id, docNo: r.docNo, status: r.status, category: r.category, startAt: r.startAt.toISOString(), endAt: r.endAt.toISOString(),
        origin: r.origin, destination: r.destination, ownerId: r.ownerId, ownerName: names.get(r.ownerId) ?? '', driverId: r.driverId, driverName: r.driverId ? names.get(r.driverId) ?? '' : '',
        current: r.startAt <= now,
      }));
      return {
        id: v.id, code: v.code, plateNo: v.plateNo, nameZh: v.nameZh, nameEn: v.nameEn, category: v.category, vehicleType: v.vehicleType, ownership: v.ownership,
        status: v.status, deptId: v.deptId, driverId: v.driverId, odometer: v.odometer.toString(),
        inUse: mine.some((r) => r.current), requests: mine,
        licenses: licenses.filter((l) => l.vehicleId === v.id).map((l) => ({ id: l.id, kind: l.kind, number: l.number, expiryDate: iso(l.expiryDate), daysLeft: left(l.expiryDate) })),
      };
    });
    const cats = ['passenger', 'transport', 'special'];
    return {
      days: BOARD_DAYS,
      summary: { total: rows.length, inUse: rows.filter((r) => r.inUse).length, byCategory: Object.fromEntries(cats.map((c) => [c, rows.filter((r) => r.category === c).length])), licensesDue: licenses.length },
      vehicles: rows,
    };
  }

  /**
   * 用车统计:当月(按用车开始时间,业务时区)已还车的已审批用车申请,按车辆 / 项目汇总次数、里程、费用
   */
  @Get('usage')
  @RequirePerm('vehicle:report:view')
  async usage(@Query(new ZodPipe(usageQuery)) q: z.infer<typeof usageQuery>) {
    const [y, m] = q.period.split('-').map(Number);
    const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`;
    const inCompany = this.companyFilter();
    const reqs: Prisma.VehicleRequestGetPayload<object>[] = [];
    for (const r of await this.prisma.vehicleRequest.findMany({
      where: { status: 'approved', returnedAt: { not: null }, startAt: { gte: bizDayStart(`${q.period}-01`), lt: bizDayStart(next) } }, orderBy: { startAt: 'asc' },
    })) {
      if (await inCompany(r.deptId)) reqs.push(r);
    }
    const vehicles = new Map((await this.prisma.vehicle.findMany({ where: { id: { in: [...new Set(reqs.map((r) => r.vehicleId).filter((x): x is string => !!x))] } }, select: { id: true, plateNo: true, nameZh: true, category: true } })).map((v) => [v.id, v]));
    const ZERO = new Prisma.Decimal(0);
    type Agg = { count: number; mileage: Prisma.Decimal; fuelCost: Prisma.Decimal; tollCost: Prisma.Decimal; otherCost: Prisma.Decimal; total: Prisma.Decimal };
    const add = (m: Map<string, Agg>, key: string, r: (typeof reqs)[number]) => {
      const a = m.get(key) ?? { count: 0, mileage: ZERO, fuelCost: ZERO, tollCost: ZERO, otherCost: ZERO, total: ZERO };
      m.set(key, {
        count: a.count + 1, mileage: a.mileage.add(r.mileage ?? 0), fuelCost: a.fuelCost.add(r.fuelCost), tollCost: a.tollCost.add(r.tollCost),
        otherCost: a.otherCost.add(r.otherCost), total: a.total.add(r.totalAmount),
      });
    };
    const out = (a: Agg) => ({ count: a.count, mileage: a.mileage.toFixed(1), fuelCost: a.fuelCost.toFixed(2), tollCost: a.tollCost.toFixed(2), otherCost: a.otherCost.toFixed(2), total: a.total.toFixed(2) });
    const byVehicle = new Map<string, Agg>();
    const byProject = new Map<string, Agg>();
    for (const r of reqs) {
      add(byVehicle, r.vehicleId ?? '', r);
      add(byProject, r.projectId ?? '', r);
    }
    const sum = new Map<string, Agg>();
    for (const r of reqs) add(sum, 'all', r);
    const empty: Agg = { count: 0, mileage: ZERO, fuelCost: ZERO, tollCost: ZERO, otherCost: ZERO, total: ZERO };
    return {
      period: q.period,
      summary: out(sum.get('all') ?? empty),
      byVehicle: [...byVehicle].map(([id, a]) => ({ vehicleId: id, plateNo: vehicles.get(id)?.plateNo ?? '', nameZh: vehicles.get(id)?.nameZh ?? '', category: vehicles.get(id)?.category ?? '', ...out(a) })),
      byProject: [...byProject].map(([id, a]) => ({ projectId: id || null, ...out(a) })),
    };
  }
}

@Module({ controllers: [VehicleController] })
export class VehicleModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry, private readonly reminders: ReminderService, private readonly prisma: PrismaService) {}

  onModuleInit() {
    VEHICLE_DEFS.forEach((d) => this.engine.register({ ...d, module: 'vehicle' }));
    // 证照 N 天内到期(含已过期)与保养日期到期:提醒司机与部门 / 车队负责人,每 7 天一次,最多 5 次(去重键含到期日,续期后重新计数)
    this.reminders.register({
      code: 'vehicle_due', nameZh: '车辆证照与保养到期提醒', nameEn: 'Vehicle licences & service due',
      module: 'vehicle',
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
      code: 'vehicle', nameZh: '车辆与用车', nameEn: 'Vehicles & Car Use',
      permissions: [
        ...VEHICLE_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'vehicle:report:view', nameZh: '派车看板与用车统计', nameEn: 'Dispatch board & usage report' },
        { code: 'vehicle:master:manage', nameZh: '车辆设置(车辆档案、证照)', nameEn: 'Vehicle settings (vehicles, licences)' },
      ],
      apps: [
        ...VEHICLE_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'vehicle_board', category: 'vehicle', module: 'vehicle', nameZh: '派车看板', nameEn: 'Dispatch Board', icon: 'DashboardOutlined', color: '#08979c', route: '/vehicle/board', status: 'ready', perm: 'vehicle:report:view', sort: 2 },
      ],
    });
  }
}
