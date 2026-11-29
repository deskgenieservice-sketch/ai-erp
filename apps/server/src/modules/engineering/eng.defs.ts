// ============================================================
// 工程项目单据定义(通用单据引擎配置)
// 业务链:
//   项目立项 ──审批通过──▶ 生成项目档案
//   投标报价 ──下推──▶ 主合同(工程量清单 BOQ)──下推──▶ 业主计量单 ──下推──▶ 收款单(按应收净额)
//                          └──下推──▶ 变更签证单(审批通过回写主合同清单与合同额)
//   分包合同 ──下推──▶ 对下结算单 ──下推──▶ 付款单(按应付净额)
//      └──下推──▶ 分包变更签证(审批通过回写分包合同清单与合同额)
//   材料需用计划(限额)──下推──▶ 采购申请;领料累计不得超过已审批计划量
//   工程领料单 ──审批通过──▶ 仓库出库(移动加权平均),成本计入项目 ──下推──▶ 退料单(按原出库单价退回,冲减成本)
//   进度计划 ──审批通过成为当前计划──下推──▶ 进度填报(回写任务累计完成 %)
// 过账:业主计量单审批 → 主合同清单「累计已计量」+;对下结算单审批 → 分包清单「累计已结算」+
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { companyCurrency, deptCurrency } from '../../core/books';
import { currentCompanyId } from '../../core/request-context';
import { lockRow } from '../../core/row-lock';
import { generateCode } from '../../core/code-rules';
import { companyOfDept } from '../../core/org';
import { DocDef, DocRecord, FieldMeta, PushTarget, SectionMeta } from '../docengine/doc-def';
import { issueCost, lockStock, stockBalance, unitCostOf } from '../trade/stock-cost';
import { allocate, returnToBatches } from '../trade/stock-batches';
import { ATT, BID_RESULT_STAGE, contractAttachments, INSPECT_STAGE, ISSUE_STAGE, LEAVE_BACK_STAGE, OWNER_CONFIRM_STAGE, OWNER_REPLY_STAGE, PAY_ATTACHMENTS, PAY_STAGE, POA_ISSUE_STAGE, POD_STAGE, RECEIVE_FUND_STAGE, SIGN_STAGE, SUB_CONFIRM_STAGE, TRIP_BACK_STAGE, TRIP_READY_STAGE } from '../docengine/stage-kits';
import { withContractNature } from '../docengine/contract-kit';
import { assertProjectActive, assignContractCode, CONTRACT_CODE_FIELD } from '../docengine/contract-code';
import { SITE_DEFS } from './site.defs';
import { RESOURCE_DEFS } from './resources.defs';
import { businessPlan } from './bizplan.defs';
import { assertNotSettled, CLOSEOUT_DEFS, CloseKind } from './closeout.defs';
import { parsePreds, summaryCodes } from './gantt-io';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const num = (v: unknown) => Number(v ?? 0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const period = z.string().regex(/^\d{4}-\d{2}$/, 'YYYY-MM');
const pct = z.coerce.number().min(0).max(100);

const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '合同与金额', titleEn: 'Contract & Amounts' },
];
const MI_SECTIONS: SectionMeta[] = [SECTIONS[0], { key: 'biz', titleZh: '领料与成本', titleEn: 'Issue & Cost' }];
const PLAN_SECTIONS: SectionMeta[] = [SECTIONS[0], { key: 'biz', titleZh: '计划与完成情况', titleEn: 'Plan & Progress' }];
const ENG_GROUP = { code: 'engineering', nameZh: '海外工程部', nameEn: 'Overseas Engineering', color: '#fa8c16' };
const app = (icon: string, color: string, sort: number) => ({ category: 'engineering', icon, color, sort });

const CONTRACT_MODES = [
  { value: 'EPC', labelZh: 'EPC 总承包', labelEn: 'EPC' },
  { value: 'GC', labelZh: '施工总承包', labelEn: 'General Contracting' },
  { value: 'SPECIALTY', labelZh: '专业分包', labelEn: 'Specialty Subcontract' },
  { value: 'DB', labelZh: '设计施工', labelEn: 'Design & Build' },
];

// ---------------- 工程量清单(BOQ)明细 ----------------

function boqColumns(extra: FieldMeta[] = []): FieldMeta[] {
  return [
    { key: 'boqCode', labelZh: '清单编码', labelEn: 'Item', type: 'text', width: 110, aliases: ['编码', '项目编码', '序号', 'Item No', 'Ref', 'Code', 'BOQ Code', 'No'] },
    { key: 'name', labelZh: '项目名称', labelEn: 'Description', type: 'text', required: true, width: 240, aliases: ['名称', '清单名称', '分项名称', '工作内容', 'Item Description', 'Work Item', 'Particulars'] },
    { key: 'unit', labelZh: '单位', labelEn: 'Unit', type: 'text', required: true, width: 80, aliases: ['计量单位', 'Units', 'UOM', 'U/M'] },
    ...extra,
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ];
}
/** 合同清单列:章节 + 清单编码 / 名称 / 项目特征 / 单位 + 量价 + 说明(章节与项目特征只在合同上,计量 / 结算不带) */
function boqSectionColumns(extra: FieldMeta[] = []): FieldMeta[] {
  const cols = boqColumns(extra);
  const at = cols.findIndex((c) => c.key === 'name') + 1;
  return [
    { key: 'section', labelZh: '章节', labelEn: 'Bill / Section', type: 'text', width: 160, aliases: ['分部', '分部工程', '章', 'Bill', 'Section', 'Bill No'] },
    ...cols.slice(0, at),
    { key: 'spec', labelZh: '项目特征', labelEn: 'Specification', type: 'text', width: 200, aliases: ['项目特征描述', '规格', '特征', 'Spec', 'Specification'] },
    ...cols.slice(at),
  ];
}

const qtyPriceAmount = (qtyLabel: [string, string] = ['工程量', 'Qty']): FieldMeta[] => [
  { key: 'qty', labelZh: qtyLabel[0], labelEn: qtyLabel[1], type: 'number', required: true, width: 110, precision: 3, aliases: ['工程量', '数量', 'Qty', 'Quantity', 'Quantities'] },
  { key: 'price', labelZh: '综合单价', labelEn: 'Rate', type: 'number', required: true, width: 120, precision: 4, aliases: ['单价', '综合单价(元)', 'Unit Rate', 'Unit Price', 'Price'] },
  { key: 'amount', labelZh: '合价', labelEn: 'Amount', type: 'money', readonly: true, width: 130, aliases: ['金额', '合价(元)', 'Total', 'Total Amount', 'Sum'] },
];

const boqLineSchema = z.object({
  boqCode: optStr(40),
  name: z.string().trim().min(1).max(200),
  unit: z.string().trim().min(1).max(20),
  qty: z.coerce.number().positive().max(1e10),
  price: z.coerce.number().min(0).max(1e10),
  remark: optStr(200),
});
/** 合同清单行:多章节与项目特征(计量 / 结算 / 变更的明细不带这两列) */
const contractLineSchema = boqLineSchema.extend({ section: optStr(200), spec: optStr(500) });
const measureLineSchema = boqLineSchema.extend({ sourceLine: optId, prevQty: z.coerce.number().min(0).default(0) });

/** 从合同清单生成计量/结算明细:带出上期末累计,本期量默认 0 由用户填写 */
function periodLines(lines: DocRecord['lines'], doneField: string) {
  return (lines ?? []).map((l) => ({
    sourceLine: l.id, boqCode: l.boqCode, name: l.name, unit: l.unit,
    prevQty: num(l[doneField]), qty: 0, price: num(l.price),
  }));
}

/** 校验本期量 + 累计量不超过合同清单量 */
async function checkCumulative(
  db: Prisma.TransactionClient, doc: DocRecord, model: 'mainContractLine' | 'subContractLine', doneField: 'measuredQty' | 'settledQty',
) {
  // 同一合同行可能出现在多行:按来源行合计后再比剩余量;来源行必须属于本单引用的合同;加行锁防并发超量
  const want = new Map<string, { qty: Prisma.Decimal; name: string }>();
  for (const l of doc.lines ?? []) {
    if (!l.sourceLine) continue;
    const k = String(l.sourceLine);
    const cur = want.get(k);
    want.set(k, { qty: (cur?.qty ?? D(0)).add(D(l.qty)), name: String(l.name) });
  }
  for (const [lineId, w] of want) {
    await lockRow(db, model, lineId);
    const src = await (db[model] as unknown as { findUnique(a: object): Promise<Record<string, unknown> | null> }).findUnique({ where: { id: lineId } });
    if (!src || (doc.contractId && src.docId !== doc.contractId)) throw new BizException('doc.badSource');
    const left = D(src.qty).sub(D(src[doneField]));
    if (w.qty.gt(left)) throw new BizException('trade.overQty', 400, { item: w.name, left: left.toString() });
  }
}

