// 酒店行业包的服务端提示语(双语),模块加载时注册到 common/i18n(核心字典不再带行业文案)
import { registerMessages } from '../../common/i18n';

registerMessages({
  'hotel.notHotel': { zh: '请选择类型为「酒店」的门店', en: 'Select a store of type Hotel' },
  'hotel.roomTypeStore': { zh: '第 {row} 行的房型不属于这家酒店', en: 'The room type on row {row} does not belong to this hotel' },
  'hotel.dupRoomType': { zh: '第 {row} 行房型重复', en: 'Row {row}: duplicate room type' },
  'hotel.overAvailable': { zh: '第 {row} 行售出 + 免费 + 自用超过可售房', en: 'Row {row}: sold + comp + house use exceeds rooms available' },
  'hotel.dupAudit': { zh: '这家酒店当天已有夜审日报 {docNo}', en: 'This hotel already has a night audit for the day: {docNo}' },
});
