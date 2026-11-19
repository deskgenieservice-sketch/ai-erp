// 服务端提示语双语字典。前端通过 Accept-Language 告诉后端当前语言。
// 扩展:新模块把自己的词条 registerMessages() 进来即可,不用改这个文件。
export type Lang = 'zh-CN' | 'en-US';

type Dict = Record<string, { zh: string; en: string }>;

const messages: Dict = {
  'common.ok': { zh: '成功', en: 'OK' },
  'common.notFound': { zh: '记录不存在', en: 'Record not found' },
  'common.forbidden': { zh: '无权限执行此操作', en: 'Permission denied' },
  'common.serverError': { zh: '服务器内部错误', en: 'Internal server error' },
  'validation.failed': { zh: '提交的数据不合法', en: 'Validation failed' },
  'auth.invalid': { zh: '用户名或密码错误', en: 'Invalid username or password' },
  'auth.required': { zh: '请先登录', en: 'Please sign in first' },
  'auth.expired': { zh: '登录已过期,请重新登录', en: 'Session expired, please sign in again' },
  'doc.notEditable': { zh: '当前状态的单据不允许修改', en: 'The document cannot be edited in its current status' },
  'doc.notDeletable': { zh: '只有制单状态的单据可以删除', en: 'Only draft documents can be deleted' },
  'doc.noLines': { zh: '请至少填写一行明细', en: 'Please add at least one line' },
  'doc.notOwner': { zh: '只有制单人可以执行此操作', en: 'Only the creator can perform this action' },
  'wf.noDefinition': { zh: '未配置审批流程:{docType}', en: 'No workflow configured for: {docType}' },
  'wf.noAssignee': { zh: '审批节点「{step}」找不到审批人', en: 'No approver found for step "{step}"' },
  'wf.taskNotPending': { zh: '该待办已处理', en: 'This task has already been handled' },
  'wf.notAssignee': { zh: '您不是该待办的审批人', en: 'You are not the approver of this task' },
  'wf.notRunning': { zh: '流程不在审批中', en: 'The workflow is not running' },
  'wf.rejectNeedComment': { zh: '驳回时请填写意见', en: 'Please provide a comment when rejecting' },
  'auth.locked': { zh: '账号已锁定,请 {minutes} 分钟后再试或联系管理员解锁', en: 'Account locked. Try again in {minutes} minutes or ask an administrator to unlock it' },
  'auth.mustChangePwd': { zh: '请先修改初始密码', en: 'Please change your initial password first' },
  'auth.oldPwdWrong': { zh: '原密码不正确', en: 'Current password is incorrect' },
  'auth.pwdSame': { zh: '新密码不能与原密码相同', en: 'New password must differ from the current one' },
  'iam.orgCycle': { zh: '不能把部门移动到自己的下级部门下', en: 'Cannot move a unit under its own descendant' },
  'iam.orgNotEmpty': { zh: '该部门下还有子部门或人员,不能删除', en: 'The unit still has sub-units or members' },
  'iam.usernameTaken': { zh: '用户名已存在', en: 'Username already exists' },
  'iam.codeTaken': { zh: '编码已存在', en: 'Code already exists' },
  'iam.cannotDisableSelf': { zh: '不能停用自己的账号', en: 'You cannot disable your own account' },
  'iam.roleIsSystem': { zh: '系统内置角色不能删除', en: 'Built-in roles cannot be deleted' },
  'iam.roleInUse': { zh: '该角色下还有用户,请先移除', en: 'The role still has members' },
  'masterdata.duplicate': { zh: '已存在相同记录(编码或唯一组合重复)', en: 'A record with the same code or key already exists' },
  'masterdata.invalidRef': { zh: '引用的数据不存在,请先建立(如币种)', en: 'Referenced data does not exist; create it first (e.g. the currency)' },
  'masterdata.inUse': { zh: '该数据已被业务单据引用,不能删除,建议改为停用', en: 'In use by documents; disable it instead of deleting' },
  'masterdata.baseCurrency': { zh: '本位币不能停用', en: 'The base currency cannot be disabled' },
  'file.typeNotAllowed': { zh: '不支持的文件类型:{ext}', en: 'File type not allowed: {ext}' },
  'maintenance.backupRunning': { zh: '已有备份任务在执行,请稍后', en: 'A backup is already running' },
  'maintenance.backupFailed': { zh: '备份失败:{reason}', en: 'Backup failed: {reason}' },
  'doc.pushNeedApproved': { zh: '只有审批完成的单据才能下推', en: 'Only approved documents can generate follow-up documents' },
  'doc.pushNothingLeft': { zh: '没有可下推的剩余数量/金额', en: 'Nothing left to generate' },
  'trade.stockShort': { zh: '库存不足:{item} 可用 {available},需要 {need}', en: 'Insufficient stock: {item} available {available}, need {need}' },
  'trade.rfqAward': { zh: '物料「{item}」须且只能选择一家中标供应商', en: 'Item "{item}" must have exactly one awarded supplier' },
  'trade.rfqReason': { zh: '物料「{item}」中标价高于最低报价 {lowest},请在中标行说明里填写理由', en: 'Item "{item}": the awarded price is above the lowest quote {lowest}; give a reason on the awarded line' },
  'trade.rfqAllOrdered': { zh: '所有中标供应商都已生成采购订单', en: 'Purchase orders have been created for all awarded suppliers' },
  'trade.quoteValidity': { zh: '报价有效期不能早于报价日期', en: 'The validity date cannot be earlier than the quotation date' },
  'trade.overQty': { zh: '{item} 超出来源单据剩余数量(剩余 {left})', en: '{item} exceeds remaining quantity of the source document ({left} left)' },
  'trade.overAmount': { zh: '金额超出来源单据未结金额(剩余 {left})', en: 'Amount exceeds the outstanding amount of the source document ({left} left)' },
  'trade.currencyMismatch': { zh: '币种必须与来源单据一致({currency})', en: 'Currency must match the source document ({currency})' },
  'eng.projectRequired': { zh: '必须选择一个已立项且在用的项目(PJ)', en: 'Select an approved, active project (PJ)' },
  'oa.dateRange': { zh: '结束日期不能早于开始日期', en: 'The end date cannot be earlier than the start date' },
  'oa.sealReturn': { zh: '印章外带须填写预计归还日期', en: 'Enter a return date when taking the seal out' },
  'oa.assetCode': { zh: '调拨、归还、报废须填写资产编号', en: 'An asset number is required for transfer, return and disposal' },
  'oa.assetToDept': { zh: '调拨须选择调入部门', en: 'Select the receiving department for a transfer' },
  'oa.leaveDays': { zh: '请假天数不能超过起止日期之间的天数', en: 'Leave days cannot exceed the days between the start and end dates' },
  'oa.handoverSelf': { zh: '工作交接人不能是本人', en: 'The handover person cannot be yourself' },
  'oa.poaTerm': { zh: '授权期限不能超过一年,到期请重新授权', en: 'An authorisation cannot exceed one year; renew it when it expires' },
  'finance.payreqSubject': { zh: '费用类支付须选择在用的费用科目', en: 'Select an active expense type for an expense payment' },
  'trade.fundSourceKind': { zh: '该来源单据不能做此类收付款(保证金退回只能做收款)', en: 'This source cannot be used for this kind of fund bill (deposit refunds are receipts only)' },
  'eng.miOverPlan': { zh: '物料「{item}」超出材料需用计划,剩余可领 {left}', en: 'Item "{item}" exceeds the material plan; {left} left' },
  'eng.mrSource': { zh: '退料单须从已审批的领料单下推,物料、仓库与原出库单价须与领料单一致', en: 'A material return must come from an approved issue with the same items, warehouse and issue cost' },
  'eng.miCurrency': { zh: '领料单按本位币({currency})核算成本', en: 'Material issues are costed in the base currency ({currency})' },
  'eng.spDates': { zh: '任务「{task}」的计划完成日期不能早于开始日期', en: 'Task "{task}": the finish date cannot be earlier than the start date' },
  'eng.spWeight': { zh: '任务权重合计须为 100%(当前 {sum}%)', en: 'Task weights must total 100% (currently {sum}%)' },
  'eng.prPlan': { zh: '进度填报须从项目当前执行的进度计划下推,且只能填报该计划的任务', en: 'A progress report must be generated from the project\'s current schedule plan and cover only its tasks' },
  'eng.prBackward': { zh: '任务「{task}」累计完成不能低于已确认的 {done}%', en: 'Task "{task}": the cumulative progress cannot be below the confirmed {done}%' },
  'eng.memberManage': { zh: '只有项目经理或有「项目成员管理」权限的人员可以维护项目成员', en: 'Only the project manager or users with the member-management permission can edit project members' },
  'eng.voContract': { zh: '变更签证必须从已审批的合同下推生成,且只能调整该合同的清单', en: 'A variation order must be generated from an approved contract and may only change that contract\'s BOQ' },
  'eng.voCurrency': { zh: '变更签证币种须与主合同一致({currency})', en: 'The variation currency must match the main contract ({currency})' },
  'eng.voNewItemQty': { zh: '新增清单项「{item}」的变更量必须大于 0', en: 'New BOQ item "{item}" must have a positive quantity' },
  'eng.voPrice': { zh: '「{item}」调整原清单量时单价须与合同一致({price});新单价请新增清单项', en: '"{item}": a quantity change must keep the contract rate ({price}); add a new BOQ item for a new rate' },
  'eng.voBelowMeasured': { zh: '「{item}」变更后合同量不能低于{what}({measured})', en: '"{item}": the revised quantity cannot be below the quantity already measured / settled ({measured})' },
  'finance.dateOrder': { zh: '第 {row} 行返回日期早于出发日期', en: 'Line {row}: return date is before departure date' },
  'finance.offsetOverClaim': { zh: '核销借款金额不能大于报销金额', en: 'Loan offset cannot exceed the claim amount' },
  'finance.loanRequired': { zh: '核销借款时请选择借款单', en: 'Select the loan to offset' },
  'finance.loanInvalid': { zh: '借款单无效:须为本人已审批的借款', en: 'Invalid loan: must be your own approved loan' },
  'finance.subjectUnmapped': { zh: '费用科目「{subject}」未对应会计科目,请在基础数据中维护', en: 'Expense type "{subject}" has no GL account mapping' },
  'finance.accountMissing': { zh: '科目设置缺少「{key}」对应的会计科目', en: 'Account setting "{key}" is not configured' },
  'finance.unbalanced': { zh: '凭证借贷不平衡(借 {debit} / 贷 {credit})', en: 'Voucher is not balanced (Dr {debit} / Cr {credit})' },
  'finance.accountInvalid': { zh: '第 {row} 行科目 {code} 不存在、已停用或不是末级科目', en: 'Line {row}: account {code} is missing, inactive or not a leaf' },
  'finance.auxRequired': { zh: '第 {row} 行科目 {code} 需要辅助核算:{aux}', en: 'Line {row}: account {code} requires {aux}' },
  'finance.voucherState': { zh: '当前状态的凭证不能执行此操作', en: 'This action is not allowed in the current voucher status' },
  'finance.fxRateMissing': { zh: '币种 {currency} 没有可用汇率,请先在「币种与汇率 / 日期汇率」维护', en: 'No rate available for {currency}; maintain it under currencies / daily rates first' },
  'finance.fxPendingEarlier': { zh: '以前期间的调汇凭证 {no} 尚未审核,请先审核', en: 'Approve the earlier revaluation voucher {no} first' },
  'finance.fxDone': { zh: '本期已生成调汇凭证 {no};如需重新调汇,请先作废(未审核)或红冲(已审核)', en: 'Revaluation voucher {no} already exists for this period; void or reverse it first' },
  'finance.voucherReversed': { zh: '该凭证已被红冲({no}),不能再执行此操作', en: 'This voucher has been reversed ({no}); the action is not allowed' },
  'finance.reverseReversal': { zh: '红字冲销凭证不能再红冲;如需撤销请作废未审核的红字凭证', en: 'A reversal voucher cannot be reversed; void it while it is still pending instead' },
  'finance.reversalPending': { zh: '红字凭证 {no} 尚未审核,审核后再重新生成蓝字凭证', en: 'Approve reversal voucher {no} before regenerating' },
  'finance.connectorManual': { zh: '当前对接方式为「导出 Excel」,请导出后在财务系统导入,再标记已推送', en: 'Connector is "Excel export"; export, import into the finance system, then mark as pushed' },
  'finance.connectorFailed': { zh: '推送失败:{reason}', en: 'Push failed: {reason}' },
  'finance.connectorNotImplemented': { zh: '「{name}」接口尚未实现,请在 connectors.ts 按该系统开放接口实现', en: 'Connector "{name}" is not implemented yet' },
  'ai.notConfigured': { zh: 'AI 大模型未配置,请联系管理员在「系统管理 → AI 配置」中设置', en: 'AI model is not configured. Ask an administrator to set it up in System → AI Settings' },
  'ai.callFailed': { zh: 'AI 调用失败:{reason}', en: 'AI request failed: {reason}' },
  'ai.parseFailed': { zh: 'AI 返回内容无法解析,请换种说法再试', en: 'Could not parse the AI response, please rephrase and retry' },
};

export function registerMessages(extra: Dict) {
  Object.assign(messages, extra);
}

export function langFromHeader(h?: string): Lang {
  return h && h.toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN';
}

export function t(key: string, lang: Lang, params?: Record<string, unknown>): string {
  const m = messages[key];
  let s = m ? (lang === 'en-US' ? m.en : m.zh) : key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
