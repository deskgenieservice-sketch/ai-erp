// ============================================================
// 工程收尾闭环:竣工结算、质保金退还、成本预算
//   竣工结算单:从已审批的主合同 / 分包合同下推;审定结算金额与已计量(结算)累计的差额一次性调整收入 / 成本与质保金,
//              审批通过后锁合同(不能再计量 / 结算 / 变更),并写入质保期满日
//   质保金退还单:合同累计扣留 + 竣工结算调整 − 已退还 = 余额;退还后由收款 / 付款单实际收付
//   成本预算:按成本科目(5401.0x)编制,审批通过后成为项目当前预算,同时更新项目目标成本
// 对上(业主)与对下(分包)各用同一张表、两个 DocDef,靠 fixed.contractKind 区分(照变更签证的写法)
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, FieldMeta, SectionMeta } from '../docengine/doc-def';
import { assertProjectActive } from '../docengine/contract-code';

type Db = Prisma.TransactionClient;
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const num = (v: unknown) => Number(v ?? 0);
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const money = z.coerce.number().min(0).max(1e13).default(0);

const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '合同与金额', titleEn: 'Contract & Amounts' },
];
const ENG_GROUP = { code: 'engineering', nameZh: '海外工程部', nameEn: 'Overseas Engineering', color: '#fa8c16' };
const app = (icon: string, color: string, sort: number) => ({ category: 'engineering', icon, color, sort });
const LIVE = ['approved', 'approving'];

// ---------------- 合同类别(对上 / 对下)共用逻辑 ----------------

export type CloseKind = 'main' | 'sub';
export const CLOSE_KINDS = {
  main: { model: 'mainContract', partnerKey: 'clientId', ref: 'doc:main_contract', docType: 'main_contract' },
  sub: { model: 'subContract', partnerKey: 'subcontractorId', ref: 'doc:sub_contract', docType: 'sub_contract' },
} as const;

export interface CloseContract {
  id: string; status: string; projectId: string; currency: string; rate: Prisma.Decimal; totalAmount: Prisma.Decimal; retentionRate: Prisma.Decimal;
  contractCode: string | null; contractNo: string | null; ownerId: string; createdById: string; docNo: string;
  finalSettledAt: Date | null; warrantyEndDate: Date | null; finalAmount: Prisma.Decimal | null; retentionReleased: Prisma.Decimal;
  clientId?: string; subcontractorId?: string;
}
interface ContractDelegate { findUnique(a: object): Promise<CloseContract | null>; update(a: object): Promise<unknown> }
const contractDelegate = (db: Db, kind: CloseKind) => db[CLOSE_KINDS[kind].model] as unknown as ContractDelegate;
export const partnerOf = (kind: CloseKind, c: CloseContract) => String((c as unknown as Record<string, unknown>)[CLOSE_KINDS[kind].partnerKey] ?? '');

/** 取合同;不存在抛错 */
async function contractOf(db: Db, kind: CloseKind, id: unknown): Promise<CloseContract> {
  const c = id ? await contractDelegate(db, kind).findUnique({ where: { id: String(id) } }) : null;
  if (!c) throw new BizException('eng.closeContract');
  return c;
}

export interface RetentionPosition {
  /** 已审批计量 / 对下结算累计(业主计量按签认金额,与凭证同口径) */
  measured: Prisma.Decimal;
  /** 累计已扣留质保金(业主计量按签认金额折算,与凭证同口径) */
  held: Prisma.Decimal;
  /** 竣工结算调整额(已审批竣工结算单的质保金调整,可为负) */
  adjust: Prisma.Decimal;
  released: Prisma.Decimal;
  balance: Prisma.Decimal;
}

