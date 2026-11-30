// 餐饮行业包的服务端提示语(双语),模块加载时注册到 common/i18n(核心字典不再带行业文案)
import { registerMessages } from '../../common/i18n';

registerMessages({
  'catering.warehouseInvalid': { zh: '仓库不存在或已停用', en: 'The warehouse does not exist or is inactive' },
  'catering.itemInvalid': { zh: '「{item}」已停用或是服务项目,不能出入库', en: '"{item}" is inactive or a service item' },
  'catering.noRecipe': { zh: '「{item}」还没有已审批的配方(物料清单)', en: '"{item}" has no approved recipe (BOM)' },
  'catering.customerInvalid': { zh: '客户不存在、已停用或不是客户', en: 'The customer does not exist, is inactive or is not a customer' },
  'catering.periodOrder': { zh: '结算期间的结束日不能早于开始日', en: 'The period end cannot be earlier than the start' },
  'catering.outOfPeriod': { zh: '第 {row} 行日期不在结算期间内', en: 'Row {row} is outside the billing period' },
  'catering.noMealRate': { zh: '第 {row} 行没有单价,团餐餐标里也查不到', en: 'Row {row} has no price and no agreed meal rate was found' },
  'catering.dupMealLine': { zh: '{date} {meal} 重复,请合并成一行', en: '{date} {meal} appears more than once' },
  'catering.dupMeal': { zh: '{date} {meal} 已在结算单 {docNo} 里结算过', en: '{date} {meal} was already billed on {docNo}' },
});
