// 根模块。新增核心模块:在 modules/ 下建目录,写好 xxx.module.ts,加到下面 imports;新增行业:在 modules/<行业>/ 放 pack.ts 即可,这里不用改
import { Module, Type } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from './common/auth';
import { AllExceptionsFilter, ResponseInterceptor } from './common/http';
import { PrismaModule } from './common/prisma';
import { CoreModule } from './core/core.module';
import { AiModule } from './modules/ai/ai.module';
import { LlmModule } from './modules/ai/llm.service';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuthModule } from './modules/auth/auth.module';
import { CollabModule } from './modules/collab/collab.module';
import { DocEngineModule } from './modules/docengine/doc-engine.module';
import { EngineeringModule } from './modules/engineering/eng.module';
import { ExpenseModule } from './modules/expense/expense.module';
import { FinanceModule } from './modules/finance/finance.module';
import { IamModule } from './modules/iam/iam.module';
import { SetupModule } from './modules/setup/setup.module';
import { PersonalModule } from './modules/account/personal';
import { KbModule } from './modules/kb/kb.module';
import { MaintenanceModule } from './modules/maintenance/maintenance.module';
import { MasterdataModule } from './modules/masterdata/masterdata.module';
import { OaModule } from './modules/oa/oa.module';
import { MarketModule } from './modules/market/market.module';
import { ContractsModule } from './modules/contracts/contracts.module';
import { DataCenterModule } from './modules/datacenter/datacenter.module';
import { ImModule } from './modules/im/im.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { AskModule } from './modules/ask/ask.module';
import { SearchModule } from './modules/search/search.module';
import { SystemModule } from './modules/system/system.module';
import { TradeModule } from './modules/trade/trade.module';
import { MfgModule } from './modules/manufacturing/mfg.module';
import { StoreModule } from './modules/store/store.module';
import { RetailModule } from './modules/retail/retail.module';
import { packNestModules } from './core/packs';
import { CateringModule } from './modules/catering/catering.module';
import { HotelModule } from './modules/hotel/hotel.module';
import { WorkbenchModule } from './modules/workbench/workbench.module';
import { WorkflowModule } from './modules/workflow/workflow.module';

@Module({
  imports: [
    JwtModule.register({
      global: true,
      secret: process.env.JWT_SECRET,
      signOptions: { expiresIn: (process.env.JWT_EXPIRES_IN ?? '12h') as never },
    }),
    PrismaModule,
    CoreModule,
    // —— 平台能力(全局)——
    LlmModule,
    CollabModule,
    SearchModule,
    DocEngineModule,
    // —— 系统与权限 ——
    AuthModule,
    IamModule,
    SetupModule,
    PersonalModule,
    SystemModule,
    MaintenanceModule,
    // —— 业务模块(按需增减)——
    MasterdataModule,
    WorkflowModule,
    WorkbenchModule,
    ExpenseModule,
    TradeModule,
    MfgModule,
    StoreModule,
    RetailModule,
    // 行业包的 Nest 模块(各行业 pack.ts 声明,core/load-packs 已在 main.ts 最前加载)
    ...(packNestModules() as Type[]),
    CateringModule,
    HotelModule,
    EngineeringModule,
    OaModule,
    MarketModule,
    ContractsModule,
    DataCenterModule,
    ImModule,
    AskModule,
    FinanceModule,
    PayrollModule,
    KbModule,
    AnalyticsModule,
    AiModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
