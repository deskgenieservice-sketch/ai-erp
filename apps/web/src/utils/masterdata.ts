// 基础数据缓存:同一会话只拉一次(P1 加"刷新缓存"与按需失效)
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Named } from './format';
import { pickName } from './format';
import dayjs from 'dayjs';

export interface Currency extends Named { code: string; symbol: string | null; rateToBase: string; isBase: boolean }
/** 可报销的会计科目(报销 / 业务支付的费用科目) */
export interface ExpenseAccount extends Named { code: string; parentCode: string | null; isLeaf: boolean; auxDept: boolean; auxProject: boolean }
export interface Project extends Named { id: string; code: string; kind: string }
export interface Org extends Named { id: string; code: string; type: string; parentId: string | null }
export interface UserLite extends Named { id: string; username: string; deptId: string | null; position: string | null }
/** 岗位(单据引用 ref:'position',值为岗位 id) */
export interface PositionLite extends Named { id: string; code: string; deptId: string; isActive: boolean }
export interface Partner extends Named { id: string; code: string; kinds: string[]; country: string | null; bankName?: string | null; bankAccount?: string | null; riskLevel?: string | null }
export interface ItemLite extends Named { id: string; code: string; spec: string | null; uom: string; hsCode: string | null; salesTaxCode?: string | null; purchaseTaxCode?: string | null }
export interface Warehouse extends Named { id: string; code: string; location: string | null }
/** 劳务班组(单据引用 ref:'laborTeam') */
export interface LaborTeamLite extends Named { id: string; code: string; projectId: string | null; partnerId: string | null; dailyRate: string; currency: string }
/** 机械设备(单据引用 ref:'equipment') */
export interface EquipmentLite extends Named { id: string; code: string; model: string | null; ownership: 'own' | 'rented'; ownerPartnerId: string | null; rateUnit: string; rate: string; currency: string; projectId: string | null; status: string }
export interface TaxCodeLite extends Named { id: string; code: string; jurisdiction: string; kind: string; rate: string; glAccountCode: string; effectiveFrom?: string | null; effectiveTo?: string | null }
/** 门店(单据引用 store) */
export interface StoreLite extends Named { id: string; code: string; kind: string; deptId: string; warehouseId: string | null; projectId: string; consume: string }
/** 收款渠道(日结 / 储值) */
export interface PaymentChannelLite extends Named { id: string; code: string; kind: 'cash' | 'card' | 'transfer' | 'mobile' | 'credit' | 'prepaid'; feeRate: string }
/** 车辆(单据引用 vehicle):车牌、车型、载重、自有 / 外协、默认司机 */
export interface VehicleLite extends Named { id: string; code: string; plateNo: string; vehicleType: string; capacity: string | null; ownership: 'own' | 'hired'; ownerPartnerId: string | null; driverId: string | null; deptId: string; status: string; odometer: string }
/** 客房房型(夜审日报引用 roomType) */
export interface RoomTypeLite extends Named { id: string; storeId: string; code: string; roomCount: number }
/** 宿舍房间(入住登记引用 dormRoom) */
export interface DormRoomLite { id: string; building: string; roomNo: string; beds: number; gender: string; monthlyRate: string; currency: string }
/** 合同类型(合同审批单第一栏引用 contractType,值为编码);module 为空 = 通用类型 */
export interface ContractTypeLite extends Named { code: string; category: 'income' | 'expense' | 'none'; module: string | null; hasAmount: boolean; profile: string; businessDocType: string | null; sort: number }
/** 现行合同范本(合同审批单引用 contractTemplate),带最新文件 */
export interface ContractTemplateLite extends Named { id: string; contractTypeCode: string; language: string; version: string; file: { id: string; fileName: string } | null }
/** 会员(带余额) */
export interface MemberLite extends Named { id: string; code: string; phone: string | null; currency: string; balance: string }
export interface BankAccountLite extends Named { id: string; code: string; kind: 'bank' | 'cash'; bankName: string | null; accountNo: string | null; currency: string }

