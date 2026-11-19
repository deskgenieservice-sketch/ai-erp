// ============================================================
// 工程项目单据定义(通用单据引擎配置)
// 业务链:
//   项目立项 ──审批通过──▶ 生成项目档案
//   投标报价 ──下推──▶ 主合同(工程量清单 BOQ)──下推──▶ 业主计量单 ──下推──▶ 收款单(按应收净额)
//                          └──下推──▶ 变更签证单(审批通过回写主合同清单与合同额)
//   分包合同 ──下推──▶ 对下结算单 ──下推──▶ 付款单(按应付净额)
//      └──下推──▶ 分包变更签证(审批通过回写分包合同清单与合同额)
// 过账:业主计量单审批 → 主合同清单「累计已计量」+;对下结算单审批 → 分包清单「累计已结算」+
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { generateCode } from '../../core/code-rules';
import { DocDef, DocRecord, FieldMeta, PushTarget, SectionMeta } from '../docengine/doc-def';
import { assertProjectActive, assignContractCode, CONTRACT_CODE_FIELD } from './contract-code';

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
    { key: 'boqCode', labelZh: '清单编码', labelEn: 'BOQ Code', type: 'text', width: 110 },
    { key: 'name', labelZh: '项目名称', labelEn: 'Description', type: 'text', required: true, width: 240 },
    { key: 'unit', labelZh: '单位', labelEn: 'Unit', type: 'text', required: true, width: 80 },
    ...extra,
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ];
}
const qtyPriceAmount = (qtyLabel: [string, string] = ['工程量', 'Qty']): FieldMeta[] => [
  { key: 'qty', labelZh: qtyLabel[0], labelEn: qtyLabel[1], type: 'number', required: true, width: 110, precision: 3 },
  { key: 'price', labelZh: '综合单价', labelEn: 'Unit Rate', type: 'number', required: true, width: 120, precision: 4 },
  { key: 'amount', labelZh: '合价', labelEn: 'Amount', type: 'money', readonly: true, width: 130 },
];

const boqLineSchema = z.object({
  boqCode: optStr(40),
  name: z.string().trim().min(1).max(200),
  unit: z.string().trim().min(1).max(20),
  qty: z.coerce.number().positive().max(1e10),
  price: z.coerce.number().min(0).max(1e10),
  remark: optStr(200),
});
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
  for (const l of doc.lines ?? []) {
    if (!l.sourceLine) continue;
    const src = await (db[model] as unknown as { findUnique(a: object): Promise<Record<string, unknown> | null> }).findUnique({ where: { id: String(l.sourceLine) } });
    if (!src) continue;
    const left = D(src.qty).sub(D(src[doneField]));
    if (D(l.qty).gt(left)) throw new BizException('trade.overQty', 400, { item: String(l.name), left: left.toString() });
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
      options: [{ value: 'engineering', labelZh: '工程项目', labelEn: 'Engineering' }, { value: 'trade', labelZh: '贸易项目', labelEn: 'Trading' }],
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
    { key: 'independentBook', labelZh: '独立核算(单独开帐套)', labelEn: 'Separate Ledger', type: 'boolean', section: 'biz' },
    { key: 'projectId', labelZh: '生成的项目档案', labelEn: 'Created Project', type: 'ref', ref: 'project', readonly: true, section: 'biz' },
  ],
  headerSchema: z.object({
    projectKind: z.enum(['engineering', 'trade']).default('engineering'), projectNameZh: z.string().trim().min(1).max(100),
    projectNameEn: z.string().trim().min(1).max(200), clientId: z.string().min(1).max(40), country: optStr(60), location: optStr(200),
    contractMode: optStr(20), managerId: optId, startDate: optDate, endDate: optDate,
    targetCost: z.coerce.number().min(0).nullish().transform((v) => (v === null || v === undefined ? null : v)),
    independentBook: z.coerce.boolean().default(false),
  }),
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
    if (d.independentBook) {
      const parent = await db.accountBook.findFirst({ where: { isDefault: true } });
      await db.accountBook.create({
        data: {
          code, nameZh: `${d.projectNameZh}(项目帐套)`, nameEn: `${d.projectNameEn} (Project Ledger)`, type: 'project',
          projectId: project.id, parentId: parent?.id ?? null, startPeriod: (d.docDate as Date).toISOString().slice(0, 7),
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
    { key: 'bondAmount', labelZh: '投标保证金', labelEn: 'Bid Bond', type: 'money', section: 'biz' },
    {
      key: 'bidResult', labelZh: '投标结果', labelEn: 'Result', type: 'select', section: 'biz', list: true,
      options: [{ value: 'pending', labelZh: '待开标', labelEn: 'Pending' }, { value: 'won', labelZh: '中标', labelEn: 'Won' }, { value: 'lost', labelZh: '未中标', labelEn: 'Lost' }],
    },
  ],
  headerSchema: z.object({
    bidName: z.string().trim().min(1).max(200), clientId: z.string().min(1).max(40), projectId: optId, deadline: optDate,
    bondAmount: z.coerce.number().min(0).nullish().transform((v) => (v === null || v === undefined ? null : v)), bidResult: optStr(20),
  }),
  title: (d) => String(d.bidName),
  pushTo: [{
    target: 'main_contract', labelZh: '中标转主合同', labelEn: 'Create Main Contract',
    map: (d) => ({ header: { projectId: d.projectId, clientId: d.clientId }, lines: [] }),
  }],
  app: app('TrophyOutlined', '#fa8c16', 2),
  launchGroup: { code: 'market', nameZh: '市场开发部', nameEn: 'Business Development', color: '#fa8c16' },
};

// ---------------- 主合同 ----------------

export const mainContract: DocDef = {
  code: 'main_contract', nameZh: '主合同', nameEn: 'Main Contract', prefix: 'MC', perm: 'eng:mc',
  model: 'mainContract', lineModel: 'mainContractLine', sections: SECTIONS,
  validate: (db, d) => assertProjectActive(db, d.projectId),
  onApproved: (db, d) => assignContractCode(db, 'mainContract', d),
  fields: [
    CONTRACT_CODE_FIELD,
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'clientId', labelZh: '业主', labelEn: 'Client', type: 'ref', ref: 'partner', refFilter: { kind: 'customer' }, required: true, section: 'basic', list: true },
    { key: 'contractNo', labelZh: '合同编号', labelEn: 'Contract No.', type: 'text', section: 'basic', list: true },
    { key: 'startDate', labelZh: '开工日期', labelEn: 'Commencement', type: 'date', section: 'biz' },
    { key: 'endDate', labelZh: '竣工日期', labelEn: 'Completion', type: 'date', section: 'biz' },
    { key: 'retentionRate', labelZh: '质保金比例(%)', labelEn: 'Retention (%)', type: 'number', section: 'biz', precision: 2 },
    { key: 'advanceRate', labelZh: '预付款比例(%)', labelEn: 'Advance (%)', type: 'number', section: 'biz', precision: 2 },
  ],
  lineColumns: boqColumns([...qtyPriceAmount(), { key: 'measuredQty', labelZh: '累计已计量', labelEn: 'Measured', type: 'number', readonly: true, width: 110, precision: 3 }]),
  headerSchema: z.object({
    projectId: z.string().min(1).max(40), clientId: z.string().min(1).max(40), contractNo: optStr(60),
    startDate: optDate, endDate: optDate, retentionRate: pct.default(5), advanceRate: pct.default(0),
  }),
  lineSchema: boqLineSchema,
  title: (d) => `主合同 ${d.contractNo ?? ''}`.trim(),
  progress: (d) => [
    { labelZh: '产值进度(已计量金额)', labelEn: 'Measured value', done: (d.lines ?? []).reduce((s, l) => s + num(l.measuredQty) * num(l.price), 0), total: num(d.totalAmount) },
  ],
  pushTo: [{
    target: 'owner_measurement', labelZh: '生成业主计量单', labelEn: 'Create Owner Measurement',
    map: (d) => ({ header: { contractId: d.id, projectId: d.projectId, period: new Date().toISOString().slice(0, 7) }, lines: periodLines(d.lines, 'measuredQty') }),
  }, pushVariation('variation_order', '生成变更签证', 'Create Variation Order')],
  app: app('AuditOutlined', '#1677ff', 3),
  launchGroup: ENG_GROUP,
};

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
  validate: (db, d) => checkCumulative(db, d, 'mainContractLine', 'measuredQty'),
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
    app: app('DiffOutlined', isMain ? '#eb2f96' : '#9254de', isMain ? 4 : 7),
    launchGroup: ENG_GROUP,
  };
}