/** 按合同质保金比例计算扣款与净额 */
async function retention(db: Prisma.TransactionClient, model: 'mainContract' | 'subContract', contractId: unknown, total: Prisma.Decimal) {
  const c = contractId
    ? await (db[model] as unknown as { findUnique(a: object): Promise<{ retentionRate: Prisma.Decimal } | null> }).findUnique({ where: { id: String(contractId) } })
    : null;
  const retentionAmount = total.mul(c?.retentionRate ?? 0).div(100).toDecimalPlaces(2);
  return { retentionAmount, netAmount: total.sub(retentionAmount) };
}

// ---------------- 项目立项 ----------------

export const projectSetup: DocDef = {
  code: 'project_setup', nameZh: '项目立项', nameEn: 'Project Initiation', prefix: 'PS', perm: 'eng:ps',
  model: 'projectSetup', sections: SECTIONS, amountFromHeader: true,
  fields: [
    { key: 'projectCode', labelZh: '项目编码(PJ)', labelEn: 'Project Code (PJ)', type: 'text', readonly: true, section: 'basic', list: true },
    {
      key: 'projectKind', labelZh: '项目类型', labelEn: 'Project Type', type: 'select', required: true, section: 'basic',
      options: [{ value: 'engineering', labelZh: '工程项目', labelEn: 'Engineering' }, { value: 'trade', labelZh: '贸易项目', labelEn: 'Trading' }, { value: 'manufacturing', labelZh: '制造项目', labelEn: 'Manufacturing' }],
    },
    { key: 'projectNameZh', labelZh: '项目名称(中文)', labelEn: 'Project Name (ZH)', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'projectNameEn', labelZh: '项目名称(英文)', labelEn: 'Project Name (EN)', type: 'text', required: true, section: 'basic', span: 12 },
    { key: 'clientId', labelZh: '业主', labelEn: 'Client', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', list: true },
    { key: 'country', labelZh: '国家', labelEn: 'Country', type: 'text', section: 'basic' },
    { key: 'location', labelZh: '项目地点', labelEn: 'Location', type: 'text', section: 'basic' },
    { key: 'contractMode', labelZh: '承包模式', labelEn: 'Contract Mode', type: 'select', options: CONTRACT_MODES, section: 'biz' },
    { key: 'managerId', labelZh: '拟任项目经理', labelEn: 'Project Manager', type: 'ref', ref: 'user', section: 'biz' },
    { key: 'startDate', labelZh: '计划开工', labelEn: 'Planned Start', type: 'date', section: 'biz' },
    { key: 'endDate', labelZh: '计划竣工', labelEn: 'Planned Completion', type: 'date', section: 'biz' },
    { key: 'targetCost', labelZh: '目标成本(本位币)', labelEn: 'Target Cost (Base)', type: 'money', section: 'biz' },
    { key: 'expectedProfit', labelZh: '预计毛利(本位币)', labelEn: 'Expected Gross Profit (Base)', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'expectedMargin', labelZh: '预计毛利率(%)', labelEn: 'Expected Margin (%)', type: 'number', precision: 2, readonly: true, section: 'biz', list: true },
    { key: 'independentBook', labelZh: '独立核算(单独开帐套)', labelEn: 'Separate Ledger', type: 'boolean', section: 'biz' },
    { key: 'projectId', labelZh: '生成的项目档案', labelEn: 'Created Project', type: 'ref', ref: 'project', readonly: true, section: 'biz' },
  ],
  headerSchema: z.object({
    projectKind: z.enum(['engineering', 'trade', 'manufacturing', 'store']).default('engineering'), projectNameZh: z.string().trim().min(1).max(100),
    projectNameEn: z.string().trim().min(1).max(200), clientId: z.string().min(1).max(40), country: optStr(60), location: optStr(200),
    contractMode: optStr(20), managerId: optId, startDate: optDate, endDate: optDate,
    targetCost: z.coerce.number().min(0).nullish().transform((v) => (v === null || v === undefined ? null : v)),
    independentBook: z.coerce.boolean().default(false),
  }),
  // 预计毛利 = 预计合同额 × 汇率 − 目标成本;毛利率 = 毛利 ÷ 本位币合同额(未填目标成本时为空)
  computeHeader: async (_db, h, total) => {
    if (h.targetCost === null || h.targetCost === undefined) return { expectedProfit: null, expectedMargin: null };
    const revenue = total.mul(D(h.rate)).toDecimalPlaces(2);
    const profit = revenue.sub(D(h.targetCost));
    return { expectedProfit: profit, expectedMargin: revenue.gt(0) ? profit.div(revenue).mul(100).toDecimalPlaces(2) : null };
  },
  title: (d) => `${d.projectCode ?? ''} ${d.projectNameZh}`.trim(),
  /**
   * 审批通过:
   *  1. 生成项目编码 PJ + 年份 + 流水,建项目档案(后续所有合同、单据、凭证都挂在这个编码下核算)
   *  2. 勾选独立核算的,开设项目帐套,挂在默认公司帐套下(归集到公司总账)
   */
  onApproved: async (db, d) => {
    const code = await generateCode(db, 'project', d.docDate as Date);
    const project = await db.project.create({
      data: {
        code, nameZh: String(d.projectNameZh), nameEn: String(d.projectNameEn), kind: String(d.projectKind ?? 'engineering'),
        clientId: String(d.clientId), managerId: d.managerId ? String(d.managerId) : null, country: d.country ? String(d.country) : null,
        targetCost: d.targetCost === null || d.targetCost === undefined ? null : D(d.targetCost),
      },
    });
    await db.projectSetup.update({ where: { id: d.id }, data: { projectId: project.id, projectCode: code } });
    // 立项人、拟任项目经理自动成为项目成员(「参与项目」数据范围据此共享项目单据)
    const members = [{ userId: String(d.createdById), role: 'member' }, ...(d.managerId ? [{ userId: String(d.managerId), role: 'manager' }] : [])];
    for (const m of members) {
      await db.projectMember.upsert({
        where: { projectId_userId: { projectId: project.id, userId: m.userId } },
        create: { projectId: project.id, ...m }, update: m.role === 'manager' ? { role: 'manager' } : {},
      });
    }
    if (d.independentBook) {
      // 挂到立项部门所属公司的默认帐套下
      const companyId = await companyOfDept(db, String(d.deptId));
      const parent = (companyId && (await db.accountBook.findFirst({ where: { companyId, type: 'company', isDefault: true } })))
        || (await db.accountBook.findFirst({ where: { isDefault: true }, orderBy: { createdAt: 'asc' } }));
      await db.accountBook.create({
        data: {
          code, nameZh: `${d.projectNameZh}(项目帐套)`, nameEn: `${d.projectNameEn} (Project Ledger)`, type: 'project', entityType: 'project', // 本位币 / 辖区留空 = 继承上级公司帐套
          projectId: project.id, parentId: parent?.id ?? null, companyId: parent?.companyId ?? companyId, startPeriod: (d.docDate as Date).toISOString().slice(0, 7),
        },
      });
    }
  },
  app: app('FlagOutlined', '#f5222d', 1),
  launchGroup: ENG_GROUP,
};

// ---------------- 投标报价 ----------------

export const bid: DocDef = {
  code: 'bid', nameZh: '投标报价', nameEn: 'Bid', prefix: 'BD', perm: 'eng:bid',
  model: 'bid', sections: SECTIONS, amountFromHeader: true,
  fields: [
    { key: 'bidName', labelZh: '投标项目', labelEn: 'Tender', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'clientId', labelZh: '招标人(业主)', labelEn: 'Client', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', list: true },
    { key: 'projectId', labelZh: '关联项目', labelEn: 'Project', type: 'ref', ref: 'project', section: 'basic' },
    { key: 'deadline', labelZh: '截标日期', labelEn: 'Deadline', type: 'date', section: 'biz', list: true },
    { key: 'bidBond', labelZh: '投标保函', labelEn: 'Bid Bond Required', type: 'boolean', section: 'biz', list: true },
    {
      key: 'bondAmount', labelZh: '投标保证金金额', labelEn: 'Bid Bond Amount', type: 'money', section: 'biz',
      showWhen: { field: 'bidBond', equals: true }, requiredWhenShown: true,
    },
    {
      key: 'bidResult', labelZh: '投标结果', labelEn: 'Result', type: 'select', section: 'biz', list: true,
      options: [{ value: 'pending', labelZh: '待开标', labelEn: 'Pending' }, { value: 'won', labelZh: '中标', labelEn: 'Won' }, { value: 'lost', labelZh: '未中标', labelEn: 'Lost' }],
    },
  ],
  headerSchema: z.object({
    bidName: z.string().trim().min(1).max(200), clientId: z.string().min(1).max(40), projectId: optId, deadline: optDate,
    bidBond: z.coerce.boolean().default(false),
    bondAmount: z.coerce.number().min(0).nullish().transform((v) => (v === null || v === undefined ? null : v)), bidResult: optStr(20),
  }),
  // 不需要保函时不保留保证金金额
  computeHeader: async (_db, h) => ({ bondAmount: h.bidBond ? h.bondAmount ?? null : null }),
  /** 需要投标保函时须填保证金金额 */
  validate: async (_db, d) => {
    if (d.bidBond && !(Number(d.bondAmount) > 0)) throw new BizException('eng.bidBondAmount');
  },
  title: (d) => String(d.bidName),
  pushTo: [{
    target: 'main_contract', labelZh: '中标转主合同', labelEn: 'Create Main Contract',
    map: (d) => ({ header: { projectId: d.projectId, clientId: d.clientId }, lines: [] }),
  }],
  stages: [BID_RESULT_STAGE], attachmentTypes: [ATT.bidFile],
  app: app('TrophyOutlined', '#fa8c16', 2),
  launchGroup: { code: 'market', nameZh: '市场开发部', nameEn: 'Business Development', color: '#fa8c16' },
};

// ---------------- 主合同 ----------------

/** 保函:先选是否需要,选「是」再填金额(金额必填);选「否」不保留金额 */
interface BondDef { key: string; amountKey: string; labelZh: string; labelEn: string }
const MAIN_BONDS: BondDef[] = [
  { key: 'advanceBond', amountKey: 'advanceBondAmount', labelZh: '预付款保函', labelEn: 'Advance Payment Guarantee' },
  { key: 'performanceBond', amountKey: 'performanceBondAmount', labelZh: '履约保函', labelEn: 'Performance Bond' },
  { key: 'retentionBond', amountKey: 'retentionBondAmount', labelZh: '质保金保函', labelEn: 'Retention Bond' },
];
const bondFields = (b: BondDef): FieldMeta[] => [
  { key: b.key, labelZh: b.labelZh, labelEn: b.labelEn, type: 'boolean', section: 'biz' },
  { key: b.amountKey, labelZh: `${b.labelZh}金额`, labelEn: `${b.labelEn} Amount`, type: 'money', section: 'biz', showWhen: { field: b.key, equals: true }, requiredWhenShown: true },
];
const optMoney = z.coerce.number().min(0).max(1e13).nullish().transform((v) => (v === null || v === undefined ? null : v));
const bondSchema = (list: BondDef[]) => Object.fromEntries(list.flatMap((b) => [[b.key, z.coerce.boolean().default(false)], [b.amountKey, optMoney]]));
const clearBonds = async (h: Record<string, unknown>, list: BondDef[]) => Object.fromEntries(list.map((b) => [b.amountKey, h[b.key] ? h[b.amountKey] ?? null : null]));
function assertBonds(d: Record<string, unknown>, list: BondDef[]) {
  for (const b of list) if (d[b.key] && !(Number(d[b.amountKey]) > 0)) throw new BizException('eng.bondAmount', 400, { name: b.labelZh });
}

export const mainContract: DocDef = withContractNature({
  code: 'main_contract', nameZh: '主合同', nameEn: 'Main Contract', prefix: 'MC', perm: 'eng:mc',
  model: 'mainContract', lineModel: 'mainContractLine', sections: SECTIONS, customColumns: true, aiReview: 'construction',
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    assertBonds(d, MAIN_BONDS);
  },
  computeHeader: async (_db, h) => clearBonds(h, MAIN_BONDS),
  onApproved: (db, d) => assignContractCode(db, 'mainContract', d),
  fields: [
    { key: 'signedDate', labelZh: '签订日期', labelEn: 'Signed Date', type: 'date', readonly: true, section: 'basic', list: true },
    CONTRACT_CODE_FIELD,
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'clientId', labelZh: '业主', labelEn: 'Client', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', list: true },
    { key: 'contractNo', labelZh: '合同编号', labelEn: 'Contract No.', type: 'text', section: 'basic', list: true },
    { key: 'startDate', labelZh: '开工日期', labelEn: 'Commencement', type: 'date', section: 'biz' },
    { key: 'endDate', labelZh: '竣工日期', labelEn: 'Completion', type: 'date', section: 'biz' },
    { key: 'retentionRate', labelZh: '质保金比例(%)', labelEn: 'Retention (%)', type: 'number', section: 'biz', precision: 2 },
    { key: 'advanceRate', labelZh: '预付款比例(%)', labelEn: 'Advance (%)', type: 'number', section: 'biz', precision: 2 },
    ...MAIN_BONDS.flatMap(bondFields),
  ],
  lineColumns: boqSectionColumns([...qtyPriceAmount(), { key: 'measuredQty', labelZh: '累计已计量', labelEn: 'Measured', type: 'number', readonly: true, width: 110, precision: 3 }]),
  headerSchema: z.object({
    projectId: z.string().min(1).max(40), clientId: z.string().min(1).max(40), contractNo: optStr(60),
    startDate: optDate, endDate: optDate, retentionRate: pct.default(5), advanceRate: pct.default(0), ...bondSchema(MAIN_BONDS),
  }),
  lineSchema: contractLineSchema,
  title: (d) => `主合同 ${d.contractNo ?? ''}`.trim(),
  progress: (d) => [
    { labelZh: '产值进度(已计量金额)', labelEn: 'Measured value', done: (d.lines ?? []).reduce((s, l) => s + num(l.measuredQty) * num(l.price), 0), total: num(d.totalAmount) },
  ],
  pushTo: [{
    target: 'owner_measurement', labelZh: '生成业主计量单', labelEn: 'Create Owner Measurement',
    map: (d) => ({ header: { contractId: d.id, projectId: d.projectId, period: new Date().toISOString().slice(0, 7) }, lines: periodLines(d.lines, 'measuredQty') }),
  }, pushVariation('variation_order', '生成变更签证', 'Create Variation Order'),
  {
    target: 'final_settlement', labelZh: '生成竣工结算单', labelEn: 'Create Final Settlement',
    map: (d) => ({ header: { contractId: d.id, projectId: d.projectId }, lines: [] }),
  }, {
    target: 'retention_release', labelZh: '收回质保金', labelEn: 'Recover Retention',
    map: (d) => ({ header: { contractId: d.id, projectId: d.projectId }, lines: [] }),
  }],
  stages: [SIGN_STAGE], attachmentTypes: contractAttachments(false), pushRequires: 'signed',
  app: app('AuditOutlined', '#1677ff', 3),
  launchGroup: ENG_GROUP,
}, { pricing: true });

// ---------------- 业主计量单 ----------------

export const ownerMeasurement: DocDef = {
  code: 'owner_measurement', nameZh: '业主计量单', nameEn: 'Owner Measurement', prefix: 'OM', perm: 'eng:om',
  model: 'ownerMeasurement', lineModel: 'ownerMeasurementLine', sections: SECTIONS, dropZeroQty: true,
  fields: [
    { key: 'contractId', labelZh: '主合同', labelEn: 'Main Contract', type: 'ref', ref: 'doc:main_contract', readonly: true, section: 'basic' },
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic', list: true },
    { key: 'period', labelZh: '计量期(YYYY-MM)', labelEn: 'Period (YYYY-MM)', type: 'text', required: true, section: 'basic', list: true },
    { key: 'retentionAmount', labelZh: '扣质保金', labelEn: 'Retention', type: 'money', readonly: true, section: 'biz' },
    { key: 'netAmount', labelZh: '应收净额', labelEn: 'Net Receivable', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'receivedAmount', labelZh: '已收款', labelEn: 'Received', type: 'money', readonly: true, section: 'biz' },
  ],
  lineColumns: boqColumns([
    { key: 'prevQty', labelZh: '上期末累计', labelEn: 'Previous', type: 'number', readonly: true, width: 110, precision: 3 },
    ...qtyPriceAmount(['本期计量', 'This Period']),
  ]),
  headerSchema: z.object({ contractId: z.string().min(1).max(40), projectId: z.string().min(1).max(40), period }),
  lineSchema: measureLineSchema,
  computeHeader: (db, h, total) => retention(db, 'mainContract', h.contractId, total),
  title: (d) => `业主计量 ${d.period}`,
  validate: async (db, d) => {
    await assertNotSettled(db, 'main', d.contractId);
    await checkCumulative(db, d, 'mainContractLine', 'measuredQty');
  },
  onApproved: async (db, d) => {
    for (const l of d.lines ?? []) {
      if (l.sourceLine) await db.mainContractLine.update({ where: { id: String(l.sourceLine) }, data: { measuredQty: { increment: D(l.qty) } } });
    }
  },
  progress: (d) => [{ labelZh: '收款进度', labelEn: 'Collected', done: num(d.receivedAmount), total: num(d.netAmount) }],
  pushTo: [{
    target: 'receipt', labelZh: '生成收款单', labelEn: 'Create Receipt',
    map: async (d, db) => {
      const contract = await db.mainContract.findUnique({ where: { id: String(d.contractId) } });
      return {
        header: { partnerId: contract?.clientId ?? null, sourceType: 'owner_measurement', sourceId: d.id, totalAmount: num(d.netAmount) - num(d.receivedAmount) },
        lines: [],
      };
    },
  }],
  stages: [OWNER_CONFIRM_STAGE], attachmentTypes: [ATT.ownerConfirmation], postOn: 'confirmed',
  app: app('CalculatorOutlined', '#722ed1', 5),
  launchGroup: ENG_GROUP,
};

// ---------------- 变更签证单 ----------------

const VO_TYPES = [
  { value: 'design_change', labelZh: '设计变更', labelEn: 'Design Change' },
  { value: 'site_instruction', labelZh: '现场签证', labelEn: 'Site Instruction' },
  { value: 'qty_adjust', labelZh: '工程量调整', labelEn: 'Quantity Adjustment' },
];

const voLineSchema = boqLineSchema.extend({
  sourceLine: optId,
  contractQty: z.coerce.number().min(0).default(0),
  // 变更量可为负(减项);为 0 的行保存时剔除
  qty: z.coerce.number().min(-1e10).max(1e10),
});

type BoqLine = { id: string; docId: string; seq: number; qty: Prisma.Decimal; price: Prisma.Decimal; measuredQty?: Prisma.Decimal; settledQty?: Prisma.Decimal };
type ContractRow = { id: string; status: string; projectId: string; currency: string; rate: Prisma.Decimal };
interface LineDelegate {
  findUnique(a: object): Promise<BoqLine | null>;
  findMany(a: object): Promise<BoqLine[]>;
  update(a: object): Promise<unknown>;
  create(a: object): Promise<unknown>;
  aggregate(a: object): Promise<{ _sum: { amount: Prisma.Decimal | null } }>;
}

/** 变更签证按合同类别区分:主合同(对业主,受累计已计量约束)/ 分包合同(对分包商,受累计已结算约束) */
const VO_KINDS = {
  main: { contract: 'mainContract', line: 'mainContractLine', done: 'measuredQty', doneZh: '累计已计量' },
  sub: { contract: 'subContract', line: 'subContractLine', done: 'settledQty', doneZh: '累计已结算' },
} as const;
type VoKind = keyof typeof VO_KINDS;

const voDb = (db: Prisma.TransactionClient, kind: VoKind) => ({
  contract: db[VO_KINDS[kind].contract] as unknown as { findUnique(a: object): Promise<ContractRow | null>; update(a: object): Promise<unknown> },
  line: db[VO_KINDS[kind].line] as unknown as LineDelegate,
});

/** 变更签证校验:合同已审批、币种一致;调整原清单行须同价且调整后不低于累计已计量/已结算;新增项变更量须为正 */
async function checkVariation(db: Prisma.TransactionClient, d: DocRecord, kind: VoKind) {
  const { contract, line } = voDb(db, kind);
  const c = await contract.findUnique({ where: { id: String(d.contractId) } });
  if (!c || c.status !== 'approved' || c.projectId !== d.projectId) throw new BizException('eng.voContract');
  if (c.currency !== d.currency) throw new BizException('eng.voCurrency', 400, { currency: c.currency });
  await assertNotSettled(db, kind as CloseKind, c.id);
  const doneField = VO_KINDS[kind].done;
  for (const l of d.lines ?? []) {
    if (!l.sourceLine) {
      if (D(l.qty).lte(0)) throw new BizException('eng.voNewItemQty', 400, { item: String(l.name) });
      continue;
    }
    const src = await line.findUnique({ where: { id: String(l.sourceLine) } });
    if (!src || src.docId !== c.id) throw new BizException('eng.voContract');
    if (!D(l.price).equals(src.price)) throw new BizException('eng.voPrice', 400, { item: String(l.name), price: src.price.toString() });
    const done = src[doneField] ?? D(0);
    if (src.qty.add(D(l.qty)).lt(done)) throw new BizException('eng.voBelowMeasured', 400, { item: String(l.name), measured: done.toString(), what: VO_KINDS[kind].doneZh });
  }
}

/** 审批通过:回写合同清单(调整量 / 新增项)并重算合同额,本位币按合同签订时的汇率 */
async function applyVariation(db: Prisma.TransactionClient, d: DocRecord, kind: VoKind) {
  const { contract, line } = voDb(db, kind);
  const c = await contract.findUnique({ where: { id: String(d.contractId) } });
  if (!c) throw new BizException('eng.voContract');
  const existing = await line.findMany({ where: { docId: c.id }, select: { seq: true } });
  let seq = Math.max(0, ...existing.map((l) => l.seq));
  for (const l of d.lines ?? []) {
    if (l.sourceLine) {
      const src = await line.findUnique({ where: { id: String(l.sourceLine) } });
      if (!src) continue;
      const qty = src.qty.add(D(l.qty));
      await line.update({ where: { id: src.id }, data: { qty, amount: qty.mul(src.price).toDecimalPlaces(2) } });
      // 记下审批时的实际变更前合同量(草稿里的值只是下推时的快照)
      await db.variationOrderLine.update({ where: { id: l.id }, data: { contractQty: src.qty } });
    } else {
      await line.create({
        data: {
          docId: c.id, seq: ++seq, boqCode: (l.boqCode as string | null) ?? null, name: String(l.name), unit: String(l.unit),
          qty: D(l.qty), price: D(l.price), amount: D(l.amount), remark: `${d.docNo} 新增`,
        },
      });
    }
  }
  const total = (await line.aggregate({ where: { docId: c.id }, _sum: { amount: true } }))._sum.amount ?? D(0);
  await contract.update({ where: { id: c.id }, data: { totalAmount: total, baseAmount: total.mul(c.rate).toDecimalPlaces(2) } });
}

/** 合同下推变更签证:带出全部清单行(变更量默认 0,保存时只保留填了变更量的行);新增清单项在明细里直接加行 */
function pushVariation(target: string, labelZh: string, labelEn: string): PushTarget {
  return {
    target, labelZh, labelEn,
    map: (d) => ({
      header: { contractId: d.id, projectId: d.projectId, voType: 'design_change', currency: d.currency },
      lines: (d.lines ?? []).map((l) => ({ sourceLine: l.id, boqCode: l.boqCode, name: l.name, unit: l.unit, contractQty: num(l.qty), qty: 0, price: num(l.price) })),
    }),
  };
}

function variationDef(kind: VoKind): DocDef {
  const isMain = kind === 'main';
  return {
    code: isMain ? 'variation_order' : 'sub_variation',
    nameZh: isMain ? '变更签证单' : '分包变更签证', nameEn: isMain ? 'Variation Order' : 'Subcontract Variation',
    prefix: isMain ? 'VO' : 'SV', perm: isMain ? 'eng:vo' : 'eng:svo',
    model: 'variationOrder', lineModel: 'variationOrderLine', fixed: { contractKind: kind }, sections: SECTIONS, dropZeroQty: true,
    fields: [
      isMain
        ? { key: 'contractId', labelZh: '主合同', labelEn: 'Main Contract', type: 'ref', ref: 'doc:main_contract', readonly: true, section: 'basic' }
        : { key: 'contractId', labelZh: '分包合同', labelEn: 'Subcontract', type: 'ref', ref: 'doc:sub_contract', readonly: true, section: 'basic' },
      { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic', list: true },
      { key: 'voType', labelZh: '变更类型', labelEn: 'Type', type: 'select', options: VO_TYPES, required: true, section: 'basic', list: true },
      isMain
        ? { key: 'clientRef', labelZh: '业主批复文号', labelEn: 'Client Approval Ref.', type: 'text', section: 'basic', list: true }
        : { key: 'clientRef', labelZh: '变更确认文号', labelEn: 'Confirmation Ref.', type: 'text', section: 'basic', list: true },
      { key: 'reason', labelZh: '变更原因', labelEn: 'Reason', type: 'textarea', required: true, section: 'biz', span: 24 },
    ],
    lineColumns: boqColumns([
      { key: 'contractQty', labelZh: '变更前合同量', labelEn: 'Contract Qty', type: 'number', readonly: true, width: 110, precision: 3 },
      ...qtyPriceAmount(['变更量(减项为负)', 'Change Qty (− = omit)']),
    ]),
    headerSchema: z.object({
      contractId: z.string().min(1).max(40), projectId: z.string().min(1).max(40),
      voType: z.enum(VO_TYPES.map((t) => t.value) as [string, ...string[]]), clientRef: optStr(60), reason: z.string().trim().min(1).max(1000),
    }),
    lineSchema: voLineSchema,
    title: (d) => `${isMain ? '变更签证' : '分包变更'} ${VO_TYPES.find((t) => t.value === d.voType)?.labelZh ?? ''} ${d.clientRef ?? ''}`.trim(),
    validate: (db, d) => checkVariation(db, d, kind),
    onApproved: (db, d) => applyVariation(db, d, kind),
    stages: [OWNER_REPLY_STAGE], attachmentTypes: [{ key: 'approval', labelZh: isMain ? '业主批复' : '批复文件', labelEn: 'Approval', stage: 'owner_reply' }],
    app: app('DiffOutlined', isMain ? '#eb2f96' : '#9254de', isMain ? 4 : 7),
    launchGroup: ENG_GROUP,
  };
}

export const variationOrder = variationDef('main');
export const subVariation = variationDef('sub');

// ---------------- 分包合同 ----------------

export const subContract: DocDef = withContractNature({
  code: 'sub_contract', nameZh: '分包合同', nameEn: 'Subcontract', prefix: 'SB', perm: 'eng:sub',
  model: 'subContract', lineModel: 'subContractLine', sections: SECTIONS, customColumns: true, aiReview: 'subcontract',
  // 分包商向我方开具的保函(与主合同同一套规则)
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    assertBonds(d, MAIN_BONDS);
  },
  computeHeader: async (_db, h) => clearBonds(h, MAIN_BONDS),
  onApproved: (db, d) => assignContractCode(db, 'subContract', d),
  fields: [
    { key: 'signedDate', labelZh: '签订日期', labelEn: 'Signed Date', type: 'date', readonly: true, section: 'basic', list: true },
    { key: 'endDate', labelZh: '合同到期日', labelEn: 'Expiry Date', type: 'date', section: 'basic' },
    CONTRACT_CODE_FIELD,
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'subcontractorId', labelZh: '分包商', labelEn: 'Subcontractor', type: 'ref', ref: 'partner', refFilter: { kind: 'subcontractor' }, required: true, section: 'basic', list: true },
    { key: 'contractNo', labelZh: '合同编号', labelEn: 'Contract No.', type: 'text', section: 'basic' },
    { key: 'scope', labelZh: '分包范围', labelEn: 'Scope', type: 'text', section: 'biz', span: 12 },
    { key: 'retentionRate', labelZh: '质保金比例(%)', labelEn: 'Retention (%)', type: 'number', section: 'biz', precision: 2 },
    ...MAIN_BONDS.flatMap(bondFields),
  ],
  lineColumns: boqSectionColumns([...qtyPriceAmount(), { key: 'settledQty', labelZh: '累计已结算', labelEn: 'Settled', type: 'number', readonly: true, width: 110, precision: 3 }]),
  headerSchema: z.object({ endDate: optDate,
    projectId: z.string().min(1).max(40), subcontractorId: z.string().min(1).max(40), contractNo: optStr(60), scope: optStr(300),
    retentionRate: pct.default(5), ...bondSchema(MAIN_BONDS),
  }),
  lineSchema: contractLineSchema,
  title: (d) => `分包 ${d.scope ?? d.contractNo ?? ''}`.trim(),
  progress: (d) => [
    { labelZh: '结算进度(金额)', labelEn: 'Settled value', done: (d.lines ?? []).reduce((s, l) => s + num(l.settledQty) * num(l.price), 0), total: num(d.totalAmount) },
  ],
  pushTo: [{
    target: 'sub_settlement', labelZh: '生成对下结算单', labelEn: 'Create Settlement',
    map: (d) => ({
      header: { contractId: d.id, projectId: d.projectId, subcontractorId: d.subcontractorId, period: new Date().toISOString().slice(0, 7) },
      lines: periodLines(d.lines, 'settledQty'),
    }),
  }, pushVariation('sub_variation', '生成分包变更签证', 'Create Subcontract Variation'),
  {
    target: 'sub_final_settlement', labelZh: '生成竣工结算单', labelEn: 'Create Final Settlement',
    map: (d) => ({ header: { contractId: d.id, projectId: d.projectId }, lines: [] }),
  }, {
    target: 'sub_retention_release', labelZh: '退还质保金', labelEn: 'Release Retention',
    map: (d) => ({ header: { contractId: d.id, projectId: d.projectId }, lines: [] }),
  }],
  stages: [SIGN_STAGE], attachmentTypes: contractAttachments(false), pushRequires: 'signed',
  app: app('ReconciliationOutlined', '#13c2c2', 4),
  launchGroup: ENG_GROUP,
}, { pricing: true });

