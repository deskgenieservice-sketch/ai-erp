// 工程模块的基础资料:劳务班组、机械设备(由工程模块自己注册,通用基础资料不再内置)
import { z } from 'zod';
import { registerCodeRule } from '../../core/code-rules';
import { codeField, opt, optId, registerEntity, str } from '../masterdata/entities';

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

// 编码规则(sort 保持在默认规则里原有的位置)
registerCodeRule({ key: 'laborTeam', nameZh: '劳务班组编码', nameEn: 'Labour team code', prefix: 'LT', datePart: 'none', seqWidth: 3 }, 45);
registerCodeRule({ key: 'equipment', nameZh: '机械设备编码', nameEn: 'Equipment code', prefix: 'EQ', datePart: 'none', seqWidth: 3 }, 46);

registerEntity({
  // 工程资源:劳务班组(只到班组与人数,不做工人花名册)
  key: 'labor-team', model: 'laborTeam', autoCode: 'laborTeam', idField: 'id', nameZh: '劳务班组', nameEn: 'Labour Teams', managePerm: 'eng:settings', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  refType: 'laborTeam',
  lookup: (db) => db.laborTeam.findMany({
    where: { isActive: true }, orderBy: { code: 'asc' },
    select: { id: true, code: true, nameZh: true, nameEn: true, projectId: true, partnerId: true, dailyRate: true, currency: true },
  }),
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
});

registerEntity({
  // 工程资源:机械设备(自有 / 租赁)
  key: 'equipment', model: 'equipment', autoCode: 'equipment', idField: 'id', nameZh: '机械设备', nameEn: 'Equipment', managePerm: 'eng:settings', manageByPermOnly: true,
  activeField: { key: 'isActive', activeValue: true, inactiveValue: false },
  refType: 'equipment',
  lookup: (db) => db.equipment.findMany({
    where: { isActive: true }, orderBy: { code: 'asc' },
    select: { id: true, code: true, nameZh: true, nameEn: true, model: true, ownership: true, ownerPartnerId: true, rateUnit: true, rate: true, currency: true, projectId: true, status: true },
  }),
  searchFields: ['code', 'nameZh', 'nameEn', 'model'], orderBy: { code: 'asc' },
  fields: [
    { key: 'code', type: 'text', labelZh: '设备编码', labelEn: 'Code', autoCodeHint: true, list: true, width: 120 },
    { key: 'nameZh', type: 'text', labelZh: '中文名称', labelEn: 'Name (ZH)', required: true, list: true, translateTo: 'nameEn' },
    { key: 'nameEn', type: 'text', labelZh: '英文名称', labelEn: 'Name (EN)', required: true },
    { key: 'model', type: 'text', labelZh: '规格型号', labelEn: 'Model', list: true, width: 130 },
    { key: 'ownership', type: 'select', labelZh: '自有 / 租赁', labelEn: 'Own / Rented', required: true, list: true, width: 100, options: OWNERSHIP },
    { key: 'fixedAssetId', type: 'ref', ref: 'fixedAsset', labelZh: '关联固定资产(自有)', labelEn: 'Fixed Asset (own)' },
    { key: 'vehicleId', type: 'ref', ref: 'vehicle', labelZh: '关联车辆档案(运输车 / 工程车)', labelEn: 'Linked Vehicle (transport / site vehicle)' },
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
    ownership: z.enum(['own', 'rented']).optional(), fixedAssetId: optId, vehicleId: optId, ownerPartnerId: optId,
    rateUnit: z.enum(['hour', 'shift', 'day', 'month']).optional(), rate: z.coerce.number().min(0).max(1e9).optional(),
    currency: z.string().trim().toUpperCase().length(3).optional(), projectId: optId,
    status: z.enum(['idle', 'working', 'repair', 'exit']).optional(), remark: opt(500),
  }),
});
