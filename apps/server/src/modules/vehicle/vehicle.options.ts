// 车辆管理(核心通用)的选项常量:车辆档案、证照、用车类别(主数据配置、单据定义与运输包共用)
export const VEHICLE_CATEGORIES = [
  { value: 'passenger', labelZh: '乘用车', labelEn: 'Passenger Car' },
  { value: 'transport', labelZh: '运输车', labelEn: 'Transport Vehicle' },
  { value: 'special', labelZh: '特种车', labelEn: 'Special Vehicle' },
];
export const VEHICLE_CATEGORY_VALUES = ['passenger', 'transport', 'special'] as const;

export const VEHICLE_TYPES = [
  { value: 'sedan', labelZh: '轿车', labelEn: 'Sedan' },
  { value: 'suv', labelZh: 'SUV', labelEn: 'SUV' },
  { value: 'mpv', labelZh: '商务车', labelEn: 'MPV' },
  { value: 'truck', labelZh: '普通货车', labelEn: 'Truck' },
  { value: 'van', labelZh: '厢式车', labelEn: 'Box Van' },
  { value: 'tanker', labelZh: '罐车', labelEn: 'Tanker' },
  { value: 'flatbed', labelZh: '平板车', labelEn: 'Flatbed' },
  { value: 'tipper', labelZh: '自卸车', labelEn: 'Tipper' },
  { value: 'pickup', labelZh: '皮卡', labelEn: 'Pickup' },
  { value: 'bus', labelZh: '客车', labelEn: 'Bus' },
  { value: 'other', labelZh: '其他', labelEn: 'Other' },
];
export const VEHICLE_TYPE_VALUES = ['sedan', 'suv', 'mpv', 'truck', 'van', 'tanker', 'flatbed', 'tipper', 'pickup', 'bus', 'other'] as const;

export const VEHICLE_OWNERSHIP = [
  { value: 'own', labelZh: '自有', labelEn: 'Own' },
  { value: 'hired', labelZh: '外协', labelEn: 'Hired' },
];

export const VEHICLE_STATUS = [
  { value: 'idle', labelZh: '空闲', labelEn: 'Idle' },
  { value: 'onTrip', labelZh: '出车中', labelEn: 'On Trip' },
  { value: 'repair', labelZh: '维修', labelEn: 'In Repair' },
  { value: 'retired', labelZh: '报废', labelEn: 'Retired' },
];

export const LICENSE_KINDS = [
  { value: 'registration', labelZh: '行驶证', labelEn: 'Registration' },
  { value: 'insurance', labelZh: '保险', labelEn: 'Insurance' },
  { value: 'roadworthiness', labelZh: '车检', labelEn: 'Roadworthiness' },
  { value: 'permit', labelZh: '营运证', labelEn: 'Operating Permit' },
  { value: 'driver_license', labelZh: '驾驶证(司机)', labelEn: "Driver's Licence" },
  { value: 'other', labelZh: '其他', labelEn: 'Other' },
];
export const LICENSE_KIND_VALUES = ['registration', 'insurance', 'roadworthiness', 'permit', 'driver_license', 'other'] as const;
