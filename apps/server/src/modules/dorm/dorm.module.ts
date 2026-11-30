// 员工宿舍模块(核心,各行业通用):注册宿舍入住 / 退宿单、权限点与工作台应用;
// 床位看板 GET /dorm/board;按月住宿费清单 GET /dorm/charges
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

type Db = Prisma.TransactionClient;
const chargeQuery = z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const iso = (d: Date) => d.toISOString().slice(0, 10);

async function inCompany(db: Db, deptId: string | null) {
  const company = currentCompanyId();
  return !company || (await companyOfDept(db, deptId)) === company;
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

@Module({ controllers: [DormController] })
export class DormModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    DORM_DEFS.forEach((d) => this.engine.register({ ...d, module: 'dorm' }));
    this.registry.registerModule({
      code: 'dorm', nameZh: '员工宿舍', nameEn: 'Staff Dormitory',
      permissions: [
        ...DORM_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'dorm:report:view', nameZh: '床位看板与住宿费清单', nameEn: 'Bed board & housing charges' },
        { code: 'dorm:master:manage', nameZh: '宿舍设置(宿舍房间)', nameEn: 'Dormitory settings (dorm rooms)' },
      ],
      apps: [
        ...DORM_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'dorm_board', category: 'dorm', module: 'dorm', nameZh: '床位看板', nameEn: 'Bed Board', icon: 'AppstoreOutlined', color: '#13a8a8', route: '/dorm/board', status: 'ready', perm: 'dorm:report:view', sort: 3 },
      ],
    });
  }
}
