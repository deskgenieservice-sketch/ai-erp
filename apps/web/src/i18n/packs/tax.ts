// 税务台账词条(tax)
const pack = {
  'zh-CN': {
    tax: {
      tabSummary: '申报汇总', tabLedger: '税码台账', tabWht: '预提税 WHT 清单', period: '申报期间', jur: { CN: '中国', NG: '尼日利亚' }, due: '申报截止 {{date}}',
      vatCN: '增值税', vatNG: 'VAT', output: '销项税额', input: '进项税额', broughtForward: '上期留抵', payable: '本期应纳税额', carriedForward: '期末留抵',
      netBalance: '未交税额余额({{account}})', paid: '本期已缴', transfer: '结转本期增值税', transferred: '已结转',
      transferConfirm: '结转 {{period}} 增值税?将生成待审核凭证:销项冲抵进项,差额转未交税额科目。', transferDone: '已生成结转凭证', transferExists: '本期已结转({{no}})',
      wht: '预提税 WHT', withheld: '本期代扣', remitted: '本期已缴', outstanding: '待缴余额', credits: '本期被扣缴(抵税凭证)', creditBalance: '可抵税凭证余额',
      sumNote: '取已审核凭证中税码科目的分录。中国增值税次月 15 日前申报;尼日利亚 VAT 与 WHT 次月 21 日前向 FIRS 申报缴纳(州税务局管辖的 WHT 按州规定)。月末先「结转本期增值税」,再做缴纳凭证(借 未交税额科目 贷 银行)。',
      code: '税码', name: '名称', rate: '税率', account: '科目', base: '计税依据', tax: '税额', count: '笔数', est: '含推算', export: '导出 Excel',
      ledgerNote: '分录带税码的按税码计;未标税码的归该科目的默认税码。计税依据未填写的按 税额 ÷ 税率 推算(标「含推算」)。红字凭证带税码自动冲减。点税码看明细。',
      party: '往来单位', tin: '税号(TIN)', noParty: '(未填往来单位)', noTin: '未登记', whtPayable: '我方代扣(需缴税局)', whtReceivable: '被客户扣缴(可抵税)',
      whtPayableNote: '付款时代扣的 WHT:按单位向税局缴纳,并向对方开具扣缴凭证。往来单位的税号在基础数据中维护。',
      whtReceivableNote: '客户付款时扣下的 WHT:向客户索取扣缴凭证(credit note),可抵减企业所得税。',
    },
  },
  'en-US': {
    tax: {
      tabSummary: 'Returns', tabLedger: 'By tax code', tabWht: 'WHT schedule', period: 'Return period', jur: { CN: 'PRC', NG: 'Nigeria' }, due: 'Due {{date}}',
      vatCN: 'VAT (PRC)', vatNG: 'VAT', output: 'Output tax', input: 'Input tax', broughtForward: 'Credit brought forward', payable: 'Tax payable', carriedForward: 'Credit carried forward',
      netBalance: 'Unpaid balance ({{account}})', paid: 'Paid this period', transfer: 'Close VAT for the period', transferred: 'Closed',
      transferConfirm: 'Close VAT for {{period}}? A pending voucher offsets output against input and moves the difference to the payable account.', transferDone: 'VAT closing voucher created', transferExists: 'Already closed ({{no}})',
      wht: 'Withholding tax (WHT)', withheld: 'Withheld this period', remitted: 'Remitted this period', outstanding: 'Outstanding', credits: 'Deducted by customers (credit notes)', creditBalance: 'Credit notes balance',
      sumNote: 'Based on approved voucher lines on tax accounts. PRC VAT is filed by the 15th of the following month; Nigerian VAT and WHT are filed and paid to FIRS by the 21st (state-administered WHT follows state rules). Close VAT at month end, then record the payment (Dr unpaid tax account, Cr bank).',
      code: 'Tax code', name: 'Name', rate: 'Rate', account: 'Account', base: 'Taxable base', tax: 'Tax', count: 'Lines', est: 'estimated', export: 'Export Excel',
      ledgerNote: 'Lines tagged with a tax code count under it; untagged lines fall under the account\'s default code. When no base is entered it is estimated as tax ÷ rate ("estimated"). Reversals carry the code and net off. Click a code for details.',
      party: 'Partner', tin: 'TIN', noParty: '(no partner)', noTin: 'not recorded', whtPayable: 'Withheld by us (remit)', whtReceivable: 'Deducted by customers (credit)',
      whtPayableNote: 'WHT withheld on payments: remit per partner to the tax authority and issue WHT credit notes. Maintain partners\' TINs in master data.',
      whtReceivableNote: 'WHT deducted by customers: collect the credit notes from customers; they offset company income tax.',
    },
  },
};
export default pack;