// ---------------- 对下结算单 ----------------

export const subSettlement: DocDef = {
  code: 'sub_settlement', nameZh: '对下结算单', nameEn: 'Subcontract Settlement', prefix: 'SS', perm: 'eng:ss',
  model: 'subSettlement', lineModel: 'subSettlementLine', sections: SECTIONS, dropZeroQty: true,
  fields: [
    { key: 'contractId', labelZh: '分包合同', labelEn: 'Subcontract', type: 'ref', ref: 'doc:sub_contract', readonly: true, section: 'basic' },
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic', list: true },
    { key: 'subcontractorId', labelZh: '分包商', labelEn: 'Subcontractor', type: 'ref', ref: 'partner', required: true, readonly: true, section: 'basic', list: true },
    { key: 'period', labelZh: '结算期(YYYY-MM)', labelEn: 'Period (YYYY-MM)', type: 'text', required: true, section: 'basic', list: true },
    { key: 'retentionAmount', labelZh: '扣质保金', labelEn: 'Retention', type: 'money', readonly: true, section: 'biz' },
    { key: 'netAmount', labelZh: '应付净额', labelEn: 'Net Payable', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'paidAmount', labelZh: '已付款', labelEn: 'Paid', type: 'money', readonly: true, section: 'biz' },
  ],
  lineColumns: boqColumns([
    { key: 'prevQty', labelZh: '上期末累计', labelEn: 'Previous', type: 'number', readonly: true, width: 110, precision: 3 },
    ...qtyPriceAmount(['本期结算', 'This Period']),
  ]),
  headerSchema: z.object({
    contractId: z.string().min(1).max(40), projectId: z.string().min(1).max(40), subcontractorId: z.string().min(1).max(40), period,
  }),
  lineSchema: measureLineSchema,
  computeHeader: (db, h, total) => retention(db, 'subContract', h.contractId, total),
  title: (d) => `对下结算 ${d.period}`,
  validate: async (db, d) => {
    await assertNotSettled(db, 'sub', d.contractId);
    await checkCumulative(db, d, 'subContractLine', 'settledQty');
  },
  onApproved: async (db, d) => {
    for (const l of d.lines ?? []) {
      if (l.sourceLine) await db.subContractLine.update({ where: { id: String(l.sourceLine) }, data: { settledQty: { increment: D(l.qty) } } });
    }
  },
  progress: (d) => [{ labelZh: '付款进度', labelEn: 'Paid', done: num(d.paidAmount), total: num(d.netAmount) }],
  pushTo: [{
    target: 'payment', labelZh: '生成付款单', labelEn: 'Create Payment',
    map: (d) => ({
      header: { partnerId: d.subcontractorId, sourceType: 'sub_settlement', sourceId: d.id, totalAmount: num(d.netAmount) - num(d.paidAmount) },
      lines: [],
    }),
  }],
  stages: [SUB_CONFIRM_STAGE], attachmentTypes: [ATT.subConfirmation],
  app: app('FileDoneOutlined', '#eb2f96', 6),
  launchGroup: ENG_GROUP,
};

