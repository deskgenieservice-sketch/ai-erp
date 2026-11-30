// 零售行业包的界面词条(自动合并进 i18n,见 i18n/index.ts):导出 { 'zh-CN': {...}, 'en-US': {...} },与 i18n/packs/*.ts 同格式
export default {
  'zh-CN': {
    retail: {
      item: '商品', qty: '销量', service: '服务', discount: '让利', promoQty: '促销销量',
      marginTip: '只统计已审批的销售日结单,金额为本位币。让利 = (价格表标价 − 实际售价)× 销量;促销价也算在标价里,所以促销期内按促销价卖不算让利,低于促销价卖才算。',
    },
    nav: {
      retail: '零售业务', itemMargin: '商品毛利', mdStockLevel: '门店商品上下限',
    },
    doctype: {
      price_change: '调价单', promotion: '促销单', store_requisition: '门店要货单',
    },
  },
  'en-US': {
    retail: {
      item: 'Item', qty: 'Qty', service: 'Service', discount: 'Discount Given', promoQty: 'Qty on Promotion',
      marginTip: 'Approved settlements only, in base currency. Discount = (list price − actual price) × qty; promo prices count as the list price during a promotion.',
    },
    nav: {
      retail: 'Retail', itemMargin: 'Item Margin', mdStockLevel: 'Store Stock Levels',
    },
    doctype: {
      price_change: 'Price Change', promotion: 'Promotion', store_requisition: 'Store Requisition',
    },
  },
};
