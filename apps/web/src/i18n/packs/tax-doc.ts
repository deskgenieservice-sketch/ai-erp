// 单据自动带税词条(taxDoc)
const pack = {
  'zh-CN': {
    taxDoc: {
      defaultHint: '默认: {{code}} {{rate}}%', noTax: '默认: 不计税',
      defaults: '默认税码', default_sales: '默认销项税码', default_purchase: '默认进项税码',
      defaultsHint: '单据行不选税码时,按 物料默认 → 此处默认 取税码。',
    },
  },
  'en-US': {
    taxDoc: {
      defaultHint: 'Default: {{code}} {{rate}}%', noTax: 'Default: no tax',
      defaults: 'Default tax codes', default_sales: 'Default output tax code', default_purchase: 'Default input tax code',
      defaultsHint: 'When a document line has no tax code, it falls back to the item default, then the default set here.',
    },
  },
};
export default pack;