// ---------------- 工程领料单 ----------------

/** 校验库存:同一物料多行汇总后与仓库结存比较 */
async function checkStock(db: Prisma.TransactionClient, d: DocRecord) {
  const warehouseId = String(d.warehouseId);
  await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
  const need = new Map<string, Prisma.Decimal>();
  for (const l of d.lines ?? []) need.set(String(l.itemId), (need.get(String(l.itemId)) ?? D(0)).add(D(l.qty)));
  for (const [itemId, qty] of need) {
    const available = (await stockBalance(db, itemId, warehouseId)).qty;
    if (qty.gt(available)) {
      const item = await db.item.findUnique({ where: { id: itemId } });
      throw new BizException('trade.stockShort', 400, { item: item?.nameZh ?? itemId, available: available.toString(), need: qty.toString() });
    }
  }
}

/**
 * 限额领料:项目有已审批的材料需用计划时,每种物料累计领用(扣除退料)不得超过计划量之和;
 * 计划里没有的物料不能领。项目没有任何计划时不限额(兼容未编计划的项目)。
 * 施工部位:计划里该物料有任一带部位的行 = 按部位编制,领料行必须填部位,并按「项目 + 物料 + 部位」
 * 与同部位的计划量比较(累计领用扣退料);计划行都没填部位的物料仍按「项目 + 物料」汇总,不看领料行的部位。
 * 按部位编制的物料,未填部位的计划行不计入任何部位的限额。
 */
