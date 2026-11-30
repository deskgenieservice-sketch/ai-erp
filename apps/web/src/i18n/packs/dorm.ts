// 员工宿舍(各行业通用;酒店经营指标词条在 modules/hotel/i18n.ts)
export default {
  'zh-CN': {
    dorm: {
      boardTab: '床位看板', chargesTab: '月度住宿费', rooms: '房间', beds: '床位', occupied: '在住', vacant: '空床', full: '已满', room: '房间', gender: '入住限制',
      occupants: '在住人员(床位 # 姓名 · 入住日)', rate: '月住宿费', occupant: '入住人', stay: '本月在住', days: '天数', amount: '本月住宿费', costDept: '费用部门', project: '费用项目',
      chargeTip: '已审批的入住登记,按本月在住天数折算:金额 = 月住宿费 × 天数 ÷ {{days}}(本月天数);退宿当天不计。用于工资扣款或分摊到部门 / 项目。',
      g: { any: '不限', male: '男', female: '女' },
    },
  },
  'en-US': {
    dorm: {
      boardTab: 'Bed Board', chargesTab: 'Monthly Charges', rooms: 'Rooms', beds: 'Beds', occupied: 'Occupied', vacant: 'Vacant', full: 'Full', room: 'Room', gender: 'Gender',
      occupants: 'Occupants (bed # name · since)', rate: 'Monthly Charge', occupant: 'Occupant', stay: 'Stay this month', days: 'Days', amount: 'Charge', costDept: 'Cost Dept', project: 'Cost Project',
      chargeTip: 'Approved check-ins prorated by days stayed this month: charge = monthly charge × days ÷ {{days}}; the check-out day is not counted. Use for payroll deductions or cost allocation.',
      g: { any: 'Any', male: 'Male', female: 'Female' },
    },
  },
};
