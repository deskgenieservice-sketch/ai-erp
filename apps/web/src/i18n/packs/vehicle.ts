// 车辆与用车(各行业通用):派车看板、用车统计、菜单与单据名
export default {
  'zh-CN': {
    vehicle: {
      boardTab: '派车看板', usageTab: '用车统计', total: '车辆', inUse: '用车中', licensesDue: '证照到期', plate: '车辆', type: '车型', status: '状态', driver: '默认司机',
      requests: '当前与未来 {{days}} 天的用车', odometer: '里程(km)', licenses: '证照', noRequests: '空闲', inUseTag: '用车中', expired: '已过期 {{n}} 天', left: '{{n}} 天后到期',
      boardTip: '按类别列出在用车辆;显示审批中 / 已审批、尚未还车的用车申请(含派车情况)和 30 天内到期的证照。车辆与证照在「设置 → 车辆与用车」维护。',
      noVehicles: '该类别暂无车辆',
      usageTip: '统计范围:所选月份内用车开始、已审批并已还车的用车申请;费用只登记(油费、过路费、其他),不出凭证。',
      count: '用车次数', mileage: '里程(km)', fuel: '油费', toll: '过路费', other: '其他费用', amount: '费用合计', byVehicle: '按车辆', byProject: '按项目', project: '项目', noProject: '未关联项目', summary: '合计',
      unknownVehicle: '未知车辆',
      cat: { passenger: '乘用车', transport: '运输车', special: '特种车' },
      st: { idle: '空闲', onTrip: '出车中', repair: '维修', retired: '报废' },
      lk: { registration: '行驶证', insurance: '保险', roadworthiness: '车检', permit: '营运证', driver_license: '驾驶证', other: '其他' },
      vt: { sedan: '轿车', suv: 'SUV', mpv: '商务车', truck: '普通货车', van: '厢式车', tanker: '罐车', flatbed: '平板车', tipper: '自卸车', pickup: '皮卡', bus: '客车', other: '其他' },
    },
    nav: { vehicle: '车辆与用车', vehicleBoard: '派车看板与用车统计', mdVehicle: '车辆', mdLicense: '车辆与司机证照' },
    doctype: { vehicle_request: '用车申请' },
  },
  'en-US': {
    vehicle: {
      boardTab: 'Dispatch Board', usageTab: 'Usage', total: 'Vehicles', inUse: 'In use', licensesDue: 'Licences due', plate: 'Vehicle', type: 'Type', status: 'Status', driver: 'Default Driver',
      requests: 'Bookings (now and next {{days}} days)', odometer: 'Odometer (km)', licenses: 'Licences', noRequests: 'Free', inUseTag: 'In use', expired: 'Expired {{n}} days ago', left: 'Due in {{n}} days',
      boardTip: 'Active vehicles by category, with pending / approved requests not yet returned (including dispatch) and licences expiring within 30 days. Maintain vehicles and licences under Settings → Vehicles & Car Use.',
      noVehicles: 'No vehicles in this category',
      usageTip: 'Scope: approved and returned requests starting in the selected month. Costs (fuel, tolls, other) are recorded only; no vouchers are posted.',
      count: 'Trips', mileage: 'Mileage (km)', fuel: 'Fuel', toll: 'Tolls', other: 'Other', amount: 'Total Cost', byVehicle: 'By Vehicle', byProject: 'By Project', project: 'Project', noProject: 'No project', summary: 'Total',
      unknownVehicle: 'Unknown vehicle',
      cat: { passenger: 'Passenger Car', transport: 'Transport Vehicle', special: 'Special Vehicle' },
      st: { idle: 'Idle', onTrip: 'On Trip', repair: 'In Repair', retired: 'Retired' },
      lk: { registration: 'Registration', insurance: 'Insurance', roadworthiness: 'Roadworthiness', permit: 'Operating Permit', driver_license: "Driver's Licence", other: 'Other' },
      vt: { sedan: 'Sedan', suv: 'SUV', mpv: 'MPV', truck: 'Truck', van: 'Box Van', tanker: 'Tanker', flatbed: 'Flatbed', tipper: 'Tipper', pickup: 'Pickup', bus: 'Bus', other: 'Other' },
    },
    nav: { vehicle: 'Vehicles & Car Use', vehicleBoard: 'Dispatch Board & Usage', mdVehicle: 'Vehicles', mdLicense: 'Vehicle & Driver Licences' },
    doctype: { vehicle_request: 'Vehicle Request' },
  },
};
