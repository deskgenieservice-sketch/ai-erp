// 路由出错兜底页(顶层 key:routeErr)
const pack = {
  'zh-CN': {
    routeErr: {
      title: '页面出错了', tip: '可以先重新加载页面;如果反复出现,请把下面的错误信息发给系统管理员。',
      updated: '系统已更新', updatedTip: '正在加载新版本,如果没有自动刷新,请点「重新加载」。',
      reload: '重新加载', home: '返回工作台', detail: '错误信息',
    },
  },
  'en-US': {
    routeErr: {
      title: 'Something went wrong', tip: 'Try reloading the page; if it keeps happening, send the error below to your administrator.',
      updated: 'The system has been updated', updatedTip: 'Loading the new version; click Reload if the page does not refresh by itself.',
      reload: 'Reload', home: 'Back to Workbench', detail: 'Error',
    },
  },
};
export default pack;
