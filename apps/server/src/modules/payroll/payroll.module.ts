// 工资模块:员工工资档案、工资参数、按档案生成工资表草稿、标记发放、银行文件、员工工资条
import { Body, Controller, Get, Module, OnModuleInit, Param, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { BizException, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { Registry } from '../../core/registry';
import { currentCompanyId } from '../../core/request-context';
import { periodClosedOf } from '../attendance/attendance.service';
import { DocEngineService } from '../docengine/doc-engine.service';
import { FinanceModule } from '../finance/finance.module';
import { VoucherService } from '../finance/voucher.service';
import { DEFAULT_PAYROLL_PARAMS, PayrollParams } from './payroll-calc';
import { payroll, PAYROLL_PARAMS_KEY, payrollParams } from './payroll.defs';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const money = z.coerce.number().min(0).max(1e10).default(0);
const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optDate = isoDate.nullish().transform((v) => (v ? new Date(`${v}T00:00:00.000Z`) : null));

const profileBase = z.object({
  empNo: z.string().trim().min(1).max(30),
  joinDate: optDate,
  leaveDate: optDate,
  taxScheme: z.enum(['NG_PAYE', 'CN_IIT', 'NONE']),
  payCurrency: z.string().trim().regex(/^[A-Z]{3}$/),
  basic: money, housing: money, transport: money, otherAllowance: money,
  annualRent: money, cnSocialEE: money, cnSpecialDeduction: money,
  pensionEnabled: z.boolean().default(true),
  nhfEnabled: z.boolean().default(true),
  tin: optText(40), pensionPin: optText(40), pfaName: optText(100),
  costProjectId: z.string().max(40).nullish().transform((v) => v || null),
  isActive: z.boolean().default(true),
  remark: optText(200),
});
// 税务方案与发薪币种必须匹配
const schemeCheck = (v: { taxScheme: string; payCurrency: string }, ctx: z.RefinementCtx) => {
  if (v.taxScheme === 'CN_IIT' && v.payCurrency !== 'CNY') ctx.addIssue({ code: 'custom', path: ['payCurrency'], message: 'CN_IIT requires CNY' });
  if (v.taxScheme === 'NG_PAYE' && v.payCurrency !== 'NGN') ctx.addIssue({ code: 'custom', path: ['payCurrency'], message: 'NG_PAYE requires NGN' });
};
const profileCreate = profileBase.extend({ userId: z.string().min(1).max(40) }).superRefine(schemeCheck);
const profileUpdate = profileBase.superRefine(schemeCheck);

const rate = z.coerce.number().min(0).max(100);
// 税档:上限严格递增,只有最后一档上限为空
const checkBands = (bs: { upTo: number | null }[], ctx: z.RefinementCtx) => {
  bs.forEach((b, i) => {
    const last = i === bs.length - 1;
    if (last !== (b.upTo === null)) ctx.addIssue({ code: 'custom', path: [i, 'upTo'], message: last ? 'last band must be open-ended' : 'only the last band is open-ended' });
    else if (i > 0 && b.upTo !== null && bs[i - 1].upTo !== null && b.upTo <= bs[i - 1].upTo!) ctx.addIssue({ code: 'custom', path: [i, 'upTo'], message: 'bands must be ascending' });
  });
};
const upTo = z.coerce.number().positive().nullable();
const paramsSchema = z.object({
  ng: z.object({
    bands: z.array(z.object({ upTo, rate })).min(1).max(20).superRefine(checkBands),
    rentReliefRate: rate, rentReliefCap: z.coerce.number().min(0),
    pensionEERate: rate, pensionERRate: rate, nhfRate: rate, nsitfRate: rate,
  }),
  cn: z.object({ monthlyThreshold: z.coerce.number().min(0), brackets: z.array(z.object({ upTo, rate, quick: z.coerce.number().min(0) })).min(1).max(20).superRefine(checkBands) }),
  // 考勤接工资(旧客户端不传时保持原值,见 saveParams)
  attendance: z.object({
    dayBasis: z.enum(['should', 'fixed']),
    fixedDays: z.coerce.number().min(1).max(31),
    hoursPerDay: z.coerce.number().min(1).max(24),
    otRates: z.object({ weekday: z.coerce.number().min(0).max(10), restday: z.coerce.number().min(0).max(10), holiday: z.coerce.number().min(0).max(10) }),
    deductAbsence: z.boolean(),
  }).optional(),
});

const draftQuery = z.object({ period, currency: z.string().regex(/^[A-Z]{3}$/).default('NGN') });
const paySchema = z.object({ paidAt: isoDate, bankAccountId: z.string().min(1).max(40) });
const listProfileQuery = z.object({ keyword: z.string().trim().max(60).optional() });

const num = (v: unknown) => Number(v ?? 0);

@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: DocEngineService,
    private readonly vouchers: VoucherService,
    private readonly audit: AuditService,
  ) {}

  // ---------------- 工资档案 ----------------

  @Get('profiles')
  @RequirePerm('payroll:settings')
  async profiles(@Query(new ZodPipe(listProfileQuery)) q: z.infer<typeof listProfileQuery>) {
    const rows = await this.prisma.employeeProfile.findMany({
      where: q.keyword ? { OR: [{ empNo: { contains: q.keyword, mode: 'insensitive' } }, { user: { nameZh: { contains: q.keyword, mode: 'insensitive' } } }, { user: { username: { contains: q.keyword, mode: 'insensitive' } } }] } : {},
      include: { user: { select: { username: true, nameZh: true, nameEn: true, dept: { select: { nameZh: true, nameEn: true } } } } },
      orderBy: { empNo: 'asc' },
    });
    return rows.map(({ user, ...p }) => ({ ...p, userName: user.nameZh, userNameEn: user.nameEn, username: user.username, deptName: user.dept?.nameZh ?? null, deptNameEn: user.dept?.nameEn ?? null }));
  }

  @Post('profiles')
  @RequirePerm('payroll:settings')
  async createProfile(@CurrentUser() u: AuthUser, @Body(new ZodPipe(profileCreate)) dto: z.infer<typeof profileCreate>) {
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true } });
    if (!user) throw new BizException('common.notFound', 404);
    if (await this.prisma.employeeProfile.findUnique({ where: { userId: dto.userId } })) throw new BizException('payroll.profileExists');
    const p = await this.prisma.employeeProfile.create({ data: dto }).catch(this.dupError);
    await this.audit.log(u.id, 'payroll.profile.create', `employee_profile:${p.id}`, { userId: dto.userId, empNo: dto.empNo });
    return { id: p.id };
  }

  @Put('profiles/:id')
  @RequirePerm('payroll:settings')
  async updateProfile(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(profileUpdate)) dto: z.infer<typeof profileUpdate>) {
    if (!(await this.prisma.employeeProfile.findUnique({ where: { id } }))) throw new BizException('common.notFound', 404);
    await this.prisma.employeeProfile.update({ where: { id }, data: dto }).catch(this.dupError);
    await this.audit.log(u.id, 'payroll.profile.update', `employee_profile:${id}`, { empNo: dto.empNo });
    return { id };
  }

  private dupError = (e: unknown): never => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BizException('payroll.empNoExists');
    throw e;
  };

  // ---------------- 工资参数 ----------------

  @Get('params')
  @RequirePerm('payroll:settings')
  params(): Promise<PayrollParams> {
    return payrollParams(this.prisma);
  }

  @Put('params')
  @RequirePerm('payroll:settings')
  async saveParams(@CurrentUser() u: AuthUser, @Body(new ZodPipe(paramsSchema)) dto: z.infer<typeof paramsSchema>) {
    const merged = { ...dto, attendance: dto.attendance ?? (await payrollParams(this.prisma)).attendance };
    const value = merged as unknown as Prisma.InputJsonValue;
    await this.prisma.setting.upsert({ where: { key: PAYROLL_PARAMS_KEY }, create: { key: PAYROLL_PARAMS_KEY, value, updatedBy: u.id }, update: { value, updatedBy: u.id } });
    await this.audit.log(u.id, 'payroll.params.save', PAYROLL_PARAMS_KEY);
    return dto;
  }

  @Get('params/defaults')
  @RequirePerm('payroll:manage')
  paramDefaults() {
    return DEFAULT_PAYROLL_PARAMS;
  }

  // ---------------- 生成草稿 ----------------

  /** 与 /biz/payroll/defaults 同结构(扁平单据头 + lines),前端经 location.state.draft 打开新建页 */
  @Get('draft')
  @RequirePerm('payroll:manage')
  async draft(@CurrentUser() u: AuthUser, @Query(new ZodPipe(draftQuery)) q: z.infer<typeof draftQuery>) {
    const y = Number(q.period.slice(0, 4));
    const m = Number(q.period.slice(5, 7));
    const start = new Date(Date.UTC(y, m - 1, 1));
    const end = new Date(Date.UTC(y, m, 0));
    const profiles = await this.prisma.employeeProfile.findMany({
      where: {
        isActive: true, payCurrency: q.currency,
        AND: [{ OR: [{ joinDate: null }, { joinDate: { lte: end } }] }, { OR: [{ leaveDate: null }, { leaveDate: { gte: start } }] }],
      },
      orderBy: { empNo: 'asc' },
    });
    const base = await this.engine.defaults(this.engine.def(payroll.code), u);
    // 考勤接工资:该公司该期间已结账时,从考勤月结快照带出应出勤、不带薪天数(旷工 + 事假)、三类加班小时;未结账时不带,前端提示
    const months = new Map((await this.prisma.attendanceMonth.findMany({ where: { period: q.period, userId: { in: profiles.map((p) => p.userId) } } })).map((m) => [m.userId, m]));
    const company = currentCompanyId();
    const attendanceClosed = company ? await periodClosedOf(this.prisma as unknown as Prisma.TransactionClient, company, q.period) : months.size > 0;
    return {
      ...base, period: q.period, currency: q.currency, docDate: end.toISOString().slice(0, 10), attendanceClosed,
      lines: profiles.map((p) => {
        const m = attendanceClosed ? months.get(p.userId) : undefined;
        return {
          userId: p.userId, basic: num(p.basic), housing: num(p.housing), transport: num(p.transport), otherAllowance: num(p.otherAllowance), bonus: 0, otherDeduction: 0,
          shouldDays: m ? num(m.shouldDays) : 0, unpaidDays: m ? num(m.absentDays) + num(m.unpaidLeaveDays) : 0,
          otWeekday: m ? num(m.otWeekday) : 0, otRestday: m ? num(m.otRestday) : 0, otHoliday: m ? num(m.otHoliday) : 0,
        };
      }),
    };
  }

  // ---------------- 发放 / 银行文件 ----------------

  /** 标记发放:记发放日期与资金账户,生成发放凭证(借 应付职工薪酬 贷 银行存款) */
  @Post(':id/pay')
  @RequirePerm('payroll:manage')
  async pay(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(paySchema)) dto: z.infer<typeof paySchema>) {
    const doc = await this.prisma.payroll.findUnique({ where: { id }, select: { id: true, currency: true, status: true, paidAt: true } });
    if (!doc) throw new BizException('common.notFound', 404);
    if (doc.status !== 'approved' || doc.paidAt) throw new BizException('payroll.payState');
    const bank = await this.prisma.bankAccount.findUnique({ where: { id: dto.bankAccountId } });
    if (!bank || !bank.isActive || bank.currency !== doc.currency) throw new BizException('payroll.bankInvalid', 400, { currency: doc.currency });
    const paidAt = new Date(`${dto.paidAt}T00:00:00.000Z`);
    // 条件更新防并发重复发放
    const done = await this.prisma.payroll.updateMany({ where: { id, status: 'approved', paidAt: null }, data: { paidAt, paidBankAccountId: bank.id } });
    if (!done.count) throw new BizException('payroll.payState');
    let ids: string[];
    try {
      ids = await this.vouchers.generate('payroll_payment', `${id}|${bank.id}`);
    } catch (e) {
      await this.prisma.payroll.update({ where: { id }, data: { paidAt: null, paidBankAccountId: null } });
      throw e;
    }
    if (ids.length) await this.prisma.voucher.updateMany({ where: { id: { in: ids } }, data: { createdById: u.id } });
    await this.audit.log(u.id, 'payroll.pay', `payroll:${id}`, { paidAt: dto.paidAt, bankAccountId: bank.id, vouchers: ids });
    return { id, vouchers: ids };
  }

  /** 银行代发文件(含银行账号,敏感,留审计) */
  @Get(':id/bank-file')
  @RequirePerm('payroll:manage')
  async bankFile(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const doc = await this.prisma.payroll.findUnique({ where: { id }, include: { lines: { orderBy: { seq: 'asc' } } } });
    if (!doc) throw new BizException('common.notFound', 404);
    if (doc.status !== 'approved') throw new BizException('payroll.notApproved');
    const users = await this.prisma.user.findMany({ where: { id: { in: doc.lines.map((l) => l.userId) } }, select: { id: true, nameZh: true } });
    // 收款卡:员工在个人设置里的默认卡,优先取与工资表同币种的那张;都没有就留空由财务补
    const cards = await this.prisma.userBankCard.findMany({ where: { userId: { in: users.map((x) => x.id) }, isActive: true, isDefault: true }, orderBy: { createdAt: 'asc' } });
    const cardOf = (userId: string) => cards.find((c) => c.userId === userId && c.currency === doc.currency) ?? cards.find((c) => c.userId === userId);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('银行代发');
    ws.columns = [
      { header: '员工编号', key: 'empNo', width: 14 }, { header: '姓名', key: 'name', width: 14 }, { header: '开户行', key: 'bankName', width: 28 },
      { header: '账号', key: 'bankAccount', width: 26 }, { header: '实发金额', key: 'netPay', width: 16 }, { header: '币种', key: 'currency', width: 8 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const l of doc.lines) {
      const user = users.find((x) => x.id === l.userId);
      const card = cardOf(l.userId);
      ws.addRow({ empNo: l.empNo, name: card?.accountName ?? user?.nameZh ?? '', bankName: card ? [card.bankName, card.bankCode].filter(Boolean).join(' / ') : '', bankAccount: card?.accountNo ?? '', netPay: num(l.netPay), currency: doc.currency });
    }
    ws.getColumn('netPay').numFmt = '#,##0.00';
    await this.audit.log(u.id, 'payroll.bank_file', `payroll:${id}`, { docNo: doc.docNo });
    return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(`银行代发-${doc.period}-${doc.currency}.xlsx`)}`,
    });
  }

  // ---------------- 我的工资条 ----------------

  /** 只返回当前用户本人在已审批工资表里的行 */
  @Get('my')
  async my(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.payrollLine.findMany({
      where: { userId: u.id, payroll: { status: 'approved' } },
      include: { payroll: { select: { docNo: true, period: true, currency: true, paidAt: true } } },
    });
    return rows
      .map(({ payroll: h, docId: _d, seq: _s, qty: _q, price: _p, amount: _a, ...l }) => ({
        ...Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v instanceof Prisma.Decimal ? Number(v) : v])),
        docNo: h.docNo, period: h.period, currency: h.currency, paidAt: h.paidAt?.toISOString().slice(0, 10) ?? null,
      }))
      .sort((a, b) => b.period.localeCompare(a.period));
  }
}

@Module({ imports: [FinanceModule], controllers: [PayrollController] })
export class PayrollModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    this.engine.register({ ...payroll, module: 'payroll' });
    this.registry.registerModule({
      code: 'payroll',
      nameZh: '工资管理',
      nameEn: 'Payroll',
      permissions: [
        { code: `${payroll.perm}:view`, nameZh: `${payroll.nameZh}-查看`, nameEn: `${payroll.nameEn} - view` },
        { code: `${payroll.perm}:create`, nameZh: `${payroll.nameZh}-新建/提交`, nameEn: `${payroll.nameEn} - create & submit` },
        { code: 'payroll:settings', nameZh: '薪酬设置(工资参数、工资档案)', nameEn: 'Payroll settings (parameters, salary profiles)' },
        { code: 'payroll:manage', nameZh: '工资办理(生成草稿、发放、银行文件)', nameEn: 'Run payroll (draft, payment, bank file)' },
      ],
      apps: [
        { code: 'payroll', category: payroll.app.category, nameZh: payroll.nameZh, nameEn: payroll.nameEn, icon: payroll.app.icon, color: payroll.app.color, route: `/biz/${payroll.code}`, status: 'ready', perm: `${payroll.perm}:view`, sort: payroll.app.sort },
        { code: 'payroll-profiles', category: 'finance', module: 'payroll', nameZh: '工资档案', nameEn: 'Payroll Profiles', icon: 'IdcardOutlined', color: '#eb2f96', route: '/payroll/profiles', status: 'ready', perm: 'payroll:manage', sort: 21 },
        { code: 'payroll-settings', category: 'finance', module: 'payroll', nameZh: '工资设置', nameEn: 'Payroll Settings', icon: 'SettingOutlined', color: '#722ed1', route: '/payroll/settings', status: 'ready', perm: 'payroll:manage', sort: 22 },
        { code: 'payroll-my', category: 'finance', module: 'payroll', nameZh: '我的工资条', nameEn: 'My Payslips', icon: 'FileTextOutlined', color: '#13c2c2', route: '/payroll/my', status: 'ready', sort: 23 },
      ],
    });
  }
}
