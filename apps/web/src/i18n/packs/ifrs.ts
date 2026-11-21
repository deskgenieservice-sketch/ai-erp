// IFRS 报表格式词条(ifrs)
const pack = {
  'zh-CN': {
    ifrs: { standard: '报表准则', cas: '中国准则 CAS', ifrs: 'IFRS', presentCurrency: '展示币种', presentCurrencyTip: '留空则按本位币列报;折算为简化折算(期末汇率 / 月末汇率均值)', cashFlowBase: '现金流量表按本位币列报,不折算' },
  },
  'en-US': {
    ifrs: { standard: 'Standard', cas: 'China CAS', ifrs: 'IFRS', presentCurrency: 'Presentation currency', presentCurrencyTip: 'Leave empty for the base currency; translation is simplified (closing rate / average of month-end rates)', cashFlowBase: 'Cash flow statement is shown in the base currency, not translated' },
  },
};
export default pack;
