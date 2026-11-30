// 外贸行业包(前端):「业务 → 行业」里的外贸板块(佣金结算、出口退税)+ 单据口语同义词。
// 服务端清单见 apps/server/src/modules/trade_intl/pack.ts;两边 key / sort 一致。
// 销售合同 / 发货 / 退货属核心销售(「市场运营」分区的销售板块),单据路由与跳转仍在核心 trade 模块。
import { GlobalOutlined } from '@ant-design/icons';
import { board, doc } from '../navKit';
import type { FrontPack } from '../packs';

const pack: FrontPack = {
  key: 'trade_intl',
  sort: 20,
  // 单据跳转(待办 / 凭证来源等回到单据页)
  frontModule: {
    code: 'trade_intl',
    docRoutes: Object.fromEntries(['commission_settlement', 'export_refund'].map((c) => [c, (id: string) => `/biz/${c}/${id}`])),
  },
  boards: [
    board('trade_intl', 'nav.tradeIntl', <GlobalOutlined />, [
      doc('commission_settlement', 'trade:yj'),
      doc('export_refund', 'trade:ts', undefined, ['退税']),
    ], 'trade_intl'),
  ],
};
export default pack;
