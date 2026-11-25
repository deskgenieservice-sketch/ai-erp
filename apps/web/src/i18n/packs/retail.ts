// 零售:商品毛利
export default {
  'zh-CN': {
    retail: {
      item: '商品', qty: '销量', service: '服务', discount: '让利', promoQty: '促销销量',
      marginTip: '只统计已审批的销售日结单,金额为本位币。让利 = (价格表标价 − 实际售价)× 销量;促销价也算在标价里,所以促销期内按促销价卖不算让利,低于促销价卖才算。',
    },
  },
  'en-US': {
    retail: {
      item: 'Item', qty: 'Qty', service: 'Service', discount: 'Discount Given', promoQty: 'Qty on Promotion',
      marginTip: 'Approved settlements only, in base currency. Discount = (list price − actual price) × qty; promo prices count as the list price during a promotion.',
    },
  },
};
