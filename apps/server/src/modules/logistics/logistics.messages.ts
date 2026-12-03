// 运输行业包的服务端提示语(双语),模块加载时注册到 common/i18n(核心字典不再带行业文案)
import { registerMessages } from '../../common/i18n';

registerMessages({
  'logistics.vehicleNoProject': { zh: '车辆 {plate} 没有设置经营项目,运输业务单据须选择已设经营项目的车辆(请到车辆档案补填)', en: 'Vehicle {plate} has no operating project; set one in the vehicle register before using it in transport documents' },
  'logistics.vehicleInvalid': { zh: '车辆不存在、已停用或已报废', en: 'The vehicle does not exist, is inactive or retired' },
  'logistics.customerInvalid': { zh: '客户不存在、已停用或不是客户', en: 'The customer does not exist, is inactive or is not a customer' },
  'logistics.vendorInvalid': { zh: '修理厂不存在、已停用或不是供应商', en: 'The workshop does not exist, is inactive or is not a supplier' },
  'logistics.vendorRequired': { zh: '挂修理厂应付时请选择修理厂', en: 'Select the workshop when the bill is payable to it' },
  'logistics.driverInvalid': { zh: '司机不存在或已停用', en: 'The driver does not exist or is inactive' },
  'logistics.driverRequired': { zh: '请选择司机(或在车辆档案设默认司机)', en: 'Select a driver (or set a default driver on the vehicle)' },
  'logistics.dateOrder': { zh: '日期先后不对:结束 / 到达 / 回车日期不能早于开始 / 装货 / 发车日期', en: 'The end date cannot be earlier than the start date' },
  'logistics.noRate': { zh: '第 {row} 行没有单价,运价表里也查不到这条线路的运价', en: 'Row {row} has no rate and none was found in the rate table' },
  'logistics.tripNoWaybill': { zh: '装车明细须由运单下推带出;空驶 / 自用趟次不填明细', en: 'Loading lines must come from a waybill; leave them empty for deadhead trips' },
  'logistics.overDispatch': { zh: '「{cargo}」派车量超过运单未派量 {left}', en: '"{cargo}" exceeds the undispatched quantity {left}' },
  'logistics.vehicleBusy': { zh: '车辆 {plate} 还在趟次 {docNo} 上,回单签收后才能再派车', en: 'Vehicle {plate} is still on trip {docNo}; record its POD first' },
  'logistics.hireFeeRequired': { zh: '外协车请填写外协运费', en: 'Enter the hire fee for a hired vehicle' },
  'logistics.hireFeeOwn': { zh: '自有车辆不填外协运费', en: 'Own vehicles have no hire fee' },
  'logistics.podExists': { zh: '这一趟已有回单签收单 {docNo}', en: 'This trip already has a proof of delivery {docNo}' },
  'logistics.odometerBack': { zh: '回车里程不能小于出车里程 {start}', en: 'The end odometer cannot be below the start {start}' },
  'logistics.overLoaded': { zh: '「{cargo}」签收量 + 货损超过装车量 {loaded}', en: '"{cargo}" signed + loss exceeds the loaded quantity {loaded}' },
  'logistics.loanShort': { zh: '司机未清借支只有 {left} {currency},不够冲本单;请改为「司机垫付待报销」或先办借款', en: 'The driver advance balance is only {left} {currency}' },
});
