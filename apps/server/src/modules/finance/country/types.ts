// ============================================================
// 国家包(P3)类型:一个国家 = 一组带出处的参数 + 一组申报截止日规则
//   参数默认值写在代码里(各国一个文件,如 ng.ts),库里 CountryParam 按需懒创建,状态默认「待确认」,由会计师确认后才算数。
//   截止日规则只读参数,不写死日期;税务日历 / 预警(calendar.ts)按规则逐期算出截止日。
// ============================================================

export type ParamType = 'percent' | 'amount' | 'int' | 'bool' | 'text';
export type ParamValue = number | boolean | string;

export interface ParamDef {
  key: string;
  /** 分组编码(前端 i18n 取名):vat / wht / paye / cit / einvoice / payroll */
  group: string;
  nameZh: string;
  nameEn: string;
  type: ParamType;
  default: ParamValue;
  unit?: string;
  /** 出处链接 */
  source: string;
  /** 出处补充说明(条文、版本差异等) */
  sourceNote?: string;
  /** number 型的取值范围(缺省:percent 0-100,amount / int ≥ 0) */
  min?: number;
  max?: number;
  /** text 型的格式(正则源码),缺省不限 */
  pattern?: string;
}

/** 日历 / 判断时一家公司的档案结论(已合并自动判断与手动覆盖) */
export interface ProfileCtx {
  vatRegistered: boolean;
  smallCompany: boolean;
  minEtr: boolean;
  einvoiceTier: 'large' | 'medium' | 'emerging' | 'none';
  /** 该公司是否有在职且走本国个税方案的员工(决定个税汇缴是否适用) */
  hasPayeStaff: boolean;
  /** 公司默认帐套的财年起始月 */
  fiscalStartMonth: number;
}

export type ParamMap = Record<string, ParamValue>;

export interface DeadlineDef {
  code: string;
  nameZh: string;
  nameEn: string;
  /** monthly 期间 YYYY-MM;annual 期间 FYyyyy(yyyy = 财年结束所在年份) */
  freq: 'monthly' | 'annual';
  /** 期间 → 截止日 YYYY-MM-DD(读参数;非法参数返回 null 视为无法计算) */
  rule: (period: string, params: ParamMap, ctx: ProfileCtx) => string | null;
  appliesTo: (ctx: ProfileCtx) => boolean;
}

export interface CountryPack {
  code: string;
  nameZh: string;
  nameEn: string;
  params: ParamDef[];
  deadlines: DeadlineDef[];
}
