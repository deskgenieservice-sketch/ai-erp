// IFRS 报表格式词条(ifrs)
const pack = {
  'zh-CN': {
    ifrs: { standard: '报表准则', cas: '中国准则 CAS', ifrs: 'IFRS', presentCurrency: '展示币种', presentCurrencyTip: '留空则按本位币列报;按 IAS 21 折算(资产负债按期末汇率,损益按各月月末汇率,权益按历史汇率,差额计入外币报表折算差额)' },
  },
  'en-US': {
    ifrs: { standard: 'Standard', cas: 'China CAS', ifrs: 'IFRS', presentCurrency: 'Presentation currency', presentCurrencyTip: 'Leave empty for the base currency; translated per IAS 21 (closing rate for assets and liabilities, monthly month-end rates for profit or loss, historical rates for equity)' },
  },
};
export default pack;