export interface Masterdata {
  currencies: Currency[]; expenseAccounts: ExpenseAccount[]; projects: Project[]; orgs: Org[]; users: UserLite[];
  partners: Partner[]; positions: PositionLite[]; items: ItemLite[]; warehouses: Warehouse[]; bankAccounts: BankAccountLite[]; taxCodes: TaxCodeLite[];
  laborTeams: LaborTeamLite[]; equipments: EquipmentLite[];
  stores: StoreLite[]; paymentChannels: PaymentChannelLite[]; members: MemberLite[];
  vehicles: VehicleLite[]; roomTypes: RoomTypeLite[]; dormRooms: DormRoomLite[];
  contractTypes: ContractTypeLite[]; contractTemplates: ContractTemplateLite[];
}

let cache: Promise<Masterdata> | null = null;

function load(): Promise<Masterdata> {
  cache ??= Promise.all([
    api<Currency[]>('/masterdata/currencies'),
    api<ExpenseAccount[]>('/masterdata/expense-accounts'),
    api<Project[]>('/masterdata/projects'),
    api<Org[]>('/masterdata/orgs'),
    api<UserLite[]>('/masterdata/users'),
    api<Partner[]>('/masterdata/partners'),
    api<PositionLite[]>('/iam/positions').then((l) => l.filter((p) => p.isActive)),
    api<ItemLite[]>('/masterdata/items'),
    api<Warehouse[]>('/masterdata/warehouses'),
    api<BankAccountLite[]>('/masterdata/bank-accounts'),
    api<TaxCodeLite[]>('/masterdata/tax-codes'),
    api<LaborTeamLite[]>('/masterdata/labor-teams'),
    api<EquipmentLite[]>('/masterdata/equipments'),
    api<StoreLite[]>('/masterdata/stores'),
    api<PaymentChannelLite[]>('/masterdata/payment-channels'),
    api<MemberLite[]>('/masterdata/members'),
    api<VehicleLite[]>('/masterdata/vehicles'),
    api<RoomTypeLite[]>('/masterdata/room-types'),
    api<DormRoomLite[]>('/masterdata/dorm-rooms'),
    api<ContractTypeLite[]>('/contracts/types'),
    api<ContractTemplateLite[]>('/contracts/templates/active'),
  ]).then(([currencies, expenseAccounts, projects, orgs, users, partners, positions, items, warehouses, bankAccounts, taxCodes, laborTeams, equipments, stores, paymentChannels, members, vehicles, roomTypes, dormRooms, contractTypes, contractTemplates]) => ({ currencies, expenseAccounts, projects, orgs, users, partners, positions, items, warehouses, bankAccounts, taxCodes, laborTeams, equipments, stores, paymentChannels, members, vehicles, roomTypes, dormRooms, contractTypes, contractTemplates }))
    .catch((e) => { cache = null; throw e; });
  return cache;
}

/** 主数据维护后调用,下次使用时重新拉取 */
export function invalidateMasterdata() {
  cache = null;
}

/** 费用科目按项目核算(如合同履约成本各明细):单据上须选项目,提交时后端同样校验 */
export function accountNeedsProject(md: Masterdata | undefined, code: string | null | undefined): boolean {
  return !!code && !!md?.expenseAccounts.find((a) => a.code === code)?.auxProject;
}

/**
 * 单据详情 / 列表随数据带回的引用名称(id → 编码与名称)。基础数据缓存只含启用项,
 * 老单据引用了已停用的往来单位、仓库等时,refLabel 找不到就用这里的名称兜底,不露出内部 id
 */
export type RefName = { code?: string; nameZh: string; nameEn: string };
const refNameMemo = new Map<string, RefName>();

export function rememberRefNames(names: Record<string, RefName> | null | undefined) {
  for (const [id, x] of Object.entries(names ?? {})) refNameMemo.set(id, x);
}

/** 停用项(不在下拉选项里)的显示名;找不到返回 undefined */
export function memoRefName(id: unknown): string | undefined {
  const x = id ? refNameMemo.get(String(id)) : undefined;
  return x && `${x.code && !x.nameZh.startsWith(x.code) ? `${x.code} ` : ''}${pickName(x)}`;
}

/** 车辆显示:车牌 + 名称(名称就是车牌时只显示一次) */
export function vehicleLabel(v: { plateNo: string; nameZh: string; nameEn: string }) {
  const name = pickName(v);
  return name && name !== v.plateNo ? `${v.plateNo} ${name}` : v.plateNo;
}

/** 引用字段 id → 显示名 */
export function refLabel(md: Masterdata | undefined, ref: string | undefined, id: unknown): string {
  const label = refLabelRaw(md, ref, id);
  return label && label === String(id) ? memoRefName(id) ?? label : label;
}