/** 按合同批量取计量 / 结算累计、扣留质保金、竣工结算调整;质保金余额 = 扣留 + 调整 − 已退还 */
export async function retentionPositions(db: Db, kind: CloseKind, contracts: Pick<CloseContract, 'id' | 'retentionReleased'>[]): Promise<Map<string, RetentionPosition>> {
  const ids = contracts.map((c) => c.id);
  const acc = new Map<string, { measured: Prisma.Decimal; held: Prisma.Decimal; adjust: Prisma.Decimal }>(ids.map((id) => [id, { measured: D(0), held: D(0), adjust: D(0) }]));
  if (ids.length) {
    if (kind === 'main') {
      const rows = await db.ownerMeasurement.findMany({ where: { contractId: { in: ids }, status: 'approved' }, select: { contractId: true, totalAmount: true, retentionAmount: true, confirmedAmount: true } });
      for (const m of rows) {
        const x = acc.get(m.contractId)!;
        const total = m.confirmedAmount ?? m.totalAmount;
        // 业主签认后质保金按签认金额折算(与 posting.ts owner_measurement 同口径)
        const held = m.confirmedAmount !== null && m.totalAmount.gt(0) ? m.retentionAmount.mul(m.confirmedAmount).div(m.totalAmount).toDecimalPlaces(2) : m.retentionAmount;
        x.measured = x.measured.add(total);
        x.held = x.held.add(held);
      }
    } else {
      const rows = await db.subSettlement.findMany({ where: { contractId: { in: ids }, status: 'approved' }, select: { contractId: true, totalAmount: true, retentionAmount: true } });
      for (const s of rows) {
        const x = acc.get(s.contractId)!;
        x.measured = x.measured.add(s.totalAmount);
        x.held = x.held.add(s.retentionAmount);
      }
    }
    const fs = await db.finalSettlement.findMany({ where: { contractKind: kind, contractId: { in: ids }, status: 'approved' }, select: { contractId: true, retentionAdjust: true } });
    for (const f of fs) acc.get(f.contractId)!.adjust = acc.get(f.contractId)!.adjust.add(f.retentionAdjust);
  }
  return new Map(contracts.map((c) => {
    const x = acc.get(c.id)!;
    return [c.id, { ...x, released: c.retentionReleased, balance: x.held.add(x.adjust).sub(c.retentionReleased) }];
  }));
}

/** 合同已竣工结算(或正在竣工结算审批)时,不能再计量 / 结算 / 变更 */
export async function assertNotSettled(db: Db, kind: CloseKind, contractId: unknown) {
  if (!contractId) return;
  const c = await contractDelegate(db, kind).findUnique({ where: { id: String(contractId) } });
  if (c?.finalSettledAt) throw new BizException('eng.contractSettled');
  if (await db.finalSettlement.count({ where: { contractKind: kind, contractId: String(contractId), status: 'approving' } })) throw new BizException('eng.contractSettling');
}

/** 合同必须已审批,且单据上的项目、币种与合同一致 */
function assertContractMatch(c: CloseContract, d: DocRecord) {
  if (c.status !== 'approved' || c.projectId !== d.projectId) throw new BizException('eng.closeContract');
  if (c.currency !== d.currency) throw new BizException('eng.closeCurrency', 400, { currency: c.currency });
}

// ---------------- 竣工结算单 ----------------

