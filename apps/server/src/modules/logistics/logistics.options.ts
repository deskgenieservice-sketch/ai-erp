// 运输行业包的选项常量(主数据配置与单据定义共用);车辆、证照相关选项在核心 ../vehicle/vehicle.options
export const CHARGE_UNITS = [
  { value: 'ton', labelZh: '按吨', labelEn: 'Per Ton' },
  { value: 'trip', labelZh: '按车次', labelEn: 'Per Trip' },
  { value: 'piece', labelZh: '按件', labelEn: 'Per Piece' },
  { value: 'cbm', labelZh: '按方', labelEn: 'Per CBM' },
];
export const CHARGE_UNIT_VALUES = ['ton', 'trip', 'piece', 'cbm'] as const;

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
