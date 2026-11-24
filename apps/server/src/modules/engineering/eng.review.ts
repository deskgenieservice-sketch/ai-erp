// ============================================================
// 工程单据的审核核对(ReviewFact):业主计量、对下结算、工程领料、竣工结算、质保金退还、成本预算
// 只读;数字以库里已审批数据为准,审批中的单据单独提示(会占用额度)
// ============================================================
import { Prisma } from '@prisma/client';
import { bizTodayDate } from '../../core/biz-date';
import type { DocRecord, ReviewFact, ReviewFactsFn } from '../docengine/doc-def';
import { D, LIVE, money, ok, partnerFacts, pct, ratioFact, risk, warn } from '../docengine/review-kit';
import { POSTED } from '../finance/pl-closing';
import { CLOSE_KINDS, CloseKind, COST_ITEMS, retentionPositions } from './closeout.defs';
import { usageClashes } from './resources.defs';
import { issueCost } from '../trade/stock-cost';

type Db = Prisma.TransactionClient;
const sum = (rows: { _sum: Record<string, Prisma.Decimal | null> }, k: string) => rows._sum[k] ?? D(0);

/** 同合同同期间的其他有效单据(重复计量 / 重复结算) */
function duplicateFact(others: { docNo: string }[], period: unknown): ReviewFact[] {
  if (!others.length) return [];
  const nos = others.map((x) => x.docNo).join('、');
  return [risk(`同一合同 ${period} 期已有 ${nos},可能重复`, `Period ${period} of this contract already has ${nos} — possible duplicate`)];
}

/** 审批中的同类单据也会占额度 */
function pendingFact(n: number, nameZh: string, nameEn: string): ReviewFact[] {
  return n ? [warn(`同一合同另有 ${n} 张${nameZh}在审批中,未计入上面的累计`, `${n} other ${nameEn} of this contract are pending approval and not counted above`)] : [];
}

/**
 * 业主计量:累计计量占合同额、同期重复、计量进度对比工程实际进度、前期未签认、前期未收款
 */
const ownerMeasurement: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const mc = await db.mainContract.findUnique({ where: { id: String(d.contractId) }, select: { totalAmount: true, currency: true, projectId: true } });
  if (!mc) return [];
  const facts: ReviewFact[] = [];
  const others = { contractId: String(d.contractId), id: { not: d.id } };
  const prior = await db.ownerMeasurement.aggregate({ where: { ...others, status: 'approved' }, _sum: { totalAmount: true, netAmount: true, receivedAmount: true } });
  const cum = sum(prior, 'totalAmount').add(D(d.totalAmount));
  const r = ratioFact(cum, mc.totalAmount, mc.currency, { zh: '累计计量(含本期)', en: 'Cumulative measured (incl. this)' }, { zh: '合同额(含已批变更)', en: 'contract value (incl. approved variations)' });
  if (r) facts.push(r);
  facts.push(...pendingFact(await db.ownerMeasurement.count({ where: { ...others, status: 'approving' } }), '计量单', 'measurements'));
  facts.push(...duplicateFact(await db.ownerMeasurement.findMany({ where: { ...others, period: String(d.period), status: { in: LIVE } }, select: { docNo: true } }), d.period));

  // 计量进度 vs 工程实际进度(项目当前执行的进度计划)
  const plan = await db.schedulePlan.findFirst({ where: { projectId: mc.projectId, isActive: true }, select: { actualPct: true, docNo: true } });
  const measuredPct = pct(cum, mc.totalAmount);
  if (plan && measuredPct !== null) {
    const actual = Number(plan.actualPct);
    if (measuredPct > actual + 10) {
      facts.push(warn(`累计计量进度 ${measuredPct}% 高于工程实际完成 ${actual}%(进度计划 ${plan.docNo}),注意超前计量`,
        `Measured progress ${measuredPct}% is ahead of actual progress ${actual}% (schedule ${plan.docNo}) — possible over-measurement`));
    } else {
      facts.push(ok(`累计计量进度 ${measuredPct}% 未超前于工程实际完成 ${actual}%`, `Measured progress ${measuredPct}% is not ahead of actual progress ${actual}%`));
    }
  } else if (!plan) {
    facts.push(warn('项目没有执行中的进度计划,无法核对计量是否超前', 'No active schedule plan — cannot check measurement against actual progress'));
  }

  const unconfirmed = await db.ownerMeasurement.count({ where: { ...others, status: 'approved', confirmedAmount: null } });
  if (unconfirmed) facts.push(warn(`前面有 ${unconfirmed} 期计量业主尚未签认`, `${unconfirmed} earlier measurements have not been confirmed by the client`));
  const unpaid = sum(prior, 'netAmount').sub(sum(prior, 'receivedAmount'));
  if (unpaid.gt(0)) facts.push(warn(`前期计量应收未收 ${money(unpaid, mc.currency)}`, `Earlier measurements still uncollected: ${money(unpaid, mc.currency)}`, true));
  return facts;
};

