// 菜单声明辅助函数与单据同义词表:nav.tsx(核心板块)和各行业 pack.tsx(行业板块)共用。
// 单独成文件是为了避免 nav.tsx ↔ 行业 pack 循环引用。
import { ReactNode } from 'react';
import type { MenuDef } from './nav';

/** 通用单据(/biz/:docType)菜单项 */
/**
 * 单据的口语同义词(顶栏搜索、AI 助手链接候选共用):用户说的往往不是单据名(「年假」→ 请假审批、「挪仓库」→ 调拨单)。
 * 只放 ≥2 字、不会和别的单据撞车的说法;「报销」「合同」这类泛词别放。改完跑 pnpm ai:check
 */
export const DOC_KEYWORDS: Record<string, string[]> = {
  hiring_request: ['招聘', '招人', '招工', '要招', '用人需求'],
  hr_onboard: ['入职', '报到', '新员工', '新人入职'],
  hr_transfer: ['调岗', '调动', '调回', '换岗', '换部门'],
  hr_resign: ['离职', '辞职', '辞退', '解聘', '劳动合同到期'],
  leave_request: ['请假', '年假', '病假', '事假', '调休', '婚假', '产假', '丧假', '探亲假'],
  business_trip: ['出差'],
  overseas_trip: ['出国', '回国', '出境', '去中国', '境外出差'],
  seal_request: ['盖章', '用印', '公章', '合同章', '法人章'],
  supplies_request: ['办公用品', '文具', '打印纸', 'A4纸', '领用办公'],
  asset_request: ['申购电脑', '资产报废', '资产调拨'],
  dorm_checkin: ['住宿舍', '入住宿舍', '宿舍登记'],
  dorm_checkout: ['退宿', '搬出宿舍'],
  travel_claim: ['差旅', '住宿费', '酒店费', '机票', '车票', '出差报销', '出差补助'],
  loan_bill: ['借款', '借钱', '备用金', '预支'],
  payment_request: ['付款申请', '服务费', '没有合同', '无合同付款', '付税'],
  deposit_payment: ['保证金', '投标保证金', '履约保证金'],
  sales_invoice: ['开票', '开发票'],
  purchase_invoice: ['收到发票', '供应商发票'],
  contract_approval: ['签合同', '合同审批', '租赁合同'],
  contract_supplement: ['合同金额增加', '合同变更', '增加合同额', '延期合同'],
  contract_termination: ['终止合同', '解除合同', '合同不做'],
  poa_request: ['授权书', '委托书', '授权委托'],
  quotation: ['报价'],
  purchase_requisition: ['请购', '要买'],
  purchase_inquiry: ['比价', '询价'],
  purchase_order: ['下采购单'],
  goods_receipt: ['到货', '收货'],
  landed_cost: ['海运费', '清关费', '运杂费', '到岸成本'],
  stock_transfer: ['挪库', '移库', '转仓', '另一个仓库'],
  stock_count: ['盘点', '盘库'],
  delivery_note: ['发货', '报关'],
  export_refund: ['退税'],
  project_setup: ['立项', '新项目'],
  owner_measurement: ['工程量', '业主计量', '进度款申请'],
  variation_order: ['设计变更', '工程签证'],
  sub_settlement: ['分包结算', '分包进度款', '对下计量'],
  sub_retention_release: ['退质保金', '退还质保金'],
  retention_release: ['收质保金', '收回质保金'],
  material_issue: ['领料', '领材料', '领钢筋', '领水泥'],
  material_return: ['退料'],
  construction_log: ['写日志', '施工记录'],
  labor_timesheet: ['班组结算', '工人工资', '劳务结算', '点工'],
  equipment_usage: ['设备台班', '机械使用'],
  production_receipt: ['完工入库', '生产完'],
  production_order: ['生产任务', '排产'],
  work_report: ['报工', '工时'],
  daily_settlement: ['营业款', '日结', '交款'],
  member_topup: ['充值', '储值'],
  price_change: ['调价', '改价'],
  promotion: ['促销', '打折', '优惠活动'],
  store_requisition: ['要货', '补货', '门店缺货'],
  kitchen_production: ['中央厨房', '半成品'],
  night_audit: ['夜审'],
};
/** 通用单据菜单项;keywords = 口语同义词(行业包在 pack.tsx 里直接传,核心单据查 DOC_KEYWORDS) */
export const doc = (code: string, perm: string, labelKey = `doctype.${code}`, keywords: string[] = []): MenuDef => {
  const kw = [...(DOC_KEYWORDS[code] ?? []), ...keywords];
  return { key: `biz-${code}`, labelKey, path: `/biz/${code}`, perm: `${perm}:view`, ...(kw.length ? { keywords: kw } : {}) };
};
/** 基础资料菜单项 */
export const md = (entity: string, labelKey: string): MenuDef =>
  ({ key: `md-${entity}`, labelKey, path: `/masterdata/${entity}`, perm: 'masterdata:view' });
/** 基础资料设置页:菜单只给有该模块设置权限的人(managePerm 与后端 entities.ts 的维护权限一致,每个模块一个设置权限) */
export const mdSet = (entity: string, labelKey: string, managePerm: string): MenuDef =>
  ({ ...md(entity, labelKey), perm: managePerm, alsoPerm: 'masterdata:view', entry: true });
export const page = (path: string, labelKey: string, perm?: string, extra?: Partial<MenuDef>): MenuDef =>
  ({ key: path, labelKey, path, perm, ...extra });
export const group = (key: string, labelKey: string, children: MenuDef[], settings?: MenuDef[]): MenuDef => ({ key, labelKey, group: true, children, settings });
/** 分区小标题:后面的板块(直到下一个分区标题)都属于这个分区 */
export const heading = (key: string, labelKey: string, icon: ReactNode, color: string): MenuDef => ({ key, labelKey, icon, color, heading: true });
export const board = (key: string, labelKey: string, icon: ReactNode, children: MenuDef[], module?: string, settings?: MenuDef[]): MenuDef =>
  ({ key, labelKey, icon, children, module, settings });
/** 给菜单项 / 阶段分组标模块(板块里只有部分页面属于另一个模块时用) */
export const only = (module: string, m: MenuDef): MenuDef => ({ ...m, module });
