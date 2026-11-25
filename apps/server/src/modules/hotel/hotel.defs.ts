// ============================================================
// 酒店行业包(建在门店运营底座之上:酒店 = 类型为「酒店」的门店)
//   房型(主数据):房间数、房费收入项目、门市价
//   夜审日报 YS:每个营业日从前台系统导入按房型的客房统计(可售、维修停用、售出、免费、自用、房费),
//     自动算出租率、平均房价(ADR)、每间可售房收入(RevPAR);明细留空保存时带出本酒店全部房型
//   收入与收款仍走销售日结单(房费、餐饮、其他按服务项目录入,或从前台系统导出的 Excel 导入);审批面板核对夜审房费与日结房费是否一致
// 夜审不出凭证;经营指标见 hotel.module.ts GET /hotel/kpi
// ponytail: 不做预订、排房、入住退房(交给前台系统);押金 / 预授权、挂账客户明细以后对接前台系统时再加
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { DocDef, DocRecord, ReviewFact, SectionMeta } from '../docengine/doc-def';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const count = z.coerce.number().int().min(0).max(100000);
const optCount = z.preprocess((v) => (v === '' || v === undefined ? null : v), count.nullable());

export const HOTEL_INDUSTRIES = ['hospitality'];
const GROUP = { code: 'hotel', nameZh: '酒店业务', nameEn: 'Hotel', color: '#722ed1' };
const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '经营指标(保存时计算)', titleEn: 'KPIs (calculated on save)' },
];
const LIVE = ['approving', 'approved'];

/** 某酒店某天日结单里的房费(含税):日结明细的物料是房型的房费收入项目 */
export async function settlementRoomRevenue(db: Prisma.TransactionClient, storeId: string, date: Date) {
  const types = await db.roomType.findMany({ where: { storeId, itemId: { not: null } }, select: { itemId: true } });
  const items = types.map((t) => t.itemId!);
  const docs = await db.dailySettlement.findMany({ where: { storeId, docDate: date, status: { in: LIVE } }, select: { docNo: true } });
  if (!docs.length) return null;
  const lines = items.length ? await db.dailySettlementLine.findMany({
    where: { itemId: { in: items }, doc: { storeId, docDate: date, status: { in: LIVE } } }, select: { netAmount: true, taxAmount: true },
  }) : [];
  return { docNos: docs.map((x) => x.docNo), revenue: lines.reduce((s, l) => s.add(l.netAmount).add(l.taxAmount), ZERO).toDecimalPlaces(2) };
}