/**
 * 成本预算执行核对:项目当前预算里某成本项的「已发生(总账,已审核 / 已过账)+ 本单」占预算比例,>90% 黄、>100% 红
 * 项目没有当前预算(或预算里没有该成本项)时不出这条;已审批的单据凭证已入账,不再重复加本单
 */
async function budgetFact(db: Db, projectId: string, costItem: string, thisBase: () => Promise<Prisma.Decimal>): Promise<ReviewFact | null> {
  const budget = await db.costBudget.findFirst({ where: { projectId, isActive: true, status: 'approved' }, include: { lines: { where: { costItem } } } });
  const line = budget?.lines[0];
  if (!budget || !line) return null;
  const cap = line.budgetAmount.mul(budget.rate).toDecimalPlaces(2);
  const agg = await db.voucherLine.aggregate({
    where: { projectId, OR: [{ accountCode: costItem }, { accountCode: { startsWith: `${costItem}.` } }], voucher: { status: { in: POSTED } } },
    _sum: { debit: true, credit: true },
  });
  const actual = (agg._sum.debit ?? D(0)).sub(agg._sum.credit ?? D(0));
  const name = COST_ITEMS.find((c) => c.code === costItem);
  return ratioFact(actual.add(await thisBase()), cap, null, { zh: `「${name?.zh ?? costItem}」已发生(含本单)`, en: `"${name?.en ?? costItem}" incurred (incl. this)` }, { zh: `当前成本预算 ${budget.docNo}`, en: `current cost budget ${budget.docNo}` });
}

/**
 * 对下结算:累计结算占分包合同额、同期重复、对下累计是否超对上累计(背靠背)、分包商风险
 */
