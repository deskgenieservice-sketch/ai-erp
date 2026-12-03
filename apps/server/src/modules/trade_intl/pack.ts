// 外贸行业包清单(行业包推广,设计见 docs/INDUSTRY-PACKS-DESIGN.md):core/load-packs 启动时最先加载。
// 只放清单数据;单据(trade-p2.defs.ts)、记账规则(trade-intl.posting.ts)、审核事实(trade-intl.review.ts)、权限点仍由外贸模块自己注册。
// 外贸建在核心销售之上(销售合同挂代理商与佣金率、发货单申报退税);销售 / 供应链 / 收付款都在核心,本包只有佣金结算与出口退税两张单据。
import { join } from 'node:path';
import { registerPack } from '../../core/packs';
import { leader, fin } from '../../core/wf-steps';

const VIEW = ['trade:yj:view', 'trade:ts:view'];
const ALL = [...VIEW, 'trade:yj:create', 'trade:ts:create'];

registerPack({
  key: 'trade_intl',
  sort: 20,
  modules: [
    { key: 'trade_intl', group: 'trade', nameZh: '外贸', nameEn: 'Export Trade', requires: ['sales'], descZh: '佣金结算、出口退税', descEn: 'Commissions, export tax refunds', linkZh: '佣金、出口退税挂在销售合同上,结算走财务', linkEn: 'Commissions and export refunds hang on sales contracts and settle through finance' },
  ],
  industries: [
    // 行业 key 是 trade(与已有公司的行业数据一致);销售 / 市场运营 / 工资属核心(推荐列表只是 key,允许引用)
    { key: 'trade', nameZh: '贸易', nameEn: 'Trading', modules: ['sales', 'trade_intl', 'market', 'vehicle', 'attendance', 'payroll'], sort: 20 },
  ],
  // 部门经理、公司领导看佣金与退税单据;财务办佣金结算与退税申报;贸易业务员全流程
  grants: { dept_manager: VIEW, finance: ALL, executive: VIEW, trade_staff: ALL },
  // 审批流模板(seed 读取清单生成 WfDefinition)
  workflows: [
    { docType: 'commission_settlement', nameZh: '佣金结算审批', nameEn: 'Commission Settlement Approval', steps: [leader, fin] },
    { docType: 'export_refund', nameZh: '出口退税申报审批', nameEn: 'Export Refund Declaration Approval', steps: [leader, fin] },
  ],
  // 按运行时路径取,打包工具(前端自检脚本)不会把整个 Nest 模块拖进来
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  nest: () => require(join(__dirname, 'trade-intl.module')).TradeIntlModule,
});
