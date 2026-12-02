// 还原 / 清空数据期间的全局闸门:AuthGuard 见到 busy 就对所有请求(含登录)返回 503,
// 避免还原过程中有请求往半空的库里写数据。还原接口自己在设置闸门之前已经过了守卫。
// ponytail: 单进程内存标志;多实例部署时要换成数据库 / Redis 里的锁
export const maintenanceGate = { busy: false };