export const nightAudit: DocDef = {
  code: 'night_audit', nameZh: '夜审日报', nameEn: 'Night Audit Report', prefix: 'YS', perm: 'hotel:ys',
  model: 'nightAudit', lineModel: 'nightAuditLine', sections: SECTIONS, industry: HOTEL_INDUSTRIES, plainLines: true, linesOptional: true,
  amountLabel: { zh: '房费合计(含税)', en: 'Room Revenue (incl. tax)' },
  linesTitle: { titleZh: '按房型统计(可从前台系统夜审报表的 Excel 导入;留空保存带出全部房型)', titleEn: 'By room type (import the PMS night audit Excel; leave empty to list all room types)' },
  fields: [
    { key: 'storeId', labelZh: '酒店', labelEn: 'Hotel', type: 'ref', ref: 'store', required: true, section: 'basic', span: 12, list: true },
    { key: 'guests', labelZh: '在住客人数', labelEn: 'Guests In-house', type: 'number', section: 'basic', list: true },
    { key: 'roomsAvailable', labelZh: '可售房', labelEn: 'Rooms Available', type: 'number', readonly: true, section: 'biz' },
    { key: 'roomsSold', labelZh: '售出房', labelEn: 'Rooms Sold', type: 'number', readonly: true, section: 'biz', list: true },
    { key: 'occupancy', labelZh: '出租率 %', labelEn: 'Occupancy %', type: 'number', readonly: true, section: 'biz', list: true },
    { key: 'adr', labelZh: '平均房价', labelEn: 'ADR', type: 'money', readonly: true, section: 'biz', list: true },
    { key: 'revpar', labelZh: '每间可售房收入', labelEn: 'RevPAR', type: 'money', readonly: true, section: 'biz', list: true },
  ],
  lineColumns: [
    { key: 'roomTypeId', labelZh: '房型', labelEn: 'Room Type', type: 'ref', ref: 'roomType', required: true, width: 200, aliases: ['房型', 'Room Type'] },
    { key: 'available', labelZh: '可售房(空 = 房间数 − 维修)', labelEn: 'Available', type: 'number', width: 130, precision: 0, aliases: ['可售', 'Available'] },
    { key: 'outOfOrder', labelZh: '维修停用', labelEn: 'Out of Order', type: 'number', width: 100, precision: 0, aliases: ['维修', 'OOO'] },
    { key: 'sold', labelZh: '售出', labelEn: 'Sold', type: 'number', width: 90, precision: 0, aliases: ['出租', '售出', 'Sold'] },
    { key: 'complimentary', labelZh: '免费', labelEn: 'Comp', type: 'number', width: 80, precision: 0, aliases: ['免费', 'Comp'] },
    { key: 'houseUse', labelZh: '自用', labelEn: 'House Use', type: 'number', width: 80, precision: 0, aliases: ['自用', 'House'] },
    { key: 'roomRevenue', labelZh: '房费(含税)', labelEn: 'Room Revenue', type: 'number', width: 130, precision: 2, aliases: ['房费', '房租', 'Revenue'] },
    { key: 'remark', labelZh: '说明', labelEn: 'Remark', type: 'text', width: 160 },
  ],
  headerSchema: z.object({ storeId: z.string().min(1).max(40), guests: count.default(0) }),
  lineSchema: z.object({
    roomTypeId: z.string().min(1).max(40), available: optCount, outOfOrder: count.default(0), sold: count.default(0), complimentary: count.default(0), houseUse: count.default(0),
    roomRevenue: z.coerce.number().min(0).max(1e12).default(0), remark: optStr(200),
  }),
  /** 明细为空:带出本酒店全部启用房型;可售房空 = 房间数 − 维修停用;房型须属于本酒店 */
  computeLines: async (db, h, lines) => {
    const types = h.storeId ? await db.roomType.findMany({ where: { storeId: String(h.storeId) }, orderBy: [{ sort: 'asc' }, { code: 'asc' }] }) : [];
    const rows = lines.length ? lines : types.filter((t) => t.isActive).map((t) => ({ roomTypeId: t.id, available: null, outOfOrder: 0, sold: 0, complimentary: 0, houseUse: 0, roomRevenue: 0, remark: null }));
    return rows.map((l, i) => {
      const t = types.find((x) => x.id === l.roomTypeId);
      if (!t) throw new BizException('hotel.roomTypeStore', 400, { row: i + 1 });
      const ooo = Number(l.outOfOrder ?? 0);
      return { ...l, seq: i + 1, available: l.available === null || l.available === undefined ? Math.max(0, t.roomCount - ooo) : l.available, roomRevenue: D(l.roomRevenue).toDecimalPlaces(2) };
    });
  },
  /** 出租率 = 售出 ÷ 可售;平均房价 = 房费 ÷ 售出;RevPAR = 房费 ÷ 可售(免费 / 自用不算售出) */
  computeHeader: async (_db, _h, _total, lines) => {
    const sum = (k: string) => lines.reduce((s, l) => s + Number(l[k] ?? 0), 0);
    const available = sum('available');
    const sold = sum('sold');
    const rev = lines.reduce((s, l) => s.add(D(l.roomRevenue)), ZERO);
    return {
      roomsAvailable: available, roomsSold: sold, roomRevenue: rev, totalAmount: rev,
      occupancy: available ? D(sold).div(available).mul(100).toDecimalPlaces(2) : ZERO,
      adr: sold ? rev.div(sold).toDecimalPlaces(2) : ZERO, revpar: available ? rev.div(available).toDecimalPlaces(2) : ZERO,
    };
  },
  title: (d) => `夜审日报 ${d.docDate instanceof Date ? d.docDate.toISOString().slice(0, 10) : String(d.docDate ?? '').slice(0, 10)}`,
  validate: async (db, d) => {
    const s = d.storeId ? await db.store.findUnique({ where: { id: String(d.storeId) } }) : null;
    if (!s || !s.isActive) throw new BizException('store.storeInvalid');
    if (s.kind !== 'hotel') throw new BizException('hotel.notHotel');
    if (!(d.lines ?? []).length) throw new BizException('doc.noLines');
    const seen = new Set<string>();
    for (const l of d.lines ?? []) {
      if (seen.has(String(l.roomTypeId))) throw new BizException('hotel.dupRoomType', 400, { row: l.seq as number });
      seen.add(String(l.roomTypeId));
      if (Number(l.sold) + Number(l.complimentary) + Number(l.houseUse) > Number(l.available)) throw new BizException('hotel.overAvailable', 400, { row: l.seq as number });
    }
    const dup = await db.nightAudit.findFirst({ where: { storeId: s.id, docDate: d.docDate as Date, id: { not: d.id }, status: { in: LIVE } }, select: { docNo: true } });
    if (dup) throw new BizException('hotel.dupAudit', 400, { docNo: dup.docNo });
  },
  app: { category: 'hotel', icon: 'AuditOutlined', color: '#722ed1', sort: 1 },
  launchGroup: GROUP,
};

export const HOTEL_DEFS: DocDef[] = [nightAudit];

export const HOTEL_REVIEW: Record<string, (db: Prisma.TransactionClient, d: DocRecord) => Promise<ReviewFact[]>> = {
  /** 夜审:经营指标、与当天日结单房费核对 */
  night_audit: async (db, d) => {
    const out: ReviewFact[] = [{ level: 'ok', zh: `出租率 ${D(d.occupancy).toFixed(1)}%,平均房价 ${D(d.adr).toFixed(2)},RevPAR ${D(d.revpar).toFixed(2)}`, en: `Occupancy ${D(d.occupancy).toFixed(1)}%, ADR ${D(d.adr).toFixed(2)}, RevPAR ${D(d.revpar).toFixed(2)}`, money: true }];
    if (!d.storeId) return out;
    const st = await settlementRoomRevenue(db, String(d.storeId), d.docDate as Date);
    const audit = D(d.roomRevenue).toDecimalPlaces(2);
    if (!st) out.push({ level: 'warn', zh: '当天还没有销售日结单,房费收入尚未入账', en: 'No daily settlement for this day yet' });
    else if (st.revenue.equals(audit)) out.push({ level: 'ok', money: true, zh: `房费与日结单(${st.docNos.join('、')})一致:${audit.toFixed(2)}`, en: `Room revenue matches the settlement: ${audit.toFixed(2)}` });
    else out.push({ level: 'risk', money: true, zh: `夜审房费 ${audit.toFixed(2)} 与日结单(${st.docNos.join('、')})房费 ${st.revenue.toFixed(2)} 不一致,差 ${audit.sub(st.revenue).toFixed(2)}`, en: `Audit room revenue ${audit.toFixed(2)} differs from the settlement ${st.revenue.toFixed(2)}` });
    return out;
  },
};
