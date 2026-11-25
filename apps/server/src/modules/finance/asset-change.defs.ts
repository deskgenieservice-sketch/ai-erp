// ============================================================
// 资产变更单(从固定资产卡片下推):追加原值 / 调整使用年限 / 调整残值率 / 计提减值 / 调拨(部门、项目、保管人、存放地点)
// 一张单可同时变更多项;留空的项目表示不变。部分处置不能与项目调拨同单;减值转回需财务设置 allowImpairmentReversal(IFRS)。
// 规则(未来适用法,见 assets.ts):
//   - 生效期间必须晚于已计提折旧的最后期间,也晚于该资产已审批变更的生效期间(严格递增)
//   - 同一资产同时只能有一张在途(审批中)变更单
//   - 新使用月数须大于生效前已提月数;减值不得超过生效前净值;已处置资产不能变更
// 审批通过:回写卡片的 部门 / 项目 / 保管人 / 存放地点(原值、年限、残值率保持入账值,由分段计算体现),生成凭证(asset_change 规则)
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { companyOfOrg, differentCompanies } from '../../core/books';
import { DocDef, DocRecord } from '../docengine/doc-def';
import { accumTo, addMonths, costAt, impairmentTo, monthsDoneTo, netAt, withChanges } from './assets';

type Db = Prisma.TransactionClient;
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const ym = (d: Date) => d.toISOString().slice(0, 7);

/** 已计提折旧的最后期间(有未作废的折旧凭证) */
async function lastDepPeriod(db: Db) {
  const v = await db.voucher.findFirst({ where: { sourceType: 'depreciation', status: { not: 'void' } }, orderBy: { sourceId: 'desc' }, select: { sourceId: true } });
  return v?.sourceId ?? null;
}

async function loadAsset(db: Db, id: unknown) {
  const raw = await db.fixedAsset.findUnique({ where: { id: String(id) } });
  if (!raw) throw new BizException('common.notFound', 404);
  const [a] = await withChanges(db, [raw]);
  return a;
}