async function checkPlanLimit(db: Prisma.TransactionClient, d: DocRecord) {
  const projectId = String(d.projectId);
  const planRows = await db.materialPlanLine.findMany({ where: { doc: { projectId, status: 'approved' } }, select: { itemId: true, part: true, qty: true } });
  if (!planRows.length) return;
  const issuedRows = await db.materialIssueLine.findMany({
    where: { doc: { projectId, status: 'approved' }, docId: { not: d.id } }, select: { itemId: true, part: true, qty: true, returnedQty: true },
  });
  const partOf = (v: unknown) => String(v ?? '').trim();
  const want = new Map<string, Prisma.Decimal>();
  for (const l of d.lines ?? []) {
    const key = `${String(l.itemId)}\u0000${partOf(l.part)}`;
    want.set(key, (want.get(key) ?? D(0)).add(D(l.qty)));
  }
  for (const [key, qty] of want) {
    const [itemId, part] = key.split('\u0000');
    const itemPlans = planRows.filter((p) => p.itemId === itemId);
    const byPart = itemPlans.some((p) => partOf(p.part));
    const itemName = async () => (await db.item.findUnique({ where: { id: itemId } }))?.nameZh ?? itemId;
    if (byPart && !part) throw new BizException('eng.partRequired', 400, { item: await itemName() });
    if (byPart) {
      const planned = itemPlans.filter((p) => partOf(p.part) === part).reduce((t, p) => t.add(p.qty), D(0));
      // 已领用:同物料同部位的已审批领料行,扣已退料
      const used = issuedRows.filter((x) => x.itemId === itemId && partOf(x.part) === part);
      const left = planned.sub(used.reduce((t, r) => t.add(r.qty).sub(r.returnedQty), D(0)));
      if (qty.gt(left)) throw new BizException('eng.partOverPlan', 400, { item: await itemName(), part, left: left.toString() });
      continue;
    }
    const planned = itemPlans.reduce((t, p) => t.add(p.qty), D(0));
    const used = issuedRows.filter((x) => x.itemId === itemId);
    const left = planned.sub(used.reduce((t, r) => t.add(r.qty).sub(r.returnedQty), D(0)));
    if (qty.gt(left)) throw new BizException('eng.miOverPlan', 400, { item: await itemName(), left: left.toString() });
  }
}

