// 车辆管理(核心)的服务端提示语(双语),模块加载时注册到 common/i18n
import { registerMessages } from '../../common/i18n';

registerMessages({
  'masterdata.licenseOwner': { zh: '证照须填车辆或司机(二选一)', en: 'A licence belongs to either a vehicle or a driver' },
  'masterdata.vehicleOwner': { zh: '外协车请选择车主(往来单位)', en: 'Select the owner of a hired vehicle' },
  'vehicle.timeOrder': { zh: '预计还车时间必须晚于用车开始时间', en: 'The expected return must be after the start time' },
  'vehicle.passengersRequired': { zh: '乘用车申请请填写乘车人数', en: 'Enter the number of passengers for a passenger car request' },
  'vehicle.cargoRequired': { zh: '运输车申请请填写货物', en: 'Enter the cargo for a transport vehicle request' },
  'vehicle.vehicleInvalid': { zh: '车辆不存在、已停用或已报废', en: 'The vehicle does not exist, is inactive or retired' },
  'vehicle.categoryMismatch': { zh: '车辆 {plate} 的类别与申请不符(特种车可派给运输申请)', en: 'Vehicle {plate} does not match the requested category (special vehicles may serve transport requests)' },
  'vehicle.driverRequired': { zh: '申请要求司机,请选择司机', en: 'A driver was requested; select one' },
  'vehicle.driverInvalid': { zh: '司机不存在或已停用', en: 'The driver does not exist or is inactive' },
  'vehicle.overlap': { zh: '车辆 {plate} 在该时间段已被用车申请 {docNo} 占用', en: 'Vehicle {plate} is already booked for this period by request {docNo}' },
  'vehicle.odometerBack': { zh: '回场里程不能小于出车里程 {start}', en: 'The end odometer cannot be below the start {start}' },
});