function refLabelRaw(md: Masterdata | undefined, ref: string | undefined, id: unknown): string {
  if (!md || !ref || !id) return '';
  const key = String(id);
  const find = <T extends { id: string }>(list: T[]) => list.find((x) => x.id === key);
  const named = (x?: { nameZh: string; nameEn: string; code?: string }) => (x ? `${x.code ? `${x.code} ` : ''}${pickName(x)}` : key);
  switch (ref) {
    case 'partner': return named(find(md.partners));
    case 'item': return named(find(md.items));
    case 'project': return named(find(md.projects));
    case 'warehouse': return named(find(md.warehouses));
    case 'laborTeam': return named(find(md.laborTeams));
    case 'equipment': return named(find(md.equipments));
    case 'store': return named(find(md.stores));
    case 'paymentChannel': return named(find(md.paymentChannels));
    case 'member': return named(find(md.members));
    case 'vehicle': { const v = find(md.vehicles); return v ? vehicleLabel(v) : key; }
    case 'roomType': return named(find(md.roomTypes));
    case 'dormRoom': { const r = find(md.dormRooms); return r ? `${r.building} ${r.roomNo}` : key; }
    case 'contractType': return pickName(md.contractTypes.find((x) => x.code === key)) || key;
    case 'contractTemplate': { const x = find(md.contractTemplates); return x ? `${pickName(x)} ${x.version}` : key; }
    case 'budgetAccount':
    case 'expenseAccount': { const a = md.expenseAccounts.find((x) => x.code === key); return a ? `${a.code} ${pickName(a)}` : key; }
    case 'taxCode': { const c = md.taxCodes.find((x) => x.code === key); return c ? `${c.code} ${pickName(c)}` : key; }
    case 'bankAccount': { const b = find(md.bankAccounts); return b ? `${named(b)} · ${b.currency}` : key; }
    case 'position': { const p = find(md.positions); return p ? `${pickName(p)} · ${pickName(md.orgs.find((o) => o.id === p.deptId))}` : key; }
    case 'dept': return pickName(find(md.orgs)) || key;
    case 'company': return pickName(find(md.orgs)) || key;
    case 'user': return pickName(find(md.users)) || key;
    case 'currency': { const c = md.currencies.find((x) => x.code === key); return c ? `${c.code}-${pickName(c)}` : key; }
    default: return key;
  }
}

export interface FxRate { code: string; rate: string; source: 'daily' | 'default'; effectiveDate: string | null }

/** 取某日的日期字符串:兼容 dayjs、'YYYY-MM-DD'、ISO 时间;无效时用今天 */
function toDay(date: unknown): string {
  const d = date && typeof (date as { format?: unknown }).format === 'function'
    ? (date as { format: (f: string) => string }).format('YYYY-MM-DD')
    : String(date ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : dayjs().format('YYYY-MM-DD');
}

/**
 * 某日各币种汇率(日期汇率表,查不到用币种默认汇率),录入时预览本位币金额用;
 * 保存时服务端按同一规则重算,以服务端为准。
 */
export function useFxRates(date: unknown) {
  const day = toDay(date);
  const [rates, setRates] = useState<Map<string, FxRate>>();
  useEffect(() => {
    let alive = true;
    api<FxRate[]>('/masterdata/fx-rates', { query: { date: day } })
      .then((list) => { if (alive) setRates(new Map(list.map((r) => [r.code, r]))); })
      .catch(() => {});
    return () => { alive = false; };
  }, [day]);
  return rates;
}

export function useMasterdata() {
  const [md, setMd] = useState<Masterdata>();
  useEffect(() => { load().then(setMd).catch(() => {}); }, []);
  return md;
}

/**
 * 选人下拉的标签:「张三 (zhangsan) · 海外工程部」。人多了会重名,靠账号区分;部门帮助辨认。
 * 只用于选择器和需要区分人的地方;普通显示姓名仍用 pickName。
 */
export function userLabel(u: { nameZh: string; nameEn: string; username?: string; deptId?: string | null } | null | undefined, md?: Masterdata): string {
  if (!u) return '';
  const dept = u.deptId && md ? md.orgs.find((o) => o.id === u.deptId) : undefined;
  return `${pickName(u)}${u.username ? ` (${u.username})` : ''}${dept ? ` · ${pickName(dept)}` : ''}`;
}