const subSettlement: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const sc = await db.subContract.findUnique({ where: { id: String(d.contractId) }, select: { totalAmount: true, currency: true, projectId: true, subcontractorId: true } });
  if (!sc) return [];
  const facts: ReviewFact[] = [];
  const others = { contractId: String(d.contractId), id: { not: d.id } };
  const prior = await db.subSettlement.aggregate({ where: { ...others, status: 'approved' }, _sum: { totalAmount: true } });
  const cum = sum(prior, 'totalAmount').add(D(d.totalAmount));
  const r = ratioFact(cum, sc.totalAmount, sc.currency, { zh: '累计结算(含本期)', en: 'Cumulative settled (incl. this)' }, { zh: '分包合同额(含已批变更)', en: 'subcontract value (incl. approved variations)' });
  if (r) facts.push(r);
  facts.push(...pendingFact(await db.subSettlement.count({ where: { ...others, status: 'approving' } }), '结算单', 'settlements'));
  facts.push(...duplicateFact(await db.subSettlement.findMany({ where: { ...others, period: String(d.period), status: { in: LIVE } }, select: { docNo: true } }), d.period));

  // 背靠背:本项目对下累计结算(本位币)不应超过对上累计计量(本位币)
  const [down, up] = await Promise.all([
    db.subSettlement.aggregate({ where: { projectId: sc.projectId, status: 'approved', id: { not: d.id } }, _sum: { baseAmount: true } }),
    db.ownerMeasurement.aggregate({ where: { projectId: sc.projectId, status: 'approved' }, _sum: { baseAmount: true } }),
  ]);
  const downCum = sum(down, 'baseAmount').add(D(d.totalAmount).mul(D(d.rate)));
  const upCum = sum(up, 'baseAmount');
  if (downCum.gt(upCum)) {
    facts.push(warn(`本项目对下累计结算 ${money(downCum)}(本位币)已超过对上累计计量 ${money(upCum)},资金可能倒挂`,
      `Project subcontract settlements ${money(downCum)} (base) exceed client measurements ${money(upCum)} — cash flow may turn negative`, true));
  } else if (upCum.gt(0)) {
    facts.push(ok(`对下累计结算 ${money(downCum)} 未超过对上累计计量 ${money(upCum)}(本位币)`, `Subcontract settlements ${money(downCum)} within client measurements ${money(upCum)} (base)`, true));
  }
  const bf = await budgetFact(db, sc.projectId, '5401.01', async () => (d.status === 'approved' ? D(0) : D(d.baseAmount)));
  if (bf) facts.push(bf);
  facts.push(...(await partnerFacts(db, sc.subcontractorId, { zh: '分包商', en: 'Subcontractor' })));
  return facts;
};

/**
 * 工程领料:按物料核对本项目材料需用计划(已审批)的累计领用比例;不在计划内的物料提示
 * 只用数量,不涉及金额(库管员也能看)
 */
const materialIssue: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const lines = d.lines ?? [];
  if (!lines.length) return [];
  const itemIds = [...new Set(lines.map((l) => String(l.itemId)))];
  const [planned, issued, items] = await Promise.all([
    db.materialPlanLine.groupBy({ by: ['itemId'], where: { itemId: { in: itemIds }, doc: { projectId: String(d.projectId), status: 'approved' } }, _sum: { qty: true } }),
    db.materialIssueLine.groupBy({ by: ['itemId'], where: { itemId: { in: itemIds }, doc: { projectId: String(d.projectId), status: 'approved', id: { not: d.id } } }, _sum: { qty: true, returnedQty: true } }),
    db.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, nameZh: true, nameEn: true } }),
  ]);
  const facts: ReviewFact[] = [];
  let fine = 0;
  for (const itemId of itemIds) {
    const it = items.find((x) => x.id === itemId);
    const nameZh = it?.nameZh ?? itemId;
    const nameEn = it?.nameEn ?? itemId;
    const plan = planned.find((x) => x.itemId === itemId)?._sum.qty ?? D(0);
    const prev = issued.find((x) => x.itemId === itemId);
    const thisQty = lines.filter((l) => String(l.itemId) === itemId).reduce((s, l) => s.add(D(l.qty)), D(0));
    const cum = (prev?._sum.qty ?? D(0)).sub(prev?._sum.returnedQty ?? D(0)).add(thisQty);
    if (plan.lte(0)) {
      facts.push(warn(`「${nameZh}」不在本项目已审批的材料需用计划内`, `"${nameEn}" is not in any approved material plan of this project`));
      continue;
    }
    const p = pct(cum, plan)!;
    if (p > 100) facts.push(risk(`「${nameZh}」累计领用 ${cum} 已达计划 ${plan} 的 ${p}%,超计划`, `"${nameEn}" cumulative issue ${cum} = ${p}% of planned ${plan} — over plan`));
    else if (p > 90) facts.push(warn(`「${nameZh}」累计领用 ${cum} 已达计划 ${plan} 的 ${p}%`, `"${nameEn}" cumulative issue ${cum} = ${p}% of planned ${plan}`));
    else fine++;
  }
  if (fine) facts.push(ok(`${fine} 种物料累计领用在材料需用计划以内`, `${fine} item(s) within the material plan`));
  // 材料费预算:草稿 / 审批中的领料单还没有成本,按当前移动加权平均估算本单成本
  const est = async () => {
    if (d.status === 'approved') return D(0);
    let sum = D(0);
    for (const l of lines) sum = sum.add(await issueCost(db, String(l.itemId), String(d.warehouseId), D(l.qty)));
    return sum;
  };
  const bf = await budgetFact(db, String(d.projectId), '5401.03', est);
  if (bf) facts.push(bf);
  return facts;
};

