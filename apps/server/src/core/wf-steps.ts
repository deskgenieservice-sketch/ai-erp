// 审批流模板的节点构造器:seed 里的核心模板与各行业包 pack.ts 的 workflows 共用(只是数据构造,不碰数据库)
export const leader = { key: 'leader', nameZh: '部门负责人审批', nameEn: 'Department Head', assignee: { type: 'deptLeader' } };
export const fin = { key: 'finance', nameZh: '财务审核', nameEn: 'Finance Review', assignee: { type: 'role', value: 'finance', mode: 'any' } };
export const ceo = (amount: number) => ({ key: 'ceo', nameZh: '总经理审批', nameEn: 'General Manager', assignee: { type: 'role', value: 'executive', mode: 'any' }, condition: { field: 'baseAmount', op: '>', value: amount } });
/** 经办节点:默认由发起人办理(可在流程配置里改为岗位 / 指定人) */
export const handle = (stage: string, nameZh: string, nameEn: string, actionZh: string, actionEn: string, extra: object = {}) =>
  ({ key: stage, nameZh, nameEn, kind: 'handle', stage, actionZh, actionEn, assignee: { type: 'initiator' }, ...extra });
/** 库管员确认节点(出入库类单据) */
export const keeper = (nameZh: string, nameEn: string) => ({ key: 'keeper', nameZh, nameEn, assignee: { type: 'role', value: 'warehouse_keeper', mode: 'any' } });
