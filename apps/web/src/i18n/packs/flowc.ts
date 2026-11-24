// 流程中心筛选(顶层 key:flowc);状态 / 节点类型 / 处理结果等名称沿用 flow.st、p2.kind、p2.act,不在这里另起
const pack = {
  'zh-CN': {
    flowc: {
      keyword: '标题 / 单据编号 / 申请人', nodeKind: '节点类型', readState: '阅读状态', allTypes: '全部单据类型', all: '全部',
      dateFrom: '开始日期', dateTo: '结束日期', noMatch: '没有符合条件的流程',
      last7: '近 7 天', last30: '近 30 天', thisMonth: '本月',
    },
  },
  'en-US': {
    flowc: {
      keyword: 'Title / Doc No. / Applicant', nodeKind: 'Node type', readState: 'Read', allTypes: 'All document types', all: 'All',
      dateFrom: 'From', dateTo: 'To', noMatch: 'No matching workflows',
      last7: 'Last 7 days', last30: 'Last 30 days', thisMonth: 'This month',
    },
  },
};
export default pack;
