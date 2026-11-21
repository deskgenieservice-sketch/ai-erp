// 固定资产词条(asset)
const pack = {
  'zh-CN': {
    asset: {
      docNo: '卡片编号', name: '资产', dept: '使用部门 / 项目', original: '原值(含追加)', impairment: '减值准备', life: '使用月数 · 计提区间', months: '月', monthly: '月折旧额', current: '本期折旧',
      accum: '累计折旧', net: '净值', state: '状态', st: { pending: '未开始', active: '计提中', done: '已提足', disposed: '已处置' },
      cat: { building: '房屋及建筑物', machinery: '机器设备', vehicle: '运输设备', electronic: '电子设备', office: '办公家具', other: '其他' },
      depreciate: '计提本期折旧', depConfirm: '计提 {{period}} 折旧,合计 {{amount}}?按项目分别记入各帐套,生成待审核凭证。',
      depDone: '已生成 {{n}} 张折旧凭证', depExists: '本期折旧凭证已生成过(如需重提,先红冲或作废原凭证)', new: '新增资产卡片', totalInUse: '在用合计',
      note: '年限平均法:月折旧 = 原值 × (1 − 净残值率) ÷ 使用月数(期初资产按剩余可提额 ÷ 剩余月数),最后一月补尾差;入账当月不提、次月起提,处置当月照提、次月停提。工程项目上的设备折旧进合同履约成本。只列已审批入账的卡片。',
      dispose: '处置', disposeTitle: '处置资产:{{name}}', disposeDate: '处置日期', disposeReason: '处置说明(报废 / 出售 / 盘亏……)', disposed: '已处置,已生成处置凭证',
      disposeHint: '生成凭证:借 累计折旧、固定资产减值准备、固定资产清理 贷 固定资产(原值,含追加)。处置收入、清理费用与净损益请另做凭证从「固定资产清理」转出。',
    },
  },
  'en-US': {
    asset: {
      docNo: 'Card No.', name: 'Asset', dept: 'Department / project', original: 'Cost (incl. additions)', impairment: 'Impairment', life: 'Life · depreciation window', months: 'mo', monthly: 'Monthly', current: 'This period',
      accum: 'Accumulated', net: 'Net book value', state: 'Status', st: { pending: 'Not started', active: 'Depreciating', done: 'Fully depreciated', disposed: 'Disposed' },
      cat: { building: 'Buildings', machinery: 'Machinery', vehicle: 'Vehicles', electronic: 'Electronics', office: 'Office furniture', other: 'Other' },
      depreciate: 'Run depreciation', depConfirm: 'Post depreciation for {{period}} ({{amount}})? Vouchers are split by ledger and created as pending.',
      depDone: '{{n}} depreciation vouchers created', depExists: 'Depreciation for this period was already posted (reverse or void it to rerun)', new: 'New asset card', totalInUse: 'Total in use',
      note: 'Straight-line: monthly = cost × (1 − salvage rate) ÷ life (opening assets: remaining depreciable ÷ remaining months); the last month absorbs rounding. Depreciation starts the month after acquisition and includes the disposal month. Plant on construction projects is charged to contract cost. Approved cards only.',
      dispose: 'Dispose', disposeTitle: 'Dispose of {{name}}', disposeDate: 'Disposal date', disposeReason: 'Note (scrapped / sold / missing…)', disposed: 'Disposed; voucher created',
      disposeHint: 'Creates: Dr accumulated depreciation, impairment provision and assets in disposal, Cr fixed assets (cost incl. additions). Record proceeds, costs and the gain or loss with a separate voucher from "assets in disposal".',
    },
  },
};
export default pack;
