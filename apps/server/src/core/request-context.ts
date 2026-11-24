// 请求上下文:在一次 HTTP 请求的整个异步链路里可取到「当前公司」
// 鉴权守卫解析出当前公司后写入;财务等按公司隔离的服务直接读取,不必层层传参。
// 定时任务等没有请求的场景取到 null,表示不按公司限定。
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

interface Ctx { companyId: string | null; scope: string[]; userId?: string }

const als = new AsyncLocalStorage<Ctx>();

/** Express 中间件:为每个请求开一个上下文 */
export function requestContext(_req: Request, _res: Response, next: NextFunction) {
  als.run({ companyId: null, scope: [] }, next);
}

/** scope:当前公司及其下属公司(集团可看旗下各公司) */
export function setCurrentCompany(companyId: string | null, scope: string[] = companyId ? [companyId] : []) {
  const store = als.getStore();
  if (store) {
    store.companyId = companyId;
    store.scope = scope;
  }
}

/** 鉴权通过后记下当前用户(AI 调用记录等不经参数传递的地方要用) */
export function setCurrentUser(userId: string) {
  const store = als.getStore();
  if (store) store.userId = userId;
}

/** 当前请求的用户;无请求上下文(定时任务)时为 null */
export function currentUserId(): string | null {
  return als.getStore()?.userId ?? null;
}

/** 当前请求的公司;无请求上下文时为 null */
export function currentCompanyId(): string | null {
  return als.getStore()?.companyId ?? null;
}

/** 帐套过滤片段:限定为当前公司及其下属公司的帐套(无当前公司时不限定) */
export function companyBookWhere(): { companyId?: { in: string[] } } {
  const scope = als.getStore()?.scope ?? [];
  return scope.length ? { companyId: { in: scope } } : {};
}
