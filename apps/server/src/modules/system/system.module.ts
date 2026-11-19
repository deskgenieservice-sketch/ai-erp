// 系统管理:品牌与主题(管理员定制,全员生效)、Webhook 配置
import { Body, Controller, Get, Injectable, Module, OnModuleInit, Put } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, Public, RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { CodeRule, DEFAULT_CODE_RULES, docRule, getCodeRule } from '../../core/code-rules';
import { Registry } from '../../core/registry';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be #RRGGBB');

/** 主题 = 品牌 + 设计变量(design tokens)。前端 ConfigProvider 与 CSS 变量都从这里来 */
export const themeSchema = z.object({
  preset: z.string().max(32).default('finance-blue'),
  systemNameZh: z.string().trim().min(1).max(40),
  systemNameEn: z.string().trim().min(1).max(60),
  companyNameZh: z.string().trim().max(60).default(''),
  companyNameEn: z.string().trim().max(100).default(''),
  logoText: z.string().trim().max(4).default('AI'),
  primaryColor: hex,
  headerBg: hex,
  siderBg: hex,
  siderTheme: z.enum(['dark', 'light']),
  pageBg: hex,
  borderRadius: z.number().int().min(0).max(16),
  compact: z.boolean(),
  watermark: z.boolean(), // 页面水印(用户名+工号),参考样例截图
});
export type ThemeConfig = z.infer<typeof themeSchema>;

export const DEFAULT_THEME: ThemeConfig = {
  preset: 'finance-blue',
  systemNameZh: 'AI-ERP 企业管理平台',
  systemNameEn: 'AI-ERP Enterprise Platform',
  companyNameZh: '示例国际工程贸易有限公司',
  companyNameEn: 'Demo International Engineering & Trading Co., Ltd.',
  logoText: 'AI',
  primaryColor: '#1677ff',
  headerBg: '#1677ff',
  siderBg: '#1f2d45',
  siderTheme: 'dark',
  pageBg: '#f0f2f5',
  borderRadius: 4,
  compact: false,
  watermark: true,
};

const webhookSchema = z.array(
  z.object({ url: z.url(), events: z.array(z.string().max(64)).min(1), enabled: z.boolean() }),
).max(20);

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get<T>(key: string, fallback: T): Promise<T> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    return row ? ({ ...fallback, ...(row.value as object) } as T) : fallback;
  }

  async set(key: string, value: unknown, userId: string) {
    await this.prisma.setting.upsert({
      where: { key },
      create: { key, value: value as Prisma.InputJsonValue, updatedBy: userId },
      update: { value: value as Prisma.InputJsonValue, updatedBy: userId },
    });
  }
}

const codeRuleSchema = z.record(z.string().max(60), z.object({
  prefix: z.string().trim().min(1).max(8).regex(/^[A-Za-z]+$/, 'letters only'),
  datePart: z.enum(['yyyy', 'yyyyMM', 'yyyyMMdd', 'none']),
  seqWidth: z.number().int().min(3).max(8),
}));

@Controller()
class SystemController {
  constructor(
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
    private readonly registry: Registry,
  ) {}

  /** 编码规则:主数据/项目/合同 + 各业务单据 */
  @Get('system/code-rules')
  @RequirePerm('system:coderule')
  async codeRules() {
    const docs = this.registry.listDocTypes().map((d) => ({ ...docRule(d.prefix), nameZh: `${d.nameZh}编号`, nameEn: `${d.nameEn} No.` }));
    const all: CodeRule[] = [];
    for (const r of [...DEFAULT_CODE_RULES, ...docs]) all.push({ ...(await getCodeRule(this.prisma, r.key, r)), nameZh: r.nameZh, nameEn: r.nameEn });
    return all;
  }

  /** 修改编码规则:只影响之后生成的编码,已有编码不变 */
  @Put('system/code-rules')
  @RequirePerm('system:coderule')
  async saveCodeRules(@CurrentUser() u: AuthUser, @Body(new ZodPipe(codeRuleSchema)) dto: z.infer<typeof codeRuleSchema>) {
    await this.settings.set('codeRules', dto, u.id);
    await this.audit.log(u.id, 'system.code_rules.update', 'setting:codeRules', dto);
    return this.codeRules();
  }

  /** 登录页也要用,所以公开 */
  @Public()
  @Get('public/branding')
  branding() {
    return this.settings.get('theme', DEFAULT_THEME);
  }

  @Put('system/theme')
  @RequirePerm('system:theme')
  async saveTheme(@CurrentUser() u: AuthUser, @Body(new ZodPipe(themeSchema)) dto: ThemeConfig) {
    await this.settings.set('theme', dto, u.id);
    await this.audit.log(u.id, 'system.theme.update', 'setting:theme', dto);
    return dto;
  }

  @Get('system/webhooks')
  @RequirePerm('system:integration')
  async webhooks() {
    const row = await this.prisma.setting.findUnique({ where: { key: 'webhooks' } });
    return row?.value ?? [];
  }

  @Put('system/webhooks')
  @RequirePerm('system:integration')
  async saveWebhooks(@CurrentUser() u: AuthUser, @Body(new ZodPipe(webhookSchema)) dto: z.infer<typeof webhookSchema>) {
    await this.settings.set('webhooks', dto, u.id);
    return dto;
  }
}

@Module({ controllers: [SystemController], providers: [SettingsService], exports: [SettingsService] })
export class SystemModule implements OnModuleInit {
  constructor(private readonly registry: Registry) {}
  onModuleInit() {
    this.registry.registerModule({
      code: 'system',
      nameZh: '系统管理',
      nameEn: 'System',
      categories: [{ code: 'system', nameZh: '系统管理', nameEn: 'System Administration', sort: 90 }],
      permissions: [
        { code: 'system:theme', nameZh: '主题与品牌定制', nameEn: 'Theme & branding' },
        { code: 'system:ai', nameZh: 'AI 配置', nameEn: 'AI settings' },
        { code: 'system:integration', nameZh: '集成与 Webhook', nameEn: 'Integrations & webhooks' },
        { code: 'system:coderule', nameZh: '编码规则', nameEn: 'Code rules' },
      ],
      apps: [
        { code: 'theme', category: 'system', nameZh: '主题定制', nameEn: 'Theme', icon: 'BgColorsOutlined', color: '#722ed1', route: '/admin/theme', status: 'ready', perm: 'system:theme', sort: 1 },
        { code: 'ai-settings', category: 'system', nameZh: 'AI 配置', nameEn: 'AI Settings', icon: 'RobotOutlined', color: '#13c2c2', route: '/admin/ai', status: 'ready', perm: 'system:ai', sort: 2 },
        { code: 'code-rules', category: 'system', nameZh: '编码规则', nameEn: 'Code Rules', icon: 'PartitionOutlined', color: '#2f54eb', route: '/admin/code-rules', status: 'ready', perm: 'system:coderule', sort: 9 },
        { code: 'wf-designer', category: 'system', nameZh: '审批流程配置', nameEn: 'Approval Workflows', icon: 'PartitionOutlined', color: '#eb2f96', route: '/admin/workflows', status: 'ready', perm: 'system:workflow', sort: 10 },
        { code: 'print-tpl', category: 'system', nameZh: '打印模板', nameEn: 'Print Templates', icon: 'PrinterOutlined', color: '#52c41a', status: 'planned', phase: 'P1+', perm: 'system:role:manage', sort: 11 },
      ],
    });
  }
}