export const variationOrder = variationDef('main');
export const subVariation = variationDef('sub');

// ---------------- 分包合同 ----------------

export const subContract: DocDef = {
  code: 'sub_contract', nameZh: '分包合同', nameEn: 'Subcontract', prefix: 'SB', perm: 'eng:sub',
  model: 'subContract', lineModel: 'subContractLine', sections: SECTIONS,
  validate: (db, d) => assertProjectActive(db, d.projectId),
  onApproved: (db, d) => assignContractCode(db, 'subContract', d),
  fields: [
    CONTRACT_CODE_FIELD,
    { key: 'projectId', labelZh: '项目', labelEn: 'Project', type: 'ref', ref: 'project', required: true, section: 'basic', list: true },
    { key: 'subcontractorId', labelZh: '分包商', labelEn: 'Subcontractor', type: 'ref', ref: 'partner', refFilter: { kind: 'subcontractor' }, required: true, section: 'basic', list: true },
    { key: 'contractNo', labelZh: '合同编号', labelEn: 'Contract No.', type: 'text', section: 'basic' },
    { key: 'scope', labelZh: '分包范围', labelEn: 'Scope', type: 'text', section: 'biz', span: 12 },
    { key: 'retentionRate', labelZh: '质保金比例(%)', labelEn: 'Retention (%)', type: 'number', section: 'biz', precision: 2 },
  ],
  lineColumns: boqColumns([...qtyPriceAmount(), { key: 'settledQty', labelZh: '累计已结算', labelEn: 'Settled', type: 'number', readonly: true, width: 110, precision: 3 }]),
  headerSchema: z.object({
    projectId: z.string().min(1).max(40), subcontractorId: z.string().min(1).max(40), contractNo: optStr(60), scope: optStr(300),
    retentionRate: pct.default(5),
  }),
  lineSchema: boqLineSchema,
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
  }, pushVariation('sub_variation', '生成分包变更签证', 'Create Subcontract Variation')],
  app: app('ReconciliationOutlined', '#13c2c2', 4),
  launchGroup: ENG_GROUP,
};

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
  validate: (db, d) => checkCumulative(db, d, 'subContractLine', 'settledQty'),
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
  app: app('FileDoneOutlined', '#eb2f96', 6),
  launchGroup: ENG_GROUP,
};

export const ENG_DEFS = [projectSetup, bid, mainContract, variationOrder, ownerMeasurement, subContract, subVariation, subSettlement];
