// 合同智能审查 / HS 编码智能建议 / 汇率风险敞口 / 报关草稿 词条
const pack = {
  'zh-CN': {
    aitrade: {
      review: '智能审查', reviewTitle: '合同条款智能审查', reviewing: '正在审查合同条款,可能需要一分钟左右…', saveToComments: '保存到讨论', savedToComments: '已保存到讨论记录',
      summary: '总评', clause: '条款', risk: '风险', finding: '发现', suggestion: '建议', quote: '原文摘录', rerun: '重新审查',
      noAttachment: '本次审查未读取到合同文本附件,仅依据表头信息;上传合同 PDF / 文本附件后结果更准确。', usedAttachments: '已读取附件:{{names}}',
      reviewNotice: '智能审查仅供参考,不构成法律意见,重要条款请由法务确认。',
      risks: { high: '高风险', medium: '中风险', low: '低风险', missing: '缺失' },
      customsDraft: '导出报关草稿',
      hsSuggest: '智能建议', hsTitle: 'HS 编码智能建议', hsNeedName: '请先填写物料中文名称', hsCode: 'HS 编码', hsDesc: '商品描述', hsConf: '置信度', hsReason: '依据', hsPick: '选用', hsEmpty: '没有给出可用的编码建议',
      fx: {
        tab: '汇率风险敞口', note: '按最新汇率估算,未入账;期末调汇以财务实际执行为准。', byCurrency: '按币种汇总', details: '明细(金额前 200 条)',
        currency: '币种', receivable: '应收敞口', payable: '应付敞口', net: '净敞口', latestRate: '最新汇率', unrealized: '未实现汇兑损益(本位币)', total: '合计未实现汇兑损益',
        docNo: '单据号', docType: '单据类型', partner: '往来单位', direction: '方向', amount: '敞口金额(原币)', docRate: '单据汇率', baseDiff: '本位币差额',
        dir: { receivable: '应收', payable: '应付' },
        types: { sales_contract: '销售合同', owner_measurement: '业主计量单', purchase_order: '采购订单', sub_settlement: '对下结算单' },
        maxNet: '净敞口最大', empty: '当前没有未结清的外币单据',
      },
    },
  },
  'en-US': {
    aitrade: {
      review: 'Smart Review', reviewTitle: 'Contract Clause Review', reviewing: 'Reviewing contract clauses, this may take about a minute…', saveToComments: 'Save to comments', savedToComments: 'Saved to comments',
      summary: 'Summary', clause: 'Clause', risk: 'Risk', finding: 'Finding', suggestion: 'Suggestion', quote: 'Quote', rerun: 'Review again',
      noAttachment: 'No contract text attachment was readable; the review used header fields only. Upload the contract PDF / text for a more accurate result.', usedAttachments: 'Attachments read: {{names}}',
      reviewNotice: 'For reference only, not legal advice. Have legal counsel confirm key clauses.',
      risks: { high: 'High', medium: 'Medium', low: 'Low', missing: 'Missing' },
      customsDraft: 'Export customs draft',
      hsSuggest: 'Suggest', hsTitle: 'HS Code Suggestions', hsNeedName: 'Enter the Chinese item name first', hsCode: 'HS Code', hsDesc: 'Description', hsConf: 'Confidence', hsReason: 'Reason', hsPick: 'Use', hsEmpty: 'No usable suggestion was returned',
      fx: {
        tab: 'FX Exposure', note: 'Estimated at the latest rate, not booked; period-end revaluation follows what Finance actually executes.', byCurrency: 'By currency', details: 'Details (top 200 by amount)',
        currency: 'Currency', receivable: 'Receivable', payable: 'Payable', net: 'Net exposure', latestRate: 'Latest rate', unrealized: 'Unrealized FX (base)', total: 'Total unrealized FX',
        docNo: 'Doc No.', docType: 'Type', partner: 'Partner', direction: 'Direction', amount: 'Open amount', docRate: 'Doc rate', baseDiff: 'Base diff',
        dir: { receivable: 'Receivable', payable: 'Payable' },
        types: { sales_contract: 'Sales Contract', owner_measurement: 'Owner Measurement', purchase_order: 'Purchase Order', sub_settlement: 'Sub Settlement' },
        maxNet: 'Largest net', empty: 'No open foreign-currency documents',
      },
    },
  },
};

export default pack;
