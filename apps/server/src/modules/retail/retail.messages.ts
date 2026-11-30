// 零售行业包的服务端提示语(双语),模块加载时注册到 common/i18n(核心字典不再带行业文案)
import { registerMessages } from '../../common/i18n';

registerMessages({
  'retail.dupItem': { zh: '商品「{item}」重复,请合并成一行', en: 'Item "{item}" appears more than once' },
  'retail.promoPrice': { zh: '商品「{item}」请填促销价,或在有标价时填折扣率', en: 'Enter a promo price for "{item}", or a discount when it has a list price' },
  'retail.promoHigher': { zh: '商品「{item}」促销价高于标价 {list}', en: 'Promo price of "{item}" is above the list price {list}' },
  'retail.promoDates': { zh: '结束日期不能早于开始日期', en: 'The end date cannot be earlier than the start date' },
  'retail.noNeed': { zh: '没有要货明细:门店商品库存都在下限以上,或还没设门店商品上下限', en: 'Nothing to request: stock is above the minimum levels, or no levels are set' },
});
