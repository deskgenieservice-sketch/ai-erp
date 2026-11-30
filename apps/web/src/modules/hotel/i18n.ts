// 酒店行业包的界面词条(自动合并进 i18n,见 i18n/index.ts):导出 { 'zh-CN': {...}, 'en-US': {...} },与 i18n/packs/*.ts 同格式
export default {
  'zh-CN': {
    hotel: {
      hotel: '酒店', days: '天数', available: '可售房', sold: '售出', comp: '免费', houseUse: '自用', ooo: '维修', guests: '客人', occupancy: '出租率',
      adr: '平均房价', revpar: 'RevPAR', roomRevenue: '房费', totalRevenue: '营业总额', currency: '币种', date: '营业日', settledRoom: '日结房费', noSettlement: '无日结',
      allHotels: '全部酒店', daily: '逐日明细', tip: '取已审批的夜审日报,金额为单据币种(含税)。出租率 = 售出 ÷ 可售;平均房价 = 房费 ÷ 售出;RevPAR = 房费 ÷ 可售;免费房、自用房不算售出。「日结房费」取当天销售日结单里房型对应的房费项目,与夜审不一致时标红;营业总额 = 当天日结单合计。',
    },
    nav: {
      hotel: '酒店业务', hotelKpi: '酒店经营指标', mdRoomType: '客房房型',
    },
    doctype: {
      night_audit: '夜审日报',
    },
  },
  'en-US': {
    hotel: {
      hotel: 'Hotel', days: 'Days', available: 'Available', sold: 'Sold', comp: 'Comp', houseUse: 'House', ooo: 'OOO', guests: 'Guests', occupancy: 'Occupancy',
      adr: 'ADR', revpar: 'RevPAR', roomRevenue: 'Room Revenue', totalRevenue: 'Total Revenue', currency: 'Currency', date: 'Date', settledRoom: 'Settled Room Rev.', noSettlement: 'No settlement',
      allHotels: 'All hotels', daily: 'By day', tip: 'Approved night audits, in document currency (incl. tax). Occupancy = sold ÷ available; ADR = room revenue ÷ sold; RevPAR = room revenue ÷ available; comp and house-use rooms are not sold. Settled room revenue is taken from the day’s daily settlements (room charge items) and turns red when it differs.',
    },
    nav: {
      hotel: 'Hotel', hotelKpi: 'Hotel KPIs', mdRoomType: 'Room Types',
    },
    doctype: {
      night_audit: 'Night Audit Report',
    },
  },
};
