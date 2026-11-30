// 制造行业包的界面词条(自动合并进 i18n,见 i18n/index.ts):导出 { 'zh-CN': {...}, 'en-US': {...} },与 i18n/packs/*.ts 同格式
export default {
  'zh-CN': {
    mfg: {
      item: '物料', uom: '单位', need: '未领需求', stock: '现存量', onOrder: '在途采购', requested: '已申请未下单', inProduction: '在制', short: '缺料', make: '自制', buy: '外购(随采购申请)', createMo: '生成下级工单', action: '处理', enough: '够用',
      onlyShort: '只看缺料', refresh: '刷新', byProject: '按项目处理缺料', noShortage: '当前没有缺料', needBy: '最早需用 {{date}}',
      createPr: '生成采购申请', orders: '涉及工单',
      tip: '统计 {{n}} 张已审批、未完工、项目在用的生产工单:未领需求 = 需用量 − 已领用;供给 = 全部仓库现存量 + 已审批采购订单未入库量 + 还没下单的采购申请 + 以该物料为产品的工单未完工量(在制);有 BOM 的用料是自制件,缺了生成下级工单,其余随采购申请;按计划开工日先后分配供给,分不到的即缺料,归到工单所属项目。',
    },
    nav: {
      mfg: '生产制造', mrp: '缺料分析',
    },
    doctype: {
      production_order: '生产工单', production_issue: '生产领料单', production_return: '生产退料单', production_receipt: '完工入库单',
      work_report: '报工单', cost_allocation: '成本分摊单',
    },
    bizmod: {
      group_manufacturing: '制造',
    },
  },
  'en-US': {
    mfg: {
      item: 'Material', uom: 'UoM', need: 'Open Requirement', stock: 'On Hand', onOrder: 'On Order', requested: 'Requested (not ordered)', inProduction: 'In Production', short: 'Shortage', make: 'Made', buy: 'Bought (in requisition)', createMo: 'Create Sub-order', action: 'Action', enough: 'Covered',
      onlyShort: 'Shortages only', refresh: 'Refresh', byProject: 'Shortages by project', noShortage: 'No shortages', needBy: 'Earliest need {{date}}',
      createPr: 'Create Purchase Requisition', orders: 'Orders',
      tip: 'Covers {{n}} approved, unfinished production orders: open requirement = required − issued; supply = on hand in all warehouses + open approved purchase orders + requisitions not yet ordered + open production orders for the item (in production); items with their own BOM are made (create a sub-order), others are bought; supply is allocated by planned start date and what remains uncovered is the shortage, grouped by the order\'s project.',
    },
    nav: {
      mfg: 'Manufacturing', mrp: 'Material Shortage',
    },
    doctype: {
      production_order: 'Production Order', production_issue: 'Production Issue', production_return: 'Production Return', production_receipt: 'Production Receipt',
      work_report: 'Work Report', cost_allocation: 'Cost Allocation',
    },
    bizmod: {
      group_manufacturing: 'Manufacturing',
    },
  },
};