/**
 * 竣工结算:结算价对比合同现额的偏差(±10% 黄、±20% 红)、与已计量累计的差额、质保金调整、未收回 / 未付清的计量款
 */
const finalSettlement = (kind: CloseKind): ReviewFactsFn => async (db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  const isMain = kind === 'main';
  const c = await (db[CLOSE_KINDS[kind].model] as unknown as { findUnique(a: object): Promise<{ totalAmount: Prisma.Decimal; currency: string } | null> }).findUnique({ where: { id: String(d.contractId) } });
  if (!c) return [];
  const cur = c.currency;
  const final = D(d.totalAmount);
  const dev = c.totalAmount.gt(0) ? Math.round(final.sub(c.totalAmount).div(c.totalAmount).mul(1000).toNumber()) / 10 : null;
  if (dev !== null) {
    const zh = `审定结算金额 ${money(final, cur)} 对比合同现额 ${money(c.totalAmount, cur)} 偏差 ${dev > 0 ? '+' : ''}${dev}%`;
    const en = `Final amount ${money(final, cur)} vs contract value ${money(c.totalAmount, cur)}: ${dev > 0 ? '+' : ''}${dev}%`;
    if (Math.abs(dev) >= 20) facts.push(risk(`${zh},偏差过大`, `${en} — large deviation`, true));
    else if (Math.abs(dev) >= 10) facts.push(warn(`${zh},请核实依据`, `${en} — verify the basis`, true));
    else facts.push(ok(zh, en, true));
  }
  const adjust = D(d.adjustAmount);
  const measured = D(d.measuredAmount);
  if (adjust.isZero()) facts.push(ok(`审定结算金额与已${isMain ? '计量' : '结算'}累计 ${money(measured, cur)} 一致`, `Final amount equals ${isMain ? 'measured' : 'settled'} to date ${money(measured, cur)}`, true));
  else {
    const p = pct(adjust.abs(), measured);
    facts.push(warn(
      `审定结算金额比已${isMain ? '计量' : '结算'}累计 ${money(measured, cur)} ${adjust.gt(0) ? '多' : '少'} ${money(adjust.abs(), cur)}${p !== null ? `(${p}%)` : ''},将一次性${adjust.gt(0) ? '补记' : '冲减'}${isMain ? '收入' : '分包成本'}`,
      `Final amount is ${money(adjust.abs(), cur)} ${adjust.gt(0) ? 'above' : 'below'} the ${isMain ? 'measured' : 'settled'} total ${money(measured, cur)}${p !== null ? ` (${p}%)` : ''}; ${isMain ? 'revenue' : 'subcontract cost'} will be ${adjust.gt(0) ? 'topped up' : 'reduced'}`, true));
  }
  const ra = D(d.retentionAdjust);
  facts.push(ra.isZero()
    ? ok(`质保金按审定金额应扣 ${money(D(d.retentionTotal), cur)},与已扣留一致`, `Retention on the final amount ${money(D(d.retentionTotal), cur)} equals the amount held`, true)
    : warn(`质保金按审定金额应扣 ${money(D(d.retentionTotal), cur)},已扣留 ${money(D(d.retentionHeld), cur)},调整 ${money(ra, cur)}`,
      `Retention on the final amount ${money(D(d.retentionTotal), cur)}, held ${money(D(d.retentionHeld), cur)}, adjustment ${money(ra, cur)}`, true));
  // 未收回 / 未付清的计量款
  const rows = isMain
    ? await db.ownerMeasurement.aggregate({ where: { contractId: String(d.contractId), status: 'approved' }, _sum: { netAmount: true, receivedAmount: true } })
    : await db.subSettlement.aggregate({ where: { contractId: String(d.contractId), status: 'approved' }, _sum: { netAmount: true, paidAmount: true } });
  const sumRow = rows._sum as Record<string, Prisma.Decimal | null>;
  const left = (sumRow.netAmount ?? D(0)).sub(sumRow[isMain ? 'receivedAmount' : 'paidAmount'] ?? D(0));
  if (left.gt(0)) facts.push(warn(`${isMain ? '计量款尚有 ' : '结算款尚有 '}${money(left, cur)} ${isMain ? '未收回' : '未付清'}`, `${money(left, cur)} of ${isMain ? 'measured receivables are still uncollected' : 'settlements are still unpaid'}`, true));
  else if (sumRow.netAmount) facts.push(ok(isMain ? '已计量的应收款均已收回' : '已结算的应付款均已付清', isMain ? 'All measured receivables are collected' : 'All settlements are paid', true));
  if (!isMain) facts.push(...(await partnerFacts(db, d.partnerId, { zh: '分包商', en: 'Subcontractor' })));
  return facts;
};

