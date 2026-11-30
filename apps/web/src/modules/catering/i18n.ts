// 餐饮行业包的界面词条(自动合并进 i18n,见 i18n/index.ts):导出 { 'zh-CN': {...}, 'en-US': {...} },与 i18n/packs/*.ts 同格式
export default {
  'zh-CN': {
    catering: {
      dishTab: '菜品成本卡', foodTab: '食材成本率与用料差异',
      dish: '菜品', price: '售价', promo: '促销', netPrice: '不含税售价(本位币)', portionCost: '份成本', margin: '单份毛利', costRate: '食材成本率',
      soldQty: '销量', revenue: '收入(不含税)', klass: '菜单分析', recipe: '配方', noCost: '缺成本',
      ingredient: '食材', portionQty: '每份用量(含损耗)', unitCost: '单位成本',
      groupRevenue: '其中团餐', theo: '理论耗用', issue: '领用', variance: '盘点差异', actual: '实际耗用', theoRate: '理论成本率', actualRate: '实际成本率',
      theoQty: '理论用量', issueQty: '领用量', varQty: '盘亏(+)/盘盈(−)', varRate: '差异率', byIngredient: '按食材(盘亏金额从高到低)',
      dishTip: '金额为本位币。份成本 = 配方每份用量(含损耗)× 食材单位成本(门店仓库移动加权成本,没库存取全公司平均,半成品按其配方往下算);售价取期末日价格表并扣除商品默认销项税。菜单分析:销量达到平均销量({{avg}})的 70% 算受欢迎,单份毛利不低于加权平均({{margin}})算高毛利。',
      foodTip: '金额为本位币,按门店仓库库存流水统计。理论耗用 = 日结按配方扣的原料;领用 = 厨房领用单;盘点差异 = 盘点调整(正数为盘亏,即实际比理论多用);实际 = 理论 + 领用 + 盘点差异。期间最好以盘点日为界。',
      k: { star: '明星', plowhorse: '金牛', puzzle: '谜题', dog: '瘦狗' },
    },
    nav: {
      catering: '餐饮业务', foodCost: '餐饮成本分析', recipe: '菜品配方', mdMealRate: '团餐餐标',
    },
    doctype: {
      kitchen_production: '中央厨房加工单', kitchen_issue: '厨房领用单', group_meal: '团餐结算单',
    },
  },
  'en-US': {
    catering: {
      dishTab: 'Dish Costing', foodTab: 'Food Cost & Variance',
      dish: 'Dish', price: 'Price', promo: 'Promo', netPrice: 'Net Price (base)', portionCost: 'Portion Cost', margin: 'Margin / Portion', costRate: 'Food Cost %',
      soldQty: 'Sold', revenue: 'Revenue (net)', klass: 'Menu Class', recipe: 'Recipe', noCost: 'No cost',
      ingredient: 'Ingredient', portionQty: 'Qty / Portion (incl. loss)', unitCost: 'Unit Cost',
      groupRevenue: 'of which Group Meals', theo: 'Theoretical', issue: 'Issued', variance: 'Count Variance', actual: 'Actual', theoRate: 'Theoretical %', actualRate: 'Actual %',
      theoQty: 'Theoretical Qty', issueQty: 'Issued Qty', varQty: 'Loss (+) / Gain (−)', varRate: 'Variance %', byIngredient: 'By ingredient (largest loss first)',
      dishTip: 'Base currency. Portion cost = recipe qty per portion (incl. loss) × ingredient unit cost (store warehouse moving average; company average if out of stock; semi-finished items costed from their recipe). Price is from the price book on the end date, net of the item’s default output tax. Popular = sold ≥ 70% of the average ({{avg}}); high margin = margin ≥ the weighted average ({{margin}}).',
      foodTip: 'Base currency, from stock moves of the store warehouse. Theoretical = recipe deductions from daily settlements; Issued = kitchen issues; Count variance = stock count adjustments (positive = loss); Actual = theoretical + issued + variance. Align the period with stock count dates.',
      k: { star: 'Star', plowhorse: 'Plowhorse', puzzle: 'Puzzle', dog: 'Dog' },
    },
    nav: {
      catering: 'Catering', foodCost: 'Food Cost Analysis', recipe: 'Recipes', mdMealRate: 'Group Meal Rates',
    },
    doctype: {
      kitchen_production: 'Kitchen Production', kitchen_issue: 'Kitchen Issue', group_meal: 'Group Meal Billing',
    },
  },
};
