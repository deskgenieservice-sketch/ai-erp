// ============================================================
// 主数据实体配置
// 新增一种主数据 = 在 prisma schema 建表 + 在这里加一段配置,
// 维护界面(列表/搜索/新建/编辑/停用/删除)由前端通用页面根据 fields 自动生成。
// ============================================================
import { z } from 'zod';
import { BIZ_MODULES, MODULE_KEYS } from '../../core/biz-modules';
import { CHARGE_UNIT_VALUES, CHARGE_UNITS, LICENSE_KIND_VALUES, LICENSE_KINDS, VEHICLE_OWNERSHIP, VEHICLE_STATUS, VEHICLE_TYPE_VALUES, VEHICLE_TYPES } from '../logistics/logistics.options';
/** 团餐餐别(与 catering.defs.ts MEAL_TYPES 一致) */
const MEAL_TYPES = [
  { value: 'breakfast', labelZh: '早餐', labelEn: 'Breakfast' }, { value: 'lunch', labelZh: '午餐', labelEn: 'Lunch' }, { value: 'dinner', labelZh: '晚餐', labelEn: 'Dinner' },
  { value: 'supper', labelZh: '夜宵', labelEn: 'Supper' }, { value: 'other', labelZh: '其他', labelEn: 'Other' },
];

export type FieldType = 'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'multiselect' | 'date' | 'ref';

/** ref 字段可引用的主数据:项目 / 往来单位 / 币种(存币种代码)/ 固定资产卡片;其余 id 存库,保存时校验存在 */
export type RefKind = 'project' | 'partner' | 'currency' | 'fixedAsset' | 'dept' | 'company' | 'warehouse' | 'store' | 'item' | 'user' | 'vehicle';

export interface FieldDef {
  key: string;
  type: FieldType;
  labelZh: string;
  labelEn: string;
  required?: boolean;
  /** 是否在列表中显示 */
  list?: boolean;
  width?: number;
  options?: { value: string; labelZh: string; labelEn: string }[];
  /** 中文名称字段,前端提供「AI 翻译」到对应英文字段 */
  translateTo?: string;
  /** 下拉选项取自启用税码(/masterdata/tax-codes 按 kind 过滤),空值=未设置 */
  optionsFrom?: { source: 'tax-codes'; kind: string };
  /** 新建后不可修改(如编码) */
  immutable?: boolean;
  /** 留空则自动生成编码(前端显示提示,不做必填校验) */
  autoCodeHint?: boolean;
  /** type = 'ref' 时引用的主数据;refFilter.kind 只列该类型的往来单位 */
  ref?: RefKind;
  refFilter?: { kind: string };
  /** 只读:列表显示、表单与 Excel 导入不含(如汇率来源由系统维护) */
  readOnly?: boolean;
  /** 文本字段存会计科目编码:保存时校验科目存在且为末级 */
  account?: boolean;
}

export interface EntityDef {
  key: string;
  /** Prisma 模型的 delegate 名 */
  model: 'currency' | 'exchangeRate' | 'project' | 'partner' | 'item' | 'warehouse' | 'account' | 'bankAccount' | 'taxCode' | 'laborTeam' | 'equipment' | 'store' | 'paymentChannel' | 'member' | 'storeStockLevel' | 'vehicle' | 'vehicleLicense' | 'freightRate' | 'mealRate' | 'roomType' | 'dormRoom' | 'accountMap' | 'contractType';
  /** 维护权限(默认 masterdata:manage),如会计科目只允许财务维护 */
  managePerm?: string;
  /** 只要求 managePerm、不要求通用的 masterdata:manage(如会员档案交给门店店员维护) */
  manageByPermOnly?: boolean;
  idField: 'id' | 'code';
  nameZh: string;
  nameEn: string;
  /** 启用标志字段;status 字段用 'active'/'closed' 表示 */
  activeField: { key: string; activeValue: unknown; inactiveValue: unknown };
  /** 模型没有启停字段(如科目映射):列表恒显示启用,启停接口不做任何事,activeField 仅占位 */
  alwaysActive?: boolean;
  searchFields: string[];
  orderBy: Record<string, 'asc' | 'desc'>;
  fields: FieldDef[];
  schema: z.ZodObject<z.ZodRawShape>;
  /** 新建时编码留空则按此编码规则自动生成(core/code-rules.ts) */
  autoCode?: string;
  /** Excel 导入时判断「已存在则更新」的字段组合,默认 ['code'] */
  matchKey?: string[];
}

const str = (max: number) => z.string().trim().max(max);
const opt = (max: number) => str(max).nullish().transform((v) => v || null);
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD').transform((s) => new Date(`${s}T00:00:00.000Z`));
// 劳务班组 / 设备的数字与选项字段不写 default(局部修改时 zod 会把缺省值写回);新增时缺省由数据库默认值补
const optId = z.string().trim().max(40).nullish().transform((v) => v || null);
const codeField = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_.-]+$/, 'letters, digits, _ . -');

/** 合同大类 / 专属栏目组 / 审批后生成的业务单(合同类型基础资料用) */
const CONTRACT_CATEGORIES = [
  { value: 'income', labelZh: '收入类', labelEn: 'Income' },
  { value: 'expense', labelZh: '支出类', labelEn: 'Expense' },
  { value: 'none', labelZh: '无金额类', labelEn: 'No amount' },
];
const CONTRACT_PROFILES = [
  { value: 'construction', labelZh: '施工', labelEn: 'Construction' },
  { value: 'sales', labelZh: '销售', labelEn: 'Sales' },
  { value: 'purchase', labelZh: '采购', labelEn: 'Purchase' },
  { value: 'lease', labelZh: '租赁', labelEn: 'Lease' },
  { value: 'service', labelZh: '服务 / 咨询', labelEn: 'Service' },
  { value: 'labor', labelZh: '劳务 / 用工', labelEn: 'Labour' },
  { value: 'general', labelZh: '仅通用栏目', labelEn: 'Common fields only' },
];
const CONTRACT_BIZ_DOCS = [
  { value: 'main_contract', labelZh: '主合同', labelEn: 'Main Contract' },
  { value: 'sub_contract', labelZh: '分包合同', labelEn: 'Subcontract' },
  { value: 'sales_contract', labelZh: '销售合同', labelEn: 'Sales Contract' },
  { value: 'purchase_order', labelZh: '采购订单', labelEn: 'Purchase Order' },
];

const KIND_OPTIONS = [
  { value: 'customer', labelZh: '客户', labelEn: 'Customer' },
  { value: 'supplier', labelZh: '供应商', labelEn: 'Supplier' },
  { value: 'subcontractor', labelZh: '分包商', labelEn: 'Subcontractor' },
  { value: 'agent', labelZh: '代理商', labelEn: 'Agent' },
];

/** 往来单位风险等级:黑名单禁止发起任何引用它的业务单据 */
const RISK_OPTIONS = [
  { value: 'normal', labelZh: '正常', labelEn: 'Normal' },
  { value: 'watch', labelZh: '关注', labelEn: 'Watch' },
  { value: 'high', labelZh: '高风险', labelEn: 'High Risk' },
  { value: 'blacklist', labelZh: '黑名单', labelEn: 'Blacklisted' },
];

