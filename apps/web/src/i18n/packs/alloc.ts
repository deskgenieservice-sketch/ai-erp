// 差旅报销「费用摊销」与出差预算(顶层 key:alloc)
const pack = {
  'zh-CN': {
    alloc: {
      project: '项目(PJ)', account: '核算科目', amount: '摊销金额', remark: '说明', add: '增加摊销行', sum: '摊销合计',
      singleHint: '只有一行时金额自动等于报销合计;要分摊到多个项目 / 科目请增加行', ok: '与报销合计一致',
      mismatch: '与报销合计 {{total}} 不一致,差额 {{diff}}',
      budget: '出差预算(已批)', base: '(本位币)', original: '原申请', supplement: '补充', pending: '{{n}} 张补充申请待批,批复后计入',
      thisClaim: '本次报销', left: '剩余',
      overBudget: '本次报销超出已批预算 {{over}},提交会被拦下;请先办理补充申请,批复后再提交',
      claimed: '这次出差已有报销单 {{claim}}(一次出差只能报销一次),本单无法提交',
      closed: '这次出差已报销闭合',
      needProject: '所选科目按项目核算,须选择项目',
    },
  },
  'en-US': {
    alloc: {
      project: 'Project (PJ)', account: 'Account', amount: 'Amount', remark: 'Remark', add: 'Add allocation row', sum: 'Allocated',
      singleHint: 'With one row the amount always equals the claim total; add rows to split across projects / accounts', ok: 'Matches the claim total',
      mismatch: 'Does not match the claim total {{total}} (difference {{diff}})',
      budget: 'Trip budget (approved)', base: '(base currency)', original: 'Original', supplement: 'Supplement', pending: '{{n}} supplementary request(s) pending; counted once approved',
      thisClaim: 'This claim', left: 'Remaining',
      overBudget: 'This claim exceeds the approved budget by {{over}} and will be blocked; file a supplementary request first',
      claimed: 'This trip already has claim {{claim}} (one claim per trip); this claim cannot be submitted',
      closed: 'This trip has been claimed and closed',
      needProject: 'The selected account is tracked by project; choose a project',
    },
  },
};
export default pack;
