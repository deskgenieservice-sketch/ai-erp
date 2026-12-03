// 考勤(核心)的服务端提示语(双语),模块加载时注册到 common/i18n
import { registerMessages } from '../../common/i18n';

registerMessages({
  'attendance.timeFormat': { zh: '时间格式须为 HH:mm(如 09:00)', en: 'Time must be HH:mm (e.g. 09:00)' },
  'attendance.timeOrder': { zh: '下班时间必须晚于上班时间', en: 'End of work must be after the start' },
  'attendance.locationRequired': { zh: '要求定位的考勤组须填写打卡点经纬度', en: 'A group that requires location needs the latitude and longitude of the punch point' },
  'attendance.companyRequired': { zh: '请选择考勤组所属公司', en: 'Select the company of the attendance group' },
  'attendance.userConflict': { zh: '人员 {user} 已被点名在考勤组 {group} 中,一人只能属于一个考勤组', en: 'User {user} is already named in attendance group {group}; a person can belong to one group only' },
  'attendance.holidayKind': { zh: '节假日类型须为放假或调休上班', en: 'Holiday type must be holiday or working day' },
  'attendance.needCompany': { zh: '请先选择一家公司(考勤按公司统计)', en: 'Select a company first (attendance is reported per company)' },
  'attendance.noGroup': { zh: '您不在任何考勤组中,无需打卡', en: 'You are not in any attendance group' },
  'attendance.webNotAllowed': { zh: '您所在的考勤组不允许网页 / 手机打卡,请用考勤机', en: 'Your attendance group does not allow web / mobile punching' },
  'attendance.needLocation': { zh: '您所在的考勤组要求定位打卡,请允许浏览器获取位置', en: 'Your attendance group requires location; allow the browser to read your position' },
  'attendance.outOfRange': { zh: '距离打卡点约 {distance} 米,超出范围 {radius} 米', en: 'About {distance} m from the punch point, outside the {radius} m range' },
  'attendance.periodClosed': { zh: '{period} 的考勤已结账,请先联系人事反结账', en: 'Attendance for {period} is closed; ask HR to reopen it first' },
  'attendance.periodNotEnded': { zh: '{period} 还没结束,不能结账', en: '{period} has not ended yet and cannot be closed' },
  'attendance.alreadyClosed': { zh: '{period} 已经结账', en: '{period} is already closed' },
  'attendance.notClosed': { zh: '{period} 尚未结账', en: '{period} is not closed' },
  'attendance.payrollApproved': { zh: '{period} 已有审批通过的工资表 {docNo},不能反结账', en: 'Payroll {docNo} for {period} is already approved; the period cannot be reopened' },
  'attendance.futureDate': { zh: '补卡日期不能晚于今天', en: 'The correction date cannot be after today' },
  'attendance.otTimeOrder': { zh: '加班结束时间必须晚于开始时间', en: 'Overtime must end after it starts' },
  'attendance.otDate': { zh: '加班日期须与开始时间所在的日期一致', en: 'The overtime date must match the date of the start time' },
  'attendance.otHours': { zh: '加班小时数须为 0.5 的倍数,且不能超过起止时间的实际时长({max} 小时)', en: 'Overtime hours must be a multiple of 0.5 and not exceed the actual duration ({max} h)' },
  'attendance.importFormat': { zh: '只支持 .xlsx 或 .csv 文件', en: 'Only .xlsx or .csv files are supported' },
  'attendance.importColumns': { zh: '没有识别到工号列和时间列(工号:AC-No / No. / 工号 / 员工编号 / EmpNo;时间:Time / 时间 / DateTime,或日期 + 时间两列)', en: 'Could not find the employee-number and time columns (AC-No / No. / EmpNo and Time / DateTime, or separate Date + Time columns)' },
  'attendance.importEmpty': { zh: '文件里没有读到打卡记录', en: 'No punch rows were found in the file' },
  'attendance.importTooMany': { zh: '打卡记录超过 {max} 行,请拆分文件', en: 'More than {max} rows; split the file' },
});
