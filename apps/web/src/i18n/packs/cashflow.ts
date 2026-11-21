// 现金流量表词条(cf)
const pack = {
  'zh-CN': {
    cf: {
      title: '现金流量表', checkOk: '与现金科目变动核对一致:{{v}}', checkBad: '现金净增加额 {{net}} ≠ 现金科目变动 {{cash}}', mapping: '科目与项目对照',
      note: '直接法:每张涉及现金(库存现金、银行存款、其他货币资金)的已审核凭证,按其非现金分录的科目归入现金流量项目;账户之间划转不计入;期末调汇计入「汇率变动影响」。点金额可查看构成明细。',
      source: '来源', sourceLine: '逐笔指定', sourceMap: '科目对照', lineItem: '现金流量项目', lineItemPh: '空 = 按科目对照',
      contraAccount: '对方科目', mapHint: '按科目编码前缀匹配(取最长的前缀),对方分录使现金增加时归入「流入项目」,减少时归入「流出项目」;流出项目选流入类项目表示冲减(如销售退款)。自定义对照优先于默认表。',
      custom: '自定义对照', defaults: '默认对照', noCustom: '无,全部按默认对照', prefix: '科目前缀', inItem: '现金增加时', outItem: '现金减少时', add: '添加', save: '保存',
      saved: '已保存', prefixInvalid: '科目前缀只能是数字和点',
    },
  },
  'en-US': {
    cf: {
      title: 'Cash Flow Statement', checkOk: 'Agrees with the change in cash accounts: {{v}}', checkBad: 'Net increase {{net}} ≠ change in cash accounts {{cash}}', mapping: 'Account mapping',
      note: 'Direct method: each approved voucher touching cash (cash on hand, bank, other monetary funds) is classified by the accounts of its non-cash lines; transfers between cash accounts are excluded; FX revaluation goes to "effect of exchange rate changes". Click an amount to see its breakdown.',
      source: 'Source', sourceLine: 'Per line', sourceMap: 'Account map', lineItem: 'Cash flow item', lineItemPh: 'Empty = by account map',
      contraAccount: 'Contra account', mapHint: 'Matched by the longest account-code prefix. When the contra line increases cash it goes to the inflow item, otherwise to the outflow item; choosing an inflow item for outflows nets it off (e.g. sales refunds). Custom rows override the defaults.',
      custom: 'Custom mapping', defaults: 'Default mapping', noCustom: 'None; defaults apply', prefix: 'Account prefix', inItem: 'Cash increases', outItem: 'Cash decreases', add: 'Add', save: 'Save',
      saved: 'Saved', prefixInvalid: 'Prefixes may contain only digits and dots',
    },
  },
};
export default pack;
