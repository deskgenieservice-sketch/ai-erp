// ============================================================
// 国家 → 法定货币(ISO 3166-1 两位码 → ISO 4217),新建公司帐套时带出默认记账本位币。
// 只是默认值:确有理由(如合同和收支以美元为主)可在帐套上改,以当地审计认定为准。
// ponytail: 只收录常用国家;不在表里的国家建帐套时手选本位币。国家多了改成主数据表。
// ============================================================
export const COUNTRY_CURRENCY: Record<string, string> = {
  CN: 'CNY', HK: 'HKD', MO: 'MOP', TW: 'TWD', SG: 'SGD', MY: 'MYR', ID: 'IDR', TH: 'THB', VN: 'VND', PH: 'PHP',
  KH: 'KHR', LA: 'LAK', MM: 'MMK', BD: 'BDT', PK: 'PKR', LK: 'LKR', IN: 'INR', NP: 'NPR', KZ: 'KZT', UZ: 'UZS',
  AE: 'AED', SA: 'SAR', QA: 'QAR', KW: 'KWD', OM: 'OMR', BH: 'BHD', IQ: 'IQD', IR: 'IRR', TR: 'TRY', JO: 'JOD',
  EG: 'EGP', DZ: 'DZD', MA: 'MAD', TN: 'TND', LY: 'LYD', SD: 'SDG',
  NG: 'NGN', GH: 'GHS', SL: 'SLE', LR: 'LRD', GM: 'GMD', GN: 'GNF', MR: 'MRU', CV: 'CVE',
  // 西非经货联盟(XOF)与中非经货共同体(XAF):OHADA 准则区
  SN: 'XOF', CI: 'XOF', ML: 'XOF', BF: 'XOF', NE: 'XOF', TG: 'XOF', BJ: 'XOF', GW: 'XOF',
  CM: 'XAF', GA: 'XAF', CG: 'XAF', TD: 'XAF', CF: 'XAF', GQ: 'XAF',
  CD: 'CDF', AO: 'AOA', ZM: 'ZMW', ZW: 'ZWG', MZ: 'MZN', MW: 'MWK', TZ: 'TZS', KE: 'KES', UG: 'UGX', RW: 'RWF',
  BI: 'BIF', ET: 'ETB', DJ: 'DJF', ER: 'ERN', SO: 'SOS', SS: 'SSP', MG: 'MGA', MU: 'MUR', ZA: 'ZAR', NA: 'NAD',
  BW: 'BWP', LS: 'LSL', SZ: 'SZL',
  US: 'USD', CA: 'CAD', MX: 'MXN', BR: 'BRL', AR: 'ARS', CL: 'CLP', PE: 'PEN', CO: 'COP', EC: 'USD', VE: 'VES',
  GB: 'GBP', DE: 'EUR', FR: 'EUR', IT: 'EUR', ES: 'EUR', PT: 'EUR', NL: 'EUR', BE: 'EUR', IE: 'EUR', GR: 'EUR',
  RU: 'RUB', RS: 'RSD', HU: 'HUF', PL: 'PLN', CH: 'CHF', AU: 'AUD', NZ: 'NZD', PG: 'PGK', FJ: 'FJD', JP: 'JPY', KR: 'KRW',
};

/** 国家默认货币;未收录或未填返回 null */
export function currencyOfCountry(country: string | null | undefined): string | null {
  if (!country) return null;
  return COUNTRY_CURRENCY[country.trim().toUpperCase()] ?? null;
}
