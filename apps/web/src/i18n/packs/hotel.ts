// 酒店经营指标、员工公寓
export default {
  'zh-CN': {
    hotel: {
      hotel: '酒店', days: '天数', available: '可售房', sold: '售出', comp: '免费', houseUse: '自用', ooo: '维修', guests: '客人', occupancy: '出租率',
      adr: '平均房价', revpar: 'RevPAR', roomRevenue: '房费', totalRevenue: '营业总额', currency: '币种', date: '营业日', settledRoom: '日结房费', noSettlement: '无日结',
      allHotels: '全部酒店', daily: '逐日明细', tip: '取已审批的夜审日报,金额为单据币种(含税)。出租率 = 售出 ÷ 可售;平均房价 = 房费 ÷ 售出;RevPAR = 房费 ÷ 可售;免费房、自用房不算售出。「日结房费」取当天销售日结单里房型对应的房费项目,与夜审不一致时标红;营业总额 = 当天日结单合计。',
    },
    dorm: {
      boardTab: '床位看板', chargesTab: '月度住宿费', rooms: '房间', beds: '床位', occupied: '在住', vacant: '空床', full: '已满', room: '房间', gender: '入住限制',
      occupants: '在住人员(床位 # 姓名 · 入住日)', rate: '月住宿费', occupant: '入住人', stay: '本月在住', days: '天数', amount: '本月住宿费', costDept: '费用部门', project: '费用项目',
      chargeTip: '已审批的入住登记,按本月在住天数折算:金额 = 月住宿费 × 天数 ÷ {{days}}(本月天数);退宿当天不计。用于工资扣款或分摊到部门 / 项目。',
      g: { any: '不限', male: '男', female: '女' },
    },
  },
  'en-US': {
    hotel: {
      hotel: 'Hotel', days: 'Days', available: 'Available', sold: 'Sold', comp: 'Comp', houseUse: 'House', ooo: 'OOO', guests: 'Guests', occupancy: 'Occupancy',
      adr: 'ADR', revpar: 'RevPAR', roomRevenue: 'Room Revenue', totalRevenue: 'Total Revenue', currency: 'Currency', date: 'Date', settledRoom: 'Settled Room Rev.', noSettlement: 'No settlement',
      allHotels: 'All hotels', daily: 'By day', tip: 'Approved night audits, in document currency (incl. tax). Occupancy = sold ÷ available; ADR = room revenue ÷ sold; RevPAR = room revenue ÷ available; comp and house-use rooms are not sold. Settled room revenue is taken from the day’s daily settlements (room charge items) and turns red when it differs.',
    },
    dorm: {
      boardTab: 'Bed Board', chargesTab: 'Monthly Charges', rooms: 'Rooms', beds: 'Beds', occupied: 'Occupied', vacant: 'Vacant', full: 'Full', room: 'Room', gender: 'Gender',
      occupants: 'Occupants (bed # name · since)', rate: 'Monthly Charge', occupant: 'Occupant', stay: 'Stay this month', days: 'Days', amount: 'Charge', costDept: 'Cost Dept', project: 'Cost Project',
      chargeTip: 'Approved check-ins prorated by days stayed this month: charge = monthly charge × days ÷ {{days}}; the check-out day is not counted. Use for payroll deductions or cost allocation.',
      g: { any: 'Any', male: 'Male', female: 'Female' },
    },
  },
};