export const materialIssue: DocDef = {
  code: 'material_issue', nameZh: '工程领料单', nameEn: 'Material Issue', prefix: 'MI', perm: 'eng:mi',
  model: 'materialIssue', lineModel: 'materialIssueLine', sections: MI_SECTIONS,
  fields: [
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'warehouseId', labelZh: '出库仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', required: true, section: 'basic', list: true },
    { key: 'usage', labelZh: '使用部位 / 用途', labelEn: 'Usage', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'receiverId', labelZh: '领料人', labelEn: 'Received By', type: 'ref', ref: 'user', section: 'biz' },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'qty', labelZh: '领用数量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 3 },
    { key: 'price', labelZh: '出库单价(审批后)', labelEn: 'Unit Cost (on approval)', type: 'number', readonly: true, width: 130, precision: 4 },
    { key: 'amount', labelZh: '出库成本', labelEn: 'Cost', type: 'money', readonly: true, width: 130 },
    { key: 'returnedQty', labelZh: '已退料', labelEn: 'Returned', type: 'number', readonly: true, width: 100, precision: 3 },
    { key: 'part', labelZh: '施工部位', labelEn: 'Part', type: 'text', width: 140 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 200 },
  ],
  headerSchema: z.object({
    projectId: z.string().min(1).max(40), warehouseId: z.string().min(1).max(40), usage: z.string().trim().min(1).max(200), receiverId: optId,
  }),
  // 单价不由填单人决定,审批通过时按移动加权平均回写
  lineSchema: z.object({ itemId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9), price: z.unknown().optional().transform(() => 0), part: optStr(60), remark: optStr(200) }),
  title: (d) => `领料 ${d.usage ?? ''}`.trim(),
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    const baseCode = d.deptId ? await deptCurrency(db, String(d.deptId)) : await companyCurrency(db, currentCompanyId());
    if (d.currency !== baseCode) throw new BizException('eng.miCurrency', 400, { currency: baseCode });
    await checkPlanLimit(db, d);
    await checkStock(db, d);
  },
  /** 审批通过:逐行按移动加权平均出库,回写单价、成本与单据金额(本位币) */
  onApproved: async (db, d) => {
    await checkStock(db, d);
    const warehouseId = String(d.warehouseId);
    let total = D(0);
    for (const l of d.lines ?? []) {
      const qty = D(l.qty);
      const cost = await issueCost(db, String(l.itemId), warehouseId, qty);
      const unit = unitCostOf(cost, qty);
      await db.stockMove.create({
        data: {
          itemId: String(l.itemId), warehouseId, qty: qty.neg(), amount: cost.neg(), unitCost: unit,
          docType: 'material_issue', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
        },
      });
      await db.materialIssueLine.update({ where: { id: l.id }, data: { price: unit, amount: cost } });
      // 批次追溯:按草稿时手工指定的批次,否则先进先出
      await allocate(db, { warehouseId, itemId: String(l.itemId), qty, outDocType: 'material_issue', outDocId: d.id, outDocNo: String(d.docNo), outLineId: l.id });
      total = total.add(cost);
    }
    await db.materialIssue.update({ where: { id: d.id }, data: { totalAmount: total, baseAmount: total } });
  },
  defaults: (u) => ({ receiverId: u.id }),
  pushTo: [{
    target: 'material_return', labelZh: '生成退料单', labelEn: 'Create Material Return',
    map: (d) => ({
      header: { projectId: d.projectId, warehouseId: d.warehouseId, issueId: d.id, currency: d.currency },
      lines: (d.lines ?? [])
        .map((l) => ({ sourceLine: l.id, itemId: l.itemId, qty: num(l.qty) - num(l.returnedQty), price: num(l.price) }))
        .filter((l) => l.qty > 0),
    }),
  }],
  app: app('InboxOutlined', '#faad14', 9),
  launchGroup: ENG_GROUP,
};

// ---------------- 材料需用计划 ----------------

export const materialPlan: DocDef = {
  code: 'material_plan', nameZh: '材料需用计划', nameEn: 'Material Plan', prefix: 'MP', perm: 'eng:mp',
  model: 'materialPlan', lineModel: 'materialPlanLine', sections: MI_SECTIONS,
  fields: [
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'planName', labelZh: '计划名称', labelEn: 'Plan Name', type: 'text', required: true, section: 'basic', span: 12, list: true },
    { key: 'needDate', labelZh: '需用日期', labelEn: 'Need Date', type: 'date', section: 'basic', list: true },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', required: true, width: 220 },
    { key: 'qty', labelZh: '计划需用量', labelEn: 'Planned Qty', type: 'number', required: true, width: 120, precision: 3 },
    { key: 'price', labelZh: '预算单价', labelEn: 'Budget Price', type: 'number', required: true, width: 120, precision: 4 },
    { key: 'amount', labelZh: '预算金额', labelEn: 'Budget', type: 'money', readonly: true, width: 130 },
    { key: 'part', labelZh: '施工部位', labelEn: 'Part', type: 'text', width: 140 },
    { key: 'remark', labelZh: '使用部位 / 说明', labelEn: 'Usage / Remark', type: 'text', width: 200 },
  ],
  headerSchema: z.object({ projectId: z.string().min(1).max(40), planName: z.string().trim().min(1).max(100), needDate: optDate }),
  lineSchema: z.object({ itemId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9), price: z.coerce.number().min(0).max(1e9).default(0), part: optStr(60), remark: optStr(200) }),
  title: (d) => `材料计划 ${d.planName}`,
  validate: (db, d) => assertProjectActive(db, d.projectId),
  pushTo: [{
    target: 'purchase_requisition', labelZh: '生成采购申请', labelEn: 'Create Purchase Requisition',
    map: (d) => ({
      header: { projectId: d.projectId, needDate: d.needDate, sourceId: d.id, reason: `按材料需用计划「${d.planName}」采购`, currency: d.currency },
      lines: (d.lines ?? []).map((l) => ({ itemId: l.itemId, qty: num(l.qty), price: num(l.price), remark: l.remark })),
    }),
  }],
  defaults: () => ({ currency: 'CNY' }),
  app: app('ProfileOutlined', '#faad14', 8),
  launchGroup: ENG_GROUP,
};

// ---------------- 退料单 ----------------

