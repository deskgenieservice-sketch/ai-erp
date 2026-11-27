// ============================================================
// 员工宿舍(各行业通用:工程营地、工厂宿舍、酒店员工宿舍)
//   宿舍房间(主数据):楼栋 + 房号 + 床位数 + 每床月租 + 管理部门
//   入住登记单 RZ:员工(或外来人员填姓名)入住某房某床;同一床位、同一个人不能同时有两条在住记录;房间住满不能再登记
//   退宿单 TS:由入住登记单下推,填退宿日期、检查情况、赔偿;押金退还 = 押金 − 赔偿;审批后释放床位
// 床位看板、按月住宿费分摊清单见 hotel.module.ts(/dorm/board、/dorm/charges)
// ponytail: 住宿费、押金、赔偿只出清单(给工资扣款 / 成本分摊用),不自动出凭证;不做水电分表计费
// ============================================================
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { BizException } from '../../common/http';
import { bizToday } from '../../core/biz-date';
import { lockRow } from '../../core/row-lock';
import { DocDef, DocRecord, SectionMeta } from '../docengine/doc-def';

const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const ZERO = new Prisma.Decimal(0);
const optStr = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const optId = z.string().max(40).nullish().transform((v) => v || null);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDate = isoDate.nullish().transform((v) => v || null);
const money = z.coerce.number().min(0).max(1e12).nullish().transform((v) => v ?? 0);
const day = (v: unknown) => (v instanceof Date ? v : new Date(`${String(v).slice(0, 10)}T00:00:00.000Z`));

const GROUP = { code: 'dorm', nameZh: '员工宿舍', nameEn: 'Staff Dormitory', color: '#13a8a8' };
const app = (icon: string, sort: number) => ({ category: 'dorm', icon, color: '#13a8a8', sort });
const SECTIONS: SectionMeta[] = [
  { key: 'basic', titleZh: '基本信息', titleEn: 'Basic Information' },
  { key: 'biz', titleZh: '费用', titleEn: 'Charges' },
];
const LIVE = ['approving', 'approved'];

/** 某房间当前在住(审批中 / 已审批、未退宿)的登记 */
export function activeStays(db: Prisma.TransactionClient, where: Prisma.DormCheckinWhereInput) {
  return db.dormCheckin.findMany({ where: { status: { in: LIVE }, checkoutId: null, ...where }, select: { id: true, docNo: true, bedNo: true, occupantName: true, occupantId: true } });
}

async function checkStay(db: Prisma.TransactionClient, d: DocRecord) {
  const room = d.roomId ? await db.dormRoom.findUnique({ where: { id: String(d.roomId) } }) : null;
  if (!room || !room.isActive) throw new BizException('dorm.roomInvalid');
  if (!d.occupantId && !d.occupantName) throw new BizException('dorm.occupantRequired');
  if (d.occupantId) {
    const u = await db.user.findUnique({ where: { id: String(d.occupantId) }, select: { isActive: true } });
    if (!u?.isActive) throw new BizException('dorm.occupantInvalid');
    const other = await activeStays(db, { occupantId: String(d.occupantId), id: { not: d.id } });
    if (other.length) throw new BizException('dorm.alreadyStaying', 400, { name: String(d.occupantName), docNo: other[0].docNo });
  }
  if (d.expectedOut && day(d.expectedOut) < day(d.checkinDate)) throw new BizException('dorm.dateOrder');
  const stays = await activeStays(db, { roomId: room.id, id: { not: d.id } });
  const bed = stays.find((s) => s.bedNo === String(d.bedNo));
  if (bed) throw new BizException('dorm.bedTaken', 400, { bed: String(d.bedNo), name: bed.occupantName });
  if (stays.length >= room.beds) throw new BizException('dorm.roomFull', 400, { room: `${room.building} ${room.roomNo}`, beds: room.beds });
  return room;
}

