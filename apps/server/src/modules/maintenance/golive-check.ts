// ============================================================
// 上线体检:正式启用前逐项检查(安全、数据、组织、流程、财务、备份、通知、AI),给出 通过 / 警告 / 未通过 与处理办法
// 只读检查,不改任何数据
// ============================================================
import bcrypt from 'bcryptjs';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PrismaService } from '../../common/prisma';
import type { LlmService } from '../ai/llm.service';

export type Level = 'ok' | 'warn' | 'fail';
export interface Check { group: string; item: string; level: Level; detail: string; fix?: string }

const DEMO_PASSWORD = 'Demo@123';

export async function goLiveChecks(prisma: PrismaService, llm: LlmService, backups: { createdAt: Date; kind: string }[], docTypes: string[]): Promise<Check[]> {
  const out: Check[] = [];
  const add = (group: string, item: string, level: Level, detail: string, fix?: string) => out.push({ group, item, level, detail, fix });

  // —— 安全 ——
  const secret = process.env.JWT_SECRET ?? '';
  add('安全', '登录密钥 JWT_SECRET', secret.length >= 32 && !/change-me|dev|secret/i.test(secret) ? 'ok' : 'fail',
    secret.length >= 32 ? '已设置随机长密钥' : '仍是默认值或太短', '在服务器 .env 设置 JWT_SECRET=$(openssl rand -hex 32) 后重启');
  const active = await prisma.user.findMany({ where: { isActive: true }, select: { username: true, passwordHash: true, mustChangePwd: true } });
  const demoPwd: string[] = [];
  for (const u of active) if (await bcrypt.compare(DEMO_PASSWORD, u.passwordHash)) demoPwd.push(u.username);
  add('安全', '演示密码', demoPwd.length ? 'fail' : 'ok', demoPwd.length ? `${demoPwd.length} 个账号仍用演示密码:${demoPwd.slice(0, 8).join('、')}${demoPwd.length > 8 ? '…' : ''}` : '没有账号使用演示密码',
    '停用演示账号,或在「用户管理」重置密码');
  const admins = await prisma.user.findMany({ where: { isActive: true, roles: { some: { role: { code: 'super_admin' } } } }, select: { username: true } });
  add('安全', '超级管理员', admins.length > 1 ? 'warn' : 'ok', `${admins.length} 个启用的超级管理员账号${admins.length ? `(${admins.map((a) => a.username).join('、')})` : ''}`,
    '初始化完成后建议只保留一个超级管理员并妥善保管;日常管理用三员(系统 / 安全 / 审计管理员)');
  add('安全', '运行模式', process.env.NODE_ENV === 'production' ? 'ok' : 'warn', process.env.NODE_ENV === 'production' ? '生产模式' : `当前 NODE_ENV=${process.env.NODE_ENV || '未设置'}`, '服务器上以 NODE_ENV=production 启动(Docker 镜像已默认)');

  // —— 数据 ——
  const demoOrgs = await prisma.org.findMany({ where: { OR: [{ nameZh: { startsWith: '示例' } }, { code: { in: ['GROUP', 'HQ', 'TRDCO', 'CTMFG'] } }] }, select: { nameZh: true } });
  const demoUsers = await prisma.user.count({ where: { username: { in: ['zhangsan', 'lisi', 'wangwu', 'zhoushi', 'chenba', 'sunjiu', 'zhaoliu'] } } });
  add('数据', '演示数据', demoOrgs.length || demoUsers ? 'fail' : 'ok',
    demoOrgs.length || demoUsers ? `库里有演示组织 ${demoOrgs.length} 个、演示人员 ${demoUsers} 个(以及测试生成的单据)` : '未发现演示数据',
    '正式上线请用全新空库执行「pnpm db:seed:prod」初始化,不要在演示库上直接使用');
  const base = await prisma.currency.findFirst({ where: { isBase: true }, select: { code: true } });
  const noRate = await prisma.currency.findMany({ where: { isActive: true, isBase: false, rateToBase: { lte: 0 } }, select: { code: true } });
  add('数据', '本位币与汇率', !base ? 'fail' : noRate.length ? 'warn' : 'ok', base ? `本位币 ${base.code}${noRate.length ? `;${noRate.map((c) => c.code).join('、')} 没有汇率` : ''}` : '没有设置本位币',
    '在「币种」填写各外币对本位币的汇率,或在「日期汇率」里按日期维护');

  // —— 组织 ——
  const depts = await prisma.org.findMany({ where: { type: 'dept' }, select: { nameZh: true, leaderId: true } });
  const noLeader = depts.filter((d) => !d.leaderId);
  add('组织', '部门与负责人', !depts.length ? 'fail' : noLeader.length ? 'warn' : 'ok',
    !depts.length ? '还没有部门' : noLeader.length ? `${noLeader.length} 个部门没有负责人:${noLeader.slice(0, 6).map((d) => d.nameZh).join('、')}${noLeader.length > 6 ? '…' : ''}` : `${depts.length} 个部门均已设负责人`,
    '在「组织架构」设置负责人(审批流的「部门负责人审批」按这里找人);可用「用户管理 → 批量导入」一次导入');
  const users = active.length;
  const noRole = await prisma.user.count({ where: { isActive: true, roles: { none: {} }, positions: { none: {} } } });
  add('组织', '人员与角色', users < 3 ? 'fail' : noRole ? 'warn' : 'ok', `${users} 个启用账号${noRole ? `,${noRole} 个既没有角色也没有岗位(登录后什么都看不到)` : ''}`,
    '安全管理员在「用户管理」分配角色,或给岗位配置默认角色');
  for (const [role, name] of [['finance', '财务'], ['executive', '公司领导'], ['warehouse_keeper', '库管员']] as const) {
    const n = await prisma.user.count({ where: { isActive: true, roles: { some: { role: { code: role } } } } });
    if (!n) add('组织', `${name}角色`, 'warn', `没有人拥有「${name}」角色,审批流里的「${name}」节点会找不到人`, `给相应人员分配「${name}」角色`);
  }

  // —— 流程 ——
  const defs = new Set((await prisma.wfDefinition.findMany({ where: { enabled: true }, select: { docType: true } })).map((d) => d.docType));
  const missing = docTypes.filter((d) => !defs.has(d));
  add('流程', '审批流程', missing.length ? 'warn' : 'ok', missing.length ? `${missing.length} 种单据没有启用的审批流程:${missing.slice(0, 6).join('、')}${missing.length > 6 ? '…' : ''}` : '所有单据都已配置审批流程',
    '在「审批流程配置」逐个检查节点与处理人(示例流程按演示组织配置,上线前请按本公司实际调整)');

  // —— 财务 ——
  const books = await prisma.accountBook.findMany({ where: { isActive: true }, select: { code: true, startPeriod: true } });
  const openings = await prisma.voucher.count({ where: { sourceType: 'opening' } });
  add('财务', '帐套与期初', !books.length ? 'fail' : openings ? 'ok' : 'warn', books.length ? `${books.length} 个启用帐套(启用期间 ${books.map((b) => b.startPeriod).join('、')});期初凭证 ${openings} 张` : '没有启用的帐套',
    '在「财务 → 期初余额」录入各科目启用前余额;库存商品期初应与「导入期初库存」金额一致');
  const banks = await prisma.bankAccount.count({ where: { isActive: true } });
  add('财务', '资金账户', banks ? 'ok' : 'warn', banks ? `${banks} 个资金账户` : '还没有资金账户', '在「财务资料 → 资金账户」录入实际银行账户与现金账户');

  // —— 备份 ——
  const lastDb = backups.find((b) => b.kind === 'db');
  const hours = lastDb ? (Date.now() - lastDb.createdAt.getTime()) / 36e5 : Infinity;
  add('备份', '数据库备份', hours <= 26 ? 'ok' : lastDb ? 'warn' : 'fail', lastDb ? `最近一次 ${Math.round(hours)} 小时前` : '还没有任何备份',
    `每天 ${process.env.BACKUP_DAILY_AT ?? '02:00'} 自动备份;请在「数据维护」手动备份一次确认可用,并把备份目录定期同步到另一台机器或网盘`);

  // —— 通知与集成 ——
  const mail = process.env.MAIL_TRANSPORT === 'smtp' && !!process.env.SMTP_HOST;
  add('通知', '邮件发送', mail ? 'ok' : 'warn', mail ? `SMTP ${process.env.SMTP_HOST}` : `当前 MAIL_TRANSPORT=${process.env.MAIL_TRANSPORT || '未设置'},待办只在系统内提醒,不会发邮件`, '在服务器 .env 配置 SMTP(公司邮箱或邮件服务商),配置后待办 / 催办 / 审批结果自动发到员工邮箱');
  add('通知', '系统访问地址', process.env.APP_URL ? 'ok' : 'warn', process.env.APP_URL ? process.env.APP_URL : '未设置 APP_URL,邮件里不带单据链接', '在 .env 设置 APP_URL=https://你的域名');
  const noEmail = await prisma.user.count({ where: { isActive: true, OR: [{ email: null }, { email: '' }] } });
  add('通知', '员工邮箱', noEmail > users / 2 ? 'warn' : 'ok', `${noEmail} 个启用账号没有填邮箱(收不到待办邮件)`, '在「用户管理」补填,或批量导入时带上邮箱');
  const ai = await llm.status();
  add('AI', 'AI 模型', ai.configured ? 'ok' : 'warn', ai.configured ? `${ai.model}(${ai.baseUrl})` : '未配置,AI 助手、AI 填表不可用', '在「AI 配置」选择模型来源并测试连接');
  const web = resolve(process.env.WEB_DIST || join(__dirname, '../../../../web/dist'));
  add('部署', '前端页面', existsSync(join(web, 'index.html')) ? 'ok' : 'warn', existsSync(join(web, 'index.html')) ? '由后台直接提供(单端口)' : '后台未找到前端构建产物,当前依赖开发服务器', '执行 pnpm --filter web build,或使用 Docker 镜像部署(见 docs/DEPLOY.md)');
  add('部署', '业务时区', process.env.BIZ_TZ ? 'ok' : 'warn', process.env.BIZ_TZ ? `BIZ_TZ=${process.env.BIZ_TZ}` : '未设置,按服务器时区计算「今天」', '在 .env 设置 BIZ_TZ(如 Africa/Lagos 或 Asia/Shanghai)');
  return out;
}
