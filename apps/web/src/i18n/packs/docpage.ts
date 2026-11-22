// 单据页(一页式):明细附件、附件上传时机、当前处理人
export default {
  'zh-CN': {
    dp: {
      linesDetail: '明细附件', linesDetailHint: '明细只列大项时,详细清单(Excel / PDF 扫描件)放这里',
      whenSubmit: '提交前必传', whenStage: '「{{stage}}」时上传',
      currentAt: '当前在「{{step}}」→ {{names}}(已停留 {{stay}})', stayLess: '不到 1 小时', stayHours: '{{n}} 小时', stayDays: '{{n}} 天',
      flowEnded: '流程已结束:{{status}}',
      signedCopy: '签字版附件', signedNone: '不需要', signedOnSubmit: '已签字,提交时直接上传(不传不能提交)',
      signedAfter: '审批完成后退回申请人上传签字版', signedAfterTip: '系统在最后一个审批节点之后自动加一步「申请人上传签字版」,必须上传才能确认;后续备案人可退回重传',
    },
  },
  'en-US': {
    dp: {
      linesDetail: 'Line details', linesDetailHint: 'When the lines only show major items, attach the detailed list (Excel / scanned PDF) here',
      whenSubmit: 'Required before submit', whenStage: 'Upload at "{{stage}}"',
      currentAt: 'Now at "{{step}}" → {{names}} (waiting {{stay}})', stayLess: 'under 1 hour', stayHours: '{{n}} h', stayDays: '{{n}} days',
      flowEnded: 'Workflow finished: {{status}}',
      signedCopy: 'Signed copy', signedNone: 'Not required', signedOnSubmit: 'Already signed — upload when submitting (required)',
      signedAfter: 'After approval, return to the applicant to upload the signed copy', signedAfterTip: 'A step "Applicant uploads signed copy" is added after the last approval step; it cannot be confirmed without the upload, and a later filing step can return it for re-upload',
    },
  },
};
