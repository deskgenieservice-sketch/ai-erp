// 外贸模块:注册佣金结算单、出口退税申报单(审核事实、记账规则随单据),权限点与工作台应用;
// 发货单「生成出口退税申报」下推与报关单号锁定经 trade/trade-hooks 注册进核心
import './trade-intl.posting';
import './trade-intl.fund-sources';
import { Module, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Registry } from '../../core/registry';
import { DocEngineService } from '../docengine/doc-engine.service';
import { registerDeliveryCustomsLock, registerExtraPush } from '../trade/trade-hooks';
import { refundLinesOfDelivery } from './export-refund';
import { TRADE_INTL_REVIEW } from './trade-intl.review';
import { TRADE_P2_DEFS } from './trade-p2.defs';
import './trade-intl.hints';
import './trade-intl.messages';

registerExtraPush('delivery_note', {
  target: 'export_refund', labelZh: '出口退税申报', labelEn: 'Export VAT Refund Declaration',
  // 带出本发货单可申报的物料行;发货单没有报关单号或已全部申报时拒绝
  map: async (d, db) => ({
    header: { period: d.docDate instanceof Date ? d.docDate.toISOString().slice(0, 7) : String(d.docDate).slice(0, 7) },
    lines: await refundLinesOfDelivery(db, d.id),
  }),
});

// 报关单号已被有效出口退税申报单引用时不能改
registerDeliveryCustomsLock(async (db: Prisma.TransactionClient, deliveryId) =>
  (await db.exportRefundLine.count({ where: { deliveryId, doc: { status: { in: ['approved', 'approving'] } } } })) > 0);

@Module({})
export class TradeIntlModule implements OnModuleInit {
  constructor(private readonly engine: DocEngineService, private readonly registry: Registry) {}

  onModuleInit() {
    TRADE_P2_DEFS.forEach((d) => this.engine.register({ ...d, module: d.module ?? 'trade_intl', reviewFacts: d.reviewFacts ?? TRADE_INTL_REVIEW[d.code] }));
    this.registry.registerModule({
      code: 'trade_intl', nameZh: '外贸业务', nameEn: 'Export Trade',
      permissions: TRADE_P2_DEFS.flatMap((d) => [
        { code: `${d.perm}:view`, nameZh: `${d.nameZh}-查看`, nameEn: `${d.nameEn} - view` },
        { code: `${d.perm}:create`, nameZh: `${d.nameZh}-新建/提交`, nameEn: `${d.nameEn} - create & submit` },
      ]),
      apps: TRADE_P2_DEFS.map((d) => ({
        code: d.code, category: d.app.category, nameZh: d.nameZh, nameEn: d.nameEn, icon: d.app.icon, color: d.app.color,
        route: `/biz/${d.code}`, status: 'ready' as const, perm: `${d.perm}:view`, sort: d.app.sort,
      })),
    });
  }
}
