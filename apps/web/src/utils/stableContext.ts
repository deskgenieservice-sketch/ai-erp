// 跨热更新保持同一个 React Context 对象
// 同一文件里既导出组件又导出 Hook(如 useTabs / useAuth)时,开发环境热更新只能整个模块重新执行,
// createContext 会生成新对象:已挂载的 Provider 还是旧对象,新加载的页面读新对象 → 读到 null,页面白屏。
// 把 Context 按名字存在全局,模块重新执行时取回同一个;生产环境模块只执行一次,行为不变。
import { Context, createContext } from 'react';

const store: Record<string, Context<unknown>> = ((globalThis as { __erpContexts?: Record<string, Context<unknown>> }).__erpContexts ??= {});

export function stableContext<T>(name: string): Context<T> {
  return (store[name] ??= createContext<unknown>(null)) as Context<T>;
}