function finalSettlementDef(kind: CloseKind): DocDef {
  const isMain = kind === 'main';
  const k = CLOSE_KINDS[kind];
  const ro = (key: string, zh: string, en: string, type: FieldMeta['type'], extra: Partial<FieldMeta> = {}): FieldMeta => ({ key, labelZh: zh, labelEn: en, type, readonly: true, section: 'biz', ...extra });
  return {
    code: isMain ? 'final_settlement' : 'sub_final_settlement',
    nameZh: isMain ? '竣工结算单' : '分包竣工结算单', nameEn: isMain ? 'Final Settlement' : 'Subcontract Final Settlement',
    prefix: isMain ? 'JS' : 'FJ', perm: isMain ? 'eng:fs' : 'eng:sfs',
    model: 'finalSettlement', fixed: { contractKind: kind }, sections: SECTIONS, amountFromHeader: true,
    amountLabel: { zh: '审定结算金额', en: 'Final Settlement Amount' },
    fields: [
      isMain
        ? { key: 'contractId', labelZh: '主合同', labelEn: 'Main Contract', type: 'ref', ref: 'doc:main_contract', readonly: true, section: 'basic' }
        : { key: 'contractId', labelZh: '分包合同', labelEn: 'Subcontract', type: 'ref', ref: 'doc:sub_contract', readonly: true, section: 'basic' },
      { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic', list: true },
      isMain
        ? { key: 'partnerId', labelZh: '业主', labelEn: 'Client', type: 'ref', ref: 'partner', readonly: true, section: 'basic', list: true }
        : { key: 'partnerId', labelZh: '分包商', labelEn: 'Subcontractor', type: 'ref', ref: 'partner', readonly: true, section: 'basic', list: true },
      ro('contractAmount', '合同现额(含已批变更)', 'Contract Value (incl. variations)', 'money'),
      ro('measuredAmount', isMain ? '已审批计量累计' : '已审批结算累计', isMain ? 'Measured to Date' : 'Settled to Date', 'money'),
      // 审定结算金额 = 单据金额(上面「金额」栏填写),审批流金额条件按它走
      // 表单上「金额」栏已更名为「审定结算金额」,这里只供列表显示
      ro('finalAmount', '审定结算金额', 'Final Settlement Amount', 'money', { list: true, hidden: true }),
      ro('adjustAmount', '结算调整(审定 − 已计量,可为负)', 'Adjustment (final − measured)', 'money', { list: true }),
      ro('retentionRate', '质保金比例(%)', 'Retention (%)', 'number', { precision: 2 }),
      ro('retentionTotal', '审定金额应扣质保金', 'Retention on Final Amount', 'money'),
      ro('retentionHeld', '已扣留质保金', 'Retention Held to Date', 'money'),
      ro('retentionAdjust', '质保金调整(可为负)', 'Retention Adjustment', 'money'),
      { key: 'warrantyEndDate', labelZh: '质保期满日', labelEn: 'Warranty End Date', type: 'date', required: true, section: 'biz', list: true },
    ],
    headerSchema: z.object({ contractId: z.string().min(1).max(40), projectId: z.string().min(1).max(40), warrantyEndDate: optDate }),
    title: (d) => `${isMain ? '竣工结算' : '分包竣工结算'} ${d.docNo ?? ''}`.trim(),
    // 数字全部由服务端按合同重算:审定金额 = 单据金额,差额 = 审定 − 已计量,质保金按合同比例对审定金额重算后与已扣留比
    computeHeader: async (db, h, total) => {
      if (!h.contractId) return {};
      const c = await contractOf(db, kind, h.contractId);
      const pos = (await retentionPositions(db, kind, [c])).get(c.id)!;
      const retentionTotal = total.mul(c.retentionRate).div(100).toDecimalPlaces(2);
      return {
        projectId: c.projectId, partnerId: partnerOf(kind, c), contractAmount: c.totalAmount, measuredAmount: pos.measured,
        finalAmount: total, adjustAmount: total.sub(pos.measured), retentionRate: c.retentionRate,
        retentionTotal, retentionHeld: pos.held, retentionAdjust: retentionTotal.sub(pos.held),
      };
    },
    validate: async (db, d) => {
      const c = await contractOf(db, kind, d.contractId);
      assertContractMatch(c, d);
      await assertProjectActive(db, d.projectId);
      // 锁合同行:两张竣工结算单 / 结算与计量同时提交时串行校验
      await lockRow(db, k.model, c.id);
      const dup = await db.finalSettlement.findFirst({ where: { contractKind: kind, contractId: c.id, status: { in: LIVE }, id: { not: d.id } }, select: { docNo: true } });
      if (dup) throw new BizException('eng.fsDuplicate', 400, { docNo: dup.docNo });
      const pending = isMain
        ? await db.ownerMeasurement.count({ where: { contractId: c.id, status: 'approving' } })
        : await db.subSettlement.count({ where: { contractId: c.id, status: 'approving' } });
      if (pending) throw new BizException('eng.fsPending', 400, { n: pending });
      // 保存之后合同的计量 / 结算又变了:数字已过期,要求重新保存
      const pos = (await retentionPositions(db, kind, [c])).get(c.id)!;
      if (!pos.measured.equals(D(d.measuredAmount)) || !pos.held.equals(D(d.retentionHeld))) throw new BizException('eng.fsStale');
    },
    onApproved: async (db, d) => {
      await contractDelegate(db, kind).update({ where: { id: String(d.contractId) }, data: { finalSettledAt: new Date(), warrantyEndDate: d.warrantyEndDate as Date, finalAmount: D(d.totalAmount) } });
    },
    app: app('SafetyCertificateOutlined', isMain ? '#cf1322' : '#d4380d', isMain ? 8 : 9),
    launchGroup: ENG_GROUP,
  };
}

export const finalSettlement = finalSettlementDef('main');
export const subFinalSettlement = finalSettlementDef('sub');

// ---------------- 质保金退还单 ----------------

function retentionReleaseDef(kind: CloseKind): DocDef {
  const isMain = kind === 'main';
  const k = CLOSE_KINDS[kind];
  const target = isMain ? 'receipt' : 'payment';
  return {
    code: isMain ? 'retention_release' : 'sub_retention_release',
    nameZh: isMain ? '收回业主质保金' : '退还分包质保金', nameEn: isMain ? 'Retention Recovery (Client)' : 'Retention Release (Subcontractor)',
    prefix: isMain ? 'ZB' : 'ZF', perm: isMain ? 'eng:rr' : 'eng:srr',
    model: 'retentionRelease', fixed: { contractKind: kind }, sections: SECTIONS, amountFromHeader: true,
    amountLabel: { zh: '本次退还金额', en: 'Amount Released' },
    fields: [
      isMain
        ? { key: 'contractId', labelZh: '主合同', labelEn: 'Main Contract', type: 'ref', ref: 'doc:main_contract', readonly: true, section: 'basic' }
        : { key: 'contractId', labelZh: '分包合同', labelEn: 'Subcontract', type: 'ref', ref: 'doc:sub_contract', readonly: true, section: 'basic' },
      { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic', list: true },
      isMain
        ? { key: 'partnerId', labelZh: '业主', labelEn: 'Client', type: 'ref', ref: 'partner', readonly: true, section: 'basic', list: true }
        : { key: 'partnerId', labelZh: '分包商', labelEn: 'Subcontractor', type: 'ref', ref: 'partner', readonly: true, section: 'basic', list: true },
      { key: 'retentionBalance', labelZh: '质保金余额', labelEn: 'Retention Balance', type: 'money', readonly: true, section: 'biz', list: true },
      { key: 'warrantyEndDate', labelZh: '质保期满日', labelEn: 'Warranty End Date', type: 'date', readonly: true, section: 'biz', list: true },
      { key: 'reason', labelZh: '退还事由', labelEn: 'Reason', type: 'textarea', required: true, section: 'biz', span: 24 },
      { key: 'settledAmount', labelZh: isMain ? '已收款' : '已付款', labelEn: isMain ? 'Received' : 'Paid', type: 'money', readonly: true, section: 'biz' },
    ],
    headerSchema: z.object({ contractId: z.string().min(1).max(40), projectId: z.string().min(1).max(40), reason: z.string().trim().min(1).max(1000) }),
    title: (d) => `${isMain ? '收回业主质保金' : '退还分包质保金'} ${d.docNo ?? ''}`.trim(),
    computeHeader: async (db, h) => {
      if (!h.contractId) return {};
      const c = await contractOf(db, kind, h.contractId);
      const pos = (await retentionPositions(db, kind, [c])).get(c.id)!;
      return { projectId: c.projectId, partnerId: partnerOf(kind, c), retentionBalance: pos.balance, warrantyEndDate: c.warrantyEndDate };
    },
    validate: async (db, d) => {
      const c = await contractOf(db, kind, d.contractId);
      assertContractMatch(c, d);
      // 锁合同行后重算余额,防止两张退还单同时审批都读到同一个余额
      await lockRow(db, k.model, c.id);
      const fresh = await contractOf(db, kind, c.id);
      const pos = (await retentionPositions(db, kind, [fresh])).get(c.id)!;
      const amt = D(d.totalAmount);
      if (amt.lte(0) || amt.gt(pos.balance)) throw new BizException('eng.rrOverBalance', 400, { left: pos.balance.toString() });
    },
    onApproved: async (db, d) => {
      await contractDelegate(db, kind).update({ where: { id: String(d.contractId) }, data: { retentionReleased: { increment: D(d.totalAmount) } } });
    },
    progress: (d) => [{ labelZh: isMain ? '收款进度' : '付款进度', labelEn: isMain ? 'Collected' : 'Paid', done: num(d.settledAmount), total: num(d.totalAmount) }],
    pushTo: [{
      target, labelZh: isMain ? '生成收款单' : '生成付款单', labelEn: isMain ? 'Create Receipt' : 'Create Payment',
      map: (d) => ({
        header: { partnerId: d.partnerId, sourceType: isMain ? 'retention_release' : 'sub_retention_release', sourceId: d.id, totalAmount: num(d.totalAmount) - num(d.settledAmount) },
        lines: [],
      }),
    }],
    app: app('UnlockOutlined', isMain ? '#389e0d' : '#08979c', isMain ? 10 : 11),
    launchGroup: ENG_GROUP,
  };
}

export const retentionRelease = retentionReleaseDef('main');
export const subRetentionRelease = retentionReleaseDef('sub');

// ---------------- 成本预算 ----------------

/** 成本项 = 种子科目表里 5401(合同履约成本)下的末级科目;值存科目编码 */
export const COST_ITEMS = [
  { code: '5401.01', zh: '合同履约成本-分包成本', en: 'Contract cost - subcontract' },
  { code: '5401.02', zh: '合同履约成本-其他直接费', en: 'Contract cost - other direct' },
  { code: '5401.03', zh: '合同履约成本-材料费', en: 'Contract cost - materials' },
  { code: '5401.04', zh: '合同履约成本-折旧及机械使用费', en: 'Contract cost - depreciation & plant' },
  { code: '5401.05', zh: '合同履约成本-人工费', en: 'Contract cost - labour' },
] as const;

export const costBudget: DocDef = {
  code: 'cost_budget', nameZh: '成本预算', nameEn: 'Cost Budget', prefix: 'YS', perm: 'eng:cb',
  model: 'costBudget', lineModel: 'costBudgetLine', sections: [SECTIONS[0], { key: 'biz', titleZh: '预算合计', titleEn: 'Budget Total' }], plainLines: true,
  linesTitle: { titleZh: '预算明细(按成本项)', titleEn: 'Budget Lines (by cost item)' },
  fields: [
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'version', labelZh: '预算版本', labelEn: 'Version', type: 'text', section: 'basic', list: true },
    { key: 'isActive', labelZh: '当前成本预算', labelEn: 'Current Budget', type: 'boolean', readonly: true, section: 'basic', list: true },
  ],
  lineColumns: [
    { key: 'costItem', labelZh: '成本项', labelEn: 'Cost Item', type: 'select', required: true, width: 260, options: COST_ITEMS.map((c) => ({ value: c.code, labelZh: `${c.code} ${c.zh}`, labelEn: `${c.code} ${c.en}` })) },
    { key: 'budgetAmount', labelZh: '预算金额', labelEn: 'Budget Amount', type: 'money', width: 160, aliases: ['预算', '金额'] },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 220 },
  ],
  headerSchema: z.object({ projectId: z.string().min(1).max(40), version: optStr(60) }),
  lineSchema: z.object({ costItem: z.enum(COST_ITEMS.map((c) => c.code) as [string, ...string[]]), budgetAmount: money, remark: optStr(200) }),
  // 单据金额 = 各成本项预算之和(审批流金额条件按它走)
  computeHeader: async (_db, _h, _t, lines) => ({ totalAmount: lines.reduce((s, l) => s.add(D(l.budgetAmount)), D(0)) }),
  title: (d) => `成本预算 ${d.version ?? ''}`.trim(),
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    const items = (d.lines ?? []).map((l) => String(l.costItem));
    const dup = items.find((m, i) => items.indexOf(m) !== i);
    if (dup) throw new BizException('eng.cbDupItem', 400, { item: dup });
    if (D(d.totalAmount).lte(0)) throw new BizException('eng.cbEmpty');
  },
  // 审批通过:同项目其他版本失效,本版成为当前预算;项目目标成本改为本版本位币合计(项目看板口径统一)
  onApproved: async (db, d) => {
    await db.costBudget.updateMany({ where: { projectId: String(d.projectId), id: { not: d.id } }, data: { isActive: false } });
    await db.costBudget.update({ where: { id: d.id }, data: { isActive: true } });
    await db.project.update({ where: { id: String(d.projectId) }, data: { targetCost: D(d.baseAmount) } });
  },
  app: app('PieChartOutlined', '#722ed1', 12),
  launchGroup: ENG_GROUP,
};

export const CLOSEOUT_DEFS = [finalSettlement, subFinalSettlement, retentionRelease, subRetentionRelease, costBudget];
