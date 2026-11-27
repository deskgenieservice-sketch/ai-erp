// 岗位权限推荐(批量页)
export default {
  'zh-CN': {
    permrec: {
      title: '岗位权限推荐', menu: '岗位权限推荐',
      intro: '按「部门职能 + 岗位职责 + 层级」为每个岗位推荐默认角色。归类先按名称关键词自动识别,识别不了可点「AI 归类」或手工选择;确认无误后勾选岗位点「应用」,系统会保存归类、更新岗位默认角色并同步任职人。三员 / 管理员岗位不做推荐;不能修改自己任职岗位的角色。',
      colDept: '公司 / 部门 · 职能', colPosition: '岗位 · 职责 · 层级', colCurrent: '当前角色', colRecommended: '推荐角色', colConflicts: '职责冲突',
      fnPh: '部门职能', dutyPh: '岗位职责', holders: '{{n}} 人任职', adminPost: '管理员岗位 · 不推荐',
      src_keyword: '关键词', src_default: '按部门推断', src_ai: 'AI 建议',
      fDiff: '待确认', fUnclassified: '未归类', fAll: '全部',
      ai: 'AI 归类', nothingForAi: '没有需要 AI 归类的部门或岗位', aiDone: 'AI 给出 {{n}} 条归类建议,请核对后应用',
      apply: '应用({{n}})', applied: '已应用 {{n}} 个岗位,其中 {{changed}} 个角色有变化,同步 {{synced}} 人次',
      warnTitle: '已保存,以下职责冲突请留意',
    },
  },
  'en-US': {
    permrec: {
      title: 'Position Role Recommendations', menu: 'Role recommendations',
      intro: 'Default roles are recommended per position from department function + duty + level. Classification is detected from names first; use "AI classify" or pick manually when it cannot be detected. Tick positions and click "Apply" to save the classification, update default roles and sync holders. Administrator positions are not recommended; you cannot change roles of a position you hold.',
      colDept: 'Company / Dept · Function', colPosition: 'Position · Duty · Level', colCurrent: 'Current roles', colRecommended: 'Recommended', colConflicts: 'SoD conflicts',
      fnPh: 'Function', dutyPh: 'Duty', holders: '{{n}} holder(s)', adminPost: 'Admin position · skipped',
      src_keyword: 'Keyword', src_default: 'From dept', src_ai: 'AI',
      fDiff: 'To review', fUnclassified: 'Unclassified', fAll: 'All',
      ai: 'AI classify', nothingForAi: 'Nothing needs AI classification', aiDone: 'AI suggested {{n}} classifications; review before applying',
      apply: 'Apply ({{n}})', applied: 'Applied {{n}} positions, {{changed}} with role changes, {{synced}} holder syncs',
      warnTitle: 'Saved. Please note these SoD conflicts',
    },
  },
};
