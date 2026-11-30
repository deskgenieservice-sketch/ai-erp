// 运输行业包的界面词条(自动合并进 i18n,见 i18n/index.ts):导出 { 'zh-CN': {...}, 'en-US': {...} },与 i18n/packs/*.ts 同格式
export default {
  'zh-CN': {
    logistics: {
      trip: '派车单', vehicle: '车辆', route: '线路', depart: '发车', pod: '回单', signed: '已签收', unsigned: '未回单',
      revenue: '运费收入', hireFee: '外协运费', fuel: '油费', toll: '路桥费', levy: '路检杂费', otherCost: '其他费用',
      profit: '利润', margin: '利润率', km: '公里', per100: '升 / 百公里', noInvoice: '无票费用', hired: '外协',
      trips: '回单 / 趟数', tripCost: '趟次成本', vehicleCost: '车辆费用', service: '维修保养', perKm: '每公里利润',
      withInactive: '含已停用车辆', byTrip: '按趟次', byVehicle: '按车辆', allVehicles: '全部车辆', total: '合计',
      tripTip: '期间内发车的已审批派车单,金额为本位币。收入 = 已审批回单的不含税运费(未回单的为 0);成本 = 外协运费 + 挂该趟的已审批出车费用。司机工资、折旧不在单趟利润里。',
      vehicleTip: '按车辆汇总:趟次成本之外,再加不挂趟次的车辆费用与维修保养(按单据日期落在期间内)。',
      plate: '车牌', type: '车型', status: '状态', driver: '默认司机', onTrip: '在途趟次', approving: '审批中', overdue: '超过预计回车 {{date}}',
      odometer: '当前里程(km)', nextService: '下次保养', due: '到期',
      licenses: '证照到期', within: '到期日在', daysUnit: '天内(含已过期)', owner: '车辆 / 司机', licenseKind: '证照', licenseNo: '证号',
      expiry: '到期日', daysLeft: '剩余', expired: '已过期 {{n}} 天', left: '{{n}} 天',
      licenseTip: '证照在「主数据 · 车辆与司机证照」维护,续期后改到期日即可;到期提醒规则在「提醒规则」里调整。',
      vt: { truck: '普通货车', van: '厢式车', tanker: '罐车', flatbed: '平板车', tipper: '自卸车', pickup: '皮卡', bus: '客车', other: '其他' },
      st: { idle: '空闲', onTrip: '出车中', repair: '维修', retired: '报废' },
      lk: { registration: '行驶证', insurance: '保险', roadworthiness: '车检', permit: '营运证', driver_license: '驾驶证', other: '其他' },
    },
    nav: {
      logistics: '运输业务', fleet: '车队看板', tripProfit: '单车单趟利润', mdVehicle: '车辆',
      mdLicense: '车辆与司机证照', mdFreightRate: '运价',
    },
    doctype: {
      waybill: '运单', trip: '派车单', trip_pod: '回单签收单', trip_expense: '出车费用单',
      vehicle_service: '车辆维修保养单',
    },
    bizmod: {
      group_logistics: '运输',
    },
  },
  'en-US': {
    logistics: {
      trip: 'Trip', vehicle: 'Vehicle', route: 'Route', depart: 'Departed', pod: 'POD', signed: 'Signed', unsigned: 'Pending',
      revenue: 'Freight Revenue', hireFee: 'Hire Fee', fuel: 'Fuel', toll: 'Tolls', levy: 'Road Levies', otherCost: 'Other Costs',
      profit: 'Profit', margin: 'Margin', km: 'km', per100: 'L / 100 km', noInvoice: 'No Receipts', hired: 'Hired',
      trips: 'Signed / Trips', tripCost: 'Trip Costs', vehicleCost: 'Vehicle Costs', service: 'Service', perKm: 'Profit / km',
      withInactive: 'Include inactive vehicles', byTrip: 'By Trip', byVehicle: 'By Vehicle', allVehicles: 'All vehicles', total: 'Total',
      tripTip: 'Approved trips departing in the period, in base currency. Revenue = approved POD net freight (0 until the POD); costs = hire fee + approved trip expenses. Driver wages and depreciation are not included.',
      vehicleTip: 'Per vehicle: trip costs plus vehicle expenses not tied to a trip and service bills dated in the period.',
      plate: 'Plate', type: 'Type', status: 'Status', driver: 'Default Driver', onTrip: 'Current Trip', approving: 'Approving', overdue: 'Past planned return {{date}}',
      odometer: 'Odometer (km)', nextService: 'Next Service', due: 'Due',
      licenses: 'Licence Expiry', within: 'Expiring within', daysUnit: 'days (incl. expired)', owner: 'Vehicle / Driver', licenseKind: 'Licence', licenseNo: 'Number',
      expiry: 'Expires', daysLeft: 'Remaining', expired: 'Expired {{n}} days ago', left: '{{n}} days',
      licenseTip: 'Maintain licences under Master Data · Vehicle & Driver Licences; update the expiry date after renewal. Reminder settings are under Reminder Rules.',
      vt: { truck: 'Truck', van: 'Box Van', tanker: 'Tanker', flatbed: 'Flatbed', tipper: 'Tipper', pickup: 'Pickup', bus: 'Bus', other: 'Other' },
      st: { idle: 'Idle', onTrip: 'On Trip', repair: 'In Repair', retired: 'Retired' },
      lk: { registration: 'Registration', insurance: 'Insurance', roadworthiness: 'Roadworthiness', permit: 'Operating Permit', driver_license: "Driver's Licence", other: 'Other' },
    },
    nav: {
      logistics: 'Transport', fleet: 'Fleet Board', tripProfit: 'Trip Profit', mdVehicle: 'Vehicles',
      mdLicense: 'Vehicle & Driver Licences', mdFreightRate: 'Freight Rates',
    },
    doctype: {
      waybill: 'Waybill', trip: 'Dispatch / Trip', trip_pod: 'Proof of Delivery', trip_expense: 'Trip Expenses',
      vehicle_service: 'Vehicle Service',
    },
    bizmod: {
      group_logistics: 'Transport',
    },
  },
};