const PAY_MODES = [
  { value: 'daily', labelZh: '计日', labelEn: 'Daily' },
  { value: 'piece', labelZh: '计件', labelEn: 'Piece rate' },
  { value: 'monthly', labelZh: '包月', labelEn: 'Monthly' },
];
const OWNERSHIP = [{ value: 'own', labelZh: '自有', labelEn: 'Own' }, { value: 'rented', labelZh: '租赁', labelEn: 'Rented' }];
const RATE_UNITS = [
  { value: 'hour', labelZh: '台时', labelEn: 'Machine-hour' }, { value: 'shift', labelZh: '台班', labelEn: 'Shift' },
  { value: 'day', labelZh: '天', labelEn: 'Day' }, { value: 'month', labelZh: '月', labelEn: 'Month' },
];
const EQUIPMENT_STATUS = [
  { value: 'idle', labelZh: '闲置', labelEn: 'Idle' }, { value: 'working', labelZh: '在用', labelEn: 'In use' },
  { value: 'repair', labelZh: '维修', labelEn: 'Under repair' }, { value: 'exit', labelZh: '退场', labelEn: 'Exited' },
];

const STORE_KINDS = [
  { value: 'retail', labelZh: '零售门店', labelEn: 'Retail Store' }, { value: 'catering', labelZh: '餐厅', labelEn: 'Restaurant' },
  { value: 'hotel', labelZh: '酒店 / 公寓', labelEn: 'Hotel' }, { value: 'canteen', labelZh: '食堂(团餐)', labelEn: 'Canteen' }, { value: 'fleet', labelZh: '车队', labelEn: 'Fleet' }, { value: 'other', labelZh: '其他', labelEn: 'Other' },
];
const CONSUME_MODES = [
  { value: 'item', labelZh: '按商品扣库存', labelEn: 'Deduct items sold' },
  { value: 'recipe', labelZh: '按配方扣原料(有 BOM 的)', labelEn: 'Deduct by recipe (BOM)' },
  { value: 'none', labelZh: '不扣库存', labelEn: 'No stock deduction' },
];
const CHANNEL_KINDS = [
  { value: 'cash', labelZh: '现金', labelEn: 'Cash' }, { value: 'card', labelZh: '刷卡', labelEn: 'Card' },
  { value: 'transfer', labelZh: '转账', labelEn: 'Bank Transfer' }, { value: 'mobile', labelZh: '移动支付', labelEn: 'Mobile Payment' },
  { value: 'credit', labelZh: '挂账(记应收)', labelEn: 'On Account' }, { value: 'prepaid', labelZh: '会员储值', labelEn: 'Member Balance' },
];

