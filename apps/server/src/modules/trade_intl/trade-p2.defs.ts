// ============================================================
// 贸易 P2 单据:佣金结算单、出口退税申报单(通用单据引擎配置)
//   佣金结算单 YJ:按代理商把挂在其名下的销售合同应计佣金结算掉,审批后合同「已结算佣金」回写,
//                  凭证借 销售费用-佣金及代理费 贷 应付账款(代理商,按合同分行);付款单关联后回写已付
//   出口退税申报单 TS:按发货单 + 物料申报应退税额与进项税额转出,凭证借 应收出口退税 贷 应交增值税(出口退税)、
//                  借 主营业务成本 贷 进项税额转出(本位币);收款单关联后回写已收
// 明细口径:数量固定 1、单价 = 本次结算佣金 / 应退税额,金额由引擎重算;只读列由 computeLines 按库重算,不信任前端
// ============================================================
import { z } from 'zod';
import { BizException } from '../../common/http';
import { bizToday } from '../../core/biz-date';
import { companyCurrency, deptCurrency } from '../../core/books';
import { currentCompanyId } from '../../core/request-context';
import { lockRow } from '../../core/row-lock';
import { DocDef, FieldMeta } from '../docengine/doc-def';
import { COMMISSION_SELECT, commissionFigures, settleableContracts } from './commission';
import { computeRefundRow, occupiedRefundKeys, pullRefundLines } from './export-refund';
import { D, itemName, optStr, SECTIONS } from '../trade/trade.defs';

const TRADE_GROUP = { code: 'trade', nameZh: '国际贸易部', nameEn: 'International Trade', color: '#1677ff' };
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM');
const periodField: FieldMeta = { key: 'period', labelZh: '期间(YYYY-MM)', labelEn: 'Period (YYYY-MM)', type: 'text', required: true, section: 'basic', list: true };

// ---------------- 佣金结算单 ----------------