export const materialReturn: DocDef = {
  code: 'material_return', nameZh: '退料单', nameEn: 'Material Return', prefix: 'MR', perm: 'eng:mr',
  model: 'materialReturn', lineModel: 'materialReturnLine', sections: MI_SECTIONS,
  fields: [
    { key: 'issueId', labelZh: '来源领料单', labelEn: 'Source Issue', type: 'ref', ref: 'doc:material_issue', readonly: true, section: 'basic' },
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic', list: true },
    { key: 'warehouseId', labelZh: '退回仓库', labelEn: 'Warehouse', type: 'ref', ref: 'warehouse', required: true, readonly: true, section: 'basic', list: true },
    { key: 'reason', labelZh: '退料原因', labelEn: 'Reason', type: 'text', required: true, section: 'biz', span: 12, list: true },
  ],
  lineColumns: [
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', required: true, readonly: true, width: 220 },
    { key: 'qty', labelZh: '退料数量', labelEn: 'Qty', type: 'number', required: true, width: 110, precision: 3 },
    { key: 'price', labelZh: '原出库单价', labelEn: 'Issue Cost', type: 'number', readonly: true, width: 130, precision: 4 },
    { key: 'amount', labelZh: '冲减成本', labelEn: 'Cost Reversed', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({
    projectId: z.string().min(1).max(40), warehouseId: z.string().min(1).max(40), issueId: z.string().min(1).max(40), reason: z.string().trim().min(1).max(200),
  }),
  lineSchema: z.object({
    sourceLine: z.string().min(1).max(40), itemId: z.string().min(1).max(40), qty: z.coerce.number().positive().max(1e9),
    price: z.coerce.number().min(0).max(1e9), remark: optStr(200),
  }),
  title: (d) => `退料 ${d.reason ?? ''}`.trim(),
  /** 来源领料单须已审批、同项目同仓库;退料不超过未退数量;单价必须等于原出库单价 */
  validate: async (db, d) => {
    const mi = await db.materialIssue.findUnique({ where: { id: String(d.issueId) }, include: { lines: true } });
    if (!mi || mi.status !== 'approved' || mi.projectId !== d.projectId || mi.warehouseId !== d.warehouseId) throw new BizException('eng.mrSource');
    const want = new Map<string, Prisma.Decimal>();
    for (const l of d.lines ?? []) {
      const src = mi.lines.find((x) => x.id === l.sourceLine);
      if (!src || src.itemId !== l.itemId || !src.price.equals(D(l.price))) throw new BizException('eng.mrSource');
      want.set(src.id, (want.get(src.id) ?? D(0)).add(D(l.qty)));
    }
    for (const [lineId, qty] of want) {
      const src = mi.lines.find((x) => x.id === lineId)!;
      const left = src.qty.sub(src.returnedQty);
      if (qty.gt(left)) throw new BizException('trade.overQty', 400, { item: (await db.item.findUnique({ where: { id: src.itemId } }))?.nameZh ?? src.itemId, left: left.toString() });
    }
  },
  /** 审批通过:按原出库单价入库(库存 +),回写领料单已退数量 */
  onApproved: async (db, d) => {
    const warehouseId = String(d.warehouseId);
    await lockStock(db, (d.lines ?? []).map((l) => ({ itemId: String(l.itemId), warehouseId })));
    for (const l of d.lines ?? []) {
      await db.stockMove.create({
        data: {
          itemId: String(l.itemId), warehouseId, qty: D(l.qty), amount: D(l.amount), unitCost: D(l.price),
          docType: 'material_return', docId: d.id, docNo: d.docNo, moveDate: d.docDate as Date,
        },
      });
      await db.materialIssueLine.update({ where: { id: String(l.sourceLine) }, data: { returnedQty: { increment: D(l.qty) } } });
      await returnToBatches(db, String(l.sourceLine), D(l.qty));
    }
  },
  app: app('RollbackOutlined', '#faad14', 10),
  launchGroup: ENG_GROUP,
};

// ---------------- 进度计划 ----------------

const pct100 = z.coerce.number().min(0).max(100);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const DAY = 864e5;

/** 截止某日的计划完成 %:各任务按计划工期线性推进,乘权重求和 */
export function plannedPct(tasks: { planStart: Date; planEnd: Date; weight: Prisma.Decimal | number }[], asOf: Date) {
  let sum = 0;
  for (const t of tasks) {
    const start = t.planStart.getTime();
    const end = t.planEnd.getTime() + DAY; // 计划完成日当天结束算 100%
    const ratio = asOf.getTime() >= end ? 1 : asOf.getTime() < start ? 0 : (asOf.getTime() - start) / (end - start);
    sum += Number(t.weight) * ratio;
  }
  return Math.round(sum * 100) / 100;
}

/** 实际完成 % = Σ 权重 × 任务累计完成 % / 100 */
function actualPctOf(tasks: Record<string, unknown>[]) {
  return tasks.reduce((s, t) => s.add(D(t.weight).mul(D(t.pct ?? t.actualPct)).div(100)), D(0)).toDecimalPlaces(2);
}

export const schedulePlan: DocDef = {
  code: 'schedule_plan', nameZh: '进度计划', nameEn: 'Schedule Plan', prefix: 'SP', perm: 'eng:sp',
  model: 'schedulePlan', lineModel: 'schedulePlanLine', sections: PLAN_SECTIONS, plainLines: true,
  fields: [
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'version', labelZh: '计划版本', labelEn: 'Version', type: 'text', section: 'basic', list: true },
    { key: 'planStart', labelZh: '计划开始', labelEn: 'Planned Start', type: 'date', readonly: true, section: 'biz', list: true },
    { key: 'planEnd', labelZh: '计划完成', labelEn: 'Planned Finish', type: 'date', readonly: true, section: 'biz', list: true },
    { key: 'isActive', labelZh: '当前执行计划', labelEn: 'Current Plan', type: 'boolean', readonly: true, section: 'biz', list: true },
    { key: 'actualPct', labelZh: '实际完成(%)', labelEn: 'Actual (%)', type: 'number', readonly: true, precision: 2, section: 'biz', list: true },
  ],
  lineColumns: [
    { key: 'wbsCode', labelZh: 'WBS 编码', labelEn: 'WBS', type: 'text', width: 100 },
    { key: 'name', labelZh: '任务名称', labelEn: 'Task', type: 'text', required: true, width: 220 },
    { key: 'planStart', labelZh: '计划开始', labelEn: 'Start', type: 'date', required: true, width: 130 },
    { key: 'planEnd', labelZh: '计划完成', labelEn: 'Finish', type: 'date', required: true, width: 130 },
    { key: 'weight', labelZh: '权重(%)', labelEn: 'Weight (%)', type: 'number', required: true, width: 90, precision: 2 },
    { key: 'predecessors', labelZh: '前置任务', labelEn: 'Predecessors', type: 'text', width: 110, aliases: ['前置', 'Predecessors'] },
    { key: 'milestone', labelZh: '里程碑', labelEn: 'Milestone', type: 'boolean', width: 80 },
    { key: 'actualPct', labelZh: '累计完成(%)', labelEn: 'Done (%)', type: 'number', readonly: true, width: 100, precision: 2 },
    { key: 'actualStart', labelZh: '实际开始', labelEn: 'Actual Start', type: 'date', readonly: true, width: 120 },
    { key: 'actualEnd', labelZh: '实际完成', labelEn: 'Actual Finish', type: 'date', readonly: true, width: 120 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({ projectId: z.string().min(1).max(40), version: optStr(60) }),
  lineSchema: z.object({
    wbsCode: optStr(40), name: z.string().trim().min(1).max(200), planStart: isoDate.transform((v) => new Date(v)), planEnd: isoDate.transform((v) => new Date(v)),
    weight: z.coerce.number().min(0).max(100), remark: optStr(200),
    predecessors: optStr(200), milestone: z.coerce.boolean().default(false),
  }),
  computeHeader: async (_db, _h, _t, lines) => {
    const starts = lines.map((l) => (l.planStart as Date).getTime());
    const ends = lines.map((l) => (l.planEnd as Date).getTime());
    return { planStart: new Date(Math.min(...starts)), planEnd: new Date(Math.max(...ends)) };
  },
  title: (d) => `进度计划 ${d.version ?? ''}`.trim(),
  validate: async (db, d) => {
    await assertProjectActive(db, d.projectId);
    const lines = d.lines ?? [];
    // 层级按 WBS 编码:有下级的是汇总任务,权重必须为 0(由下级合计);只有末级任务的权重合计 = 100
    const sums = summaryCodes(lines as unknown as { wbsCode: string | null }[]);
    const codes = new Set(lines.map((l) => l.wbsCode).filter(Boolean) as string[]);
    if (codes.size !== lines.filter((l) => l.wbsCode).length) throw new BizException('eng.spDupWbs');
    for (const l of lines) {
      if ((l.planEnd as Date) < (l.planStart as Date)) throw new BizException('eng.spDates', 400, { task: String(l.name) });
      if (l.wbsCode && sums.has(String(l.wbsCode)) && D(l.weight).gt(0)) throw new BizException('eng.spSummaryWeight', 400, { task: String(l.name) });
      for (const p of parsePreds(l.predecessors as string | null)) {
        if (!codes.has(p.wbs) || p.wbs === l.wbsCode) throw new BizException('eng.spPred', 400, { text: `${l.name}: ${p.wbs}` });
      }
    }
    const sum = lines.filter((l) => !(l.wbsCode && sums.has(String(l.wbsCode)))).reduce((s, l) => s.add(D(l.weight)), D(0));
    if (!sum.equals(100)) throw new BizException('eng.spWeight', 400, { sum: sum.toString() });
  },
  /** 审批通过:成为项目当前计划,同项目其他计划失效(已有的完成情况按 WBS 编码 / 任务名带到新计划) */
  onApproved: async (db, d) => {
    const prev = await db.schedulePlan.findFirst({ where: { projectId: String(d.projectId), isActive: true, id: { not: d.id } }, include: { lines: true } });
    if (prev) {
      // 按任务名称继承(WBS 编码会随插入 / 删除重排,不能单独作依据);同名任务有多个时再用 WBS 编码区分,区分不了就不继承
      const cnt = (list: Record<string, unknown>[], name: unknown) => list.filter((x) => x.name === name).length;
      for (const l of d.lines ?? []) {
        const same = prev.lines.filter((o) => o.name === l.name);
        const old = same.length === 1 && cnt(d.lines ?? [], l.name) === 1 ? same[0] : same.find((o) => !!l.wbsCode && o.wbsCode === l.wbsCode);
        if (old) await db.schedulePlanLine.update({ where: { id: l.id }, data: { actualPct: old.actualPct, actualStart: old.actualStart, actualEnd: old.actualEnd } });
      }
    }
    await db.schedulePlan.updateMany({ where: { projectId: String(d.projectId), id: { not: d.id } }, data: { isActive: false } });
    const lines = await db.schedulePlanLine.findMany({ where: { docId: d.id } });
    await db.schedulePlan.update({ where: { id: d.id }, data: { isActive: true, actualPct: actualPctOf(lines) } });
  },
  progress: (d) => [
    { labelZh: '计划完成(截至今天,%)', labelEn: 'Planned to date (%)', done: plannedPct((d.lines ?? []) as never, new Date()), total: 100 },
    { labelZh: '实际完成(%)', labelEn: 'Actual (%)', done: num(d.actualPct), total: 100 },
  ],
  pushTo: [{
    target: 'progress_report', labelZh: '进度填报', labelEn: 'Report Progress',
    map: async (d, db) => {
      const plan = await db.schedulePlan.findUnique({ where: { id: d.id }, include: { lines: { orderBy: { seq: 'asc' } } } });
      if (!plan?.isActive) throw new BizException('eng.prPlan');
      return {
        header: { projectId: d.projectId, planId: d.id },
        // 只填末级任务(汇总任务的完成 % 由下级按权重汇总)
        lines: plan.lines.filter((l) => !(l.wbsCode && summaryCodes(plan.lines).has(l.wbsCode)))
          .map((l) => ({ sourceLine: l.id, wbsCode: l.wbsCode, name: l.name, weight: num(l.weight), prevPct: num(l.actualPct), pct: num(l.actualPct) })),
      };
    },
  }],
  app: app('ScheduleOutlined', '#52c41a', 10),
  launchGroup: ENG_GROUP,
};

// ---------------- 进度填报 ----------------

export const progressReport: DocDef = {
  code: 'progress_report', nameZh: '进度填报', nameEn: 'Progress Report', prefix: 'PR', perm: 'eng:pr',
  model: 'progressReport', lineModel: 'progressReportLine', sections: PLAN_SECTIONS, plainLines: true,
  fields: [
    { key: 'planId', labelZh: '进度计划', labelEn: 'Schedule Plan', type: 'ref', ref: 'doc:schedule_plan', readonly: true, section: 'basic' },
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, readonly: true, section: 'basic', list: true },
    { key: 'planPct', labelZh: '计划完成(%)', labelEn: 'Planned (%)', type: 'number', readonly: true, precision: 2, section: 'biz', list: true },
    { key: 'actualPct', labelZh: '实际完成(%)', labelEn: 'Actual (%)', type: 'number', readonly: true, precision: 2, section: 'biz', list: true },
    { key: 'summary', labelZh: '进度说明 / 滞后原因', labelEn: 'Summary / Delay Reasons', type: 'textarea', section: 'biz', span: 24 },
  ],
  lineColumns: [
    { key: 'wbsCode', labelZh: 'WBS 编码', labelEn: 'WBS', type: 'text', readonly: true, width: 100 },
    { key: 'name', labelZh: '任务名称', labelEn: 'Task', type: 'text', readonly: true, width: 220 },
    { key: 'weight', labelZh: '权重(%)', labelEn: 'Weight (%)', type: 'number', readonly: true, width: 90, precision: 2 },
    { key: 'prevPct', labelZh: '上次累计(%)', labelEn: 'Previous (%)', type: 'number', readonly: true, width: 110, precision: 2 },
    { key: 'pct', labelZh: '本次累计(%)', labelEn: 'Cumulative (%)', type: 'number', required: true, width: 110, precision: 2 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({ projectId: z.string().min(1).max(40), planId: z.string().min(1).max(40), summary: optStr(1000) }),
  lineSchema: z.object({
    sourceLine: z.string().min(1).max(40), wbsCode: optStr(40), name: z.string().trim().min(1).max(200),
    weight: z.coerce.number().min(0).max(100), prevPct: pct100.default(0), pct: pct100, remark: optStr(200),
  }),
  // 计划 % 按填报日期计算;实际 % 按本次填报的累计值计算(保存时即可看到偏差)
  computeHeader: async (db, h, _t, lines) => {
    const plan = await db.schedulePlan.findUnique({ where: { id: String(h.planId) }, include: { lines: true } });
    return { planPct: plannedPct(plan?.lines ?? [], new Date(String(h.docDate))), actualPct: actualPctOf(lines) };
  },
  title: (d) => `进度填报 实际 ${num(d.actualPct)}% / 计划 ${num(d.planPct)}%`,
  /** 计划须为当前执行计划;累计完成 % 不能低于计划上已确认的累计值(更正请在说明里注明并由计划调整处理) */
  validate: async (db, d) => {
    const plan = await db.schedulePlan.findUnique({ where: { id: String(d.planId) }, include: { lines: true } });
    if (!plan || !plan.isActive || plan.projectId !== d.projectId) throw new BizException('eng.prPlan');
    for (const l of d.lines ?? []) {
      const task = plan.lines.find((t) => t.id === l.sourceLine);
      if (!task) throw new BizException('eng.prPlan');
      if (D(l.pct).lt(task.actualPct)) throw new BizException('eng.prBackward', 400, { task: task.name, done: task.actualPct.toString() });
    }
  },
  onApproved: async (db, d) => {
    const day = d.docDate as Date;
    for (const l of d.lines ?? []) {
      const task = await db.schedulePlanLine.findUnique({ where: { id: String(l.sourceLine) } });
      if (!task) continue;
      const pct = D(l.pct);
      await db.schedulePlanLine.update({
        where: { id: task.id },
        data: {
          actualPct: pct,
          actualStart: task.actualStart ?? (pct.gt(0) ? day : null),
          actualEnd: pct.equals(100) ? task.actualEnd ?? day : null,
        },
      });
    }
    const lines = await db.schedulePlanLine.findMany({ where: { docId: String(d.planId) } });
    await db.schedulePlan.update({ where: { id: String(d.planId) }, data: { actualPct: actualPctOf(lines) } });
  },
  progress: (d) => [
    { labelZh: '计划完成(%)', labelEn: 'Planned (%)', done: num(d.planPct), total: 100 },
    { labelZh: '实际完成(%)', labelEn: 'Actual (%)', done: num(d.actualPct), total: 100 },
  ],
  app: app('LineChartOutlined', '#52c41a', 11),
  launchGroup: ENG_GROUP,
};

/** 业务模块(见 core/biz-modules.ts):现场 = eng_site,竣工与质保金 = eng_closeout,劳务机械 = eng_resources,其余 = eng_project */
const withModule = (defs: DocDef[], module: string) => defs.map((d) => ({ ...d, module: d.module ?? module }));
export const ENG_DEFS = [
  ...withModule([projectSetup, bid, mainContract, variationOrder, ownerMeasurement, subContract, subVariation, subSettlement, materialPlan, materialIssue, materialReturn, schedulePlan, progressReport, businessPlan], 'eng_project'),
  ...withModule(SITE_DEFS, 'eng_site'), ...withModule(CLOSEOUT_DEFS, 'eng_closeout'), ...withModule(RESOURCE_DEFS, 'eng_resources'),
];
