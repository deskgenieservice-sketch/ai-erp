// 门店行业包的界面词条(自动合并进 i18n,见 i18n/index.ts):导出 { 'zh-CN': {...}, 'en-US': {...} },与 i18n/packs/*.ts 同格式
export default {
  'zh-CN': {
    store: {
      channel: '收款渠道', amount: '金额', payer: '客户 / 会员', ref: '参考号(交易号 / 批次号)', balance: '余额',
      noPayments: '还没有收款记录,点「添加收款」按渠道填金额', addPayment: '添加收款', paidSum: '收款合计',
      paidDiff: '与日结金额 {{total}} 相差 {{diff}}', paidOk: '与日结金额一致',
      date: '营业日', store: '门店', count: '日结单数', gross: '营业额(含税)', net: '不含税收入', tax: '税额', cost: '销售成本', margin: '毛利', marginRate: '毛利率',
      topup: '储值实收', total: '合计', allStores: '全部门店', withInactive: '含已停用门店',
      dailyTip: '只统计已审批的销售日结单与会员储值单,金额为本位币。毛利 = 不含税收入 − 销售成本(按日结扣库存的移动加权平均成本;服务项目和不扣库存的门店没有成本)。',
    },
    nav: {
      store: '门店运营', storeDaily: '门店日报', mdStore: '门店', mdMember: '会员',
      mdChannel: '收款渠道',
    },
    doctype: {
      daily_settlement: '销售日结单', member_topup: '会员储值单',
    },
    bizmod: {
      group_store: '门店',
    },
  },
  'en-US': {
    store: {
      channel: 'Channel', amount: 'Amount', payer: 'Customer / Member', ref: 'Reference', balance: 'Balance',
      noPayments: 'No payments yet; click "Add payment" and enter amounts by channel', addPayment: 'Add payment', paidSum: 'Total paid',
      paidDiff: 'Differs from the total {{total}} by {{diff}}', paidOk: 'Matches the total',
      date: 'Date', store: 'Store', count: 'Settlements', gross: 'Sales (incl. tax)', net: 'Net Revenue', tax: 'Tax', cost: 'Cost of Sales', margin: 'Gross Margin', marginRate: 'Margin %',
      topup: 'Top-ups', total: 'Total', allStores: 'All stores', withInactive: 'Include closed stores',
      dailyTip: 'Approved settlements and top-ups only, in base currency. Margin = net revenue − cost of sales (moving average cost of stock deducted; services and stores without stock deduction have no cost).',
    },
    nav: {
      store: 'Store Operations', storeDaily: 'Store Daily Report', mdStore: 'Stores', mdMember: 'Members',
      mdChannel: 'Payment Channels',
    },
    doctype: {
      daily_settlement: 'Daily Sales Settlement', member_topup: 'Member Top-up',
    },
    bizmod: {
      group_store: 'Stores',
    },
  },
};