export const commissionSettlement: DocDef = {
  code: 'commission_settlement', nameZh: '佣金结算单', nameEn: 'Commission Settlement', prefix: 'YJ', perm: 'trade:yj',
  model: 'commissionSettlement', lineModel: 'commissionSettlementLine', sections: SECTIONS, linesOptional: true, lineEdit: 'removeOnly',
  linesTitle: { titleZh: '结算合同(明细留空保存时自动带出该代理商未结佣金的销售合同)', titleEn: 'Contracts (leave empty to pull this agent\'s contracts with unsettled commission)' },
  fields: [
    { key: 'agentId', labelZh: '代理商', labelEn: 'Agent', type: 'ref', ref: 'partner', refFilter: { kind: 'agent' }, required: true, section: 'basic', list: true },
    periodField,
    { key: 'settledAmount', labelZh: '已付款', labelEn: 'Paid', type: 'money', readonly: true, section: 'biz' },
  ],
  // 销售合同 id(salesContractId)只在明细数据里保存,不作为列展示;列表里看合同单号
  lineColumns: [
    { key: 'contractNo', labelZh: '销售合同', labelEn: 'Sales Contract', type: 'text', readonly: true, width: 170 },
    { key: 'basisAmount', labelZh: '计佣基数', labelEn: 'Basis Amount', type: 'money', readonly: true, width: 130 },
    { key: 'commissionRate', labelZh: '佣金率(%)', labelEn: 'Rate (%)', type: 'number', readonly: true, width: 100, precision: 2 },
    { key: 'commissionDue', labelZh: '应计佣金', labelEn: 'Commission Due', type: 'money', readonly: true, width: 130 },
    { key: 'settledBefore', labelZh: '此前已结算', labelEn: 'Settled Before', type: 'money', readonly: true, width: 130 },
    { key: 'price', labelZh: '本次结算(可改小,不可超)', labelEn: 'This Settlement (reduce only)', type: 'number', width: 170, precision: 2 },
    { key: 'amount', labelZh: '金额', labelEn: 'Amount', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({ agentId: z.string().min(1).max(40), period }),
  lineSchema: z.object({
    salesContractId: z.string().min(1).max(40),
    price: z.coerce.number().min(0).max(1e9).nullish(),
    remark: optStr(200),
  }),
  title: (d) => `佣金结算 ${d.period ?? ''}`.trim(),
  defaults: () => ({ period: bizToday().slice(0, 7) }),
  /**
   * 明细为空:自动带出该代理商所有已审批、本次可结 > 0、币种与本单一致的销售合同(本次结算默认 = 可结金额);
   * 有明细:按合同重算只读列,并校验合同属于该代理商且已审批、本次结算 ≤ 应计 − 此前已结算
   */
  computeLines: async (db, h, lines) => {
    const agentId = h.agentId ? String(h.agentId) : '';
    const cur = String(h.currency);
    let rows = lines;
    if (!rows.length) {
      if (!agentId) return [];
      rows = (await settleableContracts(db, agentId, cur)).map((c) => ({ salesContractId: c.id, price: null, remark: null }));
    }
    const ids = rows.map((l) => String(l.salesContractId));
    const contracts = await db.salesContract.findMany({ where: { id: { in: ids } }, select: COMMISSION_SELECT });
    const seen = new Set<string>();
    return rows.map((l, i) => {
      const id = String(l.salesContractId);
      const sc = contracts.find((c) => c.id === id);
      if (!sc || sc.status !== 'approved' || sc.agentId !== agentId || sc.currency !== cur) throw new BizException('trade.ycContract', 400, { docNo: sc?.docNo ?? id });
      if (seen.has(id)) throw new BizException('trade.ycDup', 400, { docNo: sc.docNo });
      seen.add(id);
      const fig = commissionFigures(sc);
      const left = fig.left.gt(0) ? fig.left : D(0);
      const price = l.price === null || l.price === undefined ? left : D(l.price).toDecimalPlaces(2);
      if (price.gt(left)) throw new BizException('trade.ycOver', 400, { docNo: sc.docNo, left: left.toString() });
      return { ...l, seq: i + 1, contractNo: sc.docNo, basisAmount: fig.basisAmount, commissionRate: fig.commissionRate, commissionDue: fig.commissionDue, settledBefore: fig.settledBefore, qty: 1, price };
    });
  },
  validate: async (db, d) => {
    const lines = d.lines ?? [];
    if (!lines.length) throw new BizException('trade.ycNone');
    const agent = await db.partner.findUnique({ where: { id: String(d.agentId) }, select: { kinds: true, isActive: true } });
    if (!agent || !agent.isActive || !agent.kinds.includes('agent')) throw new BizException('trade.ycAgent');
    // 先锁合同行再读已结算数,防止两张结算单并发审批都通过
    const ids = [...new Set(lines.map((l) => String(l.salesContractId)))].sort();
    for (const id of ids) await lockRow(db, 'salesContract', id);
    const contracts = await db.salesContract.findMany({ where: { id: { in: ids } }, select: COMMISSION_SELECT });
    const seen = new Set<string>();
    for (const l of lines) {
      const id = String(l.salesContractId);
      const sc = contracts.find((c) => c.id === id);
      if (!sc || sc.status !== 'approved' || sc.agentId !== d.agentId || sc.currency !== d.currency) throw new BizException('trade.ycContract', 400, { docNo: sc?.docNo ?? id });
      if (seen.has(id)) throw new BizException('trade.ycDup', 400, { docNo: sc.docNo });
      seen.add(id);
      const price = D(l.price);
      if (!price.gt(0)) throw new BizException('trade.ycZero', 400, { docNo: sc.docNo });
      const left = commissionFigures(sc).left;
      if (price.gt(left)) throw new BizException('trade.ycOver', 400, { docNo: sc.docNo, left: (left.gt(0) ? left : D(0)).toString() });
    }
  },
  /** 审批通过:各合同「已结算佣金」累加本次结算金额 */
  onApproved: async (db, d) => {
    for (const l of d.lines ?? []) {
      await db.salesContract.update({ where: { id: String(l.salesContractId) }, data: { commissionSettled: { increment: D(l.price) } } });
    }
  },
  progress: (d) => [{ labelZh: '付款进度', labelEn: 'Paid', done: Number(d.settledAmount ?? 0), total: Number(d.totalAmount ?? 0) }],
  pushTo: [{
    target: 'payment', labelZh: '生成付款单', labelEn: 'Create Payment',
    map: (d) => ({
      header: { partnerId: d.agentId, sourceType: 'commission_settlement', sourceId: d.id, totalAmount: Number(d.totalAmount) - Number(d.settledAmount ?? 0) },
      lines: [],
    }),
  }],
  app: { category: 'trade', icon: 'DollarOutlined', color: '#eb2f96', sort: 5.8 },
  launchGroup: TRADE_GROUP,
};

// ---------------- 出口退税申报单 ----------------

export const exportRefund: DocDef = {
  code: 'export_refund', nameZh: '出口退税申报单', nameEn: 'Export VAT Refund Declaration', prefix: 'TS', perm: 'trade:ts',
  model: 'exportRefund', lineModel: 'exportRefundLine', sections: SECTIONS, linesOptional: true, lineEdit: 'removeOnly',
  linesTitle: { titleZh: '申报明细(明细留空保存时自动带出本期间已报关未申报的发货单行)', titleEn: 'Declaration lines (leave empty to pull this period\'s declared, un-filed delivery lines)' },
  fields: [
    periodField,
    { key: 'refundTotal', labelZh: '应退税额合计', labelEn: 'Refund Total', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'transferOutTotal', labelZh: '进项税额转出合计', labelEn: 'Input Tax Transferred Out', type: 'money', readonly: true, section: 'biz' },
    { key: 'receivedAmount', labelZh: '已收退税款', labelEn: 'Refund Received', type: 'money', readonly: true, section: 'biz' },
  ],
  // 发货单 id(deliveryId)只在明细数据里保存,不作为列展示;qty 固定 1、price = 应退税额,「应退税额」列即金额列
  lineColumns: [
    { key: 'deliveryNo', labelZh: '发货单', labelEn: 'Delivery Note', type: 'text', readonly: true, width: 170 },
    { key: 'customsDeclNo', labelZh: '报关单号', labelEn: 'Customs Decl. No.', type: 'text', readonly: true, width: 150 },
    { key: 'itemId', labelZh: '物料', labelEn: 'Item', type: 'ref', ref: 'item', readonly: true, width: 220 },
    { key: 'shipQty', labelZh: '出口数量', labelEn: 'Export Qty', type: 'number', readonly: true, width: 110, precision: 3 },
    { key: 'costBase', labelZh: '出库成本(本位币)', labelEn: 'Cost (base)', type: 'money', readonly: true, width: 140 },
    { key: 'vatRate', labelZh: '进项税率(%)', labelEn: 'Input VAT (%)', type: 'number', readonly: true, width: 110, precision: 2 },
    { key: 'refundRate', labelZh: '退税率(%)', labelEn: 'Refund Rate (%)', type: 'number', readonly: true, width: 100, precision: 2 },
    { key: 'amount', labelZh: '应退税额', labelEn: 'Refund Amount', type: 'money', readonly: true, width: 130 },
    { key: 'transferOut', labelZh: '进项税额转出', labelEn: 'Transfer-out', type: 'money', readonly: true, width: 130 },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 180 },
  ],
  headerSchema: z.object({ period }),
  lineSchema: z.object({
    deliveryId: z.string().min(1).max(40),
    itemId: z.string().min(1).max(40),
    remark: optStr(200),
  }),
  title: (d) => `出口退税 ${d.period ?? ''}`.trim(),
  defaults: () => ({ period: bizToday().slice(0, 7) }),
  // 申报按本位币,单据币种默认取当前公司的本位币
  loadDefaults: async (db) => ({ currency: await companyCurrency(db, currentCompanyId()) }),
  /** 明细为空:带出申报所属期内已审批、有报关单号、未申报的全部发货单行;每行按发货单 + 物料重算只读列(退税率取物料档案) */
  computeLines: async (db, h, lines) => {
    const rows = lines.length ? lines : (await pullRefundLines(db, String(h.period ?? ''))).map((k) => ({ ...k, remark: null }));
    const out: Record<string, unknown>[] = [];
    for (const [i, l] of rows.entries()) {
      const r = await computeRefundRow(db, { deliveryId: String(l.deliveryId), itemId: String(l.itemId) });
      out.push({
        ...l, seq: i + 1, deliveryNo: r.deliveryNo, customsDeclNo: r.customsDeclNo, shipQty: r.shipQty, costBase: r.costBase, vatRate: r.vatRate,
        refundRate: r.refundRate, refundAmount: r.refundAmount, transferOut: r.transferOut, qty: 1, price: r.refundAmount,
      });
    }
    return out;
  },
  computeHeader: async (_db, _h, _total, lines) => ({
    refundTotal: lines.reduce((s, l) => s.add(D(l.refundAmount)), D(0)),
    transferOutTotal: lines.reduce((s, l) => s.add(D(l.transferOut)), D(0)),
  }),
  /**
   * 每行:发货单已审批、报关单号非空、退税率 > 0、同一发货单同一物料不重复且未被其他有效(审批中 / 已审批)申报单占用;
   * 先锁发货单行再查占用,防止两张申报单并发提交都通过
   */
  validate: async (db, d) => {
    const lines = d.lines ?? [];
    if (!lines.length) throw new BizException('trade.tsNone');
    // 本位币 = 单据所属公司的本位币
    const baseCode = d.deptId ? await deptCurrency(db, String(d.deptId)) : await companyCurrency(db, currentCompanyId());
    if (d.currency !== baseCode) throw new BizException('trade.tsCurrency', 400, { currency: baseCode });
    const ids = [...new Set(lines.map((l) => String(l.deliveryId)))].sort();
    for (const id of ids) await lockRow(db, 'deliveryNote', id);
    const dns = await db.deliveryNote.findMany({ where: { id: { in: ids } }, select: { id: true, docNo: true, status: true, customsDeclNo: true } });
    const occupied = await occupiedRefundKeys(db, ids, d.id);
    const seen = new Set<string>();
    for (const l of lines) {
      const dn = dns.find((x) => x.id === l.deliveryId);
      if (!dn || dn.status !== 'approved') throw new BizException('trade.tsDelivery', 400, { docNo: dn?.docNo ?? String(l.deliveryNo ?? l.deliveryId) });
      if (!dn.customsDeclNo?.trim()) throw new BizException('trade.tsNoCustoms');
      const item = await itemName(db, l.itemId);
      if (!D(l.refundRate).gt(0)) throw new BizException('trade.tsNoRate', 400, { item });
      const key = `${l.deliveryId}|${l.itemId}`;
      if (seen.has(key)) throw new BizException('trade.tsDup', 400, { docNo: dn.docNo, item });
      seen.add(key);
      const other = occupied.get(key);
      if (other) throw new BizException('trade.tsOccupied', 400, { docNo: dn.docNo, item, other });
    }
  },
  progress: (d) => [{ labelZh: '退税款收回', labelEn: 'Refund received', done: Number(d.receivedAmount ?? 0), total: Number(d.totalAmount ?? 0) }],
  pushTo: [{
    target: 'receipt', labelZh: '生成收款单(退税款)', labelEn: 'Create Receipt (refund)',
    map: async (d, db) => {
      // 付款方默认取种子里的「国家税务局(出口退税)」往来单位,没有则留空由经办人选
      const tax = await db.partner.findFirst({ where: { code: 'TAX-REFUND', isActive: true }, select: { id: true } });
      return {
        header: { partnerId: tax?.id ?? null, sourceType: 'export_refund', sourceId: d.id, totalAmount: Number(d.totalAmount) - Number(d.receivedAmount ?? 0) },
        lines: [],
      };
    },
  }],
  app: { category: 'trade', icon: 'ReconciliationOutlined', color: '#13c2c2', sort: 5.9 },
  launchGroup: TRADE_GROUP,
};

export const TRADE_P2_DEFS = [commissionSettlement, exportRefund];
