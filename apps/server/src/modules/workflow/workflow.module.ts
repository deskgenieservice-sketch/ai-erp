import { Body, Controller, Get, Module, OnModuleInit, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { pageQuery, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma';
import { AuditService } from '../../core/core.module';
import { Registry } from '../../core/registry';
import { WorkflowService } from './workflow.service';

const actSchema = z.object({ comment: z.string().trim().max(500).optional() });
const transferSchema = z.object({ toUserId: z.string().min(1).max(40), comment: z.string().trim().max(500).optional() });

const stepSchema = z.object({
  key: z.string().trim().min(1).max(40),
  nameZh: z.string().trim().min(1).max(40),
  nameEn: z.string().trim().min(1).max(80),
  assignee: z.object({
    type: z.enum(['deptLeader', 'role', 'user']),
    value: z.string().max(40).optional(),
    mode: z.enum(['any', 'all']).optional(),
  }),
  condition: z.object({
    field: z.string().max(40),
    op: z.enum(['>', '>=', '<', '<=', '==', '!=']),
    value: z.union([z.number(), z.string().max(60)]),
  }).nullish(),
});
const definitionSchema = z.object({
  nameZh: z.string().trim().min(1).max(60),
  nameEn: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  steps: z.array(stepSchema).min(1).max(20),
});

/** 尚未上线、但在「业务发起」里展示的流程(让用户看到全貌;上线后由对应模块注册,自动替换) */
const PLANNED_LAUNCH = [
  { code: 'finance', nameZh: '财务部', nameEn: 'Finance', color: '#13c2c2', items: [
    { nameZh: '差旅费报销单', nameEn: 'Travel Expense Claim', phase: 'P4' },
    { nameZh: '借款单', nameEn: 'Loan Request', phase: 'P4' },
    { nameZh: '业务支付申请', nameEn: 'Payment Request', phase: 'P4' },
  ] },
  { code: 'office', nameZh: '综合办公室', nameEn: 'General Office', color: '#722ed1', items: [
    { nameZh: '用印申请', nameEn: 'Seal Usage Request', phase: 'P1' },
    { nameZh: '办公用品申领', nameEn: 'Office Supplies Request', phase: 'P1' },
    { nameZh: '固定资产管理', nameEn: 'Fixed Asset Request', phase: 'P1' },
  ] },
  { code: 'hr', nameZh: '人力资源部', nameEn: 'Human Resources', color: '#f5222d', items: [
    { nameZh: '请假审批', nameEn: 'Leave Request', phase: 'P1' },
    { nameZh: '因公出国(境)审批', nameEn: 'Overseas Business Trip', phase: 'P1' },
    { nameZh: '用工审批', nameEn: 'Hiring Request', phase: 'P1' },
  ] },
  { code: 'market', nameZh: '市场开发部', nameEn: 'Business Development', color: '#fa8c16', items: [
    { nameZh: '项目立项审批', nameEn: 'Project Initiation', phase: 'P3' },
    { nameZh: '投标报价审批', nameEn: 'Bid Pricing Approval', phase: 'P3' },
  ] },
  { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff', items: [
    { nameZh: '销售合同评审', nameEn: 'Sales Contract Review', phase: 'P2' },
    { nameZh: '采购申请', nameEn: 'Purchase Requisition', phase: 'P2' },
  ] },
  { code: 'legal', nameZh: '商法合规部', nameEn: 'Legal & Compliance', color: '#52c41a', items: [
    { nameZh: '合同审批单', nameEn: 'Contract Approval', phase: 'P2' },
    { nameZh: '授权委托审批', nameEn: 'Power of Attorney', phase: 'P2' },
  ] },
];

@Controller('workflow')
class WorkflowController {
  constructor(
    private readonly wf: WorkflowService,
    private readonly prisma: PrismaService,
    private readonly registry: Registry,
    private readonly audit: AuditService,
  ) {}

  /** 流程配置:列出所有单据类型及其流程定义(没有定义的也列出,便于新建) */
  @Get('definitions')
  @RequirePerm('system:workflow')
  async definitions() {
    const defs = await this.prisma.wfDefinition.findMany();
    const fallbackFields = [{ key: 'baseAmount', nameZh: '本位币金额', nameEn: 'Base amount' }];
    return this.registry.listDocTypes().map((d) => ({
      docType: d.code, typeNameZh: d.nameZh, typeNameEn: d.nameEn,
      conditionFields: d.conditionFields ?? fallbackFields,
      definition: defs.find((x) => x.docType === d.code) ?? null,
    }));
  }

  @Put('definitions/:docType')
  @RequirePerm('system:workflow')
  async saveDefinition(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Body(new ZodPipe(definitionSchema)) dto: z.infer<typeof definitionSchema>) {
    const steps = dto.steps as unknown as Prisma.InputJsonValue;
    const row = await this.prisma.wfDefinition.upsert({
      where: { docType },
      create: { docType, nameZh: dto.nameZh, nameEn: dto.nameEn, enabled: dto.enabled, steps },
      update: { nameZh: dto.nameZh, nameEn: dto.nameEn, enabled: dto.enabled, steps },
    });
    await this.audit.log(u.id, 'workflow.definition.update', `wf:${docType}`, dto);
    return row;
  }

  @Post('tasks/:id/transfer')
  transfer(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(transferSchema)) dto: z.infer<typeof transferSchema>) {
    return this.wf.transfer(id, u, dto.toUserId, dto.comment);
  }

  @Get('counts')
  counts(@CurrentUser() u: AuthUser) {
    return this.wf.counts(u.id);
  }

  @Get('todo')
  todo(@CurrentUser() u: AuthUser, @Query(new ZodPipe(pageQuery)) q: z.infer<typeof pageQuery>) {
    return this.wf.todo(u.id, q.page, q.pageSize);
  }

  @Get('done')
  done(@CurrentUser() u: AuthUser, @Query(new ZodPipe(pageQuery)) q: z.infer<typeof pageQuery>) {
    return this.wf.done(u.id, q.page, q.pageSize);
  }

  @Get('mine')
  mine(@CurrentUser() u: AuthUser, @Query(new ZodPipe(pageQuery)) q: z.infer<typeof pageQuery>) {
    return this.wf.mine(u.id, q.page, q.pageSize);
  }

  @Get('cc')
  toRead(@CurrentUser() u: AuthUser, @Query(new ZodPipe(pageQuery)) q: z.infer<typeof pageQuery>) {
    return this.wf.toRead(u.id, q.page, q.pageSize);
  }

  @Get('launch')
  launch() {
    const ready = this.wf.launchGroups();
    const merged = PLANNED_LAUNCH.map((g) => {
      const r = ready.find((x) => x.code === g.code);
      const readyItems = (r?.items ?? []) as { nameZh: string }[];
      return {
        code: g.code, nameZh: g.nameZh, nameEn: g.nameEn, color: g.color,
        items: [...readyItems, ...g.items.filter((p) => !readyItems.some((x) => x.nameZh === p.nameZh)).map((p) => ({ ...p, status: 'planned' }))],
      };
    });
    // 注册了新分组但不在规划表里的,也追加进来
    ready.filter((r) => !PLANNED_LAUNCH.some((g) => g.code === r.code)).forEach((r) => merged.push(r as never));
    return merged;
  }

  @Get('history/:docType/:docId')
  history(@Param('docType') docType: string, @Param('docId') docId: string) {
    return this.wf.history(docType, docId);
  }

  @Post('tasks/:id/approve')
  approve(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(actSchema)) dto: z.infer<typeof actSchema>) {
    return this.wf.approve(id, u, dto.comment);
  }

  @Post('tasks/:id/reject')
  reject(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(actSchema)) dto: z.infer<typeof actSchema>) {
    return this.wf.reject(id, u, dto.comment ?? '');
  }
}