/**
 * 质保金退还:本次占余额比例;质保期未满 → 黄(提前退还);分包商风险
 */
const retentionRelease = (kind: CloseKind): ReviewFactsFn => async (db: Db, d: DocRecord) => {
  const facts: ReviewFact[] = [];
  const c = await (db[CLOSE_KINDS[kind].model] as unknown as { findUnique(a: object): Promise<{ id: string; currency: string; retentionReleased: Prisma.Decimal; warrantyEndDate: Date | null } | null> }).findUnique({ where: { id: String(d.contractId) } });
  if (!c) return [];
  const pos = (await retentionPositions(db, kind, [c])).get(c.id)!;
  // 已审批的单据其退还额已计入合同已退还,余额还原后再比
  const balance = d.status === 'approved' ? pos.balance.add(D(d.totalAmount)) : pos.balance;
  const p = pct(D(d.totalAmount), balance);
  if (p !== null) {
    const zh = `本次退还 ${money(D(d.totalAmount), c.currency)},占质保金余额 ${money(balance, c.currency)} 的 ${p}%`;
    const en = `This release ${money(D(d.totalAmount), c.currency)} = ${p}% of the retention balance ${money(balance, c.currency)}`;
    facts.push(p > 100 ? risk(`${zh},超出余额`, `${en} — exceeds the balance`, true) : ok(zh, en, true));
  }
  if (!c.warrantyEndDate) facts.push(warn('合同尚未竣工结算,质保期未确定,提前退还', 'No final settlement yet — the warranty period is not fixed; early release'));
  else {
    const end = c.warrantyEndDate.toISOString().slice(0, 10);
    if (c.warrantyEndDate > bizTodayDate()) facts.push(warn(`质保期 ${end} 才到期,提前退还`, `The warranty ends on ${end} — early release`));
    else facts.push(ok(`质保期已于 ${end} 届满`, `The warranty ended on ${end}`));
  }
  if (kind === 'sub') facts.push(...(await partnerFacts(db, d.partnerId, { zh: '分包商', en: 'Subcontractor' })));
  return facts;
};

/**
 * 成本预算:预算合计对比项目合同额(经营主合同,本位币),预计毛利率 < 5% 黄、< 0 红
 */
