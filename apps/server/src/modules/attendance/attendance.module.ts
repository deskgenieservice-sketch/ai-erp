// 考勤模块(核心,各行业通用):注册补卡 / 加班申请单、权限点与工作台应用;
// 接口:POST /attendance/punch 网页 / 手机打卡、GET /attendance/my 我的考勤、GET /attendance/monthly 月度汇总、GET /attendance/daily 某人每日明细、
//       POST /attendance/close | reopen 结账 / 反结账、POST /attendance/punches/import 导入考勤机打卡记录
// 设计与规则见 docs/ARCHITECTURE.md §25;每日判定见 attendance.calc.ts
import './attendance.entities';
import './attendance.messages';
import { Body, Controller, Get, Module, OnModuleInit, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { bizToday } from '../../core/biz-date';
import { currentCompanyId } from '../../core/request-context';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { ATTENDANCE_DEFS } from './attendance.defs';
import { AttendanceService } from './attendance.service';

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const periodQuery = z.object({ period });
const dailyQuery = z.object({ period, userId: z.string().min(1).max(40) });
const punchBody = z.object({ lat: z.coerce.number().min(-90).max(90).nullish(), lng: z.coerce.number().min(-180).max(180).nullish() })
  .refine((v) => (v.lat === null || v.lat === undefined) === (v.lng === null || v.lng === undefined), 'lat and lng go together');
const periodBody = z.object({ period });

/** 报表 / 结账按公司统计:取当前公司,没选公司(管理员的「全部公司」)时要求先选一家 */
function companyOrThrow(): string {
  const id = currentCompanyId();
  if (!id) throw new BizException('attendance.needCompany');
  return id;
}

@Controller('attendance')
class AttendanceController {
  constructor(private readonly svc: AttendanceService) {}

  /** 网页 / 手机打卡:本人所在考勤组允许网页打卡;要求定位的必须带坐标且在打卡点范围内;1 分钟内重复不另记 */
  @Post('punch')
  @RequirePerm('attendance:punch')
  punch(@CurrentUser() u: AuthUser, @Body(new ZodPipe(punchBody)) dto: z.infer<typeof punchBody>) {
    return this.svc.punch(u, dto.lat, dto.lng);
  }

  /** 我的考勤:所属考勤组、今天的打卡、所选月份每日结果 */
  @Get('my')
  @RequirePerm('attendance:punch')
  my(@CurrentUser() u: AuthUser, @Query(new ZodPipe(periodQuery.partial())) q: Partial<z.infer<typeof periodQuery>>) {
    return this.svc.my(u, q.period ?? bizToday().slice(0, 7));
  }

  /** 月度汇总:已结账返回快照,否则实时算 */
  @Get('monthly')
  @RequirePerm('attendance:report:view')
  monthly(@Query(new ZodPipe(periodQuery)) q: z.infer<typeof periodQuery>) {
    return this.svc.monthly(companyOrThrow(), q.period);
  }

  /** 某人每日明细 */
  @Get('daily')
  @RequirePerm('attendance:report:view')
  daily(@Query(new ZodPipe(dailyQuery)) q: z.infer<typeof dailyQuery>) {
    return this.svc.daily(companyOrThrow(), q.period, q.userId);
  }

  @Post('close')
  @RequirePerm('attendance:manage')
  close(@CurrentUser() u: AuthUser, @Body(new ZodPipe(periodBody)) dto: z.infer<typeof periodBody>) {
    return this.svc.close(u, companyOrThrow(), dto.period);
  }

  @Post('reopen')
  @RequirePerm('attendance:manage')
  reopen(@CurrentUser() u: AuthUser, @Body(new ZodPipe(periodBody)) dto: z.infer<typeof periodBody>) {
    return this.svc.reopen(u, companyOrThrow(), dto.period);
  }

  /** 导入考勤机打卡记录(CSV / xlsx,字段 file):返回 { imported, duplicates, unknown } */
  @Post('punches/import')
  @RequirePerm('attendance:manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024 } }))
  importPunches(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new BizException('validation.failed');
    // multer 按 latin1 解码文件名;扩展名判断不受影响
    return this.svc.importPunches(u, file);
  }
}

@Module({ controllers: [AttendanceController], providers: [AttendanceService], exports: [AttendanceService] })
export class AttendanceModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    ATTENDANCE_DEFS.forEach((d) => this.engine.register({ ...d, module: 'attendance' }));
    this.registry.registerModule({
      code: 'attendance', nameZh: '考勤', nameEn: 'Attendance',
      permissions: [
        { code: 'attendance:punch', nameZh: '打卡与我的考勤', nameEn: 'Punch & my attendance' },
        ...ATTENDANCE_DEFS.flatMap((d) => [
          { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
          { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
        ]),
        { code: 'attendance:report:view', nameZh: '考勤报表', nameEn: 'Attendance report' },
        { code: 'attendance:manage', nameZh: '考勤办理(导入打卡、结账 / 反结账)', nameEn: 'Attendance administration (import punches, close / reopen)' },
        { code: 'attendance:master:manage', nameZh: '考勤设置(考勤组、节假日)', nameEn: 'Attendance settings (groups, holidays)' },
      ],
      apps: [
        ...ATTENDANCE_DEFS.map((d) => ({
          code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
          route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
        })),
        { code: 'attendance_me', category: 'attendance', module: 'attendance', nameZh: '我的考勤与打卡', nameEn: 'My Attendance', icon: 'ScheduleOutlined', color: '#fa8c16', route: '/attendance/me', status: 'ready', perm: 'attendance:punch', sort: 1 },
        { code: 'attendance_report', category: 'attendance', module: 'attendance', nameZh: '考勤报表', nameEn: 'Attendance Report', icon: 'TableOutlined', color: '#fa8c16', route: '/attendance/report', status: 'ready', perm: 'attendance:report:view', sort: 4 },
      ],
    });
  }
}
