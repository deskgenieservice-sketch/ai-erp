// 门店行业包的服务端提示语(双语),模块加载时注册到 common/i18n(核心字典不再带行业文案)
import { registerMessages } from '../../common/i18n';

registerMessages({
  'store.storeInvalid': { zh: '门店不存在或已停用', en: 'The store does not exist or is inactive' },
  'store.noWarehouse': { zh: '门店设置了扣库存但没有指定仓库,请在门店档案里补上仓库或改为「不扣库存」', en: 'The store deducts stock but has no warehouse; set one in the store master' },
  'store.channelInvalid': { zh: '收款渠道不存在或已停用', en: 'The payment channel does not exist or is inactive' },
  'store.channelAccount': { zh: '收款渠道「{name}」没有设置清算科目,请在收款渠道里补上', en: 'Payment channel "{name}" has no clearing account' },
  'store.noPayments': { zh: '请填写收款渠道金额', en: 'Enter the payments by channel' },
  'store.paymentsMismatch': { zh: '收款合计 {paid} 与日结金额 {total} 不一致', en: 'Payments {paid} do not match the total {total}' },
  'store.creditPartner': { zh: '「{name}」是挂账,请选择客户', en: '"{name}" is on account; select a customer' },
  'store.memberInvalid': { zh: '会员不存在或已停用', en: 'The member does not exist or is inactive' },
  'store.memberCurrency': { zh: '会员储值币种为 {currency},与本单币种不一致', en: 'The member balance is in {currency}, different from this document' },
  'store.memberBalance': { zh: '会员 {name} 余额 {balance},不够扣 {need}', en: 'Member {name} balance {balance} is below {need}' },
  'store.topupChannel': { zh: '储值只能用现金、刷卡、转账、移动支付收款', en: 'Top-ups can only be received by cash, card, transfer or mobile payment' },
});
