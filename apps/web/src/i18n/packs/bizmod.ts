// 业务模块:新建公司向导、公司业务模块调整
export default {
  'zh-CN': {
    bizmod: {
      modules: '业务模块', adjust: '调整', adjustTitle: '调整业务模块', reRecommend: '按行业重新推荐',
      offHint: '停用模块后入口隐藏、不能再新建该模块的单据;已有单据仍可查看,审批中的照常走完。',
      coreHint: '总账与资金、组织人事、流程与 OA、消息、合同台账、知识库与 AI 为常开功能,不用勾选。勾选模块会自动带上它依赖的模块。',
      coreOnly: '仅常开功能',
      group_general: '通用', group_engineering: '工程', group_sales: '销售', group_manufacturing: '制造', group_store: '门店', group_logistics: '运输',
      recommended: '推荐', requires: '需要:{{names}}', preview: '「业务」菜单预览',
      autoAdded: '已自动带上依赖的模块:{{names}}', autoRemoved: '已连带停用依赖它的模块:{{names}}',
      stepInfo: '基本信息', stepIndustry: '选择行业', stepModules: '确认模块', stepConfirm: '确认创建',
      prev: '上一步', next: '下一步', create: '创建公司', created: '公司已创建,已自动建立默认帐套',
      parentHint: '集团下属公司选集团;独立公司留空',
      industryHint: '可多选。行业只用来推荐业务模块,下一步可以自行加减,以后也能在公司详情里随时调整。',
      nextSteps: '后续操作', afterCreate: '在组织架构里给公司建部门,再到岗位管理、用户管理里添加岗位和人员',
    },
  },
  'en-US': {
    bizmod: {
      modules: 'Modules', adjust: 'Adjust', adjustTitle: 'Adjust modules', reRecommend: 'Recommend from industries',
      offHint: 'Disabling a module hides its entries and blocks new documents; existing documents stay viewable and pending approvals continue.',
      coreHint: 'General ledger & cash, organization & HR, workflow & OA, messages, contract ledger, knowledge base & AI are always on. Ticking a module also adds the modules it depends on.',
      coreOnly: 'Core features only',
      group_general: 'General', group_engineering: 'Engineering', group_sales: 'Sales', group_manufacturing: 'Manufacturing', group_store: 'Stores', group_logistics: 'Transport',
      recommended: 'Recommended', requires: 'Requires: {{names}}', preview: 'Business menu preview',
      autoAdded: 'Required modules added: {{names}}', autoRemoved: 'Dependent modules also disabled: {{names}}',
      stepInfo: 'Basics', stepIndustry: 'Industries', stepModules: 'Modules', stepConfirm: 'Confirm',
      prev: 'Back', next: 'Next', create: 'Create company', created: 'Company created with its default ledger',
      parentHint: 'Pick the group for a subsidiary; leave empty for a standalone company',
      industryHint: 'Pick one or more. Industries only drive the module recommendation; you can adjust modules in the next step and any time later.',
      nextSteps: 'Next steps', afterCreate: 'Create departments under the company in Organization, then add positions and users',
    },
  },
};