const costBudget: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const agg = await db.mainContract.aggregate({ where: { projectId: String(d.projectId), status: 'approved', contractNature: 'business' }, _sum: { baseAmount: true } });
  const contract = agg._sum.baseAmount ?? D(0);
  if (contract.lte(0)) return [warn('项目还没有已审批的主合同,无法核对预算与合同额', 'No approved main contract for this project — cannot compare the budget with contract value')];
  const budget = D(d.baseAmount);
  const margin = Math.round(contract.sub(budget).div(contract).mul(1000).toNumber()) / 10;
  const zh = `预算合计 ${money(budget)} 对比合同额 ${money(contract)}(本位币),预计毛利率 ${margin}%`;
  const en = `Budget ${money(budget)} vs contract value ${money(contract)} (base): expected gross margin ${margin}%`;
  if (margin < 0) return [risk(`${zh},预算超过合同额`, `${en} — budget exceeds contract value`, true)];
  if (margin < 5) return [warn(`${zh},低于 5%`, `${en} — below 5%`, true)];
  return [ok(zh, en, true)];
};

/** 班组名称匹配:忽略大小写和空格;施工日志里的队伍名包含班组名也算 */
const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
const isoDay = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? '').slice(0, 10));
const list = (items: string[], max = 6) => (items.length > max ? `${items.slice(0, max).join('、')} 等 ${items.length} 项` : items.join('、'));
const listEn = (items: string[], max = 6) => (items.length > max ? `${items.slice(0, max).join(', ')} and ${items.length - max} more` : items.join(', '));

/**
 * 劳务用工结算:按日期对比同项目施工日志里该班组的出勤人数(用工人数多于日志人数 / 没有施工日志的日期 → 黄)、
 * 人工费(5401.05)已发生占当前预算、日单价高于班组默认单价 20%(黄)、劳务分包单位风险
 */
const laborTimesheet: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const team = await db.laborTeam.findUnique({ where: { id: String(d.teamId) } });
  if (!team) return [];
  const facts: ReviewFact[] = [];
  const lines = d.lines ?? [];
  const sheet = new Map<string, number>();
  for (const l of lines) sheet.set(isoDay(l.workDate), (sheet.get(isoDay(l.workDate)) ?? 0) + Number(l.headcount ?? 0));
  const dates = [...sheet.keys()].sort();
  if (dates.length) {
    const logs = await db.constructionLog.findMany({
      where: { projectId: String(d.projectId), docDate: { in: dates.map((x) => new Date(`${x}T00:00:00.000Z`)) }, status: { in: LIVE } },
      select: { docDate: true, lines: { select: { team: true, headcount: true } } },
    });
    const names = [team.nameZh, team.nameEn].map(norm).filter(Boolean);
    const match = (t: string) => names.some((n) => norm(t).includes(n));
    const logged = new Map<string, number>();
    for (const lg of logs) logged.set(isoDay(lg.docDate), (logged.get(isoDay(lg.docDate)) ?? 0) + lg.lines.filter((x) => match(x.team)).reduce((s, x) => s + x.headcount, 0));
    const over = dates.filter((x) => logged.has(x) && sheet.get(x)! > logged.get(x)!);
    const noLog = dates.filter((x) => !logged.has(x));
    if (over.length) {
      facts.push(warn(`用工人数多于施工日志里该班组出勤人数的日期:${list(over.map((x) => `${x}(用工 ${sheet.get(x)} / 日志 ${logged.get(x)})`))}`,
        `Headcount exceeds the team attendance in the site log on: ${listEn(over.map((x) => `${x} (timesheet ${sheet.get(x)} / log ${logged.get(x)})`))}`));
    }
    if (noLog.length) {
      facts.push(warn(`${noLog.length} 个日期没有对应的施工日志:${list(noLog)}`, `${noLog.length} date(s) have no site log: ${listEn(noLog)}`));
    }
    if (!over.length && !noLog.length) facts.push(ok(`${dates.length} 个用工日期的人数均不超过施工日志出勤`, `Headcount on all ${dates.length} dates is within the site logs`));
  }
  // 日单价高于班组默认单价 20%
  if (team.dailyRate.gt(0) && team.currency === d.currency) {
    const high = lines.filter((l) => D(l.price).gt(team.dailyRate.mul(1.2))).map((l) => `${isoDay(l.workDate)}(${D(l.price)})`);
    if (high.length) {
      facts.push(warn(`日单价高于班组默认单价 ${team.dailyRate} 的 20% 以上:${list(high)}`, `Day rate is more than 20% above the team default ${team.dailyRate}: ${listEn(high)}`, true));
    }
  }
  const bf = await budgetFact(db, String(d.projectId), '5401.05', async () => (d.status === 'approved' ? D(0) : D(d.baseAmount)));
  if (bf) facts.push(bf);
  facts.push(...(await partnerFacts(db, d.partnerId, { zh: '劳务分包单位', en: 'Labour subcontractor' })));
  return facts;
};

