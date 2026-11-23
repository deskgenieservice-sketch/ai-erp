import { Body, Controller, Delete, Get, Module, OnModuleInit, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePerm } from '../../common/auth';
import { ZodPipe } from '../../common/http';
import { DomainEvents } from '../../core/events';
import { Registry } from '../../core/registry';
import { SearchService } from '../search/search.module';
import { WorkflowModule } from '../workflow/workflow.module';
import { PersonalModule } from '../account/personal';
import { claimSchema, DOC_TYPE, ExpenseService, listQuery, submitSchema } from './expense.service';

@Controller('expense/claims')
class ExpenseController {
  constructor(private readonly svc: ExpenseService) {}

  @Get()
  @RequirePerm('expense:claim:view')
  list(@CurrentUser() u: AuthUser, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.svc.list(q, u);
  }

  @Get('defaults')
  @RequirePerm('expense:claim:create')
  defaults(@CurrentUser() u: AuthUser) {
    return this.svc.defaults(u);
  }

  @Get('payee-bank/:userId')
  @RequirePerm('expense:claim:create')
  payeeBank(@CurrentUser() u: AuthUser, @Param('userId') userId: string) {
    return this.svc.payeeBank(u, userId);
  }

  @Get(':id')
  detail(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.detail(id, u);
  }

  @Post()
  @RequirePerm('expense:claim:create')
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(claimSchema)) dto: z.infer<typeof claimSchema>) {
    return this.svc.create(dto, u);
  }

  @Put(':id')
  @RequirePerm('expense:claim:create')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(claimSchema)) dto: z.infer<typeof claimSchema>) {
    return this.svc.update(id, dto, u);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(id, u);
  }

  @Post(':id/submit')
  @RequirePerm('expense:claim:create')
  submit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(submitSchema)) dto: z.infer<typeof submitSchema>) {
    return this.svc.submit(id, u, dto.ccUserIds);
  }

  @Post(':id/withdraw')
  withdraw(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.withdraw(id, u);
  }
}

@Module({ imports: [WorkflowModule, PersonalModule], controllers: [ExpenseController], providers: [ExpenseService], exports: [ExpenseService] })
export class ExpenseModule implements OnModuleInit {
  constructor(
    private readonly registry: Registry,
    private readonly svc: ExpenseService,
    private readonly events: DomainEvents,
    private readonly search: SearchService,
  ) {}

  onModuleInit() {
    // 审批结束后单据状态变化,刷新检索索引
    this.events.on('workflow.finished', async (p) => {
      if (p.docType === DOC_TYPE) await this.search.index(DOC_TYPE, String(p.docId));
    });

    this.registry.registerDocType({
      code: DOC_TYPE,
      nameZh: '通用报销单',
      nameEn: 'Expense Claim',
      prefix: 'BX',
      createRoute: '/expense/claims/new',
      createPerm: 'expense:claim:create',
      companyOf: async (db, id) => (await db.expenseClaim.findUnique({ where: { id }, select: { companyId: true } }))?.companyId ?? null,
      launchGroup: { code: 'finance', nameZh: '财务部', nameEn: 'Finance', color: '#13c2c2' },
      onWorkflowFinished: (db, id, r) => this.svc.onWorkflowFinished(db, id, r),
      describeForAi: (id, lang) => this.svc.describeForAi(id, lang),
      canViewByScope: (user, id) => this.svc.canViewByScope(user, id),
      indexDoc: (id) => this.svc.indexDoc(id),
      route: (id) => `/expense/claims/${id}`,
      listIds: () => this.svc.allIds(),
    });
    this.registry.registerModule({
      code: 'expense',
      nameZh: '财务报账',
      nameEn: 'Expense & Reimbursement',
      categories: [{ code: 'finance', nameZh: '财务报账', nameEn: 'Finance & Expenses', sort: 20 }],
      permissions: [
        { code: 'expense:claim:view', nameZh: '进入报销单(列表与查询)', nameEn: 'Access expense claims' },
        { code: 'expense:claim:create', nameZh: '新建/修改/提交报销单', nameEn: 'Create & submit expense claims' },
      ],
      apps: [
        { code: 'expense-claim', category: 'finance', nameZh: '通用报销单', nameEn: 'Expense Claim', icon: 'AccountBookOutlined', color: '#ff7a45', route: '/expense/claims', status: 'ready', perm: 'expense:claim:view', sort: 1 },
        // 发票识别在报销单里使用(明细「识别发票」),入口直接打开新报销单
        { code: 'invoice-ocr', category: 'finance', nameZh: '电子影像/发票识别', nameEn: 'Invoice OCR', icon: 'ScanOutlined', color: '#13c2c2', route: '/expense/claims/new', status: 'ready', perm: 'expense:claim:create', sort: 6 },
      ],
    });
  }
}
