// 组织开通行业 + 兼岗起止日期
export default {
  'zh-CN': {
    org3: {
      industries: '开通行业', industry_engineering: '工程', industry_trade: '贸易', industry_manufacturing: '制造', industry_retail: '零售', industry_catering: '餐饮', industry_hospitality: '酒店', industry_logistics: '运输',
      companyHint: '新建公司时会自动建立该公司的默认帐套;未勾选行业时显示全部行业的功能',
      country: '注册国家', countryHint: '新建帐套按国家带出默认本位币', countryFmt: '两位大写国家码,如 CN、NG',
      startDate: '开始日期', endDate: '截止日期', endDatePh: '长期', until: '至', expired: '已过期',
      dateRangeErr: '截止日期不能早于开始日期',
    },
  },
  'en-US': {
    org3: {
      industries: 'Industries', industry_engineering: 'Engineering', industry_trade: 'Trading', industry_manufacturing: 'Manufacturing', industry_retail: 'Retail', industry_catering: 'Catering', industry_hospitality: 'Hospitality', industry_logistics: 'Transport',
      companyHint: 'A default ledger is created automatically for a new company; if no industry is ticked, features of all industries are shown',
      country: 'Registration country', countryHint: 'New ledgers get their default functional currency from the country', countryFmt: '2-letter uppercase country code, e.g. CN, NG',
      startDate: 'Start date', endDate: 'End date', endDatePh: 'Open-ended', until: 'until', expired: 'Expired',
      dateRangeErr: 'End date cannot be earlier than start date',
    },
  },
};
