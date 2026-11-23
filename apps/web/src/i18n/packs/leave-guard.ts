// 离开填写页提示(leaveguard)词条
// 顶层 key 全局唯一:packs 是浅合并,别在其他 pack 里再开同名顶层 key
const pack = {
  'zh-CN': {
    leaveguard: {
      title: '即将离开,本次填写还没提交',
      content: '保存为未完成:内容暂存,页签保留,可随时回来接着填,也能在待办「未完成填报」里找到。不保存:放弃本次填写并关闭页签。',
      save: '保存为未完成',
      discard: '不保存',
      saveFailed: '保存没有成功,已留在当前页面。可补全后再离开,或选择「不保存」。',
      draftTag: '草稿',
    },
  },
  'en-US': {
    leaveguard: {
      title: 'Leave without submitting?',
      content: 'Save as unfinished: your input is kept and the tab stays open so you can continue later (also listed under Unfinished in To-do). Discard: drop this input and close the tab.',
      save: 'Save as unfinished',
      discard: 'Discard',
      saveFailed: 'Could not save, so you are still on this page. Complete the form first, or choose Discard.',
      draftTag: 'Draft',
    },
  },
};

export default pack;