export const assetChange: DocDef = {
  code: 'asset_change', nameZh: '资产变更单', nameEn: 'Asset Change', prefix: 'ZB', perm: 'finance:asset',
  model: 'assetChange',
  sections: [
    { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
    { key: 'value', titleZh: '价值变更', titleEn: 'Value Changes' },
    { key: 'move', titleZh: '调拨', titleEn: 'Transfer' },
    { key: 'before', titleZh: '变更前(生效前一期末)', titleEn: 'Before (end of prior period)' },
  ],
  fields: [
    { key: 'assetId', labelZh: '资产卡片', labelEn: 'Asset', type: 'ref', ref: 'doc:fixed_asset', readonly: true, required: true, section: 'basic', list: true },
    { key: 'effectivePeriod', labelZh: '生效期间(YYYY-MM)', labelEn: 'Effective Period (YYYY-MM)', type: 'text', required: true, section: 'basic', list: true },
    { key: 'reason', labelZh: '变更原因', labelEn: 'Reason', type: 'textarea', required: true, section: 'basic', span: 24 },
    { key: 'addCost', labelZh: '追加原值(改扩建 / 追加投资)', labelEn: 'Additional Cost', type: 'number', precision: 2, section: 'value', list: true },
    { key: 'fundingSource', labelZh: '追加资金来源', labelEn: 'Funding', type: 'select', section: 'value', options: [
      { value: 'bank', labelZh: '银行付款', labelEn: 'Bank' }, { value: 'payable', labelZh: '应付(其他应付款)', labelEn: 'On credit' },
    ] },
    { key: 'partnerId', labelZh: '供应商(应付时必填)', labelEn: 'Supplier (on credit)', type: 'ref', ref: 'partner', section: 'value' },
    { key: 'newUsefulLifeMonths', labelZh: '新使用月数(总月数,空 = 不变)', labelEn: 'New Useful Life (total months)', type: 'number', precision: 0, section: 'value' },
    { key: 'newSalvageRate', labelZh: '新净残值率 %(空 = 不变)', labelEn: 'New Salvage Rate %', type: 'number', precision: 2, section: 'value' },
    { key: 'reduceCostBase', labelZh: '原值调减 / 部分处置(本位币)', labelEn: 'Cost Reduction / Partial Disposal (base)', type: 'number', precision: 2, section: 'value' },
    { key: 'impairmentReversal', labelZh: '减值转回(本位币,需财务设置允许)', labelEn: 'Impairment Reversal (base, if allowed)', type: 'number', precision: 2, section: 'value' },
    { key: 'impairment', labelZh: '本次计提减值(本位币)', labelEn: 'Impairment (base currency)', type: 'number', precision: 2, section: 'value', list: true },
    { key: 'toDeptId', labelZh: '调入部门(空 = 不变)', labelEn: 'New Department', type: 'ref', ref: 'dept', section: 'move' },
    { key: 'toProjectId', labelZh: '调入项目', labelEn: 'New Project', type: 'ref', ref: 'project', section: 'move' },
    { key: 'clearProject', labelZh: '调回公司(清空项目)', labelEn: 'Move back to company (no project)', type: 'boolean', section: 'move' },
    { key: 'toOwnerId', labelZh: '新保管人', labelEn: 'New Custodian', type: 'ref', ref: 'user', section: 'move' },
    { key: 'toLocation', labelZh: '新存放地点', labelEn: 'New Location', type: 'text', section: 'move' },
    { key: 'costBefore', labelZh: '原值', labelEn: 'Cost', type: 'money', readonly: true, section: 'before' },
    { key: 'accumBefore', labelZh: '累计折旧', labelEn: 'Accum. Depreciation', type: 'money', readonly: true, section: 'before' },
    { key: 'impairBefore', labelZh: '减值准备', labelEn: 'Impairment Provision', type: 'money', readonly: true, section: 'before' },
    { key: 'netBefore', labelZh: '净值', labelEn: 'Net Book Value', type: 'money', readonly: true, section: 'before' },
    { key: 'monthsDoneBefore', labelZh: '已提月数', labelEn: 'Months Depreciated', type: 'number', readonly: true, precision: 0, section: 'before' },
  ],
  headerSchema: z.object({
    assetId: z.string().min(1).max(40),
    effectivePeriod: period,
    reason: z.string().trim().min(1).max(500),
    addCost: z.coerce.number().min(0).max(1e12).default(0),
    fundingSource: z.enum(['bank', 'payable']).nullish().transform((v) => v || 'bank'),
    partnerId: optId,
    newUsefulLifeMonths: z.coerce.number().int().min(1).max(1200).nullish().transform((v) => v ?? null),
    newSalvageRate: z.coerce.number().min(0).max(100).nullish().transform((v) => v ?? null),
    impairment: z.coerce.number().min(0).max(1e12).default(0),
    reduceCostBase: z.coerce.number().min(0).max(1e12).default(0),
    impairmentReversal: z.coerce.number().min(0).max(1e12).default(0),
    toDeptId: optId, toProjectId: optId, clearProject: z.coerce.boolean().default(false), toOwnerId: optId, toLocation: optStr(100),
  }),
  title: (d) => `资产变更 ${String(d.reason ?? '').slice(0, 30)}`,
  // 变更前快照 + 本位币追加额;from* 记录当前卡片归属,审批时再刷新一次
  computeHeader: async (db, h) => {
    const a = await loadAsset(db, h.assetId);
    const before = addMonths(String(h.effectivePeriod), -1);
    const done = monthsDoneTo(a, before);
    const toProjectId = h.clearProject ? null : (h.toProjectId ?? a.projectId);
    return {
      costBefore: costAt(a, before), accumBefore: accumTo(a, before), impairBefore: impairmentTo(a, before), netBefore: netAt(a, before),
      monthsDoneBefore: done,
      addCostBase: new Prisma.Decimal(String(h.addCost ?? 0)).mul(new Prisma.Decimal(String(h.rate ?? 1))).toDecimalPlaces(2),
      fromDeptId: a.deptId, fromProjectId: a.projectId, fromOwnerId: a.ownerId, fromLocation: a.location,
      toProjectId: h.clearProject ? null : h.toProjectId,
      projectChanged: toProjectId !== a.projectId,
    };
  },
  validate: async (db, d) => {
    const a = await loadAsset(db, d.assetId);
    if (a.status !== 'approved') throw new BizException('asset.notInService');
    const E = String(d.effectivePeriod);
    if (a.disposalDate) throw new BizException('asset.disposed');
    // 资产是公司(法人)的,跨公司调拨要按处置 + 对方入账办理(两边本位币 / 帐套可能都不同)
    if (d.toDeptId && d.toDeptId !== a.deptId && differentCompanies(await companyOfOrg(db, a.deptId), await companyOfOrg(db, String(d.toDeptId)))) throw new BizException('asset.crossCompany');
    const lastDep = await lastDepPeriod(db);
    if (lastDep && E <= lastDep) throw new BizException('asset.effectiveTooEarly', 400, { last: lastDep });
    const lastChange = a.changes[a.changes.length - 1];
    if (lastChange && E <= lastChange.effectivePeriod) throw new BizException('asset.effectiveTooEarly', 400, { last: lastChange.effectivePeriod });
    if (E < ym(a.docDate)) throw new BizException('asset.effectiveTooEarly', 400, { last: ym(a.docDate) });
    const pending = await db.assetChange.findFirst({ where: { assetId: a.id, status: 'approving', id: { not: d.id } }, select: { docNo: true } });
    if (pending) throw new BizException('asset.changePending', 400, { doc: pending.docNo });
    const addCost = Number(d.addCost ?? 0), impairment = Number(d.impairment ?? 0);
    if (addCost > 0 && d.fundingSource === 'payable' && !d.partnerId) throw new BizException('finance.assetPartner');
    if (d.newUsefulLifeMonths !== null && d.newUsefulLifeMonths !== undefined && Number(d.newUsefulLifeMonths) <= Number(d.monthsDoneBefore ?? 0)) {
      throw new BizException('asset.lifeTooShort', 400, { done: Number(d.monthsDoneBefore ?? 0) });
    }
    if (impairment > Number(d.netBefore ?? 0) + Number(d.addCostBase ?? 0) + 0.005) throw new BizException('asset.impairmentOverNet', 400, { net: Number(d.netBefore ?? 0) });
    const reduce = Number(d.reduceCostBase ?? 0), reversal = Number(d.impairmentReversal ?? 0);
    if (reduce > 0) {
      // 部分处置不能等于全部原值(全部处置走卡片「处置」),也不与项目调拨同单办理(分录归属会混淆)
      if (reduce >= Number(d.costBefore ?? 0) - 0.005) throw new BizException('asset.reduceOverCost', 400, { cost: Number(d.costBefore ?? 0) });
      if (d.projectChanged) throw new BizException('asset.reduceWithTransfer');
    }
    if (reversal > 0) {
      const fin = await db.setting.findUnique({ where: { key: 'finance' } });
      if (!((fin?.value ?? {}) as { allowImpairmentReversal?: boolean }).allowImpairmentReversal) throw new BizException('asset.reversalNotAllowed');
      if (reversal > Number(d.impairBefore ?? 0) + 0.005) throw new BizException('asset.reversalOverProvision', 400, { provision: Number(d.impairBefore ?? 0) });
      if (impairment > 0) throw new BizException('asset.reversalWithImpairment');
    }
    const changed = reduce > 0 || reversal > 0 || addCost > 0 || impairment > 0 || d.newUsefulLifeMonths != null || d.newSalvageRate != null
      || (d.toDeptId && d.toDeptId !== a.deptId) || d.projectChanged || (d.toOwnerId && d.toOwnerId !== a.ownerId) || (d.toLocation && d.toLocation !== a.location);
    if (!changed) throw new BizException('asset.nothingChanged');
  },
  onApproved: async (db, d) => {
    const a = await db.fixedAsset.findUnique({ where: { id: String(d.assetId) } });
    if (!a || a.disposalDate) throw new BizException('asset.disposed');
    // 审批时刷新「变更前」归属快照(提交后卡片可能被其他变更改过),再把新归属回写卡片
    const projectChanged = d.clearProject ? a.projectId !== null : !!d.toProjectId && d.toProjectId !== a.projectId;
    await db.assetChange.update({
      where: { id: d.id },
      data: { fromDeptId: a.deptId, fromProjectId: a.projectId, fromOwnerId: a.ownerId, fromLocation: a.location, projectChanged },
    });
    await db.fixedAsset.update({
      where: { id: a.id },
      data: {
        ...(d.toDeptId ? { deptId: String(d.toDeptId) } : {}),
        ...(projectChanged ? { projectId: d.clearProject ? null : String(d.toProjectId) } : {}),
        ...(d.toOwnerId ? { ownerId: String(d.toOwnerId) } : {}),
        ...(d.toLocation ? { location: String(d.toLocation) } : {}),
      },
    });
  },
  defaults: () => ({ fundingSource: 'bank', addCost: 0, impairment: 0, reduceCostBase: 0, impairmentReversal: 0 }),
  app: { category: 'finance', icon: 'SwapOutlined', color: '#2f54eb', sort: 7 },
  launchGroup: { code: 'finance', nameZh: '财务部', nameEn: 'Finance', color: '#13c2c2' },
};

/** 固定资产卡片下推变更单(在 finance.defs.ts 的 fixedAsset.pushTo 里引用) */
export const assetChangePush = {
  target: 'asset_change', labelZh: '资产变更 / 调拨 / 减值', labelEn: 'Change / Transfer / Impair',
  map: (d: DocRecord) => {
    const now = new Date();
    const next = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return { header: { assetId: d.id, effectivePeriod: next, fundingSource: 'bank', addCost: 0, impairment: 0 }, lines: [] };
  },
};