@Module({ controllers: [WorkflowController], providers: [WorkflowService], exports: [WorkflowService] })
export class WorkflowModule implements OnModuleInit {
  constructor(private readonly registry: Registry) {}
  onModuleInit() {
    this.registry.registerModule({
      code: 'workflow',
      nameZh: '流程中心',
      nameEn: 'Workflow Center',
      categories: [{ code: 'workflow', nameZh: '流程中心', nameEn: 'Workflow Center', sort: 10 }],
      permissions: [{ code: 'system:workflow', nameZh: '审批流程配置', nameEn: 'Configure approval workflows' }],
      apps: [
        { code: 'todo', category: 'workflow', nameZh: '我的待办', nameEn: 'My To-Do', icon: 'CheckSquareOutlined', color: '#f5222d', route: '/flow/todo', status: 'ready', sort: 1 },
        { code: 'launch', category: 'workflow', nameZh: '业务发起', nameEn: 'Start a Process', icon: 'SendOutlined', color: '#1677ff', route: '/flow/launch', status: 'ready', sort: 2 },
        { code: 'mine', category: 'workflow', nameZh: '我的申请', nameEn: 'My Requests', icon: 'FileTextOutlined', color: '#fa8c16', route: '/flow/mine', status: 'ready', sort: 3 },
        { code: 'done', category: 'workflow', nameZh: '我的已办', nameEn: 'Handled', icon: 'FileDoneOutlined', color: '#52c41a', route: '/flow/done', status: 'ready', sort: 4 },
        { code: 'cc', category: 'workflow', nameZh: '我的待阅', nameEn: 'CC to Me', icon: 'EyeOutlined', color: '#13c2c2', route: '/flow/cc', status: 'ready', sort: 5 },
        { code: 'messages', category: 'workflow', nameZh: '消息中心', nameEn: 'Messages', icon: 'NotificationOutlined', color: '#722ed1', route: '/messages', status: 'ready', sort: 6 },
      ],
    });
  }
}