/**
 * 设备使用记录:单价与设备档案不一致(黄)、同日被其他记录占用(红)、机械使用费(5401.04)已发生占当前预算、出租方风险
 */
const equipmentUsage: ReviewFactsFn = async (db: Db, d: DocRecord) => {
  const lines = d.lines ?? [];
  if (!lines.length) return [];
  const facts: ReviewFact[] = [];
  const eqs = await db.equipment.findMany({ where: { id: { in: [...new Set(lines.map((l) => String(l.equipmentId)))] } }, select: { id: true, nameZh: true, nameEn: true, rate: true, currency: true } });
  const diff = lines.flatMap((l) => {
    const eq = eqs.find((x) => x.id === String(l.equipmentId));
    return eq && eq.currency === d.currency && !D(l.price).equals(eq.rate) ? [`${eq.nameZh}(${D(l.price)} / 档案 ${eq.rate})`] : [];
  });
  if (diff.length) {
    facts.push(warn(`单价与设备档案单价不一致:${list([...new Set(diff)])}`, `Rate differs from the equipment record: ${listEn([...new Set(diff)])}`, true));
  }
  const clashes = await usageClashes(db, d);
  if (clashes.length) {
    const zh = clashes.map((c) => (c.kind === 'dup' ? `${c.name} ${c.date}(本单重复)` : c.kind === 'hours' ? `${c.name} ${c.date}(合计 ${c.hours} 小时)` : `${c.name} ${c.date}(已被 ${c.docNo} 占用)`));
    facts.push(risk(`设备在这些日期已被其他使用记录占用或超时:${list(zh)}`, `Equipment is already taken or over 24 hours on: ${listEn(zh)}`));
  } else {
    facts.push(ok('所用设备在这些日期没有被其他使用记录占用', 'No other usage record occupies this equipment on these dates'));
  }
  const bf = await budgetFact(db, String(d.projectId), '5401.04', async () => (d.status === 'approved' ? D(0) : D(d.rentAmount).mul(D(d.rate)).toDecimalPlaces(2)));
  if (bf) facts.push(bf);
  for (const id of new Set(lines.filter((l) => l.ownership === 'rented' && l.lessorId).map((l) => String(l.lessorId)))) {
    facts.push(...(await partnerFacts(db, id, { zh: '出租方', en: 'Lessor' })));
  }
  return facts;
};

export const ENG_REVIEW: Record<string, ReviewFactsFn> = {
  owner_measurement: ownerMeasurement,
  sub_settlement: subSettlement,
  material_issue: materialIssue,
  final_settlement: finalSettlement('main'),
  sub_final_settlement: finalSettlement('sub'),
  retention_release: retentionRelease('main'),
  sub_retention_release: retentionRelease('sub'),
  cost_budget: costBudget,
  labor_timesheet: laborTimesheet,
  equipment_usage: equipmentUsage,
};
