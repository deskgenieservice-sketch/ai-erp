// 运输行业包的选项常量(主数据配置与单据定义共用)
export const VEHICLE_TYPES = [
  { value: 'truck', labelZh: '普通货车', labelEn: 'Truck' },
  { value: 'van', labelZh: '厢式车', labelEn: 'Box Van' },
  { value: 'tanker', labelZh: '罐车', labelEn: 'Tanker' },
  { value: 'flatbed', labelZh: '平板车', labelEn: 'Flatbed' },
  { value: 'tipper', labelZh: '自卸车', labelEn: 'Tipper' },
  { value: 'pickup', labelZh: '皮卡', labelEn: 'Pickup' },
  { value: 'bus', labelZh: '客车', labelEn: 'Bus' },
  { value: 'other', labelZh: '其他', labelEn: 'Other' },
];
export const VEHICLE_TYPE_VALUES = ['truck', 'van', 'tanker', 'flatbed', 'tipper', 'pickup', 'bus', 'other'] as const;

export const CHARGE_UNITS = [
  { value: 'ton', labelZh: '按吨', labelEn: 'Per Ton' },
  { value: 'trip', labelZh: '按车次', labelEn: 'Per Trip' },
  { value: 'piece', labelZh: '按件', labelEn: 'Per Piece' },
  { value: 'cbm', labelZh: '按方', labelEn: 'Per CBM' },
];
export const CHARGE_UNIT_VALUES = ['ton', 'trip', 'piece', 'cbm'] as const;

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

export const EXPENSE_KINDS = [
  { value: 'fuel', labelZh: '油费', labelEn: 'Fuel' },
  { value: 'toll', labelZh: '路桥费', labelEn: 'Tolls' },
  { value: 'levy', labelZh: '路检及杂费', labelEn: 'Road Levies' },
  { value: 'loading', labelZh: '装卸费', labelEn: 'Loading' },
  { value: 'allowance', labelZh: '司机补贴', labelEn: 'Driver Allowance' },
  { value: 'parking', labelZh: '停车费', labelEn: 'Parking' },
  { value: 'repair', labelZh: '途中维修', labelEn: 'Roadside Repair' },
  { value: 'other', labelZh: '其他', labelEn: 'Other' },
];
export const EXPENSE_KIND_VALUES = ['fuel', 'toll', 'levy', 'loading', 'allowance', 'parking', 'repair', 'other'] as const;
