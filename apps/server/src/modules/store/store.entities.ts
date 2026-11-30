// 门店运营底座的基础资料:门店、收款渠道、会员(由门店模块自己注册,通用基础资料不再内置)
import { z } from 'zod';
import { registerCodeRule } from '../../core/code-rules';
import { codeField, opt, optId, registerEntity, str } from '../masterdata/entities';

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

// 编码规则(sort 保持在默认规则里原有的位置)
registerCodeRule({ key: 'store', nameZh: '门店编码', nameEn: 'Store code', prefix: 'ST', datePart: 'none', seqWidth: 3 }, 47);
registerCodeRule({ key: 'member', nameZh: '会员号', nameEn: 'Member number', prefix: 'VIP', datePart: 'yyyy', seqWidth: 5 }, 48);

registerEntity({
  // 门店运营底座:门店 / 站点(零售门店、餐厅、酒店、车队)
  key: 'store', model: 'store', autoCode: 'store', idField: 'id', nameZh: '门店', nameEn: 'Stores', managePerm: 'store:settings', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  refType: 'store',
  lookup: (db) => db.store.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } }),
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
});

registerEntity({
  // 收款渠道:清算科目 + 手续费率;挂账记应收、会员储值冲合同负债,这两类不填科目
  key: 'payment-channel', model: 'paymentChannel', idField: 'id', nameZh: '收款渠道', nameEn: 'Payment Channels', managePerm: 'store:settings', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  refType: 'paymentChannel',
  lookup: (db) => db.paymentChannel.findMany({ where: { isActive: true }, orderBy: [{ sort: 'asc' }, { code: 'asc' }], select: { id: true, code: true, nameZh: true, nameEn: true, kind: true, feeRate: true } }),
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
});

registerEntity({
  // 会员:余额只由储值单 / 日结单变动,这里只读
  key: 'member', model: 'member', autoCode: 'member', idField: 'id', nameZh: '会员', nameEn: 'Members', managePerm: 'store:member:manage', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  refType: 'member',
  // ponytail: 一次性全量返回,会员上万后改为按手机号 / 会员号搜索
  lookup: (db) => db.member.findMany({ where: { isActive: true }, orderBy: { code: 'asc' }, select: { id: true, code: true, nameZh: true, nameEn: true, phone: true, currency: true, balance: true } }),
  // 会员英文名可不填,取中文名
  validate: (data) => { if ('nameZh' in data && !data.nameEn) data.nameEn = data.nameZh; },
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
});