export const dormCheckin: DocDef = {
  code: 'dorm_checkin', nameZh: '宿舍入住登记单', nameEn: 'Dorm Check-in', prefix: 'RZ', perm: 'dorm:rz',
  model: 'dormCheckin', sections: SECTIONS,
  fields: [
    { key: 'occupantId', labelZh: '入住员工(外来人员留空)', labelEn: 'Employee (blank for non-staff)', type: 'ref', ref: 'user', section: 'basic', list: true },
    { key: 'occupantName', labelZh: '入住人姓名(员工自动带出)', labelEn: 'Occupant Name', type: 'text', section: 'basic', list: true },
    { key: 'roomId', labelZh: '房间', labelEn: 'Room', type: 'ref', ref: 'dormRoom', required: true, section: 'basic', list: true },
    { key: 'bedNo', labelZh: '床位号', labelEn: 'Bed', type: 'text', required: true, section: 'basic', list: true },
    { key: 'checkinDate', labelZh: '入住日期', labelEn: 'Check-in Date', type: 'date', required: true, section: 'basic', list: true },
    { key: 'expectedOut', labelZh: '预计退宿', labelEn: 'Expected Check-out', type: 'date', section: 'basic' },
    { key: 'keyNo', labelZh: '钥匙 / 门卡号', labelEn: 'Key / Card No.', type: 'text', section: 'basic' },
    { key: 'checkoutDate', labelZh: '退宿日期(退宿单审批后)', labelEn: 'Checked Out', type: 'date', readonly: true, section: 'basic', list: true },
    { key: 'monthlyRate', labelZh: '每月住宿费(0 = 房间月租)', labelEn: 'Monthly Charge (0 = room rate)', type: 'money', section: 'biz' },
    { key: 'deposit', labelZh: '押金', labelEn: 'Deposit', type: 'money', section: 'biz' },
    { key: 'costDeptId', labelZh: '费用归属部门(空 = 入住人部门)', labelEn: 'Cost Department', type: 'ref', ref: 'dept', section: 'biz' },
    { key: 'projectId', labelZh: '费用归属项目', labelEn: 'Cost Project', type: 'ref', ref: 'project', section: 'biz' },
  ],
  headerSchema: z.object({
    occupantId: optId, occupantName: optStr(60), roomId: z.string().min(1).max(40), bedNo: z.string().trim().min(1).max(10), checkinDate: isoDate, expectedOut: optDate,
    keyNo: optStr(30), monthlyRate: money, deposit: money, costDeptId: optId, projectId: optId,
  }),
  defaults: () => ({ checkinDate: bizToday() }),
  /** 员工带出姓名与部门;月租 0 取房间月租 */
  computeHeader: async (db, h) => {
    const u = h.occupantId ? await db.user.findUnique({ where: { id: String(h.occupantId) }, select: { nameZh: true, deptId: true } }) : null;
    const room = h.roomId ? await db.dormRoom.findUnique({ where: { id: String(h.roomId) }, select: { monthlyRate: true } }) : null;
    return {
      occupantName: u?.nameZh ?? h.occupantName ?? '', costDeptId: h.costDeptId ?? u?.deptId ?? null,
      monthlyRate: D(h.monthlyRate).gt(0) ? h.monthlyRate : room?.monthlyRate ?? 0,
    };
  },
  title: (d) => `宿舍入住 ${d.occupantName ?? ''}`.trim(),
  validate: async (db, d) => { await checkStay(db, d); },
  /** 审批时锁房间再查一次(防两张单同时占同一床位) */
  onApproved: async (db, d) => {
    await lockRow(db, 'dormRoom', String(d.roomId));
    await checkStay(db, d);
  },
  pushTo: [{
    target: 'dorm_checkout', labelZh: '办理退宿', labelEn: 'Check Out',
    map: (d) => ({ header: { checkinId: d.id, roomId: d.roomId, occupantName: d.occupantName, checkoutDate: bizToday(), damage: 0 }, lines: [] }),
  }],
  app: app('HomeOutlined', 1),
  launchGroup: GROUP,
};

export const dormCheckout: DocDef = {
  code: 'dorm_checkout', nameZh: '宿舍退宿单', nameEn: 'Dorm Check-out', prefix: 'TS', perm: 'dorm:ts',
  model: 'dormCheckout', sections: SECTIONS,
  fields: [
    { key: 'checkinId', labelZh: '入住登记单', labelEn: 'Check-in', type: 'ref', ref: 'doc:dorm_checkin', readonly: true, required: true, section: 'basic', list: true },
    { key: 'occupantName', labelZh: '入住人', labelEn: 'Occupant', type: 'text', readonly: true, section: 'basic', list: true },
    { key: 'roomId', labelZh: '房间', labelEn: 'Room', type: 'ref', ref: 'dormRoom', readonly: true, section: 'basic', list: true },
    { key: 'checkoutDate', labelZh: '退宿日期', labelEn: 'Check-out Date', type: 'date', required: true, section: 'basic', list: true },
    { key: 'inspection', labelZh: '物品与卫生检查', labelEn: 'Inspection', type: 'textarea', section: 'basic', span: 24 },
    { key: 'damage', labelZh: '赔偿 / 扣押金', labelEn: 'Damage Charge', type: 'money', section: 'biz' },
    { key: 'depositRefund', labelZh: '退还押金', labelEn: 'Deposit Refund', type: 'money', readonly: true, section: 'biz', list: true },
  ],
  headerSchema: z.object({ checkinId: z.string().min(1).max(40), checkoutDate: isoDate, inspection: optStr(1000), damage: money }),
  computeHeader: async (db, h) => {
    const c = h.checkinId ? await db.dormCheckin.findUnique({ where: { id: String(h.checkinId) } }) : null;
    return { roomId: c?.roomId ?? '', occupantName: c?.occupantName ?? '', depositRefund: c ? Prisma.Decimal.max(ZERO, c.deposit.sub(D(h.damage))) : 0 };
  },
  title: (d) => `宿舍退宿 ${d.occupantName ?? ''}`.trim(),
  validate: async (db, d) => {
    const c = await db.dormCheckin.findUnique({ where: { id: String(d.checkinId) } });
    if (!c || c.status !== 'approved') throw new BizException('doc.badSource');
    if (c.checkoutId && c.checkoutId !== d.id) throw new BizException('dorm.checkedOut');
    const other = await db.dormCheckout.findFirst({ where: { checkinId: c.id, id: { not: d.id }, status: { in: LIVE } }, select: { docNo: true } });
    if (other) throw new BizException('dorm.checkoutExists', 400, { docNo: other.docNo });
    if (day(d.checkoutDate) < c.checkinDate) throw new BizException('dorm.dateOrder');
  },
  /** 释放床位:回写入住登记单的退宿单与退宿日期 */
  onApproved: async (db, d) => {
    await lockRow(db, 'dormCheckin', String(d.checkinId));
    const c = await db.dormCheckin.findUniqueOrThrow({ where: { id: String(d.checkinId) } });
    if (c.checkoutId && c.checkoutId !== d.id) throw new BizException('dorm.checkedOut');
    await db.dormCheckin.update({ where: { id: c.id }, data: { checkoutId: d.id, checkoutDate: day(d.checkoutDate) } });
  },
  app: app('LogoutOutlined', 2),
  launchGroup: GROUP,
};

export const DORM_DEFS: DocDef[] = [dormCheckin, dormCheckout];