export const ENTITIES: EntityDef[] = [
  {
    key: 'currency', model: 'currency', idField: 'code', nameZh: '币种与汇率', nameEn: 'Currencies & FX', managePerm: 'finance:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn'], orderBy: { sort: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '币种代码', labelEn: 'Code', required: true, list: true, width: 100, immutable: true },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true, list: true },
      { key: 'symbol', type: 'text', labelZh: '符号', labelEn: 'Symbol', list: true, width: 80 },
      { key: 'rateToBase', type: 'number', labelZh: '默认汇率', labelEn: 'Default rate', required: true, list: true, width: 140 },
      { key: 'sort', type: 'number', labelZh: '排序', labelEn: 'Sort', width: 80 },
    ],
    schema: z.object({
      code: z.string().trim().length(3).regex(/^[A-Z]{3}$/, 'ISO 4217, e.g. USD'),
      nameZh: str(40).min(1), nameEn: str(60).min(1), symbol: opt(8),
      rateToBase: z.number().positive().max(1e6), sort: z.number().int().min(0).default(0),
    }),
  },
  {
    // 单据按日期取汇率:生效日 ≤ 单据日期的最近一条;没有则用币种默认汇率(core/fx.ts)
    key: 'exchange-rate', model: 'exchangeRate', idField: 'id', nameZh: '日期汇率', nameEn: 'Daily FX Rates', managePerm: 'finance:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['currency', 'remark'], orderBy: { effectiveDate: 'desc' }, matchKey: ['currency', 'quoteCurrency', 'effectiveDate'],
    fields: [
      { key: 'currency', type: 'text', labelZh: '币种代码', labelEn: 'Currency', required: true, list: true, width: 100 },
      { key: 'quoteCurrency', type: 'text', labelZh: '报价币种(空=折算基准币)', labelEn: 'Quote currency (blank = pivot)', list: true, width: 160 },
      { key: 'effectiveDate', type: 'date', labelZh: '生效日期', labelEn: 'Effective date', required: true, list: true, width: 130 },
      { key: 'rate', type: 'number', labelZh: '汇率(1 单位币种 = ? 报价币种)', labelEn: 'Rate (1 unit currency = ? quote currency)', required: true, list: true, width: 140 },
      { key: 'remark', type: 'text', labelZh: '备注', labelEn: 'Remark', list: true },
      // 人工新增/修改一律记为 manual(masterdata.module.ts assertRefs);auto / official 由汇率自动抓取写入
      { key: 'source', type: 'select', labelZh: '来源', labelEn: 'Source', list: true, width: 90, readOnly: true, options: [
        { value: 'manual', labelZh: '人工', labelEn: 'Manual' }, { value: 'auto', labelZh: '自动', labelEn: 'Auto' }, { value: 'official', labelZh: '官方', labelEn: 'Official' },
      ] },
    ],
    schema: z.object({
      currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'ISO 4217, e.g. USD'),
      // 空串 = 折算基准币;null(表单清空)归一为空串,不传则保持原值
      quoteCurrency: z.string().trim().toUpperCase().regex(/^([A-Z]{3})?$/, 'ISO 4217 or empty').nullish().transform((v) => (v === null ? '' : v)),
      effectiveDate: dateField, rate: z.number().positive().max(1e6), remark: opt(100),
    }),
  },
  {
    key: 'project', model: 'project', autoCode: 'project', idField: 'id', nameZh: '项目档案', nameEn: 'Projects',
    activeField: { key: 'status', activeValue: 'active', inactiveValue: 'closed' },
    searchFields: ['code', 'nameZh', 'nameEn'], orderBy: { code: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '项目编码', labelEn: 'Code', autoCodeHint: true, list: true, width: 140 },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true, list: true },
      {
        key: 'kind', type: 'select', labelZh: '项目类型', labelEn: 'Type', required: true, list: true, width: 110,
        options: [{ value: 'engineering', labelZh: '工程', labelEn: 'Engineering' }, { value: 'trade', labelZh: '贸易', labelEn: 'Trade' }, { value: 'manufacturing', labelZh: '制造', labelEn: 'Manufacturing' }, { value: 'store', labelZh: '门店经营', labelEn: 'Store Operations' }, { value: 'logistics', labelZh: '运输经营', labelEn: 'Transport Operations' }],
      },
    ],
    schema: z.object({ code: codeField, nameZh: str(80).min(1), nameEn: str(160).min(1), kind: z.enum(['engineering', 'trade', 'manufacturing', 'store', 'logistics']) }),
  },
  {
    key: 'partner', model: 'partner', autoCode: 'partner', idField: 'id', nameZh: '往来单位', nameEn: 'Business Partners',
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn', 'taxNo', 'contact'], orderBy: { code: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '单位编码', labelEn: 'Code', autoCodeHint: true, list: true, width: 120 },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true, list: true },
      { key: 'kinds', type: 'multiselect', labelZh: '单位类型', labelEn: 'Type', required: true, list: true, width: 160, options: KIND_OPTIONS },
      { key: 'country', type: 'text', labelZh: '国家/地区', labelEn: 'Country', list: true, width: 110 },
      { key: 'taxNo', type: 'text', labelZh: '税号', labelEn: 'Tax No.' },
      { key: 'contact', type: 'text', labelZh: '联系人', labelEn: 'Contact', list: true, width: 100 },
      { key: 'phone', type: 'text', labelZh: '电话', labelEn: 'Phone' },
      { key: 'email', type: 'text', labelZh: '邮箱', labelEn: 'Email' },
      { key: 'address', type: 'textarea', labelZh: '地址', labelEn: 'Address' },
      { key: 'bankName', type: 'text', labelZh: '开户银行', labelEn: 'Bank' },
      { key: 'bankAccount', type: 'text', labelZh: '银行账号', labelEn: 'Account No.' },
      { key: 'regNo', type: 'text', labelZh: '注册号(CAC 等)', labelEn: 'Registration No. (CAC)' },
      { key: 'riskLevel', type: 'select', labelZh: '风险等级', labelEn: 'Risk Level', list: true, width: 100, options: RISK_OPTIONS },
      { key: 'qualificationExpiry', type: 'date', labelZh: '资质到期日', labelEn: 'Qualification Expiry' },
      // 客户信用控制:在途应收(已发货未收 + 已签合同未收,本位币)+ 本单超过额度时发货单不能提交;账期用于逾期提醒
      { key: 'creditLimit', type: 'number', labelZh: '信用额度(本位币,空=不控制)', labelEn: 'Credit Limit (base, blank = none)', width: 140 },
      { key: 'creditDays', type: 'number', labelZh: '账期(天)', labelEn: 'Credit Days' },
      { key: 'creditNote', type: 'textarea', labelZh: '资信说明', labelEn: 'Credit Notes' },
      { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
    ],
    schema: z.object({
      code: codeField, nameZh: str(100).min(1), nameEn: str(200).min(1),
      kinds: z.array(z.enum(['customer', 'supplier', 'subcontractor', 'agent'])).min(1),
      regNo: opt(60), riskLevel: z.enum(['normal', 'watch', 'high', 'blacklist']).default('normal'),
      qualificationExpiry: dateField.nullish().transform((v) => v ?? null), creditNote: opt(1000),
      creditLimit: z.coerce.number().min(0).max(1e13).nullish().transform((v) => (v === undefined || v === null ? null : v)),
      creditDays: z.coerce.number().int().min(0).max(3650).nullish().transform((v) => (v === undefined || v === null ? null : v)),
      country: opt(60), taxNo: opt(60), contact: opt(60), phone: opt(40),
      email: z.union([z.email(), z.literal('')]).nullish().transform((v) => v || null),
      address: opt(300), bankName: opt(100), bankAccount: opt(64), remark: opt(500),
    }),
  },
  {
    key: 'item', model: 'item', autoCode: 'item', idField: 'id', nameZh: '物料', nameEn: 'Items',
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn', 'spec', 'hsCode'], orderBy: { code: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '物料编码', labelEn: 'Code', autoCodeHint: true, list: true, width: 130 },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true, list: true },
      { key: 'spec', type: 'text', labelZh: '规格型号', labelEn: 'Specification', list: true },
      { key: 'uom', type: 'text', labelZh: '计量单位', labelEn: 'UoM', required: true, list: true, width: 90 },
      { key: 'category', type: 'text', labelZh: '物料分类', labelEn: 'Category', list: true, width: 110 },
      { key: 'hsCode', type: 'text', labelZh: 'HS 编码', labelEn: 'HS Code', list: true, width: 120 },
      { key: 'salesTaxCode', type: 'select', labelZh: '默认销项税码', labelEn: 'Default Output Tax', width: 140, optionsFrom: { source: 'tax-codes', kind: 'vat_output' } },
      { key: 'purchaseTaxCode', type: 'select', labelZh: '默认进项税码', labelEn: 'Default Input Tax', width: 140, optionsFrom: { source: 'tax-codes', kind: 'vat_input' } },
      { key: 'refundRate', type: 'number', labelZh: '出口退税率(%,0=不退税)', labelEn: 'Export Refund Rate (%)', list: true, width: 130 },
      { key: 'isService', type: 'boolean', labelZh: '服务项目(不管库存)', labelEn: 'Service (non-stock)', list: true, width: 110 },
    ],
    schema: z.object({
      salesTaxCode: opt(40), purchaseTaxCode: opt(40), isService: z.coerce.boolean().optional(),
      // 不写 default:局部修改时没传的字段不能被默认值覆盖;新增时缺省由数据库默认值 0 补
      refundRate: z.coerce.number().min(0).max(100).optional(),
      code: codeField, nameZh: str(100).min(1), nameEn: str(200).min(1), spec: opt(200), uom: str(20).min(1),
      category: opt(60), hsCode: z.string().trim().regex(/^[0-9.]{0,14}$/, 'digits only').nullish().transform((v) => v || null),
    }),
  },
  {
    key: 'warehouse', model: 'warehouse', autoCode: 'warehouse', idField: 'id', nameZh: '仓库', nameEn: 'Warehouses', managePerm: 'scm:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn', 'location'], orderBy: { code: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '仓库编码', labelEn: 'Code', autoCodeHint: true, list: true, width: 120 },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true, list: true },
      { key: 'location', type: 'text', labelZh: '地址', labelEn: 'Location', list: true },
      { key: 'companyId', type: 'ref', ref: 'company', labelZh: '所属公司(不同公司的仓库不能直接调拨)', labelEn: 'Company', list: true, width: 180 },
    ],
    schema: z.object({ code: codeField, nameZh: str(60).min(1), nameEn: str(120).min(1), location: opt(200), companyId: optId }),
  },
  {
    key: 'account', model: 'account', idField: 'id', nameZh: '会计科目', nameEn: 'Chart of Accounts', managePerm: 'finance:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn', 'externalCode'], orderBy: { code: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '科目编码', labelEn: 'Code', required: true, list: true, width: 110, immutable: true },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true },
      { key: 'parentCode', type: 'text', labelZh: '上级科目', labelEn: 'Parent', list: true, width: 90 },
      {
        key: 'category', type: 'select', labelZh: '类别', labelEn: 'Category', required: true, list: true, width: 90,
        options: [
          { value: 'asset', labelZh: '资产', labelEn: 'Asset' }, { value: 'liability', labelZh: '负债', labelEn: 'Liability' },
          { value: 'equity', labelZh: '权益', labelEn: 'Equity' }, { value: 'cost', labelZh: '成本', labelEn: 'Cost' },
          { value: 'income', labelZh: '损益-收入', labelEn: 'Income' }, { value: 'expense', labelZh: '损益-费用', labelEn: 'Expense' },
        ],
      },
      { key: 'direction', type: 'select', labelZh: '余额方向', labelEn: 'Balance', required: true, list: true, width: 80, options: [{ value: 'debit', labelZh: '借', labelEn: 'Dr' }, { value: 'credit', labelZh: '贷', labelEn: 'Cr' }] },
      { key: 'isLeaf', type: 'boolean', labelZh: '末级', labelEn: 'Leaf', list: true, width: 60 },
      { key: 'auxDept', type: 'boolean', labelZh: '部门核算', labelEn: 'Dept' },
      { key: 'auxProject', type: 'boolean', labelZh: '项目核算', labelEn: 'Project', list: true, width: 70 },
      { key: 'auxPartner', type: 'boolean', labelZh: '往来核算', labelEn: 'Partner', list: true, width: 70 },
      { key: 'auxEmployee', type: 'boolean', labelZh: '员工核算', labelEn: 'Employee' },
      { key: 'auxContract', type: 'boolean', labelZh: '合同核算', labelEn: 'Contract', list: true, width: 70 },
      { key: 'reimbursable', type: 'boolean', labelZh: '可报销(出现在报销单费用科目里)', labelEn: 'Reimbursable', list: true, width: 80 },
      { key: 'fxRevalue', type: 'boolean', labelZh: '期末调汇', labelEn: 'FX Revaluation', list: true, width: 80 },
      { key: 'externalCode', type: 'text', labelZh: '外部财务系统科目编码', labelEn: 'External Code', list: true, width: 140 },
    ],
    schema: z.object({
      code: z.string().trim().min(1).max(40).regex(/^[0-9.]+$/, 'digits and dots'), nameZh: str(60).min(1), nameEn: str(120).min(1),
      parentCode: opt(40), category: z.enum(['asset', 'liability', 'equity', 'cost', 'income', 'expense']), direction: z.enum(['debit', 'credit']),
      isLeaf: z.boolean().default(true), auxDept: z.boolean().default(false), auxProject: z.boolean().default(false), auxPartner: z.boolean().default(false),
      auxEmployee: z.boolean().default(false), auxContract: z.boolean().default(false), reimbursable: z.boolean().default(false), fxRevalue: z.boolean().default(false), externalCode: opt(40),
    }),
  },
  {
    key: 'bank-account', model: 'bankAccount', idField: 'id', nameZh: '资金账户', nameEn: 'Bank & Cash Accounts', managePerm: 'finance:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn', 'bankName', 'accountNo'], orderBy: { sort: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '账户编码', labelEn: 'Code', required: true, list: true, width: 110, immutable: true },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true },
      { key: 'kind', type: 'select', labelZh: '类型', labelEn: 'Type', required: true, list: true, width: 80, options: [{ value: 'bank', labelZh: '银行', labelEn: 'Bank' }, { value: 'cash', labelZh: '现金', labelEn: 'Cash' }] },
      { key: 'bankName', type: 'text', labelZh: '开户银行', labelEn: 'Bank', list: true },
      { key: 'accountNo', type: 'text', labelZh: '银行账号', labelEn: 'Account No.', list: true, width: 180 },
      { key: 'currency', type: 'text', labelZh: '币种', labelEn: 'Currency', required: true, list: true, width: 80 },
      { key: 'glAccountCode', type: 'text', labelZh: '对应会计科目', labelEn: 'GL Account', required: true, list: true, width: 120 },
      { key: 'recStartDate', type: 'date', labelZh: '对账启用日期', labelEn: 'Reconcile from', list: true, width: 120 },
      { key: 'stmtOpening', type: 'number', labelZh: '启用日银行对账单期初余额', labelEn: 'Statement opening balance' },
      { key: 'sort', type: 'number', labelZh: '排序(同币种靠前的为默认账户)', labelEn: 'Sort (first per currency is default)', width: 80 },
      { key: 'remark', type: 'text', labelZh: '备注', labelEn: 'Remark' },
    ],
    schema: z.object({
      code: codeField, nameZh: str(60).min(1), nameEn: str(120).min(1), kind: z.enum(['bank', 'cash']).default('bank'),
      bankName: opt(100), accountNo: z.string().trim().regex(/^[0-9A-Za-z -]{0,40}$/, 'digits and letters').nullish().transform((v) => v || null),
      currency: z.string().trim().toUpperCase().length(3), glAccountCode: z.string().trim().min(1).max(40).regex(/^[0-9.]+$/, 'digits and dots'),
      recStartDate: dateField.nullish(), stmtOpening: z.coerce.number().min(-1e13).max(1e13).default(0), sort: z.coerce.number().int().min(0).max(9999).default(0),
      remark: opt(200),
    }),
  },
  {
    key: 'tax-code', model: 'taxCode', idField: 'id', nameZh: '税码', nameEn: 'Tax Codes', managePerm: 'finance:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn', 'glAccountCode'], orderBy: { sort: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '税码', labelEn: 'Code', required: true, list: true, width: 140, immutable: true },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true },
      { key: 'jurisdiction', type: 'select', labelZh: '国家', labelEn: 'Jurisdiction', required: true, list: true, width: 90, options: [{ value: 'CN', labelZh: '中国', labelEn: 'PRC' }, { value: 'NG', labelZh: '尼日利亚', labelEn: 'Nigeria' }] },
      {
        key: 'kind', type: 'select', labelZh: '类型', labelEn: 'Type', required: true, list: true, width: 130,
        options: [
          { value: 'vat_output', labelZh: '增值税销项', labelEn: 'Output VAT' }, { value: 'vat_input', labelZh: '增值税进项', labelEn: 'Input VAT' },
          { value: 'wht_payable', labelZh: '代扣预提税', labelEn: 'WHT withheld' }, { value: 'wht_receivable', labelZh: '被扣缴预提税', labelEn: 'WHT credit' },
          { value: 'other', labelZh: '其他', labelEn: 'Other' },
        ],
      },
      { key: 'rate', type: 'number', labelZh: '税率 %', labelEn: 'Rate %', required: true, list: true, width: 80 },
      { key: 'glAccountCode', type: 'text', labelZh: '对应会计科目', labelEn: 'GL Account', required: true, list: true, width: 110 },
      { key: 'effectiveFrom', type: 'date', labelZh: '生效日期', labelEn: 'Effective from' },
      { key: 'effectiveTo', type: 'date', labelZh: '失效日期', labelEn: 'Effective to' },
      { key: 'sort', type: 'number', labelZh: '排序(同科目靠前的为默认税码)', labelEn: 'Sort (first per account is default)', width: 80 },
      { key: 'remark', type: 'text', labelZh: '备注', labelEn: 'Remark' },
    ],
    schema: z.object({
      code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_.-]+$/), nameZh: str(60).min(1), nameEn: str(120).min(1),
      jurisdiction: z.enum(['CN', 'NG']), kind: z.enum(['vat_output', 'vat_input', 'wht_payable', 'wht_receivable', 'other']),
      rate: z.coerce.number().min(0).max(100), glAccountCode: z.string().trim().min(1).max(40).regex(/^[0-9.]+$/, 'digits and dots'),
      effectiveFrom: dateField.nullish(), effectiveTo: dateField.nullish(),
      sort: z.coerce.number().int().min(0).max(9999).default(0), remark: opt(200),
    }),
  },
  {
    // 工程资源:劳务班组(只到班组与人数,不做工人花名册)
    key: 'labor-team', model: 'laborTeam', autoCode: 'laborTeam', idField: 'id', nameZh: '劳务班组', nameEn: 'Labour Teams', managePerm: 'eng:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn', 'leaderName', 'phone'], orderBy: { code: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '班组编码', labelEn: 'Code', autoCodeHint: true, list: true, width: 120 },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true },
      { key: 'leaderName', type: 'text', labelZh: '班组长', labelEn: 'Team Leader', list: true, width: 110 },
      { key: 'phone', type: 'text', labelZh: '电话', labelEn: 'Phone' },
      { key: 'projectId', type: 'ref', ref: 'project', labelZh: '当前所在项目', labelEn: 'Current Project', list: true, width: 200 },
      { key: 'partnerId', type: 'ref', ref: 'partner', refFilter: { kind: 'subcontractor' }, labelZh: '劳务分包单位', labelEn: 'Labour Subcontractor', list: true, width: 200 },
      { key: 'payMode', type: 'select', labelZh: '计酬方式', labelEn: 'Pay Mode', required: true, list: true, width: 100, options: PAY_MODES },
      { key: 'dailyRate', type: 'number', labelZh: '默认日工资单价', labelEn: 'Default Day Rate', list: true, width: 130 },
      { key: 'currency', type: 'ref', ref: 'currency', labelZh: '币种', labelEn: 'Currency', required: true, list: true, width: 90 },
      { key: 'headcount', type: 'number', labelZh: '在册人数', labelEn: 'Headcount', list: true, width: 90 },
      { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
    ],
    schema: z.object({
      code: codeField, nameZh: str(80).min(1), nameEn: str(160).min(1), leaderName: opt(60), phone: opt(40),
      projectId: optId, partnerId: optId, payMode: z.enum(['daily', 'piece', 'monthly']).optional(),
      dailyRate: z.coerce.number().min(0).max(1e9).optional(), currency: z.string().trim().toUpperCase().length(3).optional(),
      headcount: z.coerce.number().int().min(0).max(100000).optional(), remark: opt(500),
    }),
  },
  {
    // 工程资源:机械设备(自有 / 租赁)
    key: 'equipment', model: 'equipment', autoCode: 'equipment', idField: 'id', nameZh: '机械设备', nameEn: 'Equipment', managePerm: 'eng:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn', 'model'], orderBy: { code: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '设备编码', labelEn: 'Code', autoCodeHint: true, list: true, width: 120 },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true },
      { key: 'model', type: 'text', labelZh: '规格型号', labelEn: 'Model', list: true, width: 130 },
      { key: 'ownership', type: 'select', labelZh: '自有 / 租赁', labelEn: 'Own / Rented', required: true, list: true, width: 100, options: OWNERSHIP },
      { key: 'fixedAssetId', type: 'ref', ref: 'fixedAsset', labelZh: '关联固定资产(自有)', labelEn: 'Fixed Asset (own)' },
      { key: 'ownerPartnerId', type: 'ref', ref: 'partner', labelZh: '出租方(租赁)', labelEn: 'Lessor (rented)', list: true, width: 200 },
      { key: 'rateUnit', type: 'select', labelZh: '计价单位', labelEn: 'Rate Unit', required: true, list: true, width: 100, options: RATE_UNITS },
      { key: 'rate', type: 'number', labelZh: '单价(租赁价或内部核算价)', labelEn: 'Rate (rental / internal)', list: true, width: 130 },
      { key: 'currency', type: 'ref', ref: 'currency', labelZh: '币种', labelEn: 'Currency', required: true, list: true, width: 90 },
      { key: 'projectId', type: 'ref', ref: 'project', labelZh: '当前所在项目', labelEn: 'Current Project', list: true, width: 200 },
      { key: 'status', type: 'select', labelZh: '状态', labelEn: 'Status', required: true, list: true, width: 90, options: EQUIPMENT_STATUS },
      { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
    ],
    schema: z.object({
      code: codeField, nameZh: str(80).min(1), nameEn: str(160).min(1), model: opt(100),
      ownership: z.enum(['own', 'rented']).optional(), fixedAssetId: optId, ownerPartnerId: optId,
      rateUnit: z.enum(['hour', 'shift', 'day', 'month']).optional(), rate: z.coerce.number().min(0).max(1e9).optional(),
      currency: z.string().trim().toUpperCase().length(3).optional(), projectId: optId,
      status: z.enum(['idle', 'working', 'repair', 'exit']).optional(), remark: opt(500),
    }),
  },
  {
    // 门店运营底座:门店 / 站点(零售门店、餐厅、酒店、车队)
    key: 'store', model: 'store', autoCode: 'store', idField: 'id', nameZh: '门店', nameEn: 'Stores', managePerm: 'store:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn', 'address'], orderBy: { code: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '门店编码', labelEn: 'Code', autoCodeHint: true, list: true, width: 110 },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true },
      { key: 'kind', type: 'select', labelZh: '类型', labelEn: 'Type', required: true, list: true, width: 100, options: STORE_KINDS },
      { key: 'deptId', type: 'ref', ref: 'dept', labelZh: '所属部门(收入按部门核算)', labelEn: 'Department', required: true, list: true, width: 160 },
      { key: 'warehouseId', type: 'ref', ref: 'warehouse', labelZh: '门店仓库(日结扣库存)', labelEn: 'Warehouse', list: true, width: 160 },
      { key: 'projectId', type: 'ref', ref: 'project', labelZh: '经营项目(凭证项目核算)', labelEn: 'Operating Project', required: true, list: true, width: 200 },
      { key: 'consume', type: 'select', labelZh: '日结扣库存方式', labelEn: 'Stock Deduction', required: true, list: true, width: 140, options: CONSUME_MODES },
      { key: 'address', type: 'text', labelZh: '地址', labelEn: 'Address' },
    ],
    schema: z.object({
      code: codeField, nameZh: str(80).min(1), nameEn: str(160).min(1), kind: z.enum(['retail', 'catering', 'canteen', 'hotel', 'fleet', 'other']).optional(),
      deptId: optId, warehouseId: optId, projectId: optId, consume: z.enum(['item', 'recipe', 'none']).optional(), address: opt(200),
    }),
  },
  {
    // 收款渠道:清算科目 + 手续费率;挂账记应收、会员储值冲合同负债,这两类不填科目
    key: 'payment-channel', model: 'paymentChannel', idField: 'id', nameZh: '收款渠道', nameEn: 'Payment Channels', managePerm: 'store:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn'], orderBy: { sort: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '渠道编码', labelEn: 'Code', required: true, immutable: true, list: true, width: 110 },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true },
      { key: 'kind', type: 'select', labelZh: '类型', labelEn: 'Type', required: true, list: true, width: 110, options: CHANNEL_KINDS },
      { key: 'accountCode', type: 'text', account: true, labelZh: '清算科目编码(现金 / 刷卡 / 转账 / 移动支付必填)', labelEn: 'Clearing Account', list: true, width: 120 },
      { key: 'feeRate', type: 'number', labelZh: '手续费率 %', labelEn: 'Fee Rate %', list: true, width: 100 },
      { key: 'sort', type: 'number', labelZh: '排序', labelEn: 'Sort', width: 80 },
    ],
    schema: z.object({
      code: codeField, nameZh: str(80).min(1), nameEn: str(160).min(1), kind: z.enum(['cash', 'card', 'transfer', 'mobile', 'credit', 'prepaid']).optional(),
      accountCode: opt(40), feeRate: z.coerce.number().min(0).max(100).optional(), sort: z.coerce.number().int().min(0).max(9999).optional(),
    }),
  },
  {
    // 会员:余额只由储值单 / 日结单变动,这里只读
    key: 'member', model: 'member', autoCode: 'member', idField: 'id', nameZh: '会员', nameEn: 'Members', managePerm: 'store:member:manage', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn', 'phone'], orderBy: { code: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '会员号', labelEn: 'Member No.', autoCodeHint: true, list: true, width: 130 },
      { key: 'nameZh', type: 'text', labelZh: '姓名', labelEn: 'Name', required: true, list: true },
      { key: 'nameEn', type: 'text', labelZh: '英文名 / 拼音', labelEn: 'Name (EN)' },
      { key: 'phone', type: 'text', labelZh: '手机号', labelEn: 'Phone', list: true, width: 140 },
      { key: 'storeId', type: 'ref', ref: 'store', labelZh: '开卡门店', labelEn: 'Store', list: true, width: 160 },
      { key: 'currency', type: 'ref', ref: 'currency', labelZh: '币种', labelEn: 'Currency', immutable: true, list: true, width: 80 },
      { key: 'balance', type: 'number', labelZh: '储值余额(只读)', labelEn: 'Balance (read-only)', immutable: true, list: true, width: 120 },
    ],
    schema: z.object({
      code: codeField, nameZh: str(80).min(1), nameEn: opt(160), phone: opt(40), storeId: optId,
      currency: z.string().trim().toUpperCase().length(3).optional(),
    }),
  },
  {
    // 零售:门店商品库存上下限(门店要货单按「低于下限补到上限」生成建议量)
    key: 'store-stock-level', model: 'storeStockLevel', idField: 'id', nameZh: '门店商品上下限', nameEn: 'Store Stock Levels', managePerm: 'retail:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: [], orderBy: { storeId: 'asc' }, matchKey: ['storeId', 'itemId'],
    fields: [
      { key: 'storeId', type: 'ref', ref: 'store', labelZh: '门店', labelEn: 'Store', required: true, immutable: true, list: true, width: 200 },
      { key: 'itemId', type: 'ref', ref: 'item', labelZh: '商品', labelEn: 'Item', required: true, immutable: true, list: true, width: 240 },
      { key: 'minQty', type: 'number', labelZh: '库存下限', labelEn: 'Minimum', required: true, list: true, width: 110 },
      { key: 'maxQty', type: 'number', labelZh: '库存上限(补货到)', labelEn: 'Maximum (refill to)', required: true, list: true, width: 140 },
    ],
    schema: z.object({
      storeId: optId, itemId: optId, minQty: z.coerce.number().min(0).max(1e9).optional(), maxQty: z.coerce.number().min(0).max(1e9).optional(),
    }),
  },
  {
    // 运输:车辆档案(外协车填车主;里程 / 下次保养由回单与维修保养单回写,也可手改)
    key: 'vehicle', model: 'vehicle', autoCode: 'vehicle', idField: 'id', nameZh: '车辆', nameEn: 'Vehicles', managePerm: 'logistics:master:manage', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'plateNo', 'nameZh', 'nameEn'], orderBy: { code: 'asc' },
    fields: [
      { key: 'code', type: 'text', labelZh: '车辆编码', labelEn: 'Code', autoCodeHint: true, list: true, width: 100 },
      { key: 'plateNo', type: 'text', labelZh: '车牌号', labelEn: 'Plate No.', required: true, list: true, width: 120 },
      { key: 'nameZh', type: 'text', labelZh: '名称(空 = 车牌号)', labelEn: 'Name (blank = plate)', list: true },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)' },
      { key: 'vehicleType', type: 'select', labelZh: '车型', labelEn: 'Type', required: true, list: true, width: 100, options: VEHICLE_TYPES },
      { key: 'capacity', type: 'number', labelZh: '核定载重(吨)', labelEn: 'Capacity (t)', list: true, width: 110 },
      { key: 'ownership', type: 'select', labelZh: '自有 / 外协', labelEn: 'Own / Hired', required: true, list: true, width: 100, options: VEHICLE_OWNERSHIP },
      { key: 'ownerPartnerId', type: 'ref', ref: 'partner', labelZh: '车主(外协车,外协运费挂应付)', labelEn: 'Owner (hired)', width: 180 },
      { key: 'driverId', type: 'ref', ref: 'user', labelZh: '默认司机', labelEn: 'Default Driver', list: true, width: 120 },
      { key: 'deptId', type: 'ref', ref: 'dept', labelZh: '所属车队(部门)', labelEn: 'Fleet (Dept)', required: true, list: true, width: 150 },
      { key: 'projectId', type: 'ref', ref: 'project', labelZh: '经营项目(凭证项目核算)', labelEn: 'Operating Project', required: true, width: 200 },
      { key: 'odometer', type: 'number', labelZh: '当前里程(km)', labelEn: 'Odometer (km)', list: true, width: 110 },
      { key: 'nextServiceKm', type: 'number', labelZh: '下次保养里程', labelEn: 'Next Service (km)', width: 120 },
      { key: 'nextServiceDate', type: 'date', labelZh: '下次保养日期', labelEn: 'Next Service Date', width: 120 },
      { key: 'status', type: 'select', labelZh: '状态', labelEn: 'Status', required: true, list: true, width: 90, options: VEHICLE_STATUS },
      { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
    ],
    schema: z.object({
      code: codeField, plateNo: str(30).min(1).transform((v) => v.toUpperCase()), nameZh: opt(80), nameEn: opt(160),
      vehicleType: z.enum(VEHICLE_TYPE_VALUES).optional(), capacity: z.coerce.number().min(0).max(1e6).nullish(),
      ownership: z.enum(['own', 'hired']).optional(), ownerPartnerId: optId, driverId: optId, deptId: optId, projectId: optId,
      odometer: z.coerce.number().min(0).max(1e8).optional(), nextServiceKm: z.coerce.number().min(0).max(1e8).nullish(), nextServiceDate: dateField.nullish().transform((v) => v ?? null),
      status: z.enum(['idle', 'onTrip', 'repair', 'retired']).optional(), remark: opt(500),
    }),
  },
  {
    // 运输:车辆与司机证照(到期提醒见「提醒规则 · 车辆证照与保养到期提醒」)
    key: 'vehicle-license', model: 'vehicleLicense', idField: 'id', nameZh: '车辆与司机证照', nameEn: 'Vehicle & Driver Licences', managePerm: 'logistics:master:manage', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['number', 'remark'], orderBy: { expiryDate: 'asc' }, matchKey: ['kind', 'number'],
    fields: [
      { key: 'vehicleId', type: 'ref', ref: 'vehicle', labelZh: '车辆(车辆证照)', labelEn: 'Vehicle', list: true, width: 150 },
      { key: 'driverId', type: 'ref', ref: 'user', labelZh: '司机(驾驶证)', labelEn: 'Driver', list: true, width: 120 },
      { key: 'kind', type: 'select', labelZh: '证照类型', labelEn: 'Type', required: true, list: true, width: 120, options: LICENSE_KINDS },
      { key: 'number', type: 'text', labelZh: '证号 / 保单号', labelEn: 'Number', list: true, width: 160 },
      { key: 'issueDate', type: 'date', labelZh: '发证 / 起保日期', labelEn: 'Issued', width: 120 },
      { key: 'expiryDate', type: 'date', labelZh: '到期日', labelEn: 'Expires', required: true, list: true, width: 120 },
      { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
    ],
    schema: z.object({
      vehicleId: optId, driverId: optId, kind: z.enum(LICENSE_KIND_VALUES).optional(), number: opt(60),
      issueDate: dateField.nullish().transform((v) => v ?? null), expiryDate: dateField.optional(), remark: opt(500),
    }),
  },
  {
    // 运输:运价表(客户为空 = 标准运价;运单单价填 0 时按「客户专属 → 指定车型 → 生效日最近」取)
    key: 'freight-rate', model: 'freightRate', idField: 'id', nameZh: '运价', nameEn: 'Freight Rates', managePerm: 'logistics:master:manage', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['origin', 'destination', 'remark'], orderBy: { origin: 'asc' }, matchKey: ['customerId', 'origin', 'destination', 'vehicleType', 'chargeUnit', 'startDate'],
    fields: [
      { key: 'customerId', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, labelZh: '客户(空 = 标准运价)', labelEn: 'Customer (blank = standard)', list: true, width: 200 },
      { key: 'origin', type: 'text', labelZh: '起运地', labelEn: 'Origin', required: true, list: true, width: 120 },
      { key: 'destination', type: 'text', labelZh: '目的地', labelEn: 'Destination', required: true, list: true, width: 120 },
      { key: 'vehicleType', type: 'select', labelZh: '车型(空 = 不限)', labelEn: 'Vehicle Type (blank = any)', list: true, width: 110, options: VEHICLE_TYPES },
      { key: 'chargeUnit', type: 'select', labelZh: '计费单位', labelEn: 'Charge Unit', required: true, list: true, width: 100, options: CHARGE_UNITS },
      { key: 'price', type: 'number', labelZh: '单价', labelEn: 'Rate', required: true, list: true, width: 110 },
      { key: 'currency', type: 'ref', ref: 'currency', labelZh: '币种', labelEn: 'Currency', required: true, list: true, width: 80 },
      { key: 'startDate', type: 'date', labelZh: '生效日', labelEn: 'From', required: true, list: true, width: 110 },
      { key: 'endDate', type: 'date', labelZh: '截止日(空 = 长期)', labelEn: 'To (blank = open)', list: true, width: 120 },
      { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
    ],
    schema: z.object({
      customerId: optId, origin: str(100).min(1).optional(), destination: str(100).min(1).optional(),
      vehicleType: z.enum(VEHICLE_TYPE_VALUES).nullish().transform((v) => v ?? null), chargeUnit: z.enum(CHARGE_UNIT_VALUES).optional(),
      price: z.coerce.number().positive().max(1e9).optional(), currency: z.string().trim().toUpperCase().length(3).optional(),
      startDate: dateField.optional(), endDate: dateField.nullish().transform((v) => v ?? null), remark: opt(500),
    }),
  },
  {
    // 餐饮:团餐餐标(客户 + 餐别 → 每份单价;食堂为空 = 不限食堂)
    key: 'meal-rate', model: 'mealRate', idField: 'id', nameZh: '团餐餐标', nameEn: 'Group Meal Rates', managePerm: 'catering:master:manage', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['remark'], orderBy: { startDate: 'desc' }, matchKey: ['customerId', 'storeId', 'mealType', 'startDate'],
    fields: [
      { key: 'customerId', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, labelZh: '客户(用餐单位)', labelEn: 'Customer', required: true, list: true, width: 220 },
      { key: 'storeId', type: 'ref', ref: 'store', labelZh: '食堂(空 = 不限)', labelEn: 'Canteen (blank = any)', list: true, width: 180 },
      { key: 'mealType', type: 'select', labelZh: '餐别', labelEn: 'Meal', required: true, list: true, width: 90, options: MEAL_TYPES },
      { key: 'price', type: 'number', labelZh: '每份单价', labelEn: 'Price per Serving', required: true, list: true, width: 110 },
      { key: 'currency', type: 'ref', ref: 'currency', labelZh: '币种', labelEn: 'Currency', required: true, list: true, width: 80 },
      { key: 'startDate', type: 'date', labelZh: '生效日', labelEn: 'From', required: true, list: true, width: 110 },
      { key: 'endDate', type: 'date', labelZh: '截止日(空 = 长期)', labelEn: 'To (blank = open)', list: true, width: 120 },
      { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
    ],
    schema: z.object({
      customerId: optId, storeId: optId, mealType: z.enum(['breakfast', 'lunch', 'dinner', 'supper', 'other']).optional(),
      price: z.coerce.number().positive().max(1e9).optional(), currency: z.string().trim().toUpperCase().length(3).optional(),
      startDate: dateField.optional(), endDate: dateField.nullish().transform((v) => v ?? null), remark: opt(500),
    }),
  },
  {
    // 酒店:客房房型(属于类型为「酒店」的门店;房费收入项目 = 日结单记这类房费的服务项目)
    key: 'room-type', model: 'roomType', idField: 'id', nameZh: '客房房型', nameEn: 'Room Types', managePerm: 'hotel:master:manage', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn'], orderBy: { sort: 'asc' }, matchKey: ['storeId', 'code'],
    fields: [
      { key: 'storeId', type: 'ref', ref: 'store', labelZh: '酒店', labelEn: 'Hotel', required: true, immutable: true, list: true, width: 180 },
      { key: 'code', type: 'text', labelZh: '房型编码', labelEn: 'Code', required: true, immutable: true, list: true, width: 100 },
      { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true },
      { key: 'roomCount', type: 'number', labelZh: '房间数', labelEn: 'Rooms', required: true, list: true, width: 90 },
      { key: 'itemId', type: 'ref', ref: 'item', labelZh: '房费收入项目(服务项目)', labelEn: 'Room Revenue Item', list: true, width: 200 },
      { key: 'rackRate', type: 'number', labelZh: '门市价', labelEn: 'Rack Rate', list: true, width: 110 },
      { key: 'sort', type: 'number', labelZh: '排序', labelEn: 'Sort', width: 70 },
    ],
    schema: z.object({
      storeId: optId, code: codeField, nameZh: str(80).min(1), nameEn: str(160).min(1), roomCount: z.coerce.number().int().min(0).max(100000).optional(),
      itemId: optId, rackRate: z.coerce.number().min(0).max(1e9).nullish(), sort: z.coerce.number().int().min(0).max(9999).optional(),
    }),
  },
  {
    // 员工宿舍:宿舍房间(楼栋 + 房号 + 床位;月租为每床每月)
    key: 'dorm-room', model: 'dormRoom', idField: 'id', nameZh: '宿舍房间', nameEn: 'Dorm Rooms', managePerm: 'dorm:master:manage', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['building', 'roomNo', 'remark'], orderBy: { building: 'asc' }, matchKey: ['building', 'roomNo'],
    fields: [
      { key: 'building', type: 'text', labelZh: '楼栋 / 营地', labelEn: 'Building / Camp', required: true, list: true, width: 160 },
      { key: 'roomNo', type: 'text', labelZh: '房号', labelEn: 'Room No.', required: true, list: true, width: 90 },
      { key: 'beds', type: 'number', labelZh: '床位数', labelEn: 'Beds', required: true, list: true, width: 80 },
      { key: 'gender', type: 'select', labelZh: '入住限制', labelEn: 'Gender', required: true, list: true, width: 90,
        options: [{ value: 'any', labelZh: '不限', labelEn: 'Any' }, { value: 'male', labelZh: '男', labelEn: 'Male' }, { value: 'female', labelZh: '女', labelEn: 'Female' }] },
      { key: 'monthlyRate', type: 'number', labelZh: '每床月租', labelEn: 'Monthly Rate / Bed', list: true, width: 110 },
      { key: 'currency', type: 'ref', ref: 'currency', labelZh: '币种', labelEn: 'Currency', required: true, list: true, width: 80 },
      { key: 'deptId', type: 'ref', ref: 'dept', labelZh: '管理部门', labelEn: 'Managing Dept', list: true, width: 150 },
      { key: 'remark', type: 'textarea', labelZh: '备注', labelEn: 'Remark' },
    ],
    schema: z.object({
      building: str(60).min(1), roomNo: str(20).min(1), beds: z.coerce.number().int().min(1).max(100).optional(), gender: z.enum(['any', 'male', 'female']).optional(),
      monthlyRate: z.coerce.number().min(0).max(1e9).optional(), currency: z.string().trim().toUpperCase().length(3).optional(), deptId: optId, remark: opt(500),
    }),
  },
  {
    // 合同类型(合同商法):合同发起第一栏的类型清单。所属模块留空 = 通用类型(所有公司都显示);
    // 填了模块的,公司开通该模块才显示。栏目组决定合同表单弹出哪些专属栏目
    key: 'contract-type', model: 'contractType', idField: 'id', nameZh: '合同类型', nameEn: 'Contract Types', managePerm: 'legal:template:manage', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
    searchFields: ['code', 'nameZh', 'nameEn'], orderBy: { sort: 'asc' }, matchKey: ['code'],
    fields: [
      { key: 'code', type: 'text', labelZh: '编码', labelEn: 'Code', required: true, list: true, width: 150, immutable: true },
      { key: 'nameZh', type: 'text', labelZh: '名称', labelEn: 'Name (ZH)', required: true, list: true, width: 220, translateTo: 'nameEn' },
      { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true, list: true, width: 220 },
      { key: 'category', type: 'select', labelZh: '大类', labelEn: 'Category', required: true, list: true, width: 100, options: CONTRACT_CATEGORIES },
      { key: 'hasAmount', type: 'boolean', labelZh: '默认涉及金额', labelEn: 'Has amount by default', list: true, width: 110 },
      { key: 'profile', type: 'select', labelZh: '专属栏目组', labelEn: 'Field profile', required: true, list: true, width: 120, options: CONTRACT_PROFILES },
      { key: 'module', type: 'select', labelZh: '所属业务模块(留空 = 通用)', labelEn: 'Module (blank = common)', list: true, width: 150,
        options: BIZ_MODULES.map((m) => ({ value: m.key, labelZh: m.nameZh, labelEn: m.nameEn })) },
      { key: 'businessDocType', type: 'select', labelZh: '审批后生成的业务单', labelEn: 'Business document after approval', width: 160, options: CONTRACT_BIZ_DOCS },
      { key: 'sort', type: 'number', labelZh: '排序', labelEn: 'Sort', list: true, width: 70 },
      { key: 'remark', type: 'textarea', labelZh: '说明', labelEn: 'Remark' },
    ],
    schema: z.object({
      code: codeField, nameZh: str(100).min(1), nameEn: str(100).min(1),
      category: z.enum(['income', 'expense', 'none']).optional(), hasAmount: z.coerce.boolean().optional(),
      profile: z.enum(CONTRACT_PROFILES.map((o) => o.value) as [string, ...string[]]).optional(),
      module: z.enum(MODULE_KEYS as [string, ...string[]]).nullish().transform((v) => v || null),
      businessDocType: z.enum(CONTRACT_BIZ_DOCS.map((o) => o.value) as [string, ...string[]]).nullish().transform((v) => v || null),
      sort: z.coerce.number().int().min(0).max(9999).optional(), remark: opt(500),
    }),
  },
  {
    // 当地科目映射:集团统一科目 → 各国当地法定科目表(出当地报表 / 报送时用)
    key: 'account-map', model: 'accountMap', idField: 'id', nameZh: '当地科目映射', nameEn: 'Local chart mapping', managePerm: 'finance:settings', manageByPermOnly: true,
    activeField: { key: 'isActive', activeValue: true, inactiveValue: false }, alwaysActive: true,
    searchFields: ['chart', 'accountCode', 'localCode', 'localName'], orderBy: { accountCode: 'asc' }, matchKey: ['chart', 'accountCode'],
    fields: [
      { key: 'chart', type: 'text', labelZh: '当地科目表', labelEn: 'Local chart', required: true, list: true, width: 120 },
      { key: 'accountCode', type: 'text', labelZh: '本系统科目', labelEn: 'GL Account', required: true, list: true, width: 120 },
      { key: 'localCode', type: 'text', labelZh: '当地科目代码', labelEn: 'Local code', required: true, list: true, width: 120 },
      { key: 'localName', type: 'text', labelZh: '当地科目名称', labelEn: 'Local name', required: true, list: true },
      { key: 'remark', type: 'text', labelZh: '备注', labelEn: 'Remark', list: true },
    ],
    schema: z.object({
      chart: str(40).min(1), accountCode: z.string().trim().min(1).max(40).regex(/^[0-9.]+$/, 'digits and dots'),
      localCode: str(40).min(1), localName: str(200).min(1), remark: opt(200),
    }),
  },
];

export function entityByKey(key: string) {
  return ENTITIES.find((e) => e.key === key);
}
