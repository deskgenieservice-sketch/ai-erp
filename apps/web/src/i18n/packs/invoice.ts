// 发票勾稽词条(税务台账「发票勾稽」页签)
const pack = {
  'zh-CN': {
    invrec: {
      tab: '发票勾稽', note: '账面税额按凭证期间、发票税额按开票日期统计,两者存在时间性差异属正常;差额 = 账面税额 − 发票税额,非 0 时请核对。',
      code: '税码', name: '名称', kind: '类型', bookTax: '账面税额', invoiceTax: '发票税额', diff: '差额',
      kinds: { vat_output: '销项税', vat_input: '进项税', wht_payable: '代扣税', wht_receivable: '被扣缴税', other: '其他' },
      uninvoiced: '未开票单据(已审批的发货单 / 入库单)', docNo: '单据号', docType: '单据类型', partner: '往来单位', date: '日期', total: '价税合计', invoiced: '已开票', left: '未开票', truncated: '截至期末共 {{n}} 张未开票,仅显示最近 {{shown}} 张',
      types: { delivery_note: '发货单', goods_receipt: '入库单' }, limit: '截至所选期末,最新的在前,最多显示 200 条。',
    },
  },
  'en-US': {
    invrec: {
      tab: 'Invoice Reconciliation', note: 'Book tax is counted by voucher period and invoice tax by invoice date, so timing differences are normal. Difference = book tax - invoice tax; review it when non-zero.',
      code: 'Tax code', name: 'Name', kind: 'Type', bookTax: 'Book tax', invoiceTax: 'Invoice tax', diff: 'Difference',
      kinds: { vat_output: 'Output VAT', vat_input: 'Input VAT', wht_payable: 'WHT payable', wht_receivable: 'WHT receivable', other: 'Other' },
      uninvoiced: 'Uninvoiced documents (approved delivery notes / goods receipts)', docNo: 'Doc No.', docType: 'Type', partner: 'Partner', date: 'Date', total: 'Total', invoiced: 'Invoiced', left: 'Uninvoiced', truncated: '{{n}} uninvoiced documents up to period end; showing the latest {{shown}}',
      types: { delivery_note: 'Delivery Note', goods_receipt: 'Goods Receipt' }, limit: 'Up to period end, newest first, max 200 rows.',
    },
  },
};
export default pack;
